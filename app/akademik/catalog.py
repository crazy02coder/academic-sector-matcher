"""Browsable lists of firms and universities, and the numbers of the home page."""
from __future__ import annotations

import asyncio
import json
import time
from collections import Counter
from functools import lru_cache

import httpx

from . import iz, patents, pipeline, universities
from .config import OPENALEX_PARAMS, ROOT, USER_AGENT
from .opportunities import cordis
from .suggest import SOURCE_LABELS, _pool_keys, find_firms, firm_public, pool, split_list, tier_of
from .text import fold


def _facet(counts: Counter, limit: int = 0) -> list[dict]:
    return [{"name": k, "count": n} for k, n in counts.most_common(limit or None) if k]


def firms(q: str = "", cities: str = "", sectors: str = "", sources: str = "", parks: str = "", sort: str = "oncelik", page: int = 1, per: int = 24) -> dict:
    """Filters narrow the list; the count beside a choice is what stays when it is added to the other filters."""
    rows = pool()[0]
    if fold(q):
        order = {f["id"]: i for i, f in enumerate(find_firms(q, "", 2000))}
        rows = sorted((f for f in rows if f["id"] in order), key=lambda f: order[f["id"]])
    picks = {"cities": split_list(cities), "sectors": split_list(sectors), "sources": split_list(sources), "parks": split_list(parks)}

    def ok(f: dict, skip: str = "") -> bool:
        return all(k == skip or not want or want & set(f.get(k) or []) for k, want in picks.items())

    facets = {k: Counter(v for f in rows if ok(f, k) for v in set(f.get(k) or [])) for k in picks}
    hits = [f for f in rows if ok(f)]
    if sort == "ad":
        hits.sort(key=lambda f: fold(f["name"]))
    elif sort == "ab":
        hits.sort(key=lambda f: ("cordis" not in f["sources"], tier_of(f["sources"]), fold(f["name"])))
    elif not fold(q):
        hits.sort(key=lambda f: (tier_of(f["sources"]), not f["links"].get("website"), not f["described"], fold(f["name"])))
    per = max(6, min(per, 60))
    pages = max(1, -(-len(hits) // per))
    page = max(1, min(page, pages))
    return {"items": [firm_public(f) for f in hits[(page - 1) * per:page * per]], "total": len(hits), "page": page, "pages": pages,
            "facets": {"cities": _facet(facets["cities"]), "sectors": _facet(facets["sectors"]), "parks": _facet(facets["parks"], 80),
                       "sources": [{"name": k, "label": SOURCE_LABELS[k], "count": facets["sources"][k]} for k in SOURCE_LABELS if facets["sources"][k]]}}


VOLUMES = ROOT / "uni-volumes-2.json"


async def volumes() -> dict[str, int]:
    """Publications of every Turkish university in the last eight years, from the yearly counts of its own OpenAlex record;
    small universities count the same way as large ones. Kept for a month."""
    try:
        if VOLUMES.exists() and time.time() - VOLUMES.stat().st_mtime < 30 * 86400:
            return json.loads(VOLUMES.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    by_oa, since = {v: k for k, v in (await universities._oa_map()).items()}, int(time.strftime("%Y")) - 8
    ids, out = sorted(by_oa), {}
    try:
        async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
            pages = await asyncio.gather(*(client.get("https://api.openalex.org/institutions", params={
                "filter": f"openalex:{'|'.join(ids[i:i + 90])}", "select": "id,counts_by_year", "per-page": 90, **OPENALEX_PARAMS}) for i in range(0, len(ids), 90)))
        for r in pages:
            r.raise_for_status()
            for x in r.json().get("results") or []:
                out[by_oa[x["id"].rsplit("/", 1)[-1]]] = sum(y.get("works_count") or 0 for y in x.get("counts_by_year") or [] if y.get("year", 0) >= since)
    except (httpx.HTTPError, ValueError, KeyError):
        return out
    if out:
        VOLUMES.parent.mkdir(parents=True, exist_ok=True)
        VOLUMES.write_text(json.dumps(out), encoding="utf-8")
    return out


async def unis(q: str = "", city: str = "", kind: str = "", sort: str = "yayin") -> dict:
    vol, past = await volumes(), universities.partners()[0]
    base = [u for u in universities.all_universities() if not fold(q) or fold(q) in fold(u["name"])]
    places, kinds = split_list(city), split_list(kind)
    rows = []
    for u in base:
        if places and u["city"] not in places or kinds and u["kind"] not in kinds:
            continue
        saved = patents._cache_load(f"uni-{u['id']}")
        rows.append({k: u.get(k, "") for k in ("id", "name", "city", "kind", "website", "logo")}
                    | {"publications": vol.get(u["id"]), "patents": None if saved is None else saved["total"], "partners": len(past.get(u["id"]) or {})})
    keys = {"yayin": lambda u: -(u["publications"] or 0), "ortak": lambda u: -u["partners"], "patent": lambda u: -(u["patents"] or 0), "ad": lambda u: 0}
    rows.sort(key=lambda u: (keys.get(sort, keys["yayin"])(u), fold(u["name"])))
    return {"items": rows, "total": len(rows), "facets": {"cities": _facet(Counter(u["city"] for u in base if not kinds or u["kind"] in kinds)),
                                                         "kinds": _facet(Counter(u["kind"] for u in base if not places or u["city"] in places))}}


def home() -> dict:
    """Counts of the data the site really holds, and one real past partnership chain for the film."""
    rows = pool()[0]
    past = universities.partners()[0]
    cities: dict[str, dict] = {}
    for f in rows:
        for c in set(f["cities"]):
            cities.setdefault(c, {"firms": 0, "universities": 0})["firms"] += 1
    for u in universities.all_universities():
        if u["city"]:
            cities.setdefault(u["city"], {"firms": 0, "universities": 0})["universities"] += 1
    keys = _pool_keys()[0]
    links = Counter()
    where = {u["id"]: u["city"] for u in universities.all_universities()}
    by_key = _by_key()
    for uid, firms_ in past.items():
        for key, projects in firms_.items():
            if key in keys and where.get(uid) and by_key.get(key):
                links[(where[uid], by_key[key])] += len(projects)
    return {"firms": len(rows), "universities": len(universities.all_universities()), "people": len(pipeline.saved()),
            "projects": len((cordis() or {}).get("projects") or {}), "academic_source": iz.available(),
            "cities": [{"city": c, **n} for c, n in cities.items()],
            "links": [{"a": a, "b": b, "count": n} for (a, b), n in links.most_common(160) if a != b]}


@lru_cache(maxsize=1)
def _by_key() -> dict[str, str]:
    from .suggest import _key
    return {_key(f["name"]): f["cities"][0] for f in pool()[0] if f["cities"]}
