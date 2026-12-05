#!/usr/bin/env python3
"""Build a deterministic byte-pinned okghumo-plugin.zip from chatgpt-plugin/package/."""
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parent
PKG_DIR = ROOT / "package"
ZIP_PATH = ROOT / "okghumo-plugin.zip"


def build_zip() -> Path:
    files = sorted(p for p in PKG_DIR.rglob("*") if p.is_file())
    with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in files:
            rel = file_path.relative_to(PKG_DIR).as_posix()
            info = zipfile.ZipInfo(rel, date_time=(2026, 12, 5, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, file_path.read_bytes())
    return ZIP_PATH


if __name__ == "__main__":
    out = build_zip()
    print(f"Built {out}")
