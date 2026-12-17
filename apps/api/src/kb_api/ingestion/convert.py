"""Turning a Word, Excel, PowerPoint, text or Markdown file into a PDF with LibreOffice.

LibreOffice (MPL-2.0) is run as a separate, unmodified program, only in the worker's image. It
opens untrusted files, so each conversion gets: its own empty folder and profile, an environment
without any of our secrets, its own process group that is killed at the time limit, and limits on
CPU time and the size of what it writes (on Linux). The container's memory limit does the rest.
"""

import asyncio
import contextlib
import os
import signal
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Protocol

from kb_api.ingestion.errors import Unreadable

CONVERT_FAILED = (
    "We couldn't turn this file into pages. It may be damaged or use something we can't read. "
    "Your original file is kept."
)
CONVERT_SLOW = "Opening this file took too long. Your original file is kept."
MAX_PDF_BYTES = 200 * 1024 * 1024


# Without an explicit filter LibreOffice guesses the type from the content, so a ".txt" that is
# really HTML or flat XML would be opened as that, with links to fetch. Each type is fixed.
INPUT_FILTERS = {
    "docx": "MS Word 2007 XML",
    "xlsx": "Calc MS Excel 2007 XML",
    "pptx": "Impress MS PowerPoint 2007 XML",
    "txt": "Text (encoded):UTF8,LF,,,",
    "md": "Text (encoded):UTF8,LF,,,",
}


class Converter(Protocol):
    async def to_pdf(self, data: bytes, extension: str) -> bytes: ...


class LibreOfficeConverter:
    def __init__(self, soffice: str, timeout_seconds: int) -> None:
        self._soffice = soffice
        self._timeout = timeout_seconds

    async def to_pdf(self, data: bytes, extension: str) -> bytes:
        return await asyncio.to_thread(self._convert, data, extension)

    def _convert(self, data: bytes, extension: str) -> bytes:
        input_filter = INPUT_FILTERS.get(extension)
        if input_filter is None:
            raise Unreadable(CONVERT_FAILED)
        with tempfile.TemporaryDirectory(prefix="kb-convert-") as folder:
            root = Path(folder)
            source = root / f"input.{extension}"
            source.write_bytes(data)
            command = [
                self._soffice,
                "--headless",
                "--norestore",
                "--nolockcheck",
                "--nodefault",
                "--nofirststartwizard",
                f"-env:UserInstallation={(root / 'profile').as_uri()}",
                f"--infilter={input_filter}",
                "--convert-to",
                "pdf",
                "--outdir",
                str(root / "out"),
                str(source),
            ]
            # Nothing from our own environment (database address, keys) reaches the program.
            env = {"PATH": os.environ.get("PATH", ""), "HOME": folder, "LANG": "C.UTF-8"}
            try:
                process = subprocess.Popen(  # noqa: S603 - fixed command, our own temp file
                    command,
                    cwd=folder,
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                    preexec_fn=self._limits if sys.platform != "win32" else None,
                )
            except OSError:
                raise Unreadable(CONVERT_FAILED) from None
            try:
                process.communicate(timeout=self._timeout)
            except subprocess.TimeoutExpired:
                _kill(process)
                raise Unreadable(CONVERT_SLOW) from None
            finally:
                _kill(process)  # also stops anything the program left running
            result = root / "out" / "input.pdf"
            if process.returncode != 0 or not result.is_file():
                raise Unreadable(CONVERT_FAILED)
            if result.stat().st_size > MAX_PDF_BYTES:
                raise Unreadable(CONVERT_FAILED)
            pdf = result.read_bytes()
            if not pdf.startswith(b"%PDF-"):
                raise Unreadable(CONVERT_FAILED)
            return pdf

    def _limits(self) -> None:  # pragma: no cover - runs in the child, on Linux only
        if sys.platform == "win32":
            return
        import resource

        resource.setrlimit(resource.RLIMIT_CPU, (self._timeout + 10, self._timeout + 10))
        resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_PDF_BYTES * 2, MAX_PDF_BYTES * 2))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def _kill(process: subprocess.Popen[bytes]) -> None:
    with contextlib.suppress(ProcessLookupError, PermissionError, OSError):
        if sys.platform != "win32":
            os.killpg(process.pid, signal.SIGKILL)
        else:
            process.kill()
    with contextlib.suppress(Exception):
        process.wait(timeout=5)
