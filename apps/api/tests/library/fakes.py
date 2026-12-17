from kb_api.ingestion.errors import Unreadable
from tests.pdfs import make_pdf


class FakeConverter:
    """Stands in for LibreOffice: makes a PDF of the text (or two made-up pages for office files)."""

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.problem: Unreadable | None = None
        self.crash: Exception | None = None

    async def to_pdf(self, data: bytes, extension: str) -> bytes:
        self.calls.append(extension)
        if self.crash:
            raise self.crash
        if self.problem:
            raise self.problem
        if extension in {"txt", "md"}:
            return make_pdf([data.decode("utf-8", errors="replace")[:2000] or " "])
        return make_pdf(
            [f"First page of a {extension} file.", f"Second page of a {extension} file."]
        )
