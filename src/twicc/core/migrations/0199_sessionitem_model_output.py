from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0198_session_latest_message_at")]

    operations = [
        migrations.AddField(
            model_name="sessionitem",
            name="model_output",
            field=models.PositiveSmallIntegerField(default=0),
        ),
    ]
