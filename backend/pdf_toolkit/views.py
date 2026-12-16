from functools import wraps

from django.conf import settings
from django.http import FileResponse, Http404, JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.utils.text import slugify
from django.views.decorators.http import require_GET

from .models import Document
from .search import search_pages

LIST_LIMIT = 50


def thumbnail_version(document):
    if not document.indexed_at:
        return None
    return str(int(document.indexed_at.timestamp() * 1_000_000))


def login_required_if_set(view):
    """Apps that only show documents to logged-in users set PDF_TOOLKIT_LOGIN_REQUIRED."""

    @wraps(view)
    def wrapper(request, *args, **kwargs):
        if getattr(settings, "PDF_TOOLKIT_LOGIN_REQUIRED", False):
            if not request.user.is_authenticated:
                return JsonResponse({"error": "Log in to see documents."}, status=401)
        return view(request, *args, **kwargs)

    return wrapper


def thumbnail_url(document):
    if not document.thumbnail:
        return None
    url = reverse("pdf_toolkit:document-thumbnail", args=[document.pk])
    version = thumbnail_version(document)
    if version:
        # A new version number in the URL makes browsers fetch a replaced image.
        return f"{url}?v={version}"
    return url


def document_json(document):
    return {
        "id": document.pk,
        "title": document.title,
        "uploadedAt": document.uploaded_at.isoformat(),
        "pageCount": document.page_count,
        "fileUrl": reverse("pdf_toolkit:document-file", args=[document.pk]),
        "thumbnailUrl": thumbnail_url(document),
    }


@require_GET
@login_required_if_set
def document_list(request):
    documents = Document.objects.all()[:LIST_LIMIT]
    return JsonResponse({"results": [document_json(d) for d in documents]})


@require_GET
@login_required_if_set
def document_detail(request, pk):
    document = get_object_or_404(Document, pk=pk)
    return JsonResponse(document_json(document))


@require_GET
@login_required_if_set
def document_file(request, pk):
    document = get_object_or_404(Document, pk=pk)
    try:
        f = document.file.open("rb")
    except FileNotFoundError:
        raise Http404("The file for this document is missing.") from None
    filename = f"{slugify(document.title) or 'document'}.pdf"
    return FileResponse(f, content_type="application/pdf", filename=filename)


@require_GET
@login_required_if_set
def document_thumbnail(request, pk):
    document = get_object_or_404(Document, pk=pk)
    if not document.thumbnail:
        raise Http404("This document has no thumbnail.")
    try:
        f = document.thumbnail.open("rb")
    except FileNotFoundError:
        raise Http404("The thumbnail for this document is missing.") from None
    response = FileResponse(f, content_type="image/jpeg")
    if getattr(settings, "PDF_TOOLKIT_LOGIN_REQUIRED", False):
        # Images behind a login must not be kept by browser or shared caches.
        response["Cache-Control"] = "private, no-store"
    else:
        version = thumbnail_version(document)
        if version is not None and request.GET.get("v") == version:
            response["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            response["Cache-Control"] = "public, max-age=0, must-revalidate"
    return response


@require_GET
@login_required_if_set
def search(request):
    query = request.GET.get("q", "")
    hits = search_pages(query)
    return JsonResponse(
        {
            "query": query,
            "results": [
                {"document": document_json(hit.document), "page": hit.page, "snippet": hit.snippet}
                for hit in hits
            ],
        }
    )
