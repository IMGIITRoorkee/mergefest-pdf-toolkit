import pytest
from django.urls import reverse


@pytest.fixture
def pdf(add_sample):
    """The URL of a PDF, and its bytes."""
    document = add_sample("library-rules.pdf")
    with document.file.open("rb") as f:
        data = f.read()
    return reverse("pdf_toolkit:document-file", args=[document.pk]), data


def body(response):
    return b"".join(response.streaming_content)


def test_normal_request(client, pdf):
    url, data = pdf
    response = client.get(url)
    assert response.status_code == 200
    assert response["Accept-Ranges"] == "bytes"
    assert body(response) == data


@pytest.mark.parametrize(
    ("header", "part"),
    [
        ("bytes=0-99", slice(0, 100)),
        ("bytes=500-599", slice(500, 600)),
        ("bytes=500-", slice(500, None)),
        ("bytes=-100", slice(-100, None)),
    ],
)
def test_range(client, pdf, header, part):
    url, data = pdf
    start, stop, _ = part.indices(len(data))
    response = client.get(url, HTTP_RANGE=header)
    assert response.status_code == 206
    assert response["Content-Range"] == f"bytes {start}-{stop - 1}/{len(data)}"
    assert response["Content-Length"] == str(stop - start)
    assert body(response) == data[part]


def test_range_outside_the_file(client, pdf):
    url, data = pdf
    response = client.get(url, HTTP_RANGE="bytes=99999999-")
    assert response.status_code == 416
    assert response["Content-Range"] == f"bytes */{len(data)}"


@pytest.mark.parametrize("header", ["bytes=10-5", "bytes=abc", "bytes=0-9,20-29"])
def test_bad_range_is_ignored(client, pdf, header):
    url, data = pdf
    response = client.get(url, HTTP_RANGE=header)
    assert response.status_code == 200
    assert body(response) == data


def test_if_range_sends_the_whole_file(client, pdf):
    url, data = pdf
    response = client.get(url, HTTP_RANGE="bytes=0-99", HTTP_IF_RANGE='"old"')
    assert response.status_code == 200
    assert body(response) == data
