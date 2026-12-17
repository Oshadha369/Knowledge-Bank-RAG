import pytest

from kb_api.ingestion import pdf
from kb_api.ingestion.errors import Unreadable
from tests.pdfs import make_pdf, make_scan

BIG = {"max_pages": 1000, "max_chars": 1_000_000}


def test_the_text_of_every_page_comes_back_in_order() -> None:
    pages = pdf.extract_pages(make_pdf(["First page (one)", "Second\npage", "Third"]), **BIG)
    assert [p.replace("\r\n", "\n") for p in pages] == ["First page (one)", "Second\npage", "Third"]


def test_an_empty_page_gives_empty_text_and_keeps_its_place() -> None:
    pages = pdf.extract_pages(make_pdf(["before", "", "after"]), **BIG)
    assert pages[0] == "before" and pages[1].strip() == "" and pages[2] == "after"


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"\x00\x01\x02" * 100,
        b"%PDF-1.7\n",
        make_pdf(["hello there world"])[:200],
        b"<html><script>alert(1)</script></html>",
        b"PK\x03\x04 this is a zip, not a pdf",
    ],
)
def test_a_file_that_is_not_a_readable_pdf_is_unreadable_with_a_friendly_message(
    data: bytes,
) -> None:
    with pytest.raises(Unreadable) as caught:
        pdf.extract_pages(data, **BIG)
    assert caught.value.message == pdf.DAMAGED
    assert "pdfium" not in caught.value.message.lower()


def test_a_page_tree_that_points_to_itself_does_not_hang_or_crash() -> None:
    looped = make_pdf(["abc def ghi jkl"]).replace(b"/Kids [3 0 R]", b"/Kids [2 0 R]")
    assert len(pdf.extract_pages(looped, **BIG)) <= 1


def test_a_false_page_count_is_ignored() -> None:
    claimed = make_pdf(["abc def ghi jkl"]).replace(b"/Count 1", b"/Count 99999999")
    assert len(pdf.extract_pages(claimed, **BIG)) == 1


def test_too_many_pages_is_refused_before_any_text_is_read() -> None:
    data = make_pdf(["page"] * 30)
    with pytest.raises(Unreadable) as caught:
        pdf.extract_pages(data, max_pages=29, max_chars=10**6)
    assert "more pages" in caught.value.message and "(29)" in caught.value.message
    assert len(pdf.extract_pages(data, max_pages=30, max_chars=10**6)) == 30


def test_too_much_text_is_refused() -> None:
    with pytest.raises(Unreadable) as caught:
        pdf.extract_pages(make_pdf(["word " * 100] * 5), max_pages=10, max_chars=300)
    assert "more text" in caught.value.message


def test_a_scan_is_recognised_and_a_normal_book_is_not() -> None:
    assert pdf.has_no_readable_text(pdf.extract_pages(make_scan(5), **BIG))
    assert not pdf.has_no_readable_text(
        pdf.extract_pages(make_pdf(["A page with real words on it."] * 5), **BIG)
    )


def test_a_book_with_some_picture_pages_is_still_readable() -> None:
    pages = pdf.extract_pages(make_pdf(["Real text on this page."] * 4 + [""] * 2), **BIG)
    assert not pdf.has_no_readable_text(pages)


def test_a_book_with_a_single_readable_page_among_scans_is_not_readable() -> None:
    pages = pdf.extract_pages(make_pdf(["Real text on this page."] + [""] * 19), **BIG)
    assert pdf.has_no_readable_text(pages)
