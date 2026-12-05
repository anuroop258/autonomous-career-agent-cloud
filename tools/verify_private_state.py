"""Read-only private bundle round-trip; report counts, never paths or personal data."""
from __future__ import annotations
import argparse
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import sqlite3
import tempfile
import zipfile

from cryptography.fernet import Fernet
import private_bundle

MAX_UNPACKED = 128 * 1024 * 1024

def digest(data):
    return hashlib.sha256(data).digest()

def archive_snapshot(ciphertext, key):
    snapshot = {}
    with zipfile.ZipFile(io.BytesIO(Fernet(key).decrypt(ciphertext))) as archive:
        if sum(info.file_size for info in archive.infolist()) > MAX_UNPACKED:
            raise ValueError("Bundle size exceeds validation limit")
        for info in archive.infolist():
            if info.is_dir():
                continue
            path = PurePosixPath(info.filename)
            if not private_bundle._inside_allowed_area(path) or path.as_posix() != info.filename or path in snapshot:
                raise ValueError("Unsafe or duplicate member")
            snapshot[path] = digest(archive.read(info))
    if not snapshot:
        raise ValueError("Empty bundle")
    return snapshot

def verify(input_path, key):
    original = input_path.read_bytes()
    expected = archive_snapshot(original, key)
    with tempfile.TemporaryDirectory(prefix="career-state-check-") as temp:
        root = Path(temp) / "restored"
        output = Path(temp) / "roundtrip.enc"
        # Existing routines print paths; suppress them even on failure.
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            private_bundle.decrypt(input_path, root, key)
            actual = {PurePosixPath(p.relative_to(root).as_posix()):digest(p.read_bytes()) for p in private_bundle.collect_files(root)}
            if actual != expected:
                raise ValueError("Restored bytes differ")
            private_bundle.encrypt(root, output, key)
        if archive_snapshot(output.read_bytes(), key) != expected:
            raise ValueError("Re-encrypted content differs")
        result = dict(bundle_files=len(expected), profiles=0, databases=0, resume_files=0, sessions=0, nonempty_sessions=0)
        for path in expected:
            restored = root.joinpath(*path.parts)
            if path.name == "profile.json":
                if not isinstance(json.loads(restored.read_text(encoding="utf-8")), dict):
                    raise ValueError("Invalid profile structure")
                result["profiles"] += 1
            if path.name == "applications.db":
                with contextlib.closing(sqlite3.connect(restored.as_uri()+"?mode=ro", uri=True)) as db:
                    if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                        raise ValueError("Database integrity check failed")
                result["databases"] += 1
            if path.parts[0] in ("resume","resume_versions"):
                result["resume_files"] += 1
            if path.parts[:2] == ("cloud_private","sessions"):
                state = json.loads(restored.read_text(encoding="utf-8"))
                if not isinstance(state,dict) or not all(isinstance(state.get(k,[]),list) for k in ("cookies","origins")):
                    raise ValueError("Invalid session structure")
                result["sessions"] += 1
                result["nonempty_sessions"] += bool(state.get("cookies") or state.get("origins"))
        if not all(result[k] for k in ("profiles","databases","resume_files")):
            raise ValueError("Required profile, database or resume inventory absent")
        if input_path.read_bytes() != original:
            raise ValueError("Original ciphertext changed")
        return result

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True, type=Path)
    args = ap.parse_args()
    try:
        key = os.environ["CAREER_AGENT_PRIVATE_BUNDLE_KEY"].encode("ascii")
        result = verify(args.input, key)
    except Exception as exc:
        # Exception text could contain decrypted filenames or data.
        print("PRIVATE_STATE_VALIDATION_FAILED:", type(exc).__name__)
        return 1
    print("PRIVATE_STATE_VALIDATION_PASSED", json.dumps(result, sort_keys=True))
    print("Original encrypted state unchanged. No upload, application or dashboard write performed.")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
