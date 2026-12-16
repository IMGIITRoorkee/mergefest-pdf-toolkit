from pathlib import Path

from django.core.exceptions import ValidationError
from django.core.files import File
from django.core.management.base import BaseCommand

from pdf_toolkit.extraction import index_document, read_title
from pdf_toolkit.models import Document
from pdf_toolkit.validators import validate_pdf_upload


class Command(BaseCommand):
    help = "Add PDF files from disk as documents and extract their text."

    def add_arguments(self, parser):
        parser.add_argument("paths", nargs="+", type=Path)

    def handle(self, *args, paths, **options):
        skipped = 0

        for path in paths:
            if path.suffix.lower() != ".pdf" or not path.is_file():
                self.stderr.write(self.style.WARNING(f"{path.name}: skipped, not a PDF file."))
                skipped += 1
                continue

            with path.open("rb") as f:
                try:
                    validate_pdf_upload(File(f))
                except ValidationError as error:
                    self.stderr.write(
                        self.style.WARNING(f"{path.name}: skipped. {error.messages[0]}")
                    )
                    skipped += 1
                    continue

                title = read_title(f) or path.stem.replace("-", " ").replace("_", " ")
                f.seek(0)
                document = Document(title=title)
                document.file.save(path.name, File(f), save=True)

            if not index_document(document):
                self.stderr.write(f"{path.name}: added, but couldn't read it.")
                self.stderr.write(f"  {document.index_error}")
            elif not document.has_text:
                self.stdout.write(
                    self.style.WARNING(f"{path.name}: added, but no text found. Is it a scan?")
                )
            else:
                pages = "page" if document.page_count == 1 else "pages"
                ocr_pages = getattr(document, "_ocr_pages", 0)
                if ocr_pages:
                    ocr_unit = "page" if ocr_pages == 1 else "pages"
                    self.stdout.write(
                        f"{path.name}: added ({document.page_count} {pages}, "
                        f"OCR used on {ocr_pages} {ocr_unit})"
                    )
                else:
                    self.stdout.write(f"{path.name}: added ({document.page_count} {pages})")

        if skipped:
            files = "file" if skipped == 1 else "files"
            self.stdout.write(self.style.WARNING(f"Skipped {skipped} {files}."))
