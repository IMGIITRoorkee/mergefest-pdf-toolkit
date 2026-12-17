from pathlib import Path

from django.core.files import File
from django.core.management.base import BaseCommand, CommandError

from pdf_toolkit.extraction import index_document, read_title
from pdf_toolkit.models import Document, Page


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

            if not index_document(document):
                self.stderr.write(f"{path.name}: added, but couldn't read it.")
                self.stderr.write(f"  {document.index_error}")
            elif not document.has_text:
                self.stdout.write(
                    self.style.WARNING(f"{path.name}: added, but no text found. Is it a scan?")
                )
            else:
                self.stdout.write(f"{path.name}: added ({self.describe(document)})")
                for page in document.pages.filter(source=Page.Source.MISSING):
                    self.stdout.write(self.style.WARNING(f"  page {page.number}: {page.error}"))

    def describe(self, document):
        """E.g. "3 pages, OCR used on 1 page, no text on 1 page"."""
        parts = [_count(document.page_count, "page")]
        ocr = document.pages.filter(source=Page.Source.OCR).count()
        if ocr:
            parts.append(f"OCR used on {_count(ocr, 'page')}")
        missing = document.pages.filter(source=Page.Source.MISSING).count()
        if missing:
            parts.append(f"no text on {_count(missing, 'page')}")
        return ", ".join(parts)


def _count(n, noun):
    return f"{n} {noun}" if n == 1 else f"{n} {noun}s"
