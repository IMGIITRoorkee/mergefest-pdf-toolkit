import hashlib

import pytest
from django.core.files.base import ContentFile
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.utils import timezone

BEFORE = [("pdf_toolkit", "0001_initial")]
AFTER = [("pdf_toolkit", "0002_page_source")]
STATUS_BEFORE = [("pdf_toolkit", "0002_document_extraction_status_and_more")]
LATEST = [("pdf_toolkit", "0003_populate_extraction_status")]


def migrate(targets):
    executor = MigrationExecutor(connection)
    executor.loader.build_graph()
    executor.migrate(targets)
    return executor.loader.project_state(targets).apps


@pytest.mark.django_db(transaction=True)
def test_existing_pages_and_documents_get_sensible_values():
    apps = migrate(BEFORE)
    Document = apps.get_model("pdf_toolkit", "Document")
    Page = apps.get_model("pdf_toolkit", "Page")

    def add(title, content, **fields):
        document = Document(title=title, **fields)
        document.file.save(f"{title}.pdf", ContentFile(content), save=True)
        return document

    now = timezone.now()
    good = add("good", b"good file", indexed_at=now)
    Page.objects.create(document=good, number=1, text="Some text")
    Page.objects.create(document=good, number=2, text="")
    # Its last re-index failed, so its pages came from an older file.
    stale = add("stale", b"newer file", indexed_at=now, index_error="Broken")
    Page.objects.create(document=stale, number=1, text="Old text")
    add("never", b"waiting")
    gone = add("gone", b"deleted", indexed_at=now)
    gone.file.storage.delete(gone.file.name)

    apps = migrate(AFTER)
    Document = apps.get_model("pdf_toolkit", "Document")
    Page = apps.get_model("pdf_toolkit", "Page")

    pages = {(p.document.title, p.number): (p.source, p.error) for p in Page.objects.all()}
    assert pages == {
        ("good", 1): ("pdf", ""),
        ("good", 2): ("missing", "No text found."),
        ("stale", 1): ("pdf", ""),
    }
    checksums = dict(Document.objects.values_list("title", "file_sha256"))
    assert checksums == {
        "good": hashlib.sha256(b"good file").hexdigest(),
        "stale": "",
        "never": "",
        "gone": "",
    }


@pytest.mark.django_db(transaction=True)
def test_extraction_status_backfill_preserves_existing_data():
    try:
        apps = migrate(STATUS_BEFORE)
        Document = apps.get_model("pdf_toolkit", "Document")
        Page = apps.get_model("pdf_toolkit", "Page")

        def add(title, content, **fields):
            document = Document(title=title, page_count=1, **fields)
            document.file.save(f"{title}.pdf", ContentFile(content), save=True)
            Page.objects.create(
                document=document,
                number=1,
                text=f"{title} page text",
                source="pdf",
            )
            return document

        now = timezone.now()
        add("completed", b"completed file", indexed_at=now, index_error="")
        add("failed", b"failed file", indexed_at=now, index_error="Broken")
        add("waiting", b"waiting file")

        apps = migrate(LATEST)
        Document = apps.get_model("pdf_toolkit", "Document")
        Page = apps.get_model("pdf_toolkit", "Page")

        assert dict(Document.objects.values_list("title", "extraction_status")) == {
            "completed": "done",
            "failed": "failed",
            "waiting": "waiting",
        }
        assert dict(Document.objects.values_list("title", "page_count")) == {
            "completed": 1,
            "failed": 1,
            "waiting": 1,
        }
        assert dict(Document.objects.values_list("title", "index_error")) == {
            "completed": "",
            "failed": "Broken",
            "waiting": "",
        }
        assert dict(Page.objects.values_list("document__title", "text")) == {
            "completed": "completed page text",
            "failed": "failed page text",
            "waiting": "waiting page text",
        }
    finally:
        migrate(LATEST)
