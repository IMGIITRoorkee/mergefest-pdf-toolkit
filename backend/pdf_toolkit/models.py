from django.core.validators import FileExtensionValidator
from django.db import models


class Document(models.Model):
    title = models.CharField(max_length=255)
    file = models.FileField(
        upload_to="pdf_toolkit/%Y/%m/",
        validators=[FileExtensionValidator(["pdf"])],
    )
    thumbnail = models.FileField(
        upload_to="pdf_toolkit/thumbnails/%Y/%m/",
        blank=True,
        editable=False,
    )
    uploaded_at = models.DateTimeField(auto_now_add=True)
    page_count = models.PositiveIntegerField(default=0)
    # When text extraction last ran, and why it failed if it did.
    indexed_at = models.DateTimeField(null=True, blank=True)
    index_error = models.TextField(blank=True)

    class Meta:
        ordering = ["-uploaded_at", "-id"]

    def __str__(self):
        return self.title

    @property
    def has_text(self):
        return self.pages.exclude(text="").exists()


class Page(models.Model):
    document = models.ForeignKey(Document, on_delete=models.CASCADE, related_name="pages")
    number = models.PositiveIntegerField()
    text = models.TextField(blank=True)

    class Meta:
        ordering = ["document", "number"]
        constraints = [
            models.UniqueConstraint(fields=["document", "number"], name="pdf_toolkit_unique_page"),
        ]

    def __str__(self):
        return f"{self.document}, page {self.number}"
