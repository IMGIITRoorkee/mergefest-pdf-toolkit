# Changelog

## 0.1.0 (unreleased)

- Django app `pdf_toolkit`: stores PDFs, pulls out each page's text with pypdf, and has a JSON API to list documents, serve their files and search their text. Documents can be added in the Django admin or with `manage.py add_pdfs`.
- React components `PdfViewer` (page buttons, zoom, download; only draws pages near the screen) and `PdfThumbnail`.
- A demo app and five made-up notices to try them with.
- Search finds pages with all the words in any order, exact phrases first. On PostgreSQL it uses full-text search with ranking and indexes (title matches count for more); the migration needs the `pg_trgm` extension.
- Search finds phrases that run onto the next line, and words hyphenated across a line break (a search for "examination" finds "examina-" + "tion", and "make-up" still finds "make-" + "up"). The stored page text is unchanged, so existing documents don't need `manage.py reindex`.
