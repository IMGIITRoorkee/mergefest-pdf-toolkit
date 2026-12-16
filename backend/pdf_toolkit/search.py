import re
from dataclasses import dataclass

from django.db import connection
from django.db.models import Case, Func, IntegerField, Q, Value, When
from django.db.models.expressions import RawSQL

from .models import Document, Page

MIN_QUERY_LENGTH = 2
SNIPPET_RADIUS = 80
WORD_RE = re.compile(r"[A-Za-z]+")


@dataclass
class Hit:
    document: Document
    page: int
    snippet: str


def _is_stop_word(term):
    """True if PostgreSQL's English config throws this word away entirely."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT numnode(plainto_tsquery('english', %s))", [term])
        return cursor.fetchone()[0] == 0


def _phrase_boost(query):
    """3 if the title has the exact phrase, 2 if the page does, otherwise 1."""
    # \s+ because extracted text can break a phrase across two lines.
    phrase = r"\s+".join(re.escape(term) for term in query.split())
    return Case(
        When(document__title__iregex=phrase, then=Value(3)),
        When(text__iregex=phrase, then=Value(2)),
        default=Value(1),
        output_field=IntegerField(),
    )


def _page_ids(text_match, title_match):
    """Pages matching in their text or their document's title.

    A UNION instead of an OR across the join, so PostgreSQL can use both indexes.
    """
    in_text = Page.objects.filter(text_match).order_by().values("pk")
    documents = Document.objects.filter(title_match).values("pk")
    in_title = Page.objects.filter(document__in=documents).order_by().values("pk")
    return in_text.union(in_title)


def _search_postgres(query, limit):
    """Full-text search, ranked, with title matches weighted above page text."""
    from django.contrib.postgres.search import (
        SearchQuery,
        SearchRank,
        SearchVector,
        SearchVectorField,
    )

    # A generated column from migration 0002, not a model field.
    stored = RawSQL("search_vector", [], output_field=SearchVectorField())
    pages = Page.objects.all()
    for term in query.split():
        if WORD_RE.fullmatch(term) and not _is_stop_word(term):
            # Match on the stem, so "application" also finds "applications".
            match = SearchQuery(term, config="english")
            text_ids = Page.objects.alias(search=stored).filter(search=match)
            titles = Document.objects.alias(search=SearchVector("title", config="english"))
            documents = titles.filter(search=match).values("pk")
            title_ids = Page.objects.filter(document__in=documents)
            ids = text_ids.order_by().values("pk").union(title_ids.order_by().values("pk"))
            pages = pages.filter(pk__in=ids)
        elif len(term) >= 3:
            # Codes, Hindi and stop words: substring match, served by the trigram indexes.
            ids = _page_ids(Q(text__icontains=term), Q(title__icontains=term))
            pages = pages.filter(pk__in=ids)
        else:
            # Too short for a trigram index; only filters what else matched.
            pages = pages.filter(Q(text__icontains=term) | Q(document__title__icontains=term))

    search_query = SearchQuery(query, config="english")
    # Title words get weight A, page words B, joined into one vector so a query
    # can match partly in each.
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
    """Every word as a substring, exact phrases first, then newest."""
    pages = Page.objects.all()
    for term in query.split():
        pages = pages.filter(Q(text__icontains=term) | Q(document__title__icontains=term))
    return pages.annotate(phrase_boost=_phrase_boost(query)).order_by(
        "-phrase_boost", "-document__uploaded_at", "-document_id", "number"
    )[:limit]


def _matched_words(pages, query):
    """The words PostgreSQL matched on each page, which may differ from the query's.

    Searching "applications" matches "application", and the snippet has to find it.
    Only the pages being returned are looked at.
    """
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
    """Find pages which have all the query's words, best matches first."""
    query = " ".join(query.split())
    if len(query) < MIN_QUERY_LENGTH:
        return []

    postgres = connection.vendor == "postgresql"
    search = _search_postgres if postgres else _search_other
    pages = list(search(query, limit).select_related("document"))
    words = _matched_words(pages, query) if postgres and pages else {}

    hits = []
    for page in pages:
        terms = " ".join([query, *words.get(page.pk, ())])
        hits.append(Hit(page.document, page.number, make_snippet(page.text, terms)))
    return hits


def make_snippet(text, query, radius=SNIPPET_RADIUS):
    terms = query.split()
    # Collect every match of every term as (start, end, term).
    matches = []
    for term in terms:
        for match in re.finditer(re.escape(term), text, re.IGNORECASE):
            matches.append((match.start(), match.end(), term.lower()))
    matches.sort()  # earliest first, so ties keep the earliest cluster

    if not matches:
        return " ".join(text[: radius * 2].split())

    # Find the match that starts the cluster with the most distinct terms.
    window = radius * 2
    best_count = 0
    best_start = 0
    best_end = 0
    for start, _end, _term in matches:
        in_window = [m for m in matches if start <= m[0] < start + window]
        distinct_terms = {m[2] for m in in_window}
        if len(distinct_terms) > best_count:
            best_count = len(distinct_terms)
            best_start = start
            best_end = max(m[1] for m in in_window)

    start = max(best_start - radius, 0)
    end = min(best_end + radius, len(text))
    snippet = " ".join(text[start:end].split())
    if start > 0:
        snippet = "…" + snippet
    if end < len(text):
        snippet += "…"
    return snippet
