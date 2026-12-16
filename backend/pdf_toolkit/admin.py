from django import forms
from django.contrib import admin, messages
from django.db.models import Exists, OuterRef

from .extraction import index_document
from .models import Document, Page
from .validators import validate_pdf_upload


class ExtractionFailedFilter(admin.SimpleListFilter):
    title = "Text extraction"
    parameter_name = "extraction_failed"

    def lookups(self, request, model_admin):
        return [("yes", "Failed")]

    def queryset(self, request, queryset):
        if self.value() == "yes":
            return queryset.exclude(index_error="")
        return queryset


class NoTextFilter(admin.SimpleListFilter):
    title = "Extracted text"
    parameter_name = "text_found"

    def lookups(self, request, model_admin):
        return [("no", "No text found")]

    def queryset(self, request, queryset):
        if self.value() == "no":
            # Documents that couldn't be read have their own filter.
            pages_with_text = Page.objects.filter(document=OuterRef("pk")).exclude(text="")
            return queryset.filter(index_error="").exclude(Exists(pages_with_text))
        return queryset


class PageInline(admin.TabularInline):
    model = Page
    fields = ["number", "text"]
    readonly_fields = ["number", "text"]
    extra = 0
    can_delete = False

    def has_add_permission(self, request, obj=None):
        return False


class DocumentAdminForm(forms.ModelForm):
    class Meta:
        model = Document
        fields = ["title", "file"]

    def clean_file(self):
        file = self.cleaned_data["file"]
        # Only check a newly uploaded file, so a document that's already over
        # the limit can still have its title edited.
        if "file" in self.changed_data:
            validate_pdf_upload(file)
        return file


@admin.register(Document)
class DocumentAdmin(admin.ModelAdmin):
    form = DocumentAdminForm
    list_display = ["title", "page_count", "uploaded_at", "has_text"]
    list_filter = [ExtractionFailedFilter, NoTextFilter]
    search_fields = ["title"]
    readonly_fields = ["page_count", "uploaded_at", "indexed_at", "index_error"]
    inlines = [PageInline]
    actions = ["reindex"]

    @admin.display(boolean=True, description="Text found")
    def has_text(self, obj):
        return obj.has_text

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        if "file" in form.changed_data:
            if not index_document(obj):
                self.message_user(
                    request,
                    f"Saved, but the text couldn't be read: {obj.index_error}",
                    messages.WARNING,
                )

    @admin.action(description="Extract the text again")
    def reindex(self, request, queryset):
        failed = [doc.title for doc in queryset if not index_document(doc)]
        if failed:
            self.message_user(request, f"Failed: {', '.join(failed)}", messages.WARNING)
        else:
            self.message_user(request, f"Extracted text from {queryset.count()} document(s).")
