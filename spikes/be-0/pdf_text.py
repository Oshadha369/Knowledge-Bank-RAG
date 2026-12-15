"""Text of a PDF, page by page, with either candidate library."""

import pypdfium2 as pdfium
from pypdf import PdfReader


def with_pypdfium2(path: str) -> list[str]:
    document = pdfium.PdfDocument(path)
    try:
        pages = []
        for page in document:
            text_page = page.get_textpage()
            pages.append(text_page.get_text_bounded())
            text_page.close()
            page.close()
        return pages
    finally:
        document.close()


def with_pypdf(path: str) -> list[str]:
    return [page.extract_text() or "" for page in PdfReader(path).pages]


EXTRACTORS = {"pypdfium2": with_pypdfium2, "pypdf": with_pypdf}
