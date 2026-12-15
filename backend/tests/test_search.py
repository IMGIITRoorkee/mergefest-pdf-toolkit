import pytest

from pdf_toolkit.search import make_snippet, search_pages


@pytest.fixture
def notices(add_sample):
    return {
        "exam": add_sample("exam-schedule-autumn-2026.pdf"),
        "fee": add_sample("hostel-fee-spring-2027.pdf"),
        "library": add_sample("library-rules.pdf"),
    }


def test_finds_the_right_page(notices):
    hits = search_pages("make-up examinations")

    assert [(hit.document, hit.page) for hit in hits] == [(notices["exam"], 2)]


def test_ignores_case_and_extra_spaces(notices):
    assert len(search_pages("  LATE   fine ")) == 1


def test_newest_document_first(notices):
    hits = search_pages("identity card")

    assert [hit.document for hit in hits] == [notices["library"], notices["exam"]]


def test_short_or_empty_query_finds_nothing(notices):
    assert search_pages("") == []
    assert search_pages("a") == []


def test_no_match(notices):
    assert search_pages("convocation dress code") == []


def test_limit(notices):
    assert len(search_pages("the", limit=2)) == 2


def test_snippet_around_match():
    text = "word " * 50 + "deadline is 20 December" + " word" * 50

    assert make_snippet(text, "DEADLINE", radius=10) == "…word word deadline is 20 Dec…"


def test_snippet_at_start_has_no_leading_ellipsis():
    assert make_snippet("Hostel fee notice", "hostel") == "Hostel fee notice"


def test_finds_phrase_that_runs_onto_the_next_line(notices):
    hits = search_pages("autumn semester 2026-27 will be held")

    assert [(hit.document, hit.page) for hit in hits] == [(notices["exam"], 1)]
