"""Locks a database backup with a passphrase, opens it again, and removes old ones.

`scripts/backup-scheduled.ps1` writes a plain `pg_dump` file and hands it to this module, because
the dump holds people's data in the clear and must not sit on a disk or leave the computer like
that (docs/runbook.md section 4).

    KB_BACKUP_PASSPHRASE=... python -m kb_api.ops.backup_vault encrypt  dump.dump  dump.dump.enc
    KB_BACKUP_PASSPHRASE=... python -m kb_api.ops.backup_vault decrypt  dump.dump.enc  dump.dump
                             python -m kb_api.ops.backup_vault prune    <folder> [--keep-days 14]

The passphrase is read from the environment only, never from the command line, where other users of
the machine could see it. **Lose the passphrase and the backups are unreadable: nothing can recover
them.** The whole file is read into memory, which is fine for a database that fits Supabase's free
plan (500 MB) and not for much more.

Format: the 5 bytes `KBBK1`, a 16-byte salt, a 12-byte nonce, then the file sealed with AES-256-GCM
(a changed byte anywhere makes opening it fail). The key comes from the passphrase with scrypt.
"""

import argparse
import os
import secrets
import sys
import time
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

MAGIC = b"KBBK1"
SALT_BYTES = 16
NONCE_BYTES = 12
SCRYPT_N = 2**15
MIN_PASSPHRASE = 12
SUFFIX = ".dump.enc"
PREFIX = "knowledge-bank-"
KEEP_AT_LEAST = 3  # a stalled schedule must never let pruning delete every backup
ENV_NAME = "KB_BACKUP_PASSPHRASE"


class VaultError(Exception):
    """Something the person running the backup must fix; the message says what, without secrets."""


def _key(passphrase: str, salt: bytes) -> bytes:
    return Scrypt(salt=salt, length=32, n=SCRYPT_N, r=8, p=1).derive(passphrase.encode("utf-8"))


def _check(passphrase: str) -> None:
    if len(passphrase) < MIN_PASSPHRASE:
        raise VaultError(f"the passphrase must be at least {MIN_PASSPHRASE} characters long")


def seal(data: bytes, passphrase: str) -> bytes:
    _check(passphrase)
    salt, nonce = secrets.token_bytes(SALT_BYTES), secrets.token_bytes(NONCE_BYTES)
    sealed = AESGCM(_key(passphrase, salt)).encrypt(nonce, data, MAGIC)
    return MAGIC + salt + nonce + sealed


def unseal(blob: bytes, passphrase: str) -> bytes:
    head = len(MAGIC) + SALT_BYTES + NONCE_BYTES
    if len(blob) <= head or not blob.startswith(MAGIC):
        raise VaultError("this is not a Knowledge Bank backup file")
    salt = blob[len(MAGIC) : len(MAGIC) + SALT_BYTES]
    nonce = blob[len(MAGIC) + SALT_BYTES : head]
    try:
        return AESGCM(_key(passphrase, salt)).decrypt(nonce, blob[head:], MAGIC)
    except InvalidTag:
        raise VaultError("wrong passphrase, or the file is damaged") from None


def _write(path: Path, data: bytes) -> None:
    """Writes beside the target, then renames: a crash never leaves half a backup under its name."""
    partial = path.with_name(path.name + ".partial")
    try:
        flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
        descriptor = os.open(partial, flags, 0o600)
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
        partial.replace(path)
    finally:
        partial.unlink(missing_ok=True)


def encrypt_file(source: Path, target: Path, passphrase: str, *, remove_source: bool) -> None:
    _write(target, seal(source.read_bytes(), passphrase))
    # The copy just written must open before the plain file is allowed to go.
    if unseal(target.read_bytes(), passphrase) != source.read_bytes():
        target.unlink(missing_ok=True)
        raise VaultError("the encrypted copy did not match the original; nothing was removed")
    if remove_source:
        source.unlink()


def decrypt_file(source: Path, target: Path, passphrase: str) -> None:
    _write(target, unseal(source.read_bytes(), passphrase))


def prune(folder: Path, keep_days: int, *, now: float | None = None) -> list[Path]:
    """Deletes backups older than `keep_days`, but never the newest `KEEP_AT_LEAST`.
    Only files named like a backup are touched."""
    moment = time.time() if now is None else now
    found = sorted(
        (p for p in folder.glob(f"{PREFIX}*{SUFFIX}") if p.is_file()),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    removed: list[Path] = []
    for old in found[KEEP_AT_LEAST:]:
        if moment - old.stat().st_mtime > keep_days * 86400:
            old.unlink()
            removed.append(old)
    return removed


def _passphrase() -> str:
    value = os.environ.get(ENV_NAME, "")
    if not value:
        raise VaultError(f"set {ENV_NAME} in the environment")
    return value


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="backup_vault", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("encrypt", "decrypt"):
        one = sub.add_parser(name)
        one.add_argument("source", type=Path)
        one.add_argument("target", type=Path)
        if name == "encrypt":
            one.add_argument("--remove-source", action="store_true")
    cleaning = sub.add_parser("prune")
    cleaning.add_argument("folder", type=Path)
    cleaning.add_argument("--keep-days", type=int, default=14)
    args = parser.parse_args(argv)
    try:
        if args.command == "encrypt":
            encrypt_file(args.source, args.target, _passphrase(), remove_source=args.remove_source)
        elif args.command == "decrypt":
            decrypt_file(args.source, args.target, _passphrase())
        else:
            for gone in prune(args.folder, args.keep_days):
                print(f"removed {gone.name}")
    except (VaultError, OSError) as problem:
        print(f"backup_vault: {problem}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
