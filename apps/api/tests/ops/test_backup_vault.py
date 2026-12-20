import os
from pathlib import Path

import pytest

from kb_api.ops import backup_vault as vault

PASS = "a long enough passphrase"  # noqa: S105 (a test value)


def test_a_sealed_backup_opens_with_the_same_passphrase() -> None:
    assert vault.unseal(vault.seal(b"people's data", PASS), PASS) == b"people's data"


def test_the_sealed_file_does_not_contain_the_data() -> None:
    assert b"people's data" not in vault.seal(b"people's data", PASS)


def test_two_seals_of_the_same_data_differ() -> None:
    assert vault.seal(b"x", PASS) != vault.seal(b"x", PASS)


def test_the_wrong_passphrase_is_refused() -> None:
    with pytest.raises(vault.VaultError, match="wrong passphrase"):
        vault.unseal(vault.seal(b"data", PASS), "another long passphrase")


def test_a_changed_byte_is_noticed() -> None:
    blob = bytearray(vault.seal(b"data to protect", PASS))
    blob[-1] ^= 1
    with pytest.raises(vault.VaultError):
        vault.unseal(bytes(blob), PASS)


def test_a_file_that_is_not_a_backup_is_refused() -> None:
    with pytest.raises(vault.VaultError, match="not a Knowledge Bank backup"):
        vault.unseal(b"hello, this is plain text, not a backup", PASS)


def test_a_short_passphrase_is_refused() -> None:
    with pytest.raises(vault.VaultError, match="at least"):
        vault.seal(b"data", "short")


def test_encrypt_file_removes_the_plain_file_only_when_asked(tmp_path: Path) -> None:
    plain = tmp_path / "knowledge-bank-1.dump"
    plain.write_bytes(b"dump")
    kept = tmp_path / "a.enc"
    vault.encrypt_file(plain, kept, PASS, remove_source=False)
    assert plain.exists() and kept.exists()
    gone = tmp_path / "b.enc"
    vault.encrypt_file(plain, gone, PASS, remove_source=True)
    assert not plain.exists() and gone.exists()


def test_decrypt_file_restores_the_original(tmp_path: Path) -> None:
    plain = tmp_path / "x.dump"
    plain.write_bytes(b"\x00\x01 binary dump \xff")
    sealed = tmp_path / "x.dump.enc"
    vault.encrypt_file(plain, sealed, PASS, remove_source=True)
    back = tmp_path / "back.dump"
    vault.decrypt_file(sealed, back, PASS)
    assert back.read_bytes() == b"\x00\x01 binary dump \xff"


def test_no_partial_file_is_left_behind(tmp_path: Path) -> None:
    plain = tmp_path / "x.dump"
    plain.write_bytes(b"dump")
    vault.encrypt_file(plain, tmp_path / "x.enc", PASS, remove_source=False)
    assert not list(tmp_path.glob("*.partial"))


def _backup(folder: Path, name: str, age_days: float, now: float) -> Path:
    path = folder / name
    path.write_bytes(b"x")
    os.utime(path, (now - age_days * 86400, now - age_days * 86400))
    return path


def test_prune_removes_only_old_backups_and_keeps_the_newest(tmp_path: Path) -> None:
    now = 2_000_000_000.0
    fresh = [_backup(tmp_path, f"knowledge-bank-{i}.dump.enc", i, now) for i in range(1, 4)]
    old = [_backup(tmp_path, f"knowledge-bank-{i}.dump.enc", i, now) for i in (20, 30)]
    other = _backup(tmp_path, "notes.txt", 400, now)
    removed = vault.prune(tmp_path, 14, now=now)
    assert sorted(removed) == sorted(old)
    assert all(p.exists() for p in fresh) and other.exists()


def test_prune_never_empties_the_folder(tmp_path: Path) -> None:
    now = 2_000_000_000.0
    paths = [_backup(tmp_path, f"knowledge-bank-{i}.dump.enc", 100 + i, now) for i in range(3)]
    assert vault.prune(tmp_path, 14, now=now) == []
    assert all(p.exists() for p in paths)


def test_the_command_line_needs_the_passphrase_in_the_environment(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv(vault.ENV_NAME, raising=False)
    source = tmp_path / "x.dump"
    source.write_bytes(b"d")
    assert vault.main(["encrypt", str(source), str(tmp_path / "x.enc")]) == 1
    assert vault.ENV_NAME in capsys.readouterr().err


def test_the_command_line_round_trip(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(vault.ENV_NAME, PASS)
    source = tmp_path / "x.dump"
    source.write_bytes(b"data")
    assert vault.main(["encrypt", str(source), str(tmp_path / "x.dump.enc")]) == 0
    assert vault.main(["decrypt", str(tmp_path / "x.dump.enc"), str(tmp_path / "y.dump")]) == 0
    assert (tmp_path / "y.dump").read_bytes() == b"data"
