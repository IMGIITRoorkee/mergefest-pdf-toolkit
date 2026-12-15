import io

from django.core.files.base import ContentFile

from pdf_toolkit.extraction import clean_text, extract_pages, index_document, read_title
from pdf_toolkit.models import Document

from .conftest import SAMPLES


def test_extracts_each_page():
    with (SAMPLES / "exam-schedule-autumn-2026.pdf").open("rb") as f:
        pages = extract_pages(f)

    assert len(pages) == 2
    assert "END SEMESTER EXAMINATION SCHEDULE" in pages[0]
    assert "Make-up examinations" not in pages[0]
    assert "MAKE-UP EXAMINATIONS" in pages[1]


def test_scanned_page_has_no_text():
    with (SAMPLES / "sports-winter-timings-scan.pdf").open("rb") as f:
        assert extract_pages(f) == [""]


def test_clean_text_squashes_spaces_and_blank_lines():
    assert clean_text("  Dated:   1 Dec \n\n\n  No.  12  \n") == "Dated: 1 Dec No. 12"


def test_clean_text_joins_words_hyphenated_across_lines():
    assert clean_text("the examina-\ntion hall") == "the examination hall"


def test_clean_text_keeps_hyphens_before_numbers_and_capitals():
    assert clean_text("session 2026-\n27 for UG-\nPG") == "session 2026- 27 for UG- PG"


def test_clean_text_keeps_hyphens_inside_a_line():
    assert clean_text("pre- and post-exam") == "pre- and post-exam"


def test_read_title_from_metadata():
    with (SAMPLES / "hostel-fee-spring-2027.pdf").open("rb") as f:
        assert read_title(f) == "Hostel and mess fee for the spring semester"


def test_read_title_of_broken_file():
    assert read_title(io.BytesIO(b"not a pdf")) is None


def test_index_document_stores_pages(add_sample):
    document = add_sample("exam-schedule-autumn-2026.pdf")

    assert document.page_count == 2
    assert document.indexed_at is not None
    assert document.index_error == ""
    assert [p.number for p in document.pages.all()] == [1, 2]


def test_index_document_twice_replaces_pages(add_sample):
    document = add_sample("library-rules.pdf")
    index_document(document)

    assert document.pages.count() == document.page_count == 1


def test_broken_pdf_is_recorded_not_raised(db):
    document = Document(title="Broken")
    document.file.save("broken.pdf", ContentFile(b"%PDF-1.4 this is not really a pdf"), save=True)

    assert index_document(document) is False
    document.refresh_from_db()
    assert document.index_error
    assert document.indexed_at is not None
    assert document.pages.count() == 0
