class Unreadable(Exception):
    """This book cannot be read, and trying again will not help. The message is shown to the
    person, so it is plain language and never names a library, a path or a code."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class Transient(Exception):
    """Something outside the book failed (storage, the database). Trying again may work."""
