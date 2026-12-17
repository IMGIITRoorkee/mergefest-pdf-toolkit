import sys

from django.core.management import call_command

from pdf_toolkit.models import Document

from .conftest import SAMPLES

ONE_MB = 1024 * 1024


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


def test_add_pdfs_skips_other_files(db, capsys):
    call_command("add_pdfs", str(SAMPLES / "index.json"))

    captured = capsys.readouterr()
    assert "index.json: skipped, not a PDF file or folder." in captured.err
    assert "Skipped 1 file." in captured.out
    assert Document.objects.count() == 0


def test_add_pdfs_skips_bad_files_and_adds_the_rest(db, settings, tmp_path, capsys):
    settings.PDF_TOOLKIT_MAX_UPLOAD_MB = 1
    real_pdf = (SAMPLES / "library-rules.pdf").read_bytes()
    too_big = tmp_path / "too-big.pdf"
    too_big.write_bytes(real_pdf + b"\x00" * (2 * ONE_MB))
    photo = tmp_path / "photo.pdf"
    photo.write_bytes(b"\x00\x00\x00\x18ftypheic" + b"\x00" * 100)

    call_command("add_pdfs", str(too_big), str(photo), str(SAMPLES / "library-rules.pdf"))

    captured = capsys.readouterr()
    assert "too-big.pdf: skipped" in captured.err
    assert "the limit is 1 MB" in captured.err
    assert "photo.pdf: skipped" in captured.err
    assert "isn't a PDF" in captured.err
    assert "library-rules.pdf: added (1 page)" in captured.out
    assert "Skipped 2 files." in captured.out
    assert Document.objects.count() == 1


def test_reindex(add_sample, capsys):
    document = add_sample("library-rules.pdf")
    document.pages.all().delete()

    call_command("reindex")

    assert "Re-indexed 1 document(s), 0 failed." in capsys.readouterr().out
    assert document.pages.count() == 1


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
