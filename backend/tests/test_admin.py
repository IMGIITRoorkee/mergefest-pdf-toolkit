import sys

import pytest
from django.core.files.base import ContentFile
from django.urls import reverse

from pdf_toolkit.extraction import index_document
from pdf_toolkit.models import Document

NOT_A_PDF = b"%PDF-1.4 this is not really a pdf"


@pytest.fixture
def documents(add_sample, monkeypatch):
    """One document for each state the admin filters need to tell apart."""
    monkeypatch.setitem(sys.modules, "pytesseract", None)
    good = add_sample("library-rules.pdf")
    scan = add_sample("sports-winter-timings-scan.pdf")

    # Extraction really fails: nothing could be read, so there are no pages.
    broken = Document(title="Broken")
    broken.file.save("broken.pdf", ContentFile(NOT_A_PDF), save=True)
    assert index_document(broken) is False

    # Extraction worked once, then failed on a re-index: the old pages stay.
    stale = add_sample("hostel-fee-spring-2027.pdf")
    stale.file.save("stale.pdf", ContentFile(NOT_A_PDF), save=True)
    assert index_document(stale) is False
    assert stale.pages.exists()

    # Never went through extraction at all.
    never_indexed = Document(title="Never indexed")
    never_indexed.file.save("waiting.pdf", ContentFile(NOT_A_PDF), save=True)

    return {
        "good": good,
        "scan": scan,
        "broken": broken,
        "stale": stale,
        "never_indexed": never_indexed,
    }


def listed(admin_client, **params):
    """The documents the admin's list page shows for these query parameters."""
    response = admin_client.get(reverse("admin:pdf_toolkit_document_changelist"), params)
    assert response.status_code == 200
    return set(response.context["cl"].queryset)


def test_changelist_without_filters_lists_everything(admin_client, documents):
    assert listed(admin_client) == set(documents.values())


def test_extraction_failed_filter(admin_client, documents):
    shown = listed(admin_client, extraction_failed="yes")

    assert shown == {documents["broken"], documents["stale"]}


def test_no_text_filter(admin_client, documents):
    shown = listed(admin_client, text_found="no")

    assert shown == {documents["scan"], documents["never_indexed"]}
