from itertools import pairwise

import pytest

from kb_api.ingestion.chunking import OVERLAP, SIZE, chunk_pages, clean


def test_a_short_page_is_one_passage_with_its_page_number() -> None:
    assert [(c.page, c.text) for c in chunk_pages(["alpha beta", "gamma"])] == [
        (1, "alpha beta"),
        (2, "gamma"),
    ]


def test_a_passage_never_crosses_a_page() -> None:
    pages = [f"word{page} " * 400 for page in range(1, 6)]
    for chunk in chunk_pages(pages):
        assert f"word{chunk.page}" in chunk.text
        assert all(f"word{other}" not in chunk.text for other in range(1, 6) if other != chunk.page)


def test_page_numbers_follow_the_page_even_when_pages_are_empty() -> None:
    chunks = chunk_pages(["", "  \n ", "third page text", "", "fifth page text"])
    assert [(c.page, c.text) for c in chunks] == [(3, "third page text"), (5, "fifth page text")]


def test_a_long_page_is_cut_into_overlapping_passages_of_limited_size() -> None:
    text = " ".join(f"w{i}" for i in range(3000))
    chunks = chunk_pages([text])
    assert len(chunks) > 2
    assert all(len(c.text) <= SIZE for c in chunks)
    assert all(c.page == 1 for c in chunks)
    # Overlap: the end of one passage starts the next, so a sentence on the cut is whole in one.
    for first, second in pairwise(chunks):
        assert first.text[-50:].split()[-1] in second.text[: OVERLAP + 50]
    # Nothing is lost: every word appears in some passage.
    joined = " ".join(c.text for c in chunks)
    assert all(f"w{i}" in joined for i in range(0, 3000, 97))


def test_words_are_not_cut_in_the_middle() -> None:
    chunks = chunk_pages(["abcdefghij " * 1000])
    for chunk in chunks:
        assert all(word == "abcdefghij" for word in chunk.text.split())


def test_a_page_with_no_spaces_is_still_cut() -> None:
    chunks = chunk_pages(["x" * 7000])
    assert len(chunks) >= 3 and all(len(c.text) <= SIZE for c in chunks)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("a\x00b", "ab"),
        ("hy\ufffephen", "hyphen"),
        ("a\r\nb\rc", "a\nb\nc"),
        ("  lots   of \t spaces  ", "lots of spaces"),
    ],
)
def test_text_is_cleaned(raw: str, expected: str) -> None:
    assert clean(raw) == expected


def test_other_scripts_pass_through_unchanged() -> None:
    text = "සිංහල පෙළ සහ 日本語のテキスト and Ελληνικά"
    assert chunk_pages([text])[0].text == text
