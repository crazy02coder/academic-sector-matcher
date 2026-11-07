#!/usr/bin/env python3
"""Tüm üniversitelerin patentlerini EPO'dan çekip önbelleğe alır (14 gün geçerli). Yarıda kalırsa kaldığı yerden devam eder.

Kullanım: .venv/bin/python scripts/patent_cache.py [--city Ankara]
EPO sınırı nedeniyle istekler arasında bekler; 206 üniversite yaklaşık 20-30 dakika sürer.
"""
import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.akademik import patents  # noqa: E402

PAUSE = 4.0


async def main(city: str) -> None:
    unis = json.loads((patents.PROJECT / "data" / "universiteler.json").read_text())["universities"]
    if city:
        unis = [u for u in unis if u["city"] == city]
    done = 0
    for i, u in enumerate(unis, 1):
        if patents._cache_load(f"uni-{u['id']}") is not None:
            continue
        for attempt in range(3):
            try:
                r = await patents.university_patents(u["raw"], u["id"])
                print(f"{i}/{len(unis)} {u['name']}: {r['total']} patent", flush=True)
                done += 1
                break
            except Exception as exc:  # noqa: BLE001
                print(f"{u['name']}: {type(exc).__name__} {str(exc)[:80]} — bekleniyor", flush=True)
                await asyncio.sleep(60)
        await asyncio.sleep(PAUSE)
    print(f"Bitti: {done} üniversite yeni çekildi.", flush=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--city", default="")
    asyncio.run(main(ap.parse_args().city))
