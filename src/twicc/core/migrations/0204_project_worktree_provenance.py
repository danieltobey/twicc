from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('core', '0203_sessionitem_async_reply')]

    operations = [
        migrations.CreateModel(name='RemovedWorktreeRoot', fields=[
            ('path', models.TextField(primary_key=True, serialize=False)),
            ('removed_at', models.DateTimeField()),
        ]),
        migrations.AddField(model_name='project', name='worktree_created_at', field=models.DateTimeField(blank=True, null=True)),
        migrations.AddField(model_name='project', name='worktree_created_by', field=models.CharField(blank=True, max_length=16, null=True)),
        migrations.AddField(model_name='project', name='worktree_creator_session_id', field=models.CharField(blank=True, max_length=255, null=True)),
        migrations.AddField(model_name='project', name='worktree_removed_at', field=models.DateTimeField(blank=True, null=True)),
    ]
