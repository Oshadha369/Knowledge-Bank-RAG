"""Text of a PDF, page by page, with PDFium (pypdfium2)."""

import pypdfium2 as pdfium
from pypdfium2 import PdfiumError

from kb_api.ingestion.chunking import clean
from kb_api.ingestion.errors import Unreadable

DAMAGED = (
    "We couldn't open this file. It may be damaged or protected with a password. "
    "Your original file is kept."
)
SCAN = (
    "This looks like a scanned book, which we can't read yet. "
    "Your original file is kept, but it can't be searched or asked about."
)
NO_TEXT = "We couldn't find any text in this book. Your original file is kept."
TOO_MANY_PAGES = "This book has more pages than we can read ({limit}). Your original file is kept."
TOO_MUCH_TEXT = "This book has more text than we can read. Your original file is kept."


def extract_pages(data: bytes, *, max_pages: int, max_chars: int) -> list[str]:
    """The text of each page, in order. Raises Unreadable for a file that cannot be opened."""
    try:
        document = pdfium.PdfDocument(data)
    except (PdfiumError, ValueError, RuntimeError):
        raise Unreadable(DAMAGED) from None
    try:
        count = len(document)
        if count == 0:
            raise Unreadable(DAMAGED)
        if count > max_pages:
            raise Unreadable(TOO_MANY_PAGES.format(limit=max_pages))
        pages: list[str] = []
        total = 0
        for index in range(count):
            page = document[index]
            try:
                text_page = page.get_textpage()
                try:
                    text = text_page.get_text_bounded()
                finally:
                    text_page.close()
            finally:
                page.close()
            total += len(text)
            if total > max_chars:
                raise Unreadable(TOO_MUCH_TEXT)
            pages.append(text)
        return pages
    except PdfiumError:
        raise Unreadable(DAMAGED) from None
    finally:
        document.close()


def has_no_readable_text(pages: list[str]) -> bool:
    """True when nearly every page is empty: a scan, or a file with no text at all."""
    empty = sum(1 for page in pages if len(clean(page)) < 10)
    return empty * 10 >= len(pages) * 9
