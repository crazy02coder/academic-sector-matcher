"""İl başına akademisyen sayısı (Firma→Akademisyen haritası).

Kaynak: OpenAlex yazar kayıtları, son bilinen kurumu Türkiye'deki bir yükseköğretim kurumu olanlar
(group_by=last_known_institutions.id). Her OpenAlex kurumu YÖK üniversite listesindeki üniversiteyle
ayırt edici kelimelerle eşleştirilir (universities._uni_pubs); il YÖK listesinden gelir.
Sonuç data/akademisyen_il.json içinde 60 gün saklanır; istek yalnız harita açılınca ve dosya yoksa/eskiyse gider.
"""
from __future__ import annotations

import json
import time

import httpx

from .config import OPENALEX_PARAMS, PROJECT, USER_AGENT
from .text import fold

PATH = PROJECT / "data" / "akademisyen_il.json"
MAX_AGE = 60 * 86400
OPENALEX = "https://api.openalex.org"


async def _groups(client: httpx.AsyncClient) -> list[dict]:
    rows: list[dict] = []
    for flt in ("last_known_institutions.country_code:TR,last_known_institutions.type:education",
                "last_known_institutions.country_code:TR"):
        rows, cursor = [], "*"
        for _ in range(4):  # 200'lük sayfalar; Türkiye'de ~210 üniversite
            r = await client.get(f"{OPENALEX}/authors", params={"filter": flt, "group_by": "last_known_institutions.id",
                                                                  "per-page": 200, "cursor": cursor, **OPENALEX_PARAMS})
            if r.status_code != 200:
                rows = []
                break
            data = r.json()
            rows += data.get("group_by") or []
            cursor = (data.get("meta") or {}).get("next_cursor")
            if not cursor:
                break
        if rows:
            return rows
    return rows


async def build() -> dict:
    from . import universities
    async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
        groups = await _groups(client)
    if not groups:
        raise RuntimeError("OpenAlex akademisyen sayıları alınamadı.")
    counts = {fold(g.get("key_display_name") or ""): (int(g.get("count") or 0), (g.get("key") or "").rsplit("/", 1)[-1])
              for g in groups if g.get("key_display_name")}
    unis, cities = [], {}
    for u in universities.all_universities():
        n, oid = universities._uni_pubs(u, counts)
        if not n or not u.get("city"):
            continue
        unis.append({"id": u["id"], "name": u["name"], "city": u["city"], "kind": u.get("kind", ""), "count": n, "openalex": oid})
        cities[u["city"]] = cities.get(u["city"], 0) + n
    data = {"ts": time.time(), "source": "OpenAlex yazar kayıtları (son bilinen kurum) · YÖK üniversite listesi",
            "date": time.strftime("%Y-%m-%d"), "total": sum(cities.values()),
            "cities": [{"city": c, "count": n} for c, n in sorted(cities.items(), key=lambda x: -x[1])],
            "universities": sorted(unis, key=lambda x: -x["count"])}
    PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    tmp.replace(PATH)
    return data


async def city_map() -> dict:
    try:
        saved = json.loads(PATH.read_text(encoding="utf-8"))
        if time.time() - saved.get("ts", 0) < MAX_AGE and saved.get("cities"):
            return saved
    except (OSError, ValueError):
        saved = None
    try:
        return await build()
    except (httpx.HTTPError, RuntimeError, ValueError):
        if saved and saved.get("cities"):
            return saved  # eski kayıt, hiç yoktan iyidir
        raise
