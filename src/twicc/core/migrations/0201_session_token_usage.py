from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0200_sessionitem_model_output_counts")]

    operations = [
        migrations.AddField(model_name="session", name="token_total", field=models.PositiveBigIntegerField(blank=True, null=True)),
        migrations.AddField(model_name="session", name="token_total_complete", field=models.BooleanField(default=False)),
        migrations.AddField(model_name="session", name="reasoning_token_total", field=models.PositiveBigIntegerField(blank=True, null=True)),
        migrations.AddField(model_name="session", name="output_token_rate", field=models.FloatField(blank=True, null=True)),
        migrations.AddField(model_name="session", name="output_token_rate_at", field=models.DateTimeField(blank=True, null=True)),
    ]
