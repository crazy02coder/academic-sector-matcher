"""Support programmes that take any topic (TÜBİTAK 2209-A/B, 1505, 1501...) and TEKNOFEST contests that a topic fits.

The facts and dates come from the official pages and are kept in data/programlar.json. A programme whose last known call has
closed says so, and a contest without an announced calendar says that too: no date is guessed.
"""
from __future__ import annotations

import json
import time
from functools import lru_cache
from pathlib import Path

FILE = Path(__file__).resolve().parents[2] / "data" / "programlar.json"


@lru_cache(maxsize=1)
def _read() -> dict:
    return json.loads(FILE.read_text(encoding="utf-8"))


def _day(iso: str) -> str:
    return ".".join(reversed(iso.split("-")))


def programs() -> list[dict]:
    today, out = time.strftime("%Y-%m-%d"), []
    for p in _read()["programs"]:
        if p.get("always"):
            state, date = "open", "Sürekli açık, yılın her günü başvurulur"
        elif today <= p["close"]:
            state, date = "open", f"Son başvuru {_day(p['close'])}"
        else:
            state, date = "wait", f"Bilinen son çağrı {_day(p['close'])} günü kapandı. {p['again']}; yeni tarihi program sayfasından izleyin"
        out.append({k: p.get(k, "") for k in ("id", "code", "title", "url", "who", "support", "firm", "for")} | {"source": "TÜBİTAK", "state": state, "date": date})
    return sorted(out, key=lambda p: p["state"] != "open")


def contests() -> list[dict]:
    today, out = time.strftime("%Y-%m-%d"), []
    for c in _read()["contests"]:
        close = c.get("close")
        if close and today <= close:
            state, date = "open", f"Son başvuru {_day(close)}"
        elif close:
            state, date = "wait", f"Başvuru {_day(close)} günü kapandı"
        else:
            state, date = "wait", f"En son {c['last']} yılında yapıldı ({c['finalists']} finalist takım). Yeni başvuru tarihi yarışma sayfasında duyurulur"
        out.append({"id": c["id"], "title": c["title"], "url": c["url"], "terms": c["terms"], "source": "TEKNOFEST", "code": "", "state": state, "date": date,
                    "text": f"{c['title']}. Konular: {', '.join(c['terms'])}."})
    return out


def shape(contest: dict, matched: list[str], score: float) -> dict:
    return {k: contest[k] for k in ("id", "title", "url", "source", "code", "state", "date")} | {"matched": matched[:6], "score": round(score, 2)}
