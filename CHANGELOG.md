# Changelog

## 0.1.0 (unreleased)

- Django app `pdf_toolkit`: stores PDFs, pulls out each page's text with pypdf, and has a JSON API to list documents, serve their files and search their text. Documents can be added in the Django admin or with `manage.py add_pdfs`.
- React components `PdfViewer` (page buttons, zoom, download; only draws pages near the screen) and `PdfThumbnail`.
- A demo app and five made-up notices to try them with.
- Search finds phrases that run onto the next line, and words hyphenated across a line break (a search for "examination" finds "examina-" + "tion", and "make-up" still finds "make-" + "up"). The stored page text is unchanged, so existing documents don't need `manage.py reindex`.
- Deleting a document, in the admin or with `queryset.delete()`, deletes its PDF from storage, and replacing the file deletes the old one, once the transaction commits and only if no other document uses that file. New command `manage.py unused_pdfs` lists files under `pdf_toolkit/` that no document uses and deletes them with `--delete`; run it once to clean up files left behind before this change.
