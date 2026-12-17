from django.core.management.base import BaseCommand

from pdf_toolkit.extraction import schedule_extraction
from pdf_toolkit.models import Document


class Command(BaseCommand):
    help = "Extract the text of documents again, e.g. after the extraction code changed."

    def add_arguments(self, parser):
        parser.add_argument("ids", nargs="*", type=int, help="Document IDs. Leave out for all.")

    def handle(self, *args, ids, **options):
        documents = Document.objects.all()
        if ids:
            documents = documents.filter(pk__in=ids)

        done = failed = queued = 0
        for document in documents.iterator():
            result = schedule_extraction(document)
            if result is None:
                queued += 1
            elif result:
                done += 1
            else:
                failed += 1
                self.stderr.write(f"{document.pk} {document.title}: {document.index_error}")

        if queued:
            self.stdout.write(f"Queued extraction for {queued} document(s).")
        else:
            self.stdout.write(f"Re-indexed {done} document(s), {failed} failed.")
