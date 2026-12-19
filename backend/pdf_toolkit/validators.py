import io
import math

import pypdfium2 as pdfium
from django.conf import settings
from django.core.exceptions import ValidationError
from pypdf import PdfReader

# How far into the file to look for the PDF header. Some scanners put a few
# stray bytes before it, so it isn't always at the very start.
HEADER_SEARCH_BYTES = 1024


def validate_pdf_upload(file):
    """Raise ValidationError if the file is too big or cannot be opened as a PDF."""
    limit_mb = getattr(settings, "PDF_TOOLKIT_MAX_UPLOAD_MB", 25)

    if file.size > limit_mb * 1024 * 1024:
        # Round up, so a file just over the limit never shows the same number as the limit.
        size_mb = math.ceil(file.size / (1024 * 1024) * 10) / 10
        raise ValidationError(f"This file is {size_mb:.1f} MB, but the limit is {limit_mb} MB.")

    try:
        file.seek(0)
        start = file.read(HEADER_SEARCH_BYTES)

        if b"%PDF-" not in start:
            raise ValidationError("This file isn't a PDF, even though its name may end in .pdf.")

        # Read the complete file once. Both PDF libraries use these same bytes.
        file.seek(0)
        pdf_bytes = file.read()

        # Check the PDF structure and allow PDFs that open with an empty password.
        reader = PdfReader(io.BytesIO(pdf_bytes))

        if reader.is_encrypted and not reader.decrypt(""):
            raise ValidationError(
                "This PDF is password-protected and cannot be opened without a password."
            )

        # Force pypdf to read the document's page tree.
        len(reader.pages)

        # Also check that PDFium can open the document.
        pdf = pdfium.PdfDocument(pdf_bytes)
        pdf.close()

    except ValidationError:
        raise
    except Exception as exc:
        raise ValidationError("This PDF is damaged or cannot be opened.") from exc
    finally:
        # Leave the file ready for Django or the management command to use.
        file.seek(0)
