"""HTTP range requests, so PDF.js can open a PDF before it has all downloaded."""

import re


class RangeNotSatisfiable(Exception):
    """The range is valid, but lies outside the file."""


def parse_range(header, size):
    """Return (start, end), both included, or None to send the whole file."""
    match = re.fullmatch(r"bytes=([0-9]{0,18})-([0-9]{0,18})", header or "")
    if match is None or match.groups() == ("", ""):
        return None  # no range, a malformed one, or several

    first, last = match.groups()
    if first == "":  # "bytes=-100" means the last 100 bytes
        start, end = max(size - int(last), 0), size - 1
    else:
        start = int(first)
        end = int(last) if last else size - 1
        if last and end < start:
            return None  # malformed, like "bytes=10-5"

    if start >= size:
        raise RangeNotSatisfiable
    return start, min(end, size - 1)


class FilePart:
    """Reads only `length` bytes of an open file, from `start`."""

    def __init__(self, file, start, length):
        self.file = file
        self.left = length
        file.seek(start)

    def read(self, size=-1):
        if size < 0 or size > self.left:
            size = self.left
        data = self.file.read(size)
        self.left -= len(data)
        return data

    def close(self):
        self.file.close()
