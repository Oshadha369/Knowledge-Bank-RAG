import io
import zipfile

import pytest

from kb_api.ingestion import office
from kb_api.ingestion.errors import Unreadable
from tests.pdfs import make_office


@pytest.mark.parametrize("extension", ["docx", "xlsx", "pptx"])
def test_a_plain_office_archive_passes(extension: str) -> None:
    office.check_archive(make_office(extension), extension)


@pytest.mark.parametrize("data", [b"", b"not a zip at all", b"PK\x03\x04" + b"0" * 50])
def test_something_that_is_not_a_zip_is_damaged(data: bytes) -> None:
    with pytest.raises(Unreadable) as caught:
        office.check_archive(data, "docx")
    assert caught.value.message == office.DAMAGED


@pytest.mark.parametrize(
    ("wrong", "claimed"), [("xlsx", "docx"), ("docx", "pptx"), ("pptx", "xlsx")]
)
def test_an_archive_of_another_kind_is_refused(wrong: str, claimed: str) -> None:
    with pytest.raises(Unreadable) as caught:
        office.check_archive(make_office(wrong), claimed)
    assert "doesn't look like" in caught.value.message


def test_a_zip_bomb_is_refused_without_unpacking(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(office, "MAX_UNPACKED_BYTES", 1_000_000)
    bomb = make_office("docx", {"word/media/huge.bin": b"\x00" * 5_000_000})
    assert len(bomb) < 100_000  # small on the wire, large when unpacked
    with pytest.raises(Unreadable) as caught:
        office.check_archive(bomb, "docx")
    assert caught.value.message == office.TOO_COMPLEX


def test_a_very_high_squeeze_ratio_is_refused_even_when_the_total_is_small() -> None:
    squeezed = make_office("docx", {"word/media/x.bin": b"\x00" * 20_000_000})
    with pytest.raises(Unreadable) as caught:
        office.check_archive(squeezed, "docx")
    assert caught.value.message == office.TOO_COMPLEX


def test_too_many_parts_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(office, "MAX_ENTRIES", 5)
    many = make_office("docx", {f"word/part{i}.xml": b"<x/>" for i in range(10)})
    with pytest.raises(Unreadable) as caught:
        office.check_archive(many, "docx")
    assert caught.value.message == office.TOO_COMPLEX


def test_a_password_protected_archive_is_refused() -> None:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        info = zipfile.ZipInfo("word/document.xml")
        archive.writestr(info, b"<x/>")
    data = bytearray(out.getvalue())
    # Set the "encrypted" bit in the central directory entry, where readers look for it.
    index = data.index(b"PK\x01\x02")
    data[index + 8] |= 0x01
    with pytest.raises(Unreadable) as caught:
        office.check_archive(bytes(data), "docx")
    assert caught.value.message == office.PROTECTED
