from django.db import migrations, models
from django.db.models import Q


class Migration(migrations.Migration):
    dependencies = [("core", "0202_sessionitem_async_message")]
    operations = [
        migrations.AddField(model_name="sessionitem", name="async_message_reply_to", field=models.TextField(blank=True, null=True)),
        migrations.AddIndex(model_name="sessionitem", index=models.Index(fields=["session", "line_num"], name="idx_item_async_reply", condition=Q(async_message_reply_to__isnull=False))),
    ]
