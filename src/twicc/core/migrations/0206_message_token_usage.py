from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('core', '0205_codex_async_message_resolution')]

    operations = [
        migrations.AddField(model_name='session', name='token_window', field=models.JSONField(blank=True, null=True)),
        migrations.AddField(model_name='sessionitem', name='token_usage', field=models.JSONField(blank=True, null=True)),
    ]
