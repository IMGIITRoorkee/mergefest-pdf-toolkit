from django.core.management.base import BaseCommand

from pdf_toolkit.extraction import KEPT_OCR_NOTE, SKIPPED, schedule_extraction
from pdf_toolkit.models import Document, Page
from pdf_toolkit.recovery import stuck_filter


class Command(BaseCommand):
    help = "Extract the text of documents again, e.g. after the extraction code changed."

    def add_arguments(self, parser):
        parser.add_argument("ids", nargs="*", type=int, help="Document IDs. Leave out for all.")

        parser.add_argument(
            "--stuck", action="store_true", help="Only retry extractions with an expired heartbeat."
        )

    def handle(self, *args, ids, stuck, **options):
        documents = Document.objects.all()
        if ids:
            documents = documents.filter(pk__in=ids)

        if stuck:
            documents = documents.filter(stuck_filter())

        done = failed = queued = kept = 0
        for document in documents.iterator():
            result = schedule_extraction(document, stuck_only=stuck)
            if result is SKIPPED:
                self.stdout.write(f"Skipped active or changed document {document.pk}.")
                continue
            if stuck:
                self.stdout.write(f"Retried stuck document {document.pk} ({document.title}).")
            if result is None:
                queued += 1
            elif result:
                done += 1
                kept += document.pages.filter(
                    source=Page.Source.OCR, error__startswith=KEPT_OCR_NOTE
                ).count()
            else:
                failed += 1
                self.stderr.write(f"{document.pk} {document.title}: {document.index_error}")

        if queued:
            self.stdout.write(f"Queued extraction for {queued} document(s).")
        else:
            self.stdout.write(f"Re-indexed {done} document(s), {failed} failed.")
            if kept:
                self.stdout.write(
                    self.style.WARNING(
                        f"OCR isn't available, so {kept} page(s) kept the text OCR found earlier."
                    )
                )
