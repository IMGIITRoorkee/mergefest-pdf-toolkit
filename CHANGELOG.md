# Changelog

## 0.1.0 (unreleased)

- Django app `pdf_toolkit`: stores PDFs, pulls out each page's text with pypdf, and has a JSON API to list documents, serve their files and search their text. Documents can be added in the Django admin or with `manage.py add_pdfs`.
- React components `PdfViewer` (page buttons, zoom, download; only draws pages near the screen) and `PdfThumbnail`.
- A demo app and five made-up notices to try them with.
- Search finds phrases that run onto the next line, and words hyphenated across a line break (a search for "examination" finds "examina-" + "tion", and "make-up" still finds "make-" + "up"). The stored page text is unchanged, so existing documents don't need `manage.py reindex`.
- Each page's text is extracted on its own: a page that can't be read no longer loses the text of the whole document, and goes to OCR instead. Scans with a stamp, a page number or a header typed on top now go through OCR too. Each page records whether its text came from the PDF or from OCR, or why it's missing, and the admin shows it and can list documents where only some pages have no text. `reindex` on a machine without OCR keeps the text OCR found earlier if the file is unchanged. A replaced file that can't be opened no longer keeps the old file's text in search. Run `manage.py migrate`, then `manage.py reindex` with OCR set up to correct pages read with OCR before this change, which the migration marks as from the PDF.
- Search takes optional `from` and `to` dates (Indian time, both included) to filter by upload date, and the demo has fields for them.
- Tables drawn with lines are stored as rows with their headings, with the optional `tables` extra. Search also returns matching rows, limited by the same dates, `documents/<id>/tables/` lists a document's tables, and the demo shows them as cards that fit a phone. Tables it isn't sure about are marked uncertain and never shown as data. Run `manage.py migrate`, then `manage.py reindex` for existing documents.
