"""What can go wrong when asking a model for vectors. Messages never hold the key, the text sent
or the answer received: they end up in logs."""

from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class LimitInfo:
    """What the provider said about a limit it applied (a 429 answer). Every field is as reported:
    nothing here is guessed."""

    window: Literal["day", "minute", "other"]
    limit: int | None  # the size of the limit, when the provider said it
    retry_after: float | None  # seconds until the provider says we may try again


class ProviderBusy(Exception):
    """Worth trying again: the service is limiting us, overloaded, or the connection dropped.
    Except when `daily_limit` is set: a day's allowance is used up and trying again cannot help."""

    def __init__(
        self, reason: str, retry_after: float | None = None, limit: LimitInfo | None = None
    ) -> None:
        super().__init__(reason)
        self.retry_after = retry_after
        self.limit = limit

    @property
    def daily_limit(self) -> bool:
        return self.limit is not None and self.limit.window == "day"


class ProviderRejected(Exception):
    """Trying again will not help: a refused key, a refused request, or an answer we cannot use."""
