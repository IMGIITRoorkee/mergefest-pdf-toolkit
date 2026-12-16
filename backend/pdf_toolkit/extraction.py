import importlib.util
import logging

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.db import models, transaction
from django.utils import timezone
from pypdf import PdfReader

from .models import Document, Page

logger = logging.getLogger(__name__)

OCR_DPI = 200


def _ocr_pages(fileobj, page_indices):
    """Render and OCR the requested 0-based pages, returning {index: text}.

    Returns an empty dict when optional OCR packages or the Tesseract binary
    are missing, so environments without OCR behave like embedded-text-only.
    """
    try:
        import pypdfium2 as pdfium
        import pytesseract
        from PIL import Image  # noqa: F401
    except ImportError:
        logger.debug("OCR dependencies not installed; skipping OCR.")
        return {}

    fileobj.seek(0)
    pdf_bytes = fileobj.read()
    scale = OCR_DPI / 72
    results = {}

    try:
        pdf = pdfium.PdfDocument(pdf_bytes)
    except Exception as exc:
        logger.warning("Could not open PDF for OCR: %s", exc)
        return {}

    try:
        for index in page_indices:
            page = None
            bitmap = None
            image = None
            try:
                page = pdf[index]
                bitmap = page.render(scale=scale)
                image = bitmap.to_pil()
                raw_text = pytesseract.image_to_string(image)
                results[index] = clean_text(raw_text or "")
            except pytesseract.TesseractNotFoundError:
                logger.warning("Tesseract binary not found; skipping OCR.")
                return {}
            except Exception as exc:
                logger.warning("OCR failed on page %s: %s", index + 1, exc)
                results[index] = ""
            finally:
                if image is not None:
                    image.close()
                if bitmap is not None:
                    bitmap.close()
                if page is not None:
                    page.close()
    finally:
        pdf.close()

    return results


def _extract_pages(fileobj):
    reader = PdfReader(fileobj)
    if reader.is_encrypted:
        # A lot of notices are "protected" with an owner password but open
        # without one. This raises if a password really is needed.
        reader.decrypt("")
    texts = [clean_text(page.extract_text() or "") for page in reader.pages]

    blank_indices = [i for i, text in enumerate(texts) if not text]
    if not blank_indices:
        return texts, 0

    ocr_texts = _ocr_pages(fileobj, blank_indices)
    ocr_used = 0
    for index, text in ocr_texts.items():
        if text:
            texts[index] = text
            ocr_used += 1
    return texts, ocr_used


def extract_pages(fileobj):
    """Return the text of each page of a PDF, in order.

    Pages without a text layer (scans, photos of notices) fall back to OCR when
    Tesseract and the optional OCR packages are available; otherwise they come
    back as "".
    """
    texts, _ = _extract_pages(fileobj)
    return texts


def clean_text(text):
    lines = (" ".join(line.split()) for line in text.splitlines())
    return "\n".join(line for line in lines if line)


def read_title(fileobj):
    """The title stored in the PDF's metadata, or None."""
    try:
        metadata = PdfReader(fileobj).metadata
    except Exception:
        return None
    title = (metadata.title or "").strip() if metadata else ""
    return title or None


def use_celery():
    """Return True if Celery background extraction is enabled.

    Raises ImproperlyConfigured if PDF_TOOLKIT_USE_CELERY is True but Celery
    is not installed.
    """
    enabled = bool(getattr(settings, "PDF_TOOLKIT_USE_CELERY", False))
    if enabled and importlib.util.find_spec("celery") is None:
        raise ImproperlyConfigured(
            "PDF_TOOLKIT_USE_CELERY is True, but celery is not installed. "
            "Install django-pdf-toolkit[celery]."
        )
    return enabled


def index_document(document, expected_version=None):
    """Extract the document's text page by page and store it for search.

    Returns True if it worked. A broken PDF is logged and saved on the
    document as index_error instead of raising, so one bad upload doesn't
    stop the rest. When expected_version is given, stale runs abort without
    overwriting newer uploads.
    """
    if expected_version is not None:
        claimed = Document.objects.filter(
            pk=document.pk,
            extraction_version=expected_version,
        ).update(
            extraction_status=Document.ExtractionStatus.BEING_READ,
            index_error="",
        )
        if not claimed:
            logger.info(
                "Skipping stale or deleted document %s (expected version %s).",
                document.pk,
                expected_version,
            )
            return False

    try:
        with document.file.open("rb") as f:
            texts, ocr_pages = _extract_pages(f)
    except Exception as exc:
        logger.warning("Could not read %s (document %s): %s", document.file.name, document.pk, exc)
        error_msg = str(exc) or exc.__class__.__name__
        with transaction.atomic():
            locked = Document.objects.select_for_update().filter(pk=document.pk).first()
            if locked is None or (
                expected_version is not None and locked.extraction_version != expected_version
            ):
                return False
            locked.index_error = error_msg
            locked.indexed_at = timezone.now()
            locked.extraction_status = Document.ExtractionStatus.FAILED
            locked.save(update_fields=["index_error", "indexed_at", "extraction_status"])
        document.index_error = error_msg
        document.indexed_at = locked.indexed_at
        document.extraction_status = Document.ExtractionStatus.FAILED
        return False

    with transaction.atomic():
        locked = Document.objects.select_for_update().filter(pk=document.pk).first()
        if locked is None or (
            expected_version is not None and locked.extraction_version != expected_version
        ):
            logger.info(
                "Discarding extraction result for stale or deleted document %s (version %s).",
                document.pk,
                expected_version,
            )
            return False
        locked.pages.all().delete()
        Page.objects.bulk_create(
            Page(document=locked, number=number, text=text)
            for number, text in enumerate(texts, start=1)
        )
        locked.page_count = len(texts)
        locked.index_error = ""
        locked.indexed_at = timezone.now()
        locked.extraction_status = Document.ExtractionStatus.DONE
        locked.save(
            update_fields=["page_count", "index_error", "indexed_at", "extraction_status"]
        )

    document.page_count = locked.page_count
    document.index_error = ""
    document.indexed_at = locked.indexed_at
    document.extraction_status = Document.ExtractionStatus.DONE
    document._ocr_pages = ocr_pages
    return True


def schedule_extraction(document):
    """Bump extraction_version and run extraction either via Celery or inline."""
    from .tasks import index_document_task

    celery_enabled = use_celery()

    Document.objects.filter(pk=document.pk).update(
        extraction_version=models.F("extraction_version") + 1,
        extraction_status=Document.ExtractionStatus.WAITING,
        index_error="",
    )
    document.refresh_from_db(fields=["extraction_version", "extraction_status", "index_error"])

    if celery_enabled:
        doc_id = document.pk
        version = document.extraction_version
        transaction.on_commit(lambda: index_document_task.delay(doc_id, version))
        return None

    return index_document(document, expected_version=document.extraction_version)