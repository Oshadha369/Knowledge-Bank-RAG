from valkey import Valkey

from kb_api.config import Settings
from kb_api.modelusage.recorder import UsageRecorder


def make_usage_recorder(settings: Settings) -> UsageRecorder:
    """Short limits on purpose: recording must never hold a request up."""
    client = Valkey.from_url(
        settings.valkey_url.get_secret_value(), socket_connect_timeout=1, socket_timeout=1
    )
    return UsageRecorder(client)
