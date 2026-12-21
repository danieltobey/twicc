from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [('core', '0204_project_worktree_provenance')]

    operations = [
        migrations.CreateModel(
            name='CodexAsyncMessageResolution',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('call_id', models.TextField()),
                ('resolved_at', models.DateTimeField(auto_now_add=True)),
                ('session', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE,
                                              related_name='codex_async_resolutions', to='core.session')),
            ],
            options={'constraints': [models.UniqueConstraint(fields=('session', 'call_id'),
                                                               name='unique_codex_async_resolution')]},
        ),
    ]
