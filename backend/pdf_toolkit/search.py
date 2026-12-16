import re
from dataclasses import dataclass

from django.db import connection
from django.db.models import Case, Func, IntegerField, Q, TextField, Value, When
from django.db.models.expressions import RawSQL
from django.db.models.functions import Replace

from .models import Document, Page

MIN_QUERY_LENGTH = 2
SNIPPET_RADIUS = 80
WORD_RE = re.compile(r"[A-Za-z]+")

# Page.text keeps the PDF's line breaks. A line can end in a hyphen that is
# either a real one ("make-" + "up") or only marks a split word ("examina-" +
# "tion"), and we can't tell which. Search looks at both forms without changing
# the stored text.
KEEP_HYPHEN = "-"
DROP_HYPHEN = ""


@dataclass
class Hit:
    document: Document
    page: int
    snippet: str


def _joined(field, hyphen):
    """SQL expression that joins lines, optionally dropping a split hyphen."""
    unwrapped = Replace(field, Value("-\n"), Value(hyphen), output_field=TextField())
    return Replace(unwrapped, Value("\n"), Value(" "), output_field=TextField())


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


def _search_postgres(query, limit):
    """Use English full-text ranking plus trigram matches for other terms."""
    from django.contrib.postgres.search import (
        SearchQuery,
        SearchRank,
        SearchVector,
        SearchVectorField,
    )

    # This generated column is maintained by PostgreSQL on every page update.
    stored = RawSQL("search_vector", [], output_field=SearchVectorField())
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

    search_query = SearchQuery(query, config="english")
    # Title words get weight A and page words B in one rankable vector.
    vector = Func(
        SearchVector("document__title", weight="A", config="english"),
        Func(stored, template="setweight(%(expressions)s, 'B')"),
        arg_joiner=" || ",
        template="(%(expressions)s)",
        output_field=SearchVectorField(),
    )
    return pages.annotate(
        phrase_boost=_phrase_boost(query),
        rank=SearchRank(vector, search_query),
    ).order_by("-phrase_boost", "-rank", "-document__uploaded_at", "-document_id", "number")[:limit]


def _search_other(query, limit):
    """Require every word on SQLite; exact phrases rank first, then newest."""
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
    return pages.annotate(phrase_boost=_phrase_boost(query)).order_by(
        "-phrase_boost", "-document__uploaded_at", "-document_id", "number"
    )[:limit]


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


def search_pages(query, limit=20):
    """Find pages with every query word, exact phrases first, best matches next."""
    query = " ".join(query.split())
    if len(query) < MIN_QUERY_LENGTH:
        return []

    postgres = connection.vendor == "postgresql"
    search = _search_postgres if postgres else _search_other
    pages = list(search(query, limit).select_related("document"))
    words = _matched_words(pages, query) if postgres and pages else {}

    hits = []
    for page in pages:
        # Add headline words so snippets show the actual stemmed match too.
        terms = " ".join([query, *words.get(page.pk, ())])
        hits.append(Hit(page.document, page.number, make_snippet(page.text, terms)))
    return hits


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
