from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("pdf_toolkit", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="document",
            name="thumbnail",
            field=models.FileField(
                blank=True,
                editable=False,
                upload_to="pdf_toolkit/thumbnails/%Y/%m/",
            ),
        ),
    ]
