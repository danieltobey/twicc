from django.db import migrations, models
from django.db.models import OuterRef, Subquery


def backfill(apps, schema_editor):
    Session = apps.get_model('core', 'Session')
    SessionItem = apps.get_model('core', 'SessionItem')
    latest = SessionItem.objects.filter(
        session_id=OuterRef('pk'), kind__in=['user_message', 'assistant_message'],
        timestamp__isnull=False,
    ).order_by('-line_num').values('timestamp')[:1]
    Session.objects.using(schema_editor.connection.alias).update(latest_message_at=Subquery(latest))


class Migration(migrations.Migration):
    dependencies = [('core', '0197_session_latest_message')]

    operations = [
        migrations.AddField(
            model_name='session', name='latest_message_at',
            field=models.DateTimeField(blank=True, null=True, db_index=True),
        ),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
