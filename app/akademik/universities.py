"""Üniversite ↔ firma eşleştirme. Üniversitenin konu profili: başvuru sahibi olduğu patentler (EPO).

Üniversite → Firma: patent başlıkları, özetleri ve IPC sınıfları firma havuzunda puanlanır (suggest.rank_firms).
Firma → Üniversite: firmanın terimleri her üniversitenin patent profiliyle karşılaştırılır; ek olarak OpenAlex'te bu
konularda Türkiye'den yayın yapan üniversitelerin yayın sayısı gösterilir.
"""
from __future__ import annotations

import asyncio
import json
import re
from collections import Counter
from functools import lru_cache

import httpx

from . import patents
from .config import OPENALEX_PARAMS, PROJECT, USER_AGENT
from .suggest import firm_terms, patent_text, query_terms, rank_firms, score_terms, weigh
from .text import fold

OPENALEX = "https://api.openalex.org"


@lru_cache(maxsize=1)
def all_universities() -> list[dict]:
    return json.loads((PROJECT / "data" / "universiteler.json").read_text(encoding="utf-8"))["universities"]


def by_id(uid: str) -> dict | None:
    return next((u for u in all_universities() if u["id"] == uid), None)


def cities() -> list[str]:
    return sorted({u["city"] for u in all_universities() if u["city"]}, key=fold)


def search(q: str = "", city: str = "") -> list[dict]:
    q = fold(q)
    out = [u for u in all_universities() if (not q or q in fold(u["name"])) and (not city or u["city"] == city)]
    for u in out:
        cached = patents._cache_load(f"uni-{u['id']}")
        u["patents"] = None if cached is None else cached["total"]
    return sorted(out, key=lambda u: (u["kind"] != "Devlet", fold(u["name"])))


async def uni_patents(u: dict) -> dict:
    return await patents.university_patents(u["raw"], u["id"])


def uni_terms(pats: dict) -> Counter:
    return weigh([(patent_text(p), 1) for p in pats.get("items") or []], "universite university")


async def suggest_firms(uid: str, sources: set[str] | None, city: str, q: str = "", fields: set[str] | None = None,
                        only: set[str] | None = None) -> dict:
    u = by_id(uid)
    pats = await uni_patents(u)
    weights = query_terms(q) if q.strip() else uni_terms(pats)
    out = rank_firms(weights, sources, city, fields=fields, only=only)
    # Her firma için en çok örtüşen üç patent (kanıt)
    for g in out["groups"]:
        for f in g["items"]:
            f["patents"] = _matching_patents(pats, set(f["matched"]))
    return out | {"university": u, "patent_total": pats["total"]}


def _matching_patents(pats: dict, terms: set[str], n: int = 3) -> list[dict]:
    """Konu terimlerinden en az ikisini (tek terim varsa onu) taşıyan patentler; tek genel kelimeyle eşleşen gösterilmez."""
    need = 2 if len(terms) >= 2 else 1
    scored = []
    for p in pats.get("items") or []:
        hit = terms & set(weigh([(patent_text(p), 1)]))
        if len(hit) >= need:
            scored.append((len(hit), p))
    return [p | {"hit": sorted(terms & set(weigh([(patent_text(p), 1)])))[:5]}
            for _, p in sorted(scored, key=lambda x: -x[0])[:n]]


def _search(query: str) -> str:
    terms = [t.strip() for t in query.split(",") if t.strip()][:8]
    return " OR ".join(f'"{t}"' if " " in t else t for t in terms)


async def _uni_works(query: str, ids: dict[str, str], per: int = 6) -> dict[str, list[dict]]:
    """Önerilen üniversitelerin bu konudaki örnek yayınları — tek OpenAlex isteğiyle (kurum kimlikleri OR'lanır).
    ids: üniversite kimliği → OpenAlex kurum kimliği."""
    if not ids or not _search(query):
        return {}
    import time
    back = {v: k for k, v in ids.items()}
    try:
        async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
            r = await client.get(f"{OPENALEX}/works", params={
                "search": _search(query),
                "filter": f"authorships.institutions.id:{'|'.join(list(back)[:50])},publication_year:>{int(time.strftime('%Y')) - 9}",
                "per-page": 200, "select": "id,display_name,publication_year,doi,authorships", **OPENALEX_PARAMS})
    except httpx.HTTPError:
        return {}
    if r.status_code != 200:
        return {}
    out: dict[str, list[dict]] = {}
    for w in r.json().get("results") or []:
        if not w.get("display_name"):
            continue
        names: dict[str, list[str]] = {}  # üniversite → bu yayındaki o üniversiteden yazarlar
        for a in w.get("authorships") or []:
            for inst in a.get("institutions") or []:
                uid = back.get((inst.get("id") or "").rsplit("/", 1)[-1])
                if uid:
                    names.setdefault(uid, []).append((a.get("author") or {}).get("display_name") or "")
        for uid, who in names.items():
            if len(out.setdefault(uid, [])) < per:
                out[uid].append({"title": w["display_name"], "year": w.get("publication_year"), "url": w.get("doi") or w["id"],
                                 "authors": [x for x in dict.fromkeys(who) if x][:3]})
    return out


_OA_INST: dict[str, str] = {}


async def openalex_institutions(uids: set[str]) -> list[str]:
    """YÖK üniversitesi → OpenAlex kurum kimliği (ad araması + ayırt edici kelime kontrolü); bellekte saklanır."""
    out = []
    async with httpx.AsyncClient(timeout=30, headers={"User-Agent": USER_AGENT}) as client:
        for uid in list(uids)[:12]:
            if uid not in _OA_INST:
                u = by_id(uid)
                if not u:
                    continue
                try:
                    r = await client.get(f"{OPENALEX}/institutions", params={
                        "search": u["name"], "filter": "country_code:TR", "per-page": 5, "select": "id,display_name", **OPENALEX_PARAMS})
                    rows = r.json().get("results") or [] if r.status_code == 200 else []
                except httpx.HTTPError:
                    rows = []
                counts = {fold(x.get("display_name") or ""): (1, (x.get("id") or "").rsplit("/", 1)[-1]) for x in rows}
                _OA_INST[uid] = _uni_pubs(u, counts)[1]
            if _OA_INST.get(uid):
                out.append(_OA_INST[uid])
    return out


async def _openalex_counts(query: str) -> dict[str, tuple[int, str]]:
    """Firma terimleriyle son 8 yılda Türkiye'deki kurumların yayın sayısı ve OpenAlex kurum kimliği (group_by)."""
    terms = [t.strip() for t in query.split(",") if t.strip()][:8]
    if not terms:
        return {}
    import time
    async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
        r = await client.get(f"{OPENALEX}/works", params={
            "search": " OR ".join(f'"{t}"' if " " in t else t for t in terms),
            "filter": f"institutions.country_code:TR,publication_year:>{int(time.strftime('%Y')) - 9}",
            "group_by": "authorships.institutions.id", "per-page": 200, **OPENALEX_PARAMS})
    if r.status_code != 200:
        return {}
    return {fold(g.get("key_display_name") or ""): (g.get("count", 0), (g.get("key") or "").rsplit("/", 1)[-1])
            for g in r.json().get("group_by") or []}


def _uni_pubs(u: dict, counts: dict[str, tuple[int, str]]) -> tuple[int, str]:
    """OpenAlex kurum adı (çoğu İngilizce) ↔ YÖK adı: ayırt edici kelimelerin hepsi geçen en büyük sayı ve kurum kimliği."""
    words = set(patents._norm(u["raw"]).split()) - patents.UNI_WORDS
    tr_en = {"teknik": "technical", "dogu": "east", "orta": "middle", "bogazici": "bogazici"}
    best = (0, "")
    for name, (n, oid) in counts.items():
        names = set(patents._norm(name).split())
        if (words <= names or {tr_en.get(w, w) for w in words} <= names) and n > best[0]:
            best = (n, oid)
    return best


async def suggest_universities(firm: dict, query: str, city: str, fetch_missing: bool = True,
                               basis: set[str] | None = None, fields: set[str] | None = None,
                               only: set[str] | None = None) -> dict:
    """city: bir ya da virgülle birden çok il. only: kullanıcının kendi önerdiği üniversiteler — sistemin bulduklarına ek
    olarak ayrı listede, puanı düşük olsa da, il süzgecine takılmadan gösterilir."""
    use_pat, use_pub = not basis or "patent" in basis, not basis or "publication" in basis
    terms = firm_terms(firm, fields)
    cities = {x.strip() for x in (city or "").split(",") if x.strip()}
    only = only or set()
    unis = [u for u in all_universities() if u["id"] in only or not cities or u["city"] in cities]
    missing = sorted((u for u in unis if patents._cache_load(f"uni-{u['id']}") is None), key=lambda u: u["id"] not in only)
    notes = []
    if missing and fetch_missing and (cities or only) and use_pat:
        for u in missing[:12]:  # EPO sınırı: il başına en çok 12 yeni üniversite, sırayla
            try:
                await uni_patents(u)
            except Exception as exc:  # noqa: BLE001
                notes.append(f"EPO: {u['name']} patentleri alınamadı ({type(exc).__name__}).")
                break
            await asyncio.sleep(1.5)
    counts = await _openalex_counts(query) if use_pub else {}
    rows, mine, oa = [], [], {}
    for u in unis:
        pats = patents._cache_load(f"uni-{u['id']}") if use_pat else None
        pubs, oa[u["id"]] = _uni_pubs(u, counts) if use_pub else (0, "")
        score, matched, ev = 0.0, [], []
        if pats:
            score, matched = score_terms(uni_terms(pats), terms)
            ev = _matching_patents(pats, set(matched))
        score += min(pubs, 200) / 100
        picked = u["id"] in only
        if score <= 0.1 and not picked:
            continue
        (mine if picked else rows).append({"id": u["id"], "name": u["name"], "city": u["city"], "kind": u["kind"], "logo": u["logo"],
                                           "website": u["website"], "score": round(score, 2), "matched": matched, "patents": ev,
                                           "patent_total": None if pats is None else pats["total"], "publications": pubs})
    rows.sort(key=lambda r: -r["score"])
    mine.sort(key=lambda r: -r["score"])
    if use_pub:  # gösterilen üniversitelerin eşleşen yayınları (kanıt): patent şart değil, yayın da eşleşmedir
        shown = [r for r in mine + rows[:40] if r["publications"] and oa.get(r["id"])][:50]
        works = await _uni_works(query, {r["id"]: oa[r["id"]] for r in shown})
        for r in mine + rows[:40]:
            r["works"] = works.get(r["id"], [])
    left = sum(1 for u in unis if patents._cache_load(f"uni-{u['id']}") is None) if use_pat else 0
    if left:
        notes.append(f"{left} üniversitenin patentleri henüz alınmadı; bunlar yalnız yayın sayısıyla değerlendirildi.")
    return {"items": rows[:40], "total": len(rows), "picked": mine, "notes": notes, "query": query}
