"""The worker process: `python -m kb_api.ingestion.worker`. Takes books off the queue one at a
time. RQ starts a fresh child process for every job, so a crash in a file reader ends that one
job, not the worker."""

import logging

from rq import Queue, Worker

from kb_api.config import get_settings
from kb_api.ingestion.queueing import QUEUE, queue_connection
from kb_api.logging_setup import configure_logging
from kb_api.observability import configure_error_tracking


def main() -> None:
    settings = get_settings()
    configure_logging(settings.log_level)
    configure_error_tracking(settings)
    connection = queue_connection(settings.valkey_url.get_secret_value())
    logging.getLogger("kb_api.ingestion").info("worker started")
    Worker([Queue(QUEUE, connection=connection)], connection=connection).work(with_scheduler=True)


if __name__ == "__main__":
    main()
