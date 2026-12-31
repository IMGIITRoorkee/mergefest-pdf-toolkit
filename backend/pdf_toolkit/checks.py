import importlib.util

from django.conf import settings
from django.core.checks import Error, register
from django.core.exceptions import ImproperlyConfigured


@register()
def check_celery_dependency(app_configs, **kwargs):
    if (
        getattr(settings, "PDF_TOOLKIT_USE_CELERY", False)
        and importlib.util.find_spec("celery") is None
    ):
        return [
            Error(
                "PDF_TOOLKIT_USE_CELERY is True, but celery is not installed.",
                hint=(
                    "Install the optional Celery dependency: "
                    'pip install "django-pdf-toolkit[celery] @ '
                    "git+https://github.com/IMGIITRoorkee/mergefest-pdf-toolkit"
                    '#subdirectory=backend"'
                ),
                id="pdf_toolkit.E001",
            )
        ]
    return []


@register()
def check_search_page_size(app_configs, **kwargs):
    from .views import default_search_page_size

    try:
        default_search_page_size()
    except ImproperlyConfigured as error:
        return [Error(str(error), id="pdf_toolkit.E002")]
    return []
