import io
from datetime import datetime, timezone

import pypdfium2 as pdfium
import pytest
from django.core.files.base import ContentFile
from django.core.management import call_command
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import override_settings
from django.urls import reverse
from pypdf import PdfReader

from pdf_toolkit import registry
from pdf_toolkit.admin import redact_and_publish_document
from pdf_toolkit.extraction import _extract, index_document, index_object
from pdf_toolkit.models import Document, PiiFinding, PublishStatus
from pdf_toolkit.pii import (
    detect_pii_in_text,
    redact_pdf_bytes,
    scan_pdf_pages,
    verhoeff_check_digit,
    verhoeff_valid,
)
from pdf_toolkit.search import search_pages
from tests.testapp.models import Notice


def _build_pdf_with_pages(page_texts: list[str]) -> bytes:
    from tests.pdfs import TextPage, build_pdf

    return build_pdf([TextPage(text.splitlines()) for text in page_texts])


def _extract_pdfium_text(pdf_bytes: bytes) -> str:
    pdf = pdfium.PdfDocument(pdf_bytes)
    try:
        chunks = []
        for idx in range(len(pdf)):
            page = pdf[idx]
            tp = page.get_textpage()
            chunks.append(tp.get_text_bounded())
            tp.close()
            page.close()
        return "\n".join(chunks)
    finally:
        pdf.close()


VALID_AADHAAR = "23456789012" + verhoeff_check_digit("23456789012")
INVALID_AADHAAR = "23456789012" + str((int(verhoeff_check_digit("23456789012")) + 1) % 10)


class TestVerhoeffAndDetector:
    def test_verhoeff_checksum_validation(self):
        assert verhoeff_valid(VALID_AADHAAR)
        assert not verhoeff_valid(INVALID_AADHAAR)
        assert not verhoeff_valid("123456789012")
        assert not verhoeff_valid("23456789012")

    @pytest.mark.parametrize(
        "text,expected_cats,expected_vals",
        [
            ("Contact student: 9876543210", ["mobile"], ["9876543210"]),
            ("Call +91 98765-43210 for hostel allotment", ["mobile"], ["+91 98765-43210"]),
            ("Phone: 091234.56789", ["mobile"], ["091234.56789"]),
            ("Enrolment No: 23115042", ["enrolment"], ["23115042"]),
            ("Roll No. 22114001 (B.Tech CSE)", ["enrolment"], ["22114001"]),
            ("Send form to rahul.sharma@ee.iitr.ac.in", ["email"], ["rahul.sharma@ee.iitr.ac.in"]),
            (
                f"Aadhaar: {VALID_AADHAAR[:4]} {VALID_AADHAAR[4:8]} {VALID_AADHAAR[8:]}",
                ["aadhaar"],
                [f"{VALID_AADHAAR[:4]} {VALID_AADHAAR[4:8]} {VALID_AADHAAR[8:]}"],
            ),
            (
                "Account No: 30987654321012, IFSC: SBIN0001069",
                ["bank_account", "ifsc"],
                ["30987654321012", "SBIN0001069"],
            ),
        ],
    )
    def test_true_positive_categories(self, text, expected_cats, expected_vals):
        matches = detect_pii_in_text(text)
        assert [m.category for m in matches] == expected_cats
        assert [m.matched_text for m in matches] == expected_vals

    @pytest.mark.parametrize(
        "clean_text",
        [
            "Hostel mess fee Rs. 9876543210/- must be paid before semester registration.",
            "Total project grant: INR 8765432100.00 sanctioned by the institute.",
            "Notice Ref: Acad/2026/23115042 issued on 20261201 (01.12.2026).",
            "Institute Pin Code: 247667, Course Code: CSN-201.",
            "Office Tel: 01332-285311, Helpdesk Ext. 5311.",
            "Write to registrar@iitr.ac.in or dean.acad@iitr.ac.in or dosw@iitr.ac.in.",
            f"Invalid checksum number {INVALID_AADHAAR} is not an Aadhaar.",
            f"UTR No: {VALID_AADHAAR} for online fee transfer.",
            "A random 8-digit number 23115042 in prose without enrolment label or student table.",
        ],
    )
    def test_false_alarm_guards(self, clean_text):
        assert detect_pii_in_text(clean_text) == []

    def test_allowed_emails_exact_match_only_no_prefix_wildcard(self):
        matches = detect_pii_in_text("CC registrar@iitr.ac.in and registrar.assistant@iitr.ac.in")
        assert len(matches) == 1
        assert matches[0].matched_text == "registrar.assistant@iitr.ac.in"

    @override_settings(
        PDF_TOOLKIT_ALLOWED_EMAILS={"warden.rajendra@iitr.ac.in"},
        PDF_TOOLKIT_ALLOWED_PHONES={"9876543210"},
    )
    def test_custom_allowed_lists_via_settings(self):
        matches = detect_pii_in_text(
            "Contact warden.rajendra@iitr.ac.in or +91 9876543210; student: 9123456789"
        )
        assert [m.matched_text for m in matches] == ["9123456789"]

    def test_student_table_rule_flags_unlabeled_8_digit_enrolments_with_3_plus_rows(self):
        table_text = (
            "Name | Enrolment | Mobile\n"
            "Aarav Kumar | 23115001 | 9876500001\n"
            "Priya Verma | 23115002 | 9876500002\n"
            "Rohan Singh | 23115003 | 9876500003\n"
        )
        matches = detect_pii_in_text(table_text)
        enrols = [m.matched_text for m in matches if m.category == PiiFinding.Category.ENROLMENT]
        mobiles = [m.matched_text for m in matches if m.category == PiiFinding.Category.MOBILE]
        assert enrols == ["23115001", "23115002", "23115003"]
        assert mobiles == ["9876500001", "9876500002", "9876500003"]

    def test_line_wrapped_and_repeated_matches_map_distinct_boxes(self):
        pdf_bytes = _build_pdf_with_pages(
            [
                "First student mobile: 9876543210\n"
                "Second student mobile: 9876543210\n"
                "Wrapped mobile: 98765-\n43211"
            ]
        )
        findings = scan_pdf_pages(pdf_bytes, _extract(pdf_bytes).pages)
        assert len(findings) == 3
        assert findings[0].rects and findings[1].rects
        assert findings[0].rects[0][1] != findings[1].rects[0][1]
        assert findings[2].rects


class TestSelectiveRedaction:
    def test_redaction_removes_matched_details_while_keeping_surrounding_text_selectable(self):
        pdf_bytes = _build_pdf_with_pages(
            [
                "Hostel Allotment List 2026\n"
                "Student Name: Aarav Sharma\n"
                "Enrolment No: 23115042\n"
                "Mobile: 9876543210\n"
                "Report to Bhawan Office at 10:00 AM"
            ]
        )
        findings = scan_pdf_pages(pdf_bytes, _extract(pdf_bytes).pages)
        redacted_bytes = redact_pdf_bytes(pdf_bytes, findings)
        extracted_after = _extract_pdfium_text(redacted_bytes)
        pypdf_after = "\n".join(
            p.extract_text() or "" for p in PdfReader(io.BytesIO(redacted_bytes)).pages
        )
        assert "23115042" not in extracted_after
        assert "9876543210" not in extracted_after
        assert "23115042" not in pypdf_after
        assert "9876543210" not in pypdf_after
        assert "Hostel Allotment List 2026" in extracted_after
        assert "Report to Bhawan Office at 10:00 AM" in extracted_after

    def test_redaction_skips_findings_marked_is_fine(self):
        pdf_bytes = _build_pdf_with_pages(
            ["Coordinator Mobile: 9876543210\nStudent Mobile: 9123456789"]
        )
        findings = scan_pdf_pages(pdf_bytes, _extract(pdf_bytes).pages)
        findings[0].is_fine = True  # type: ignore[attr-defined]
        redacted_bytes = redact_pdf_bytes(pdf_bytes, findings)
        text_after = _extract_pdfium_text(redacted_bytes)
        assert "9876543210" in text_after
        assert "9123456789" not in text_after


@pytest.mark.django_db
class TestWorkflowAdminSearchAndMigration:
    def test_flagged_document_held_from_search_and_api_until_redacted_or_approved(self, client):
        pdf_bytes = _build_pdf_with_pages(
            ["Hostel list\nEnrolment No: 23115042\nMobile: 9876543210"]
        )
        doc = Document.objects.create(
            title="Hostel List",
            file=ContentFile(pdf_bytes, name="hostel.pdf"),
            publish_status=PublishStatus.PENDING,
        )
        assert index_document(doc) is True
        doc.refresh_from_db()
        assert doc.publish_status == PublishStatus.NEEDS_REVIEW
        assert doc.pii_findings.count() == 2

        assert search_pages("Hostel") == []
        assert client.get(reverse("pdf_toolkit:document-list")).json()["count"] == 0
        assert client.get(reverse("pdf_toolkit:document-detail", args=[doc.pk])).status_code == 404
        assert client.get(reverse("pdf_toolkit:document-file", args=[doc.pk])).status_code == 404

        status = redact_and_publish_document(doc)
        assert status == PublishStatus.REDACTED
        doc.refresh_from_db()
        assert doc.publish_status == PublishStatus.REDACTED
        assert doc.pii_findings.count() == 0

        assert len(search_pages("Hostel")) == 1
        assert search_pages("23115042") == []
        assert search_pages("9876543210") == []
        resp = client.get(reverse("pdf_toolkit:document-file", args=[doc.pk]))
        assert resp.status_code == 200
        body = b"".join(resp.streaming_content)
        assert "23115042" not in _extract_pdfium_text(body)

    def test_failed_extraction_moves_pending_document_to_needs_review(self):
        doc = Document.objects.create(
            title="Broken PDF",
            file=ContentFile(b"not-a-valid-pdf", name="broken.pdf"),
            publish_status=PublishStatus.PENDING,
        )
        assert index_document(doc) is False
        doc.refresh_from_db()
        assert doc.extraction_status == Document.ExtractionStatus.FAILED
        assert doc.publish_status == PublishStatus.NEEDS_REVIEW

    def test_file_replacement_clears_old_findings_and_rescans(self):
        dirty_pdf = _build_pdf_with_pages(["Student Mobile: 9876543210"])
        clean_pdf = _build_pdf_with_pages(["General Academic Calendar 2026"])
        doc = Document.objects.create(
            title="Notice",
            file=ContentFile(dirty_pdf, name="v1.pdf"),
            publish_status=PublishStatus.PENDING,
        )
        index_document(doc)
        assert doc.publish_status == PublishStatus.NEEDS_REVIEW
        assert doc.pii_findings.count() == 1

        doc.file.save("v2.pdf", ContentFile(clean_pdf), save=True)
        index_document(doc)
        doc.refresh_from_db()
        assert doc.publish_status == PublishStatus.CLEAN
        assert doc.pii_findings.count() == 0

    def test_indexed_file_flagged_and_hidden_from_search_until_approved(self):
        dirty_pdf = _build_pdf_with_pages(
            ["Placement Drive 2026\nStudent Email: student23@me.iitr.ac.in"]
        )
        notice = Notice.objects.create(
            subject="Placement Notice",
            attachment=ContentFile(dirty_pdf, name="placement.pdf"),
            published_at=datetime(2026, 12, 1, tzinfo=timezone.utc),
        )
        indexed = index_object(notice, registry.registration_for(Notice))
        assert indexed is not None
        assert indexed.publish_status == PublishStatus.NEEDS_REVIEW
        assert indexed.pii_findings.count() == 1
        assert search_pages("Placement") == []

        indexed.pii_findings.update(is_fine=True)
        indexed.publish_status = PublishStatus.APPROVED
        indexed.save(update_fields=["publish_status"])
        assert len(search_pages("Placement")) == 1

    def test_admin_preview_png_and_check_pii_command(self, admin_client):
        pdf_bytes = _build_pdf_with_pages([f"Student Mobile: 9876543210\nAadhaar: {VALID_AADHAAR}"])
        doc = Document.objects.create(
            title="Audit Doc",
            file=ContentFile(pdf_bytes, name="audit.pdf"),
            publish_status=PublishStatus.PENDING,
        )
        index_document(doc)
        from pdf_toolkit.pii import render_page_preview_png

        with doc.file.open("rb") as f:
            png = render_page_preview_png(f.read(), 1, list(doc.pii_findings.all()))
        assert png.startswith(b"\x89PNG")

        out = io.StringIO()
        call_command("check_pii", stdout=out)
        output = out.getvalue()
        assert "Audit Doc" in output
        assert "mobile=1" in output
        assert "aadhaar=1" in output


@pytest.mark.django_db(transaction=True)
def test_migration_0007_marks_existing_documents_approved():
    executor = MigrationExecutor(connection)
    executor.migrate([("pdf_toolkit", "0006_indexed_file")])
    try:
        old_doc_model = executor.loader.project_state(
            [("pdf_toolkit", "0006_indexed_file")]
        ).apps.get_model("pdf_toolkit", "Document")
        existing = old_doc_model.objects.create(
            title="Legacy Exam Notice",
            file="pdf_toolkit/legacy.pdf",
            page_count=1,
        )
        executor.loader.build_graph()
        executor.migrate([("pdf_toolkit", "0007_pii_review_and_findings")])
        migrated = Document.objects.get(pk=existing.pk)
        assert migrated.publish_status == PublishStatus.APPROVED
    finally:
        executor.loader.build_graph()
        executor.migrate(executor.loader.graph.leaf_nodes())
