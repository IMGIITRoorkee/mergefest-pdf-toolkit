import re
from dataclasses import dataclass
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from django.contrib.contenttypes.models import ContentType
from django.db import connection
from django.db.models import Case, Func, IntegerField, Model, Q, TextField, Value, When
from django.db.models.expressions import RawSQL
from django.db.models.functions import Coalesce, Replace

from . import registry
from .models import Document, IndexedFile, Page, TableRow

MIN_QUERY_LENGTH = 2
SNIPPET_RADIUS = 80
WORD_RE = re.compile(r"[A-Za-z]+")
# Dates in a search are days in Roorkee, whatever TIME_ZONE the host app uses.
IST = ZoneInfo("Asia/Kolkata")

# Page.text keeps the PDF's line breaks. A line can end in a hyphen that is
# either a real one ("make-" + "up") or only marks a split word ("examina-" +
# "tion"), and we can't tell which. So search looks at the text in both forms
# and the stored text is never changed.
KEEP_HYPHEN = "-"
DROP_HYPHEN = ""


@dataclass
class Hit:
    # A hit is on a Document, or on a registered app's object (source and obj).
    document: Document | None
    page: int
    snippet: str
    source: IndexedFile | None = None
    obj: Model | None = None


def search_pages(query, limit=20, date_from=None, date_to=None, user=None):
    """Find pages that have every word of the query, best matches first.

    Words can be in any order. Pages with the exact phrase come first. On
    PostgreSQL the rest are ranked by full-text relevance, with a match in the
    title counting for more than one in the text; on SQLite they come newest
    first. Ties go to the newest.

    Searches Documents and the PDFs of registered models (see registry.py)
    together. Each sorts by its own date: when a Document was uploaded, or the
    date its registration gives. Line breaks count as spaces, and a word split
    across two lines with a hyphen matches with or without that hyphen.

    `date_from` and `date_to` keep pages whose sort date falls on those days
    (Indian time), both included. That is the same date the results are sorted
    by, so a registered object is filtered by its own date, not the upload's.
    `user` is who's searching, for registrations with visible_to.
    """
    query = " ".join(query.split())
    if len(query) < MIN_QUERY_LENGTH:
        return []

    postgres = connection.vendor == "postgresql"
    pages = _match_every_word_postgres(query) if postgres else _match_every_word_other(query)
    pages = pages.annotate(
        sort_date=Coalesce("document__uploaded_at", "indexed_file__date"),
        phrase_boost=_phrase_boost(query),
    ).filter(_visible_to(user))
    # Nothing is uploaded before date.min, and it can't be converted to UTC.
    if date_from and date_from > date.min:
        start = datetime.combine(date_from, time.min, tzinfo=IST)
        pages = pages.filter(sort_date__gte=start)
    if date_to:
        end = datetime.combine(date_to, time.max, tzinfo=IST)
        pages = pages.filter(sort_date__lte=end)

    order = ["-phrase_boost", "-sort_date", "-document_id", "-indexed_file_id", "number"]
    if postgres:
        pages = pages.annotate(rank=_rank_postgres(query))
        order.insert(1, "-rank")

    pages = list(
        pages.select_related("document", "indexed_file__content_type").order_by(*order)[:limit]
    )
    objects = _objects_for(pages)
    words = _matched_words(pages, query) if postgres and pages else {}

    hits = []
    for page in pages:
        # Add the words PostgreSQL matched, so a snippet for "applications"
        # can show "application".
        snippet = make_snippet(page.text, " ".join([query, *words.get(page.pk, ())]))
        if page.document_id:
            hits.append(Hit(page.document, page.number, snippet))
            continue
        indexed = page.indexed_file
        obj = objects.get((indexed.content_type_id, indexed.object_id))
        # Gone without a signal (a bulk delete, say): nothing to point to.
        if obj is not None:
            hits.append(Hit(None, page.number, snippet, source=indexed, obj=obj))
    return hits


def _visible_to(user):
    """Pages the user may find: every Document's, and registered models' where allowed.

    visible_to becomes a subquery, so it's applied in the database before the
    limit, not afterwards to whatever happened to come back.
    """
    allowed = Q(document__isnull=False)
    for registration in registry.registrations():
        content_type = ContentType.objects.get_for_model(registration.model)
        condition = Q(indexed_file__content_type=content_type)
        if registration.visible_to:
            visible = registration.visible_to(user, registration.model._default_manager.all())
            condition &= Q(indexed_file__object_id__in=visible.values("pk"))
        allowed |= condition
    return allowed


def _objects_for(pages):
    """The registered objects the pages belong to, keyed by (content type id, id)."""
    wanted = {}
    for page in pages:
        if page.indexed_file_id:
            indexed = page.indexed_file
            wanted.setdefault(indexed.content_type, set()).add(indexed.object_id)
    objects = {}
    for content_type, ids in wanted.items():
        model = content_type.model_class()
        for pk, obj in model._default_manager.in_bulk(ids).items():
            objects[(content_type.id, pk)] = obj
    return objects


def _uploaded_between(matches, document, date_from, date_to):
    """Keep matches whose `document` was uploaded on those days (Indian
    time), both included."""
    # Nothing is uploaded before date.min, and it can't be converted to UTC.
    if date_from and date_from > date.min:
        start = datetime.combine(date_from, time.min, tzinfo=IST)
        matches = matches.filter(**{f"{document}__uploaded_at__gte": start})
    if date_to:
        end = datetime.combine(date_to, time.max, tzinfo=IST)
        matches = matches.filter(**{f"{document}__uploaded_at__lte": end})
    return matches


def search_table_rows(query, limit=20, date_from=None, date_to=None):
    """Find table rows with a cell that contains the query, newest documents
    first, with the same dates as search_pages. Tables we aren't sure about
    are never searched."""
    query = " ".join(query.split())
    if len(query) < MIN_QUERY_LENGTH:
        return []

    # TableRow.text has a line break between cells and the query can't have
    # one, so a match is always inside one cell.
    rows = _uploaded_between(TableRow.objects.all(), "table__document", date_from, date_to)
    return list(
        rows.filter(table__certain=True, text__icontains=query)
        .select_related("table__document")
        .order_by(
            "-table__document__uploaded_at", "-table__document_id", "table__number", "number"
        )[:limit]
    )


def _match_every_word_postgres(query):
    """Pages with every word: full-text for English words, trigram substrings for the rest."""
    from django.contrib.postgres.search import SearchQuery, SearchVector

    # This generated column is maintained by PostgreSQL on every page update.
    stored = _stored_vector()
    pages = Page.objects.annotate(
        kept=_joined("text", KEEP_HYPHEN),
        dropped=_joined("text", DROP_HYPHEN),
    )
    for term in query.split():
        if WORD_RE.fullmatch(term) and not _is_stop_word(term):
            # English stemming lets "application" match "applications".
            match = SearchQuery(term, config="english")
            text_ids = Page.objects.alias(search=stored).filter(search=match)
            titles = Document.objects.alias(search=SearchVector("title", config="english"))
            documents = titles.filter(search=match).values("pk")
            title_ids = Page.objects.filter(document__in=documents)
            # The expression matches words split across a line (examina-\ntion).
            # Keep the indexed full-text and title paths in the same UNION.
            wrapped_ids = _wrapped_word_ids(term, whole_word=True)
            ids = (
                text_ids.order_by()
                .values("pk")
                .union(title_ids.order_by().values("pk"), wrapped_ids)
            )
            pages = pages.filter(pk__in=ids)
        elif len(term) >= 3:
            # Codes, Hindi and English stop words use trigram-backed substrings.
            ids = _page_ids(Q(text__icontains=term), Q(title__icontains=term))
            # Also check normalized text for words/codes split at PDF line ends.
            ids = ids.union(_wrapped_word_ids(term, whole_word=False))
            pages = pages.filter(pk__in=ids)
        else:
            # Too short for a trigram index; only filters what else matched.
            pages = pages.filter(Q(text__icontains=term) | Q(document__title__icontains=term))
    return pages


def _stored_vector():
    from django.contrib.postgres.search import SearchVectorField

    return RawSQL("search_vector", [], output_field=SearchVectorField())


def _rank_postgres(query):
    """Relevance of the whole query, with title words (weight A) above page words (B)."""
    from django.contrib.postgres.search import (
        SearchQuery,
        SearchRank,
        SearchVector,
        SearchVectorField,
    )

    vector = Func(
        SearchVector("document__title", weight="A", config="english"),
        Func(_stored_vector(), template="setweight(%(expressions)s, 'B')"),
        arg_joiner=" || ",
        template="(%(expressions)s)",
        output_field=SearchVectorField(),
    )
    return SearchRank(vector, SearchQuery(query, config="english"))


def _match_every_word_other(query):
    """Pages with every word as a substring, on SQLite and anything else."""
    pages = Page.objects.annotate(
        kept=_joined("text", KEEP_HYPHEN),
        dropped=_joined("text", DROP_HYPHEN),
    )
    for term in query.split():
        pages = pages.filter(
            Q(kept__icontains=term)
            | Q(dropped__icontains=term)
            | Q(document__title__icontains=term)
        )
    return pages


def _phrase_boost(query):
    """Rank an exact title phrase above an exact page phrase."""
    phrase = r"\s+".join(re.escape(term) for term in query.split())
    return Case(
        When(document__title__iregex=phrase, then=Value(3)),
        When(Q(kept__iregex=phrase) | Q(dropped__iregex=phrase), then=Value(2)),
        default=Value(1),
        output_field=IntegerField(),
    )


def _is_stop_word(term):
    """True if PostgreSQL's English config throws this word away entirely."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT numnode(plainto_tsquery('english', %s))", [term])
        return cursor.fetchone()[0] == 0


def _page_ids(text_match, title_match):
    """Find pages matching their text or title, keeping both indexes usable."""
    in_text = Page.objects.filter(text_match).order_by().values("pk")
    documents = Document.objects.filter(title_match).values("pk")
    in_title = Page.objects.filter(document__in=documents).order_by().values("pk")
    return in_text.union(in_title)


def _wrapped_word_ids(term, whole_word):
    """Find text matches across line breaks without broad substring false hits."""
    pages = Page.objects.annotate(
        kept=_joined("text", KEEP_HYPHEN),
        dropped=_joined("text", DROP_HYPHEN),
    )
    if whole_word:
        # PostgreSQL's word-boundary operators avoid matching e.g. "late" in "later".
        pattern = rf"\m{re.escape(term)}\M"
        matches = (Q(kept__icontains=term) & Q(kept__iregex=pattern)) | (
            Q(dropped__icontains=term) & Q(dropped__iregex=pattern)
        )
    else:
        matches = Q(kept__icontains=term) | Q(dropped__icontains=term)
    return pages.filter(matches).order_by().values("pk")


def _matched_words(pages, query):
    """Return the page words PostgreSQL matched, including stemmed variants."""
    from django.contrib.postgres.search import SearchHeadline, SearchQuery

    headlines = Page.objects.filter(pk__in=[page.pk for page in pages]).annotate(
        headline=SearchHeadline(
            "text",
            SearchQuery(query, config="english"),
            config="english",
            start_sel="\x02",
            stop_sel="\x03",
            highlight_all=True,
        )
    )
    return {
        pk: set(re.findall("\x02(.*?)\x03", headline, re.DOTALL))
        for pk, headline in headlines.values_list("pk", "headline")
    }


def _joined(field, hyphen):
    """SQL: the text on one line, with "-\\n" replaced by `hyphen` first."""
    unwrapped = Replace(field, Value("-\n"), Value(hyphen), output_field=TextField())
    return Replace(unwrapped, Value("\n"), Value(" "), output_field=TextField())


def _join_lines(text, hyphen):
    """Python equivalent of _joined, also squashing repeated whitespace."""
    return " ".join(text.replace("-\n", hyphen).split())


def make_snippet(text, query, radius=SNIPPET_RADIUS):
    """Show a compact region around the densest cluster of matching words."""
    terms = query.split()
    best = None
    for hyphen in (KEEP_HYPHEN, DROP_HYPHEN):
        joined = _join_lines(text, hyphen)
        matches = []
        for term in terms:
            for match in re.finditer(re.escape(term), joined, re.IGNORECASE):
                matches.append((match.start(), match.end(), term.lower()))
        matches.sort()
        if not matches:
            continue

        window = radius * 2
        for start, _end, _term in matches:
            in_window = [item for item in matches if start <= item[0] < start + window]
            distinct_terms = {item[2] for item in in_window}
            candidate = (len(distinct_terms), -start, max(item[1] for item in in_window), joined)
            if best is None or candidate[:2] > best[:2]:
                best = candidate

    if best is None:
        return " ".join(text[: radius * 2].split())

    _count, negative_start, match_end, joined = best
    match_start = -negative_start
    start = max(match_start - radius, 0)
    end = min(match_end + radius, len(joined))
    snippet = joined[start:end].strip()
    if start > 0:
        snippet = "…" + snippet
    if end < len(joined):
        snippet += "…"
    return snippet
