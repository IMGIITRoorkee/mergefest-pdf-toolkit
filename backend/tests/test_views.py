import pytest
from django.urls import reverse

from pdf_toolkit.models import Document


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
    assert response.json() == {"query": "", "results": []}


def test_post_not_allowed(client, db):
    response = client.post(reverse("pdf_toolkit:document-list"))
    assert response.status_code == 405


@pytest.mark.parametrize(
    "name, args",
    [
        ("document-list", []),
        ("document-detail", [1]),
        ("document-file", [1]),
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
