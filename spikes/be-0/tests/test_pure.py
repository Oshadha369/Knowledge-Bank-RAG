from chunking import chunk_pages
from ranking import cited, reciprocal_rank_fusion


def test_a_passage_keeps_its_page_and_never_crosses_one():
    chunks = chunk_pages(["alpha " * 200, "", "beta " * 10], size=300, overlap=50)
    assert {c.page for c in chunks} == {1, 3}
    assert all(("alpha" in c.text) == (c.page == 1) for c in chunks)
    assert all(len(c.text) <= 300 for c in chunks)


def test_long_pages_overlap_and_lose_nothing():
    words = [f"w{i}" for i in range(400)]
    chunks = chunk_pages([" ".join(words)], size=300, overlap=60)
    seen = {word for c in chunks for word in c.text.split()}
    assert set(words) <= seen


def test_text_without_spaces_still_ends():
    assert len(chunk_pages(["x" * 1000], size=300, overlap=50)) == 4


def test_fusion_prefers_what_both_searches_found():
    assert reciprocal_rank_fusion([[1, 2, 3], [3, 4]])[0] == 3


def test_invented_source_numbers_are_reported():
    assert cited("Yes [2]. Also [1, 9] and [2].", passages=5) == ([2, 1], [9])
