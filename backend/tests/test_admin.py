from django.contrib.admin.sites import site

from pdf_toolkit.admin import ExtractionFailedFilter, NoTextFilter
from pdf_toolkit.models import Document


def filtered(filter_class, value):
    model_admin = site._registry[Document]
    # The admin passes query-string values as lists.
    params = {filter_class.parameter_name: [value]} if value else {}
    f = filter_class(None, params, Document, model_admin)
    return set(f.queryset(None, Document.objects.all()))


def test_extraction_failed_filter(add_sample):
    good = add_sample("library-rules.pdf")
    scan = add_sample("sports-winter-timings-scan.pdf")
    broken = add_sample("internship-registration-2027.pdf")
    broken.index_error = "Not a valid PDF"
    broken.save()

    assert filtered(ExtractionFailedFilter, "yes") == {broken}
    assert filtered(ExtractionFailedFilter, None) == {good, scan, broken}


def test_no_text_filter(add_sample):
    good = add_sample("library-rules.pdf")
    scan = add_sample("sports-winter-timings-scan.pdf")
    broken = add_sample("internship-registration-2027.pdf")
    broken.pages.all().delete()
    broken.index_error = "Not a valid PDF"
    broken.save()

    assert filtered(NoTextFilter, "no") == {scan}
    assert filtered(NoTextFilter, None) == {good, scan, broken}
