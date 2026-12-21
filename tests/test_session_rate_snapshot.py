"""Session snapshots carry the source identity used to order rate samples."""

import pytest

from twicc.core.models import Project, Session
from twicc.core.prepared_models import prepared_get
from twicc.core.serializers import serialize_session


@pytest.mark.django_db
def test_rate_source_fields_are_loaded_and_serialized(django_assert_num_queries):
    project = Project.objects.create(id='rate-source-project')
    Session.objects.create(id='rate-source', project=project, provider='codex',
                           storage_incarnation='source-1', history_epoch=4)
    session = prepared_get(Session, 'rate-source')
    assert not {'storage_incarnation', 'history_epoch'} & session.get_deferred_fields()
    with django_assert_num_queries(0):
        snapshot = serialize_session(session)
    assert (snapshot['storage_incarnation'], snapshot['history_epoch']) == ('source-1', 4)
