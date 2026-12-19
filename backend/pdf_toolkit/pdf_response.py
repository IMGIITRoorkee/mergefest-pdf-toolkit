"""Conditional GET for PDFs, including clients resuming a partial download."""

import hashlib
import re

from django.conf import settings
from django.http import FileResponse, HttpResponse
from django.utils.cache import get_conditional_response
from django.utils.http import http_date, quote_etag
from django.utils.text import slugify


def _validators(document):
    pdf = document.file
    try:
        modified = pdf.storage.get_modified_time(pdf.name)
    except NotImplementedError:
        # Storage backends aren't required to expose modification times.
        if not pdf.storage.exists(pdf.name):
            raise FileNotFoundError(pdf.name) from None
        modified = document.indexed_at or document.uploaded_at

    # During indexing the checksum can still belong to the previous file.
    # Include the storage key and full timestamp even when a checksum exists.
    identity = f"{pdf.name}\n{modified.timestamp()}\n{document.file_sha256}"
    return quote_etag(hashlib.sha256(identity.encode()).hexdigest()), int(modified.timestamp())


def _chunks(file, length):
    while length:
        chunk = file.read(min(length, FileResponse.block_size))
        if not chunk:
            break
        yield chunk
        length -= len(chunk)


def _file_response(document, byte_range):
    file = document.file.open("rb")
    filename = f"{slugify(document.title) or 'document'}.pdf"
    response = FileResponse(file, content_type="application/pdf", filename=filename)
    if not file.seekable() or "Content-Length" not in response:
        return response

    response["Accept-Ranges"] = "bytes"
    # Ignore unsupported units, multi-range requests and malformed values.
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", byte_range)
    if not match or not any(match.groups()):
        return response

    size = int(response["Content-Length"])
    first, last = match.groups()
    start = int(first) if first else max(0, size - int(last))
    end = min(int(last), size - 1) if first and last else size - 1
    if start > end:
        response.close()
        return HttpResponse(status=416, headers={"Content-Range": f"bytes */{size}"})

    file.seek(start)
    # FileResponse retains its close callback but must not pass an unbounded
    # file to the WSGI server's file wrapper.
    response.streaming_content = _chunks(file, end - start + 1)
    response.status_code = 206
    response["Content-Length"] = str(end - start + 1)
    response["Content-Range"] = f"bytes {start}-{end}/{size}"
    return response


def pdf_response(request, document):
    etag, modified = _validators(document)
    last_modified = http_date(modified)
    response = get_conditional_response(request, etag=etag, last_modified=modified)
    if response is None:
        # If-Range requires an exact strong ETag or date. A stale or weak
        # validator means restart with the entire current representation.
        byte_range = request.headers.get("Range", "")
        if request.headers.get("If-Range") not in (None, etag, last_modified):
            byte_range = ""
        response = _file_response(document, byte_range)

    scope = "private" if getattr(settings, "PDF_TOOLKIT_LOGIN_REQUIRED", False) else "public"
    response["Cache-Control"] = f"{scope}, max-age=0, must-revalidate"
    response["ETag"] = etag
    response["Last-Modified"] = last_modified
    return response
