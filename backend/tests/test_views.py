from datetime import datetime, timezone
from urllib.parse import quote

import pytest
from django.core.exceptions import ImproperlyConfigured
from django.urls import reverse

from pdf_toolkit.checks import check_search_page_size
from pdf_toolkit.models import Document, Page
from pdf_toolkit.search import MAX_QUERY_WORDS


@pytest.fixture
def fee(add_sample):
    return add_sample("hostel-fee-spring-2027.pdf", title="Hostel fee")


def test_document_list(client, fee, add_sample):
    library = add_sample("library-rules.pdf", title="Library rules")

    response = client.get(reverse("pdf_toolkit:document-list"))

    assert response.status_code == 200
    results = response.json()["results"]
    assert [r["id"] for r in results] == [library.pk, fee.pk]
    assert results[1] == {
        "id": fee.pk,
        "title": "Hostel fee",
        "uploadedAt": fee.uploaded_at.isoformat(),
        "pageCount": 1,
        "fileUrl": f"/api/pdf/documents/{fee.pk}/file/",
        "thumbnailUrl": (
            f"/api/pdf/documents/{fee.pk}/thumbnail/"
            f"?v={int(fee.indexed_at.timestamp() * 1_000_000)}"
        ),
        "signature": None,
    }


def test_document_detail(client, fee):
    response = client.get(reverse("pdf_toolkit:document-detail", args=[fee.pk]))

    assert response.status_code == 200
    assert response.json()["title"] == "Hostel fee"


def test_document_detail_404(client, db):
    response = client.get(reverse("pdf_toolkit:document-detail", args=[999]))
    assert response.status_code == 404


def test_document_file(client, fee):
    response = client.get(reverse("pdf_toolkit:document-file", args=[fee.pk]))

    assert response.status_code == 200
    assert response["Content-Type"] == "application/pdf"
    assert response["Content-Disposition"] == 'inline; filename="hostel-fee.pdf"'
    assert b"".join(response.streaming_content).startswith(b"%PDF")


# Expected Content Disposition header
@pytest.mark.parametrize(
    ("title", "expected_disposition"),
    [
        (
            "Fee: Spring 2027 / Revised",
            'inline; filename="fee-spring-2027-revised.pdf"',
        ),
        (
            "छात्रवृत्ति सूचना 2025",
            f"inline; filename*=utf-8''{quote('छात्रवृत्ति-सूचना-2025.pdf')}",
        ),
        (
            "परीक्षा Schedule 2027",
            f"inline; filename*=utf-8''{quote('परीक्षा-Schedule-2027.pdf')}",
        ),
        (
            'परीक्षा: "अंतिम" / सूची?',
            f"inline; filename*=utf-8''{quote('परीक्षा-अंतिम-सूची.pdf')}",
        ),
        (
            "???///",
            'inline; filename="document.pdf"',
        ),
    ],
)
def test_document_file_unicode_and_special_titles(client, fee, title, expected_disposition):
    Document.objects.filter(pk=fee.pk).update(title=title)

    response = client.get(reverse("pdf_toolkit:document-file", args=[fee.pk]))

    assert response.status_code == 200
    assert response["Content-Disposition"] == expected_disposition


def test_document_file_truncates_very_long_title(client, fee):
    Document.objects.filter(pk=fee.pk).update(title="सूचना " * 40)

    response = client.get(reverse("pdf_toolkit:document-file", args=[fee.pk]))

    assert response.status_code == 200
    disposition = response["Content-Disposition"]
    assert disposition.startswith("inline; filename*=utf-8''")
    assert disposition.endswith(".pdf")
    assert len(disposition) < 1000


def test_document_file_missing_on_disk(client, fee):
    fee.file.storage.delete(fee.file.name)

    response = client.get(reverse("pdf_toolkit:document-file", args=[fee.pk]))

    assert response.status_code == 404


def test_document_thumbnail(client, fee):
    version = int(fee.indexed_at.timestamp() * 1_000_000)
    response = client.get(reverse("pdf_toolkit:document-thumbnail", args=[fee.pk]), {"v": version})

    assert response.status_code == 200
    assert response["Content-Type"] == "image/jpeg"
    assert response["Cache-Control"] == "public, max-age=31536000, immutable"
    assert b"".join(response.streaming_content).startswith(b"\xff\xd8")


def test_document_thumbnail_without_current_version_must_revalidate(client, fee):
    url = reverse("pdf_toolkit:document-thumbnail", args=[fee.pk])

    response = client.get(url)

    assert response.status_code == 200
    assert response["Cache-Control"] == "public, max-age=0, must-revalidate"


def test_document_thumbnail_with_stale_version_must_revalidate(client, fee):
    url = reverse("pdf_toolkit:document-thumbnail", args=[fee.pk])

    response = client.get(url, {"v": "old"})

    assert response.status_code == 200
    assert response["Cache-Control"] == "public, max-age=0, must-revalidate"


def test_document_without_thumbnail_has_null_url(client, db):
    document = Document.objects.create(title="Unrenderable PDF")

    response = client.get(reverse("pdf_toolkit:document-detail", args=[document.pk]))

    assert response.status_code == 200
    assert response.json()["thumbnailUrl"] is None


def test_document_thumbnail_missing_on_disk(client, fee):
    fee.thumbnail.storage.delete(fee.thumbnail.name)

    response = client.get(reverse("pdf_toolkit:document-thumbnail", args=[fee.pk]))

    assert response.status_code == 404


def test_authenticated_thumbnail_is_not_cached(client, fee, settings, django_user_model):
    settings.PDF_TOOLKIT_LOGIN_REQUIRED = True
    client.force_login(django_user_model.objects.create_user("student"))

    response = client.get(reverse("pdf_toolkit:document-thumbnail", args=[fee.pk]))

    assert response.status_code == 200
    assert response["Cache-Control"] == "private, no-store"


def test_search(client, fee):
    response = client.get(reverse("pdf_toolkit:search"), {"q": "late fine"})

    assert response.status_code == 200
    data = response.json()
    assert data["query"] == "late fine"
    [result] = data["results"]
    assert result["document"]["id"] == fee.pk
    assert result["page"] == 1
    assert "late fine" in result["snippet"].lower()


def test_search_without_query(client, db):
    response = client.get(reverse("pdf_toolkit:search"))
    assert response.json() == {
        "query": "",
        "count": 0,
        "next": None,
        "previous": None,
        "results": [],
        "replacedMatches": 0,
        "tableRows": [],
    }


def test_method_not_allowed(client, db):
    assert client.put(reverse("pdf_toolkit:document-list")).status_code == 405
    assert client.post(reverse("pdf_toolkit:search")).status_code == 405


@pytest.mark.parametrize(
    "name, args",
    [
        ("document-list", []),
        ("document-detail", [1]),
        ("document-file", [1]),
        ("document-tables", [1]),
        ("document-thumbnail", [1]),
        ("search", []),
    ],
)
def test_login_required_setting(client, db, settings, name, args):
    settings.PDF_TOOLKIT_LOGIN_REQUIRED = True

    response = client.get(reverse(f"pdf_toolkit:{name}", args=args))

    assert response.status_code == 401


def test_login_required_lets_users_in(client, settings, fee, django_user_model):
    settings.PDF_TOOLKIT_LOGIN_REQUIRED = True
    client.force_login(django_user_model.objects.create_user("student"))

    response = client.get(reverse("pdf_toolkit:document-list"))

    assert response.status_code == 200


@pytest.fixture
def five_documents(add_sample, settings):
    settings.PDF_TOOLKIT_PAGE_SIZE = 2
    return [add_sample("library-rules.pdf", title=f"Notice {n}") for n in range(1, 6)]


def get_page(client, page):
    return client.get(reverse("pdf_toolkit:document-list"), {"page": page})


def test_document_list_first_page(client, five_documents):
    data = client.get(reverse("pdf_toolkit:document-list")).json()

    assert data["count"] == 5
    assert data["previous"] is None
    assert data["next"] == "/api/pdf/documents/?page=2"
    assert [r["title"] for r in data["results"]] == ["Notice 5", "Notice 4"]


def test_document_list_middle_page(client, five_documents):
    data = get_page(client, 2).json()

    assert data["previous"] == "/api/pdf/documents/?page=1"
    assert data["next"] == "/api/pdf/documents/?page=3"
    assert [r["title"] for r in data["results"]] == ["Notice 3", "Notice 2"]


def test_document_list_last_page(client, five_documents):
    data = get_page(client, 3).json()

    assert data["previous"] == "/api/pdf/documents/?page=2"
    assert data["next"] is None
    assert [r["title"] for r in data["results"]] == ["Notice 1"]


@pytest.mark.parametrize("page", ["4", "0"])
def test_document_list_page_that_does_not_exist(client, five_documents, page):
    assert get_page(client, page).status_code == 404


def test_document_list_page_that_is_not_a_number(client, five_documents):
    assert get_page(client, "abc").status_code == 400


@pytest.fixture
def exam_notice(db):
    """A notice with 45 pages that match "exam", which search returns in order."""
    document = Document.objects.create(title="Notice", file="notice.pdf", page_count=45)
    Page.objects.bulk_create(
        Page(document=document, number=number, text="The exam is at nine.")
        for number in range(1, 46)
    )
    return document


def search_exam(client, **params):
    return client.get(reverse("pdf_toolkit:search"), {"q": "exam", **params})


def found_pages(data):
    return [result["page"] for result in data["results"]]


def test_search_first_page(client, exam_notice):
    data = search_exam(client).json()

    assert data["count"] == 45
    assert data["previous"] is None
    assert data["next"] == "/api/pdf/search/?q=exam&page=2"
    assert found_pages(data) == list(range(1, 21))


def test_search_middle_page(client, exam_notice):
    data = search_exam(client, page=2).json()

    assert data["count"] == 45
    assert data["previous"] == "/api/pdf/search/?q=exam&page=1"
    assert data["next"] == "/api/pdf/search/?q=exam&page=3"
    assert found_pages(data) == list(range(21, 41))


def test_search_last_page(client, exam_notice):
    data = search_exam(client, page=3).json()

    assert data["previous"] == "/api/pdf/search/?q=exam&page=2"
    assert data["next"] is None
    assert found_pages(data) == list(range(41, 46))


def test_search_page_size(client, exam_notice):
    data = search_exam(client, page=2, page_size=10).json()

    assert data["count"] == 45
    assert data["previous"] == "/api/pdf/search/?q=exam&page_size=10&page=1"
    assert data["next"] == "/api/pdf/search/?q=exam&page_size=10&page=3"
    assert found_pages(data) == list(range(11, 21))


def test_search_page_that_ends_with_the_last_result_has_no_next(client, exam_notice):
    data = search_exam(client, page=3, page_size=15).json()

    assert data["next"] is None
    assert found_pages(data) == list(range(31, 46))


def test_search_page_size_setting(client, settings, exam_notice):
    settings.PDF_TOOLKIT_SEARCH_PAGE_SIZE = 5

    assert found_pages(search_exam(client).json()) == [1, 2, 3, 4, 5]
    assert found_pages(search_exam(client, page_size=2).json()) == [1, 2]


@pytest.mark.parametrize("page_size", [0, -1, 101, "20", 2.5, None])
def test_search_bad_page_size_setting(client, settings, exam_notice, page_size):
    settings.PDF_TOOLKIT_SEARCH_PAGE_SIZE = page_size

    [error] = check_search_page_size(None)
    assert error.id == "pdf_toolkit.E002"
    assert "PDF_TOOLKIT_SEARCH_PAGE_SIZE must be a whole number from 1 to 100" in error.msg
    # A server that skips Django's checks still says which setting is wrong.
    with pytest.raises(ImproperlyConfigured, match="PDF_TOOLKIT_SEARCH_PAGE_SIZE"):
        search_exam(client)


@pytest.mark.parametrize("page_size", [1, 100])
def test_search_page_size_setting_limits_are_allowed(settings, page_size):
    settings.PDF_TOOLKIT_SEARCH_PAGE_SIZE = page_size

    assert check_search_page_size(None) == []


def test_search_links_keep_the_rest_of_the_search(client, exam_notice):
    # The space and "&" must be escaped, or the link would be a different search.
    Page.objects.update(text="Exam & viva")
    params = {"q": "exam & viva", "from": "2020-01-01", "to": "2099-12-31", "all": "1"}
    first = client.get(reverse("pdf_toolkit:search"), params).json()

    assert first["next"] == (
        "/api/pdf/search/?q=exam+%26+viva&from=2020-01-01&to=2099-12-31&all=1&page=2"
    )
    second = client.get(first["next"]).json()
    assert second["query"] == "exam & viva"
    assert found_pages(second) == list(range(21, 41))
    assert client.get(second["previous"]).json() == first


def test_search_count_follows_the_filters(client, exam_notice):
    assert search_exam(client, to="2020-01-01").json()["count"] == 0


@pytest.mark.parametrize("page", ["4", "0", "-1", "9" * 30])
def test_search_page_that_does_not_exist(client, exam_notice, page):
    response = search_exam(client, page=page)

    assert response.status_code == 404
    assert response.json() == {"error": "That page does not exist."}


@pytest.mark.parametrize("page", ["abc", "1.5", ""])
def test_search_page_that_is_not_a_number(client, exam_notice, page):
    response = search_exam(client, page=page)

    assert response.status_code == 400
    assert response.json() == {"error": "The page must be a whole number."}


@pytest.mark.parametrize("page_size", ["abc", "1.5", "0", "-1", "101"])
def test_search_bad_page_size(client, exam_notice, page_size):
    response = search_exam(client, page_size=page_size)

    assert response.status_code == 400
    assert response.json() == {"error": "'page_size' must be a whole number from 1 to 100."}


def test_search_largest_page_size(client, exam_notice):
    data = search_exam(client, page_size=100).json()

    assert data["next"] is None
    assert len(data["results"]) == 45


@pytest.mark.parametrize(
    ("uploaded_at", "found"),
    [
        (datetime(2026, 11, 30, 18, 29, tzinfo=timezone.utc), False),
        (datetime(2026, 11, 30, 18, 31, tzinfo=timezone.utc), True),
        (datetime(2026, 12, 31, 18, 29, tzinfo=timezone.utc), True),
        (datetime(2026, 12, 31, 18, 31, tzinfo=timezone.utc), False),
    ],
)
def test_search_date_range(client, fee, uploaded_at, found):
    Document.objects.filter(pk=fee.pk).update(uploaded_at=uploaded_at)
    params = {"q": "late fine", "from": "2026-12-01", "to": "2026-12-31"}

    response = client.get(reverse("pdf_toolkit:search"), params)

    assert response.status_code == 200
    assert bool(response.json()["results"]) is found


@pytest.mark.parametrize(
    ("params", "message"),
    [
        ({"from": "yesterday"}, "'from' must be a date like 2026-12-01."),
        ({"from": "20261201"}, "'from' must be a date like 2026-12-01."),
        ({"to": "2026-02-30"}, "'to' must be a date like 2026-12-01."),
        ({"from": "2026-12-02", "to": "2026-12-01"}, "'from' must not be later than 'to'."),
    ],
)
def test_search_bad_dates(client, db, params, message):
    response = client.get(reverse("pdf_toolkit:search"), {"q": "exam", **params})

    assert response.status_code == 400
    assert response.json() == {"error": message}


@pytest.mark.parametrize("header", ["ETag", "Last-Modified"])
@pytest.mark.parametrize("indexed", [False, True])
def test_pdf_revalidates_without_opening_the_file(client, fee, monkeypatch, header, indexed):
    if not indexed:
        Document.objects.filter(pk=fee.pk).update(file_sha256="", indexed_at=None)
    url = reverse("pdf_toolkit:document-file", args=[fee.pk])
    first = client.get(url)
    first.close()
    assert first.status_code == 200
    assert first["Cache-Control"] == "public, max-age=0, must-revalidate"
    assert first["ETag"].startswith('"')
    assert first["Last-Modified"].endswith(" GMT")

    def unexpected_read(*args, **kwargs):
        pytest.fail("A conditional hit must not open the PDF")

    monkeypatch.setattr(fee.file.storage.__class__, "open", unexpected_read)
    key = "HTTP_IF_NONE_MATCH" if header == "ETag" else "HTTP_IF_MODIFIED_SINCE"
    second = client.get(url, **{key: first[header]})
    assert second.status_code == 304
    assert second.content == b""
    for name in ("ETag", "Last-Modified", "Cache-Control"):
        assert second[name] == first[name]


def test_pdf_storage_without_path_or_modified_time(client, fee, monkeypatch):
    from io import BytesIO

    from django.core.files.storage import Storage

    class RemoteStorage(Storage):
        def exists(self, name):
            return True

        def _open(self, name, mode="rb"):
            return BytesIO(b"%PDF-remote")

    storage = RemoteStorage()
    monkeypatch.setattr(fee.file.field, "storage", storage)
    Document.objects.filter(pk=fee.pk).update(file_sha256="", indexed_at=None)
    url = reverse("pdf_toolkit:document-file", args=[fee.pk])
    first = client.get(url)
    assert b"".join(first.streaming_content) == b"%PDF-remote"
    assert client.get(url, HTTP_IF_NONE_MATCH=first["ETag"]).status_code == 304
    monkeypatch.setattr(storage, "exists", lambda name: False)
    assert client.get(url, HTTP_IF_NONE_MATCH=first["ETag"]).status_code == 404


def test_pdf_replacement_before_reindex_beats_old_etag(client, fee, monkeypatch):
    from django.core.files.base import ContentFile

    url = reverse("pdf_toolkit:document-file", args=[fee.pk])
    # Even if both uploads have the same mtime, If-None-Match takes priority.
    modified = fee.file.storage.get_modified_time(fee.file.name)
    monkeypatch.setattr(
        fee.file.storage.__class__, "get_modified_time", lambda self, name: modified
    )
    first = client.get(url)
    first.close()
    fee.file.save("replacement.pdf", ContentFile(b"%PDF-replaced"))
    second = client.get(
        url, HTTP_IF_NONE_MATCH=first["ETag"], HTTP_IF_MODIFIED_SINCE=first["Last-Modified"]
    )
    assert second.status_code == 200
    assert second["ETag"] != first["ETag"]
    assert b"".join(second.streaming_content) == b"%PDF-replaced"


def test_pdf_login_precedes_validation(settings, client, admin_client, fee):
    settings.PDF_TOOLKIT_LOGIN_REQUIRED = True
    url = reverse("pdf_toolkit:document-file", args=[fee.pk])
    first = admin_client.get(url)
    first.close()
    headers = {"HTTP_IF_NONE_MATCH": first["ETag"]}
    assert client.get(url, **headers).status_code == 401
    unchanged = admin_client.get(url, **headers)
    assert unchanged.status_code == 304
    for response in (first, unchanged):
        assert response["Cache-Control"] == "private, max-age=0, must-revalidate"


def test_search_with_too_many_words_is_a_bad_request(client, db):
    words = " ".join(f"word{number}" for number in range(MAX_QUERY_WORDS + 1))

    response = client.get(reverse("pdf_toolkit:search"), {"q": words})

    assert response.status_code == 400
    assert str(MAX_QUERY_WORDS) in response.json()["error"]
