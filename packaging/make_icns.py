"""Mac simgesi: make_icon.py'deki logodan asm.icns üretir (iconutil, yalnız Mac).

    .venv/bin/python packaging/make_icns.py
"""
from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from make_icon import OUT, mark  # noqa: E402

if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        iconset = Path(tmp) / "asm.iconset"
        iconset.mkdir()
        for size in (16, 32, 128, 256, 512):
            mark(size).save(iconset / f"icon_{size}x{size}.png")
            mark(size * 2).save(iconset / f"icon_{size}x{size}@2x.png")
        subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(OUT / "asm.icns")], check=True)
    print("ok", OUT / "asm.icns")
