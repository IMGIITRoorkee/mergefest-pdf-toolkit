import sys

import pytest
from django.core.management import CommandError, call_command

from pdf_toolkit.models import Document

from .conftest import SAMPLES


def test_add_pdfs_without_ocr(db, capsys, monkeypatch):
    monkeypatch.setitem(sys.modules, "pytesseract", None)
    call_command(
        "add_pdfs",
        str(SAMPLES / "internship-registration-2027.pdf"),
        str(SAMPLES / "sports-winter-timings-scan.pdf"),
    )

    out = capsys.readouterr().out
    assert "internship-registration-2027.pdf: added (1 page)" in out
    assert "sports-winter-timings-scan.pdf: added, but no text found." in out
    titles = set(Document.objects.values_list("title", flat=True))
    assert titles == {
        "Registration for the summer internship season 2027",
        "Winter timings of the swimming pool and gym",
    }


def test_add_pdfs_reports_ocr_usage(db, capsys, monkeypatch):
    monkeypatch.setattr(
        "pdf_toolkit.extraction._ocr_pages",
        lambda _fileobj, indices: dict.fromkeys(indices, "Swimming pool winter timings"),
    )
    call_command(
        "add_pdfs",
        str(SAMPLES / "internship-registration-2027.pdf"),
        str(SAMPLES / "sports-winter-timings-scan.pdf"),
    )

    out = capsys.readouterr().out
    assert "internship-registration-2027.pdf: added (1 page)\n" in out
    assert "sports-winter-timings-scan.pdf: added (1 page, OCR used on 1 page)" in out
    assert "no text found" not in out


def test_add_pdfs_rejects_other_files(db):
    with pytest.raises(CommandError):
        call_command("add_pdfs", str(SAMPLES / "index.json"))
    assert Document.objects.count() == 0


def test_reindex(add_sample, capsys):
    document = add_sample("library-rules.pdf")
    document.pages.all().delete()
    document.thumbnail.storage.delete(document.thumbnail.name)
    document.thumbnail = ""
    document.save(update_fields=["thumbnail"])

    call_command("reindex")

    assert "Re-indexed 1 document(s), 0 failed." in capsys.readouterr().out
    assert document.pages.count() == 1
    document.refresh_from_db()
    assert document.thumbnail
    assert document.thumbnail.storage.exists(document.thumbnail.name)


def test_reindex_only_some(add_sample, capsys):
    first = add_sample("library-rules.pdf")
    add_sample("hostel-fee-spring-2027.pdf")

    call_command("reindex", str(first.pk))

    assert "Re-indexed 1 document(s)" in capsys.readouterr().out


def copy_sample(name, folder):
    (folder / name).write_bytes((SAMPLES / name).read_bytes())


def test_add_pdfs_takes_a_folder(db, tmp_path):
    sub = tmp_path / "sub"
    sub.mkdir()
    (tmp_path / "notes.txt").write_text("not a pdf")
    copy_sample("library-rules.pdf", tmp_path)
    copy_sample("hostel-fee-spring-2027.pdf", sub)

    call_command("add_pdfs", str(tmp_path))

    assert Document.objects.count() == 2


def test_add_pdfs_mixes_folders_and_files(db, tmp_path):
    copy_sample("library-rules.pdf", tmp_path)

    call_command("add_pdfs", str(tmp_path), str(SAMPLES / "hostel-fee-spring-2027.pdf"))

    assert Document.objects.count() == 2


def test_add_pdfs_dry_run(db, capsys):
    call_command("add_pdfs", str(SAMPLES), "--dry-run")

    out = capsys.readouterr().out
    assert "Would add:" in out
    assert Document.objects.count() == 0


def test_add_pdfs_skips_duplicates(db, tmp_path):
    sub = tmp_path / "sub"
    sub.mkdir()
    copy_sample("library-rules.pdf", sub)

    call_command("add_pdfs", str(tmp_path), str(sub), str(sub / "library-rules.pdf"))

    assert Document.objects.count() == 1
