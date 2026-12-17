from pathlib import Path

from django.core.files import File
from django.core.management.base import BaseCommand, CommandError

from pdf_toolkit.extraction import read_title, schedule_extraction
from pdf_toolkit.models import Document


class Command(BaseCommand):
    help = "Add PDF files from disk as documents and extract their text."

    def add_arguments(self, parser):
        parser.add_argument("paths", nargs="+", type=Path)

    def handle(self, *args, paths, **options):
        for path in paths:
            if path.suffix.lower() != ".pdf" or not path.is_file():
                raise CommandError(f"Not a PDF file: {path}")

        for path in paths:
            with path.open("rb") as f:
                title = read_title(f) or path.stem.replace("-", " ").replace("_", " ")
                f.seek(0)
                document = Document(title=title)
                document.file.save(path.name, File(f), save=True)

            result = schedule_extraction(document)
            if result is None:
                self.stdout.write(f"{path.name}: added (extraction queued).")
            elif not result:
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
