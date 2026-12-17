"""What can go wrong when asking a model for vectors. Messages never hold the key, the text sent
or the answer received: they end up in logs."""


class ProviderBusy(Exception):
    """Worth trying again: the service is limiting us, overloaded, or the connection dropped."""

    def __init__(self, reason: str, retry_after: float | None = None) -> None:
        super().__init__(reason)
        self.retry_after = retry_after


class ProviderRejected(Exception):
    """Trying again will not help: a refused key, a refused request, or an answer we cannot use."""
