import io
import logging

import pypdfium2 as pdfium
from django.core.files.base import ContentFile

logger = logging.getLogger(__name__)

MAX_WIDTH = 240
MAX_HEIGHT = 340


def render_first_page(fileobj):
    """Draw page 1 of a PDF as a small JPEG and return its bytes.

    The picture always fits inside MAX_WIDTH x MAX_HEIGHT, however big the
    page is, so a huge page can't use up the server's memory.
    """
    pdf = pdfium.PdfDocument(fileobj)
    try:
        page = pdf[0]
        page_width, page_height = page.get_size()
        scale = min(MAX_WIDTH / page_width, MAX_HEIGHT / page_height)
        image = page.render(scale=scale).to_pil().convert("RGB")
        buffer = io.BytesIO()
        image.save(buffer, "JPEG", quality=80)
        return buffer.getvalue()
    finally:
        pdf.close()


def make_thumbnail(document):
    """Draw page 1 and save it on the document. Returns True if it worked.

    Never raises: a PDF that can't be drawn is logged and the document is
    left without a thumbnail, so the upload and its text still work.
    """
    try:
        with document.file.open("rb") as f:
            data = render_first_page(f)
    except Exception as exc:
        logger.warning("Could not draw %s (document %s): %s", document.file.name, document.pk, exc)
        data = None

    # Remove the old image first so replaced files don't pile up in storage.
    document.thumbnail.delete(save=False)
    if data is not None:
        document.thumbnail.save(f"{document.pk}.jpg", ContentFile(data), save=False)
    document.save(update_fields=["thumbnail"])
    return data is not None
