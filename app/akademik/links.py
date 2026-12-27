"""Institutions a university or a firm has published with (OpenAlex), read when the page asks for them."""
from __future__ import annotations

import asyncio
import json
import re
import time
from functools import lru_cache

import httpx

from . import industry
from .config import OPENALEX_PARAMS, ROOT, USER_AGENT
from .opportunities import match_university
from .suggest import _key, pool
from .text import fold

OPENALEX = "https://api.openalex.org"
STORE = ROOT / "data" / "links"
KEEP = 60 * 24 * 3600
KINDS = {"company": "firm", "education": "university"}


def _load(key: str):
    path = STORE / f"{key}.json"
    try:
        if time.time() - path.stat().st_mtime < KEEP:
            return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    return None


def _save(key: str, data) -> None:
    STORE.mkdir(parents=True, exist_ok=True)
    (STORE / f"{key}.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def _since() -> int:
    return int(time.strftime("%Y")) - 9


@lru_cache(maxsize=4096)
def uni_of_name(name: str) -> dict | None:
    """Our university of an OpenAlex institution name; an extra distinctive word means another institution."""
    return match_university(re.sub(r"\([^)]*\)", " ", name).strip())


@lru_cache(maxsize=1)
def _firms() -> dict[str, str]:
    return {_key(f["name"]): f["id"] for f in pool()[0]}


async def university(u: dict) -> dict:
    """Who shares publications with this university in the last eight years: firms, universities and other bodies."""
    from .universities import openalex_institutions
    key = f"uni-{u['id']}"
    if hit := _load(key):
        return hit
    inst = await openalex_institutions({u["id"]})
    if not inst:
        return {"firm": [], "university": [], "other": []}
    base = f"authorships.institutions.id:{inst[0]},publication_year:>{_since()}"
    async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
        async def groups(extra: str) -> list[dict]:
            r = await client.get(f"{OPENALEX}/works", params={"filter": base + extra, "group_by": "authorships.institutions.id", "per-page": 200, **OPENALEX_PARAMS})
            r.raise_for_status()
            return r.json().get("group_by") or []
        both = await asyncio.gather(groups(""), groups(",authorships.institutions.type:company"))
        ids = list(dict.fromkeys(g["key"].rsplit("/", 1)[-1] for part in (both[0][:150], both[1]) for g in part if g.get("key")))

        async def about(part: list[str]) -> list[dict]:
            r = await client.get(f"{OPENALEX}/institutions", params={"filter": "id:" + "|".join(part), "per-page": 50,
                                                                    "select": "id,display_name,type,country_code,homepage_url,lineage", **OPENALEX_PARAMS})
            r.raise_for_status()
            return r.json().get("results") or []
        info = {x["id"].rsplit("/", 1)[-1]: x for part in await asyncio.gather(*(about(ids[i:i + 50]) for i in range(0, len(ids), 50))) for x in part}
    # a firm's count comes from the works that carry it, so the larger of the two answers is the full one
    count: dict[str, int] = {}
    for part in both:
        for g in part:
            i = g["key"].rsplit("/", 1)[-1]
            count[i] = max(count.get(i, 0), g.get("count") or 0)
    out: dict[str, list] = {"firm": [], "university": [], "other": []}
    for i, x in info.items():
        if i == inst[0] or any(str(l).endswith("/" + inst[0]) for l in x.get("lineage") or []):
            continue  # the university itself and its own hospital or centre
        kind = KINDS.get(x.get("type"), "other")
        name = x.get("display_name") or ""
        row = {"name": re.sub(r"\s*\([^)]*\)$", "", name), "count": count.get(i, 0), "country": x.get("country_code") or "", "website": x.get("homepage_url") or "", "id": "",
               "works": f"https://openalex.org/works?filter=authorships.institutions.id:{inst[0]},authorships.institutions.id:{i}"}
        if kind == "university" and row["country"] == "TR" and (m := uni_of_name(name)):
            row |= {"id": m["id"], "name": m["name"], "logo": m["logo"]}
        elif kind == "firm" and row["country"] == "TR":
            row["id"] = _firms().get(_key(row["name"]), "")
        out[kind].append(row)
    for k, size in (("firm", 40), ("university", 40), ("other", 30)):
        out[k] = sorted(out[k], key=lambda x: (x["country"] != "TR" and k != "firm", -x["count"]))[:size]
    _save(key, out)
    return out


async def firm(f: dict) -> list[dict]:
    """Turkish universities with a publication whose address line names the firm."""
    key = f"firm-{f['id']}"
    if (hit := _load(key)) is not None:
        return hit
    brand = " ".join(industry._tokens(f["name"])[:2])
    if len(brand) < 5:  # a short brand can be a surname or a place
        return []
    async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
        r = await client.get(f"{OPENALEX}/works", params={"filter": f'raw_affiliation_strings.search:"{brand}",institutions.country_code:TR', "per-page": 200,
                                                          "select": "id,display_name,publication_year,doi,authorships", **OPENALEX_PARAMS})
        r.raise_for_status()
    pattern, unis = re.compile(r"\b" + re.escape(brand) + r"\b"), {}
    for w in r.json().get("results") or []:
        people = w.get("authorships") or []
        if not any(pattern.search(fold(s)) and "univers" not in fold(s) for a in people for s in a.get("raw_affiliation_strings") or []):
            continue
        here = {m["id"]: m for a in people for i in a.get("institutions") or [] if i.get("country_code") == "TR" and i.get("type") == "education"
                and (m := uni_of_name(i.get("display_name") or ""))}
        for uid, m in here.items():
            row = unis.setdefault(uid, {k: m.get(k, "") for k in ("id", "name", "city", "logo")} | {"count": 0, "works": []})
            row["count"] += 1
            row["works"].append({"title": w.get("display_name") or "", "year": w.get("publication_year"), "url": w.get("doi") or w["id"]})
    out = sorted(unis.values(), key=lambda x: -x["count"])
    for row in out:
        row["works"] = sorted(row["works"], key=lambda w: -(w["year"] or 0))[:12]
    _save(key, out)
    return out
