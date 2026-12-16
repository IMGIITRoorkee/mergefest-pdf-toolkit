import logging

from django.db import transaction
from django.utils import timezone
from pypdf import PdfReader

from .models import Page
from .thumbnails import make_thumbnail

logger = logging.getLogger(__name__)


def extract_pages(fileobj):
    """Return the text of each page of a PDF, in order.

    Pages without a text layer (scans, photos of notices) come back as "".
    """
    reader = PdfReader(fileobj)
    if reader.is_encrypted:
        # A lot of notices are "protected" with an owner password but open
        # without one. This raises if a password really is needed.
        reader.decrypt("")
    return [clean_text(page.extract_text() or "") for page in reader.pages]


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


def index_document(document):
    """Extract the document's text page by page and store it for search.

    Returns True if it worked. A broken PDF is logged and saved on the
    document as index_error instead of raising, so one bad upload doesn't
    stop the rest.
    """
    make_thumbnail(document)

    try:
        with document.file.open("rb") as f:
            texts = extract_pages(f)
    except Exception as exc:
        logger.warning("Could not read %s (document %s): %s", document.file.name, document.pk, exc)
        document.index_error = str(exc) or exc.__class__.__name__
        document.indexed_at = timezone.now()
        document.save(update_fields=["index_error", "indexed_at"])
        return False

    with transaction.atomic():
        document.pages.all().delete()
        Page.objects.bulk_create(
            Page(document=document, number=number, text=text)
            for number, text in enumerate(texts, start=1)
        )
        document.page_count = len(texts)
        document.index_error = ""
        document.indexed_at = timezone.now()
        document.save(update_fields=["page_count", "index_error", "indexed_at"])
    return True
