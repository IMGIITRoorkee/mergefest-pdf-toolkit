import importlib.util
import io
import shutil
import sys
from types import SimpleNamespace

import pytest
from django.core.files.base import ContentFile
from pypdf import PdfReader, PdfWriter

from pdf_toolkit.extraction import clean_text, extract_pages, index_document, read_title
from pdf_toolkit.models import Document
from pdf_toolkit.search import search_pages

from .conftest import SAMPLES


def _install_fake_ocr(monkeypatch, image_to_string):
    """Register minimal fake pypdfium2, PIL.Image, and pytesseract modules."""

    class FakeTesseractNotFoundError(Exception):
        pass

    class FakeTesseractError(Exception):
        pass

    class FakeImage:
        def close(self):
            pass

    class FakeBitmap:
        def to_pil(self):
            return FakeImage()

        def close(self):
            pass

    class FakePage:
        def render(self, scale=1):
            return FakeBitmap()

        def close(self):
            pass

    class FakePdfDocument:
        def __init__(self, data):
            self.data = data

        def __getitem__(self, index):
            return FakePage()

        def close(self):
            pass

    fake_pdfium = SimpleNamespace(PdfDocument=FakePdfDocument)
    fake_pytesseract = SimpleNamespace(
        TesseractNotFoundError=FakeTesseractNotFoundError,
        TesseractError=FakeTesseractError,
        image_to_string=image_to_string,
    )
    fake_pil = SimpleNamespace(Image=FakeImage)

    monkeypatch.setitem(sys.modules, "pypdfium2", fake_pdfium)
    monkeypatch.setitem(sys.modules, "pytesseract", fake_pytesseract)
    monkeypatch.setitem(sys.modules, "PIL", fake_pil)
    monkeypatch.setitem(sys.modules, "PIL.Image", FakeImage)
    return FakeTesseractNotFoundError


def test_extracts_each_page():
    with (SAMPLES / "exam-schedule-autumn-2026.pdf").open("rb") as f:
        pages = extract_pages(f)

    assert len(pages) == 2
    assert "END SEMESTER EXAMINATION SCHEDULE" in pages[0]
    assert "Make-up examinations" not in pages[0]
    assert "MAKE-UP EXAMINATIONS" in pages[1]


def test_scanned_page_has_no_text_when_ocr_unavailable(monkeypatch):
    monkeypatch.setitem(sys.modules, "pytesseract", None)
    with (SAMPLES / "sports-winter-timings-scan.pdf").open("rb") as f:
        assert extract_pages(f) == [""]


def test_scanned_page_falls_back_when_tesseract_missing(monkeypatch):
    not_found_exc = _install_fake_ocr(monkeypatch, lambda _img: None)

    def raise_missing(_img):
        raise not_found_exc("tesseract is not installed")

    monkeypatch.setattr(sys.modules["pytesseract"], "image_to_string", raise_missing)
    with (SAMPLES / "sports-winter-timings-scan.pdf").open("rb") as f:
        assert extract_pages(f) == [""]


def test_ocr_falls_back_when_pdf_open_fails(monkeypatch):
    _install_fake_ocr(monkeypatch, lambda _img: "unused")

    def raise_open_error(_data):
        raise RuntimeError("corrupt pdfium document")

    monkeypatch.setattr(sys.modules["pypdfium2"], "PdfDocument", raise_open_error)
    with (SAMPLES / "sports-winter-timings-scan.pdf").open("rb") as f:
        assert extract_pages(f) == [""]


def test_ocr_falls_back_when_page_render_fails(monkeypatch):
    _install_fake_ocr(monkeypatch, lambda _img: "unused")

    class BrokenPage:
        def render(self, scale=1):
            raise RuntimeError("render failed")

        def close(self):
            pass

    class BrokenPdfDocument:
        def __init__(self, _data):
            pass

        def __getitem__(self, _index):
            return BrokenPage()

        def close(self):
            pass

    monkeypatch.setattr(sys.modules["pypdfium2"], "PdfDocument", BrokenPdfDocument)
    with (SAMPLES / "sports-winter-timings-scan.pdf").open("rb") as f:
        assert extract_pages(f) == [""]


def test_scanned_page_extracts_text_with_ocr(monkeypatch):
    _install_fake_ocr(monkeypatch, lambda _img: "  Swimming   pool \n\n  timings  ")
    with (SAMPLES / "sports-winter-timings-scan.pdf").open("rb") as f:
        assert extract_pages(f) == ["Swimming pool\ntimings"]


def test_pages_with_embedded_text_skip_ocr(monkeypatch):
    ocr_calls = 0

    def fake_ocr(_img):
        nonlocal ocr_calls
        ocr_calls += 1
        return "should not be called"

    _install_fake_ocr(monkeypatch, fake_ocr)
    with (SAMPLES / "exam-schedule-autumn-2026.pdf").open("rb") as f:
        pages = extract_pages(f)

    assert ocr_calls == 0
    assert len(pages) == 2


def test_mixed_pdf_ocrs_only_blank_pages(monkeypatch):
    ocr_calls = 0

    def fake_ocr(_img):
        nonlocal ocr_calls
        ocr_calls += 1
        return "Scanned appendix text"

    _install_fake_ocr(monkeypatch, fake_ocr)

    writer = PdfWriter()
    writer.append(PdfReader(SAMPLES / "library-rules.pdf"))
    writer.append(PdfReader(SAMPLES / "sports-winter-timings-scan.pdf"))
    buf = io.BytesIO()
    writer.write(buf)
    buf.seek(0)

    pages = extract_pages(buf)

    assert ocr_calls == 1
    assert "Mahatma Gandhi Central Library" in pages[0]
    assert pages[1] == "Scanned appendix text"


def test_scanned_sample_searchable_when_tesseract_installed(add_sample):
    has_deps = all(
        importlib.util.find_spec(pkg) is not None for pkg in ("pytesseract", "pypdfium2", "PIL")
    )
    if not (has_deps and shutil.which("tesseract")):
        pytest.skip("Tesseract or optional OCR packages not installed")

    document = add_sample("sports-winter-timings-scan.pdf")
    hits = search_pages("swimming pool")

    assert document.has_text is True
    assert [hit.document for hit in hits] == [document]


def test_clean_text_squashes_spaces_and_blank_lines():
    assert clean_text("  Dated:   1 Dec \n\n\n  No.  12  \n") == "Dated: 1 Dec\nNo. 12"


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
