"""Opening an untrusted file with LibreOffice. The fast tests use stand-in programs (shell scripts,
so Linux only); the `libreoffice` ones need the real program and run in the worker image."""

import io
import shutil
import stat
import sys
import textwrap
import zipfile
from pathlib import Path

import pytest

from kb_api.ingestion import pdf
from kb_api.ingestion.convert import CONVERT_FAILED, CONVERT_SLOW, LibreOfficeConverter
from kb_api.ingestion.errors import Unreadable
from tests.pdfs import make_pdf

pytestmark = pytest.mark.anyio

posix_only = pytest.mark.skipif(
    sys.platform == "win32", reason="the stand-in programs are shell scripts"
)

# A stand-in "soffice": finds --outdir and the input, then does what `body` says.
SCRIPT = """#!/bin/sh
while [ $# -gt 0 ]; do
  printf '%s\n' "$1" >> "$(dirname "$0")/args"
  case "$1" in
    --outdir) out="$2"; shift 2;;
    *) last="$1"; shift;;
  esac
done
mkdir -p "$out"
{body}
"""


def program(tmp_path: Path, body: str) -> str:
    path = tmp_path / "soffice"
    path.write_text(SCRIPT.format(body=textwrap.dedent(body)))
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    return str(path)


@posix_only
async def test_a_converted_file_is_returned(tmp_path: Path) -> None:
    good = tmp_path / "good.pdf"
    good.write_bytes(make_pdf(["Hello"]))
    soffice = program(tmp_path, f'cp "{good}" "$out/input.pdf"')
    result = await LibreOfficeConverter(soffice, 20).to_pdf(b"data", "docx")
    assert result.startswith(b"%PDF-")


@posix_only
@pytest.mark.parametrize(
    "body",
    [
        "exit 3",  # the program fails
        "true",  # it "succeeds" and writes nothing
        'echo "not a pdf" > "$out/input.pdf"',  # it writes something else
    ],
)
async def test_a_failing_converter_gives_a_plain_message(tmp_path: Path, body: str) -> None:
    with pytest.raises(Unreadable) as problem:
        await LibreOfficeConverter(program(tmp_path, body), 20).to_pdf(b"data", "docx")
    assert problem.value.message == CONVERT_FAILED


async def test_a_missing_program_gives_a_plain_message(tmp_path: Path) -> None:
    with pytest.raises(Unreadable) as problem:
        await LibreOfficeConverter(str(tmp_path / "nope"), 20).to_pdf(b"data", "docx")
    assert problem.value.message == CONVERT_FAILED


@posix_only
async def test_a_converter_that_hangs_is_killed_with_everything_it_started(tmp_path: Path) -> None:
    marker = tmp_path / "still-running"
    soffice = program(tmp_path, f'(sleep 3; touch "{marker}") &\nsleep 60')
    with pytest.raises(Unreadable) as problem:
        await LibreOfficeConverter(soffice, 1).to_pdf(b"data", "docx")
    assert problem.value.message == CONVERT_SLOW
    import time

    time.sleep(4)
    assert not marker.exists()  # the helper it started in the background died too


@posix_only
async def test_the_converter_does_not_see_our_secrets_or_files_outside_its_folder(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("KB_DATABASE_URL", "postgresql://user:very-secret@db/x")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "very-secret-key")
    soffice = program(
        tmp_path,
        'printf "%%PDF-1.4\\n" > "$out/input.pdf"; env >> "$out/input.pdf"; pwd >> "$out/input.pdf"',
    )
    result = await LibreOfficeConverter(soffice, 20).to_pdf(b"data", "docx")
    assert b"very-secret" not in result and b"KB_" not in result
    assert b"kb-convert-" in result  # it ran in its own temporary folder


@posix_only
async def test_the_work_folder_is_removed_afterwards(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("tempfile.tempdir", str(tmp_path / "work"))
    (tmp_path / "work").mkdir()
    soffice = program(tmp_path, "exit 1")
    with pytest.raises(Unreadable):
        await LibreOfficeConverter(soffice, 20).to_pdf(b"data", "docx")
    assert list((tmp_path / "work").iterdir()) == []


@posix_only
@pytest.mark.parametrize("extension", ["docx", "xlsx", "pptx", "txt", "md"])
async def test_the_file_type_is_fixed_so_content_cannot_pick_another_reader(
    tmp_path: Path, extension: str
) -> None:
    good = tmp_path / "good.pdf"
    good.write_bytes(make_pdf(["Hello"]))
    seen = tmp_path / "args"  # the stand-in writes every argument it was given here
    soffice = program(tmp_path, f'cp "{good}" "$out/input.pdf"')
    await LibreOfficeConverter(soffice, 20).to_pdf(b"data", extension)
    assert "--infilter=" in seen.read_text()


async def test_an_unknown_type_is_never_opened(tmp_path: Path) -> None:
    with pytest.raises(Unreadable):
        await LibreOfficeConverter(str(tmp_path / "unused"), 20).to_pdf(b"data", "html")


# The real program

needs_libreoffice = pytest.mark.libreoffice


def real() -> LibreOfficeConverter:
    path = shutil.which("soffice") or shutil.which("libreoffice")
    assert path, "LibreOffice is not installed here; run these in the worker image"
    return LibreOfficeConverter(path, 90)


def minimal_docx(text: str) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
            "</Types>",
        )
        archive.writestr(
            "_rels/.rels",
            '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
            "</Relationships>",
        )
        archive.writestr(
            "word/document.xml",
            '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            f"<w:body><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:body></w:document>",
        )
    return buffer.getvalue()


@needs_libreoffice
@pytest.mark.parametrize("extension", ["txt", "md"])
async def test_real_text_files_become_pages(extension: str) -> None:
    data = b"The mitochondria is the powerhouse of the cell.\nSecond line."
    result = await real().to_pdf(data, extension)
    pages = pdf.extract_pages(result, max_pages=10, max_chars=10_000)
    assert "powerhouse of the cell" in pages[0]


@needs_libreoffice
async def test_real_word_file_becomes_pages() -> None:
    result = await real().to_pdf(minimal_docx("Photosynthesis happens in leaves."), "docx")
    pages = pdf.extract_pages(result, max_pages=10, max_chars=10_000)
    assert "Photosynthesis happens in leaves." in pages[0]


@needs_libreoffice
async def test_real_garbage_is_refused_without_hanging() -> None:
    with pytest.raises(Unreadable):
        await real().to_pdf(b"PK\x03\x04 this is not really a zip" * 20, "docx")


@needs_libreoffice
async def test_real_html_called_text_is_not_opened_as_html(tmp_path: Path) -> None:
    # Opened as HTML, the link would be fetched and the file's contents printed into the pages.
    marker = "MARKER-FROM-A-LINKED-FILE"
    linked = tmp_path / "linked.txt"
    linked.write_text(marker)
    link = linked.as_uri()
    hostile = f'<html><body>Visible<img src="{link}"><iframe src="{link}"></iframe></body></html>'.encode()
    result = await real().to_pdf(hostile, "txt")
    text = " ".join(pdf.extract_pages(result, max_pages=10, max_chars=10_000))
    assert marker not in text
    assert "<html>" in text  # shown as the plain text it is
