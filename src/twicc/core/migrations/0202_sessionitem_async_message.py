from django.db import migrations, models
from django.db.models import Q


class Migration(migrations.Migration):
    dependencies = [("core", "0201_session_token_usage")]
    operations = [
        migrations.AddField(model_name="sessionitem", name="async_message_id", field=models.TextField(blank=True, null=True)),
        migrations.AddField(model_name="sessionitem", name="async_message_source", field=models.CharField(blank=True, max_length=8, null=True)),
        migrations.AddIndex(model_name="sessionitem", index=models.Index(fields=["session", "line_num"], name="idx_item_async_message", condition=Q(async_message_id__isnull=False))),
    ]
