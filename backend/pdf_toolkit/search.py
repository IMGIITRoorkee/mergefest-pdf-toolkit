import re
from dataclasses import dataclass

from django.db.models import Q, TextField, Value
from django.db.models.functions import Replace

from .models import Document, Page

MIN_QUERY_LENGTH = 2
SNIPPET_RADIUS = 80

# Page.text keeps the PDF's line breaks. A line can end in a hyphen that is
# either a real one ("make-" + "up") or only marks a split word ("examina-" +
# "tion"), and we can't tell which. So search looks at the text in both forms
# and the stored text is never changed.
KEEP_HYPHEN = "-"
DROP_HYPHEN = ""


@dataclass
class Hit:
    document: Document
    page: int
    snippet: str


def search_pages(query, limit=20):
    """Find pages whose text contains the query, newest documents first.

    Line breaks count as spaces, and a word split across two lines with a
    hyphen matches with or without that hyphen.
    """
    query = " ".join(query.split())
    if len(query) < MIN_QUERY_LENGTH:
        return []

    pages = (
        Page.objects.annotate(
            kept=_joined("text", KEEP_HYPHEN),
            dropped=_joined("text", DROP_HYPHEN),
        )
        .filter(Q(kept__icontains=query) | Q(dropped__icontains=query))
        .select_related("document")
        .order_by("-document__uploaded_at", "-document_id", "number")[:limit]
    )
    return [Hit(page.document, page.number, make_snippet(page.text, query)) for page in pages]


def _joined(field, hyphen):
    """SQL: the text on one line, with "-\\n" replaced by `hyphen` first."""
    unwrapped = Replace(field, Value("-\n"), Value(hyphen), output_field=TextField())
    return Replace(unwrapped, Value("\n"), Value(" "), output_field=TextField())


def _join_lines(text, hyphen):
    """The same as _joined, in Python, plus squashing runs of whitespace."""
    return " ".join(text.replace("-\n", hyphen).split())


def make_snippet(text, query, radius=SNIPPET_RADIUS):
    # Cut the snippet from whichever form of the text the query was found in.
    for hyphen in (KEEP_HYPHEN, DROP_HYPHEN):
        joined = _join_lines(text, hyphen)
        match = re.search(re.escape(query), joined, re.IGNORECASE)
        if match is not None:
            break
    else:
        return " ".join(text[: radius * 2].split())

    start = max(match.start() - radius, 0)
    end = min(match.end() + radius, len(joined))
    snippet = joined[start:end].strip()
    if start > 0:
        snippet = "…" + snippet
    if end < len(joined):
        snippet += "…"
    return snippet
