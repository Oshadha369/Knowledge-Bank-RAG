"""Checks on a Word, Excel or PowerPoint file before an office program is allowed to open it.

These files are zip archives. A tiny archive can expand to gigabytes (a zip bomb), so the sizes in
the archive's index are checked first, without unpacking anything.
"""

import io
import zipfile

from kb_api.ingestion.errors import Unreadable

MAX_ENTRIES = 10_000
MAX_UNPACKED_BYTES = 500 * 1024 * 1024
MAX_RATIO = 200

DAMAGED = "We couldn't open this file. It may be damaged. Your original file is kept."
PROTECTED = (
    "This file is protected with a password, which we can't open. Your original file is kept."
)
TOO_COMPLEX = "This file is too large or complex for us to open. Your original file is kept."
WRONG_KIND = "This doesn't look like a {label} file. Your original file is kept."

# A file of each kind must contain this part.
REQUIRED_PART = {
    "docx": ("word/document.xml", "Word"),
    "xlsx": ("xl/workbook.xml", "Excel"),
    "pptx": ("ppt/presentation.xml", "PowerPoint"),
}


def check_archive(data: bytes, extension: str) -> None:
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except (zipfile.BadZipFile, ValueError, OSError):
        raise Unreadable(DAMAGED) from None
    with archive:
        entries = archive.infolist()
        if len(entries) > MAX_ENTRIES:
            raise Unreadable(TOO_COMPLEX)
        unpacked = sum(entry.file_size for entry in entries)
        packed = max(1, sum(entry.compress_size for entry in entries))
        if unpacked > MAX_UNPACKED_BYTES or unpacked / packed > MAX_RATIO:
            raise Unreadable(TOO_COMPLEX)
        if any(entry.flag_bits & 0x1 for entry in entries):
            raise Unreadable(PROTECTED)
        names = {entry.filename for entry in entries}
        if "EncryptedPackage" in names:  # an office file with a password is not a plain zip
            raise Unreadable(PROTECTED)
        part, label = REQUIRED_PART[extension]
        if part not in names:
            raise Unreadable(WRONG_KIND.format(label=label))
