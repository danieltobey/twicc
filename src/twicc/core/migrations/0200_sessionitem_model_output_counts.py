from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0199_sessionitem_model_output")]

    operations = [
        # Both declarations have SQLite INTEGER affinity and the same
        # nonnegative check. Update Django's range without copying the table.
        migrations.SeparateDatabaseAndState(
            database_operations=[],
            state_operations=[
                migrations.AlterField(
                    model_name="sessionitem",
                    name="model_output",
                    field=models.PositiveBigIntegerField(default=0),
                ),
            ],
        ),
    ]
