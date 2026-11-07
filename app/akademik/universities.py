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


async def suggest_firms(uid: str, sources: set[str] | None, city: str, q: str = "", fields: set[str] | None = None) -> dict:
    u = by_id(uid)
    pats = await uni_patents(u)
    weights = query_terms(q) if q.strip() else uni_terms(pats)
    out = rank_firms(weights, sources, city, fields=fields)
    # Her firma için en çok örtüşen üç patent (kanıt)
    for g in out["groups"]:
        for f in g["items"]:
            f["patents"] = _matching_patents(pats, set(f["matched"]))
    return out | {"university": u, "patent_total": pats["total"]}


def _matching_patents(pats: dict, terms: set[str], n: int = 3) -> list[dict]:
    scored = []
    for p in pats.get("items") or []:
        hit = terms & set(weigh([(patent_text(p), 1)]))
        if hit:
            scored.append((len(hit), p))
    return [p | {"hit": sorted(terms & set(weigh([(patent_text(p), 1)])))[:5]}
            for _, p in sorted(scored, key=lambda x: -x[0])[:n]]


async def _openalex_counts(query: str) -> dict[str, int]:
    """Firma terimleriyle son 8 yılda Türkiye'deki kurumların yayın sayısı (OpenAlex group_by)."""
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
    return {fold(g.get("key_display_name") or ""): g.get("count", 0) for g in r.json().get("group_by") or []}


def _uni_pubs(u: dict, counts: dict[str, int]) -> int:
    """OpenAlex kurum adı (çoğu İngilizce) ↔ YÖK adı: ayırt edici kelimelerin hepsi geçen en büyük sayı."""
    words = set(patents._norm(u["raw"]).split()) - patents.UNI_WORDS
    tr_en = {"teknik": "technical", "dogu": "east", "orta": "middle", "bogazici": "bogazici"}
    best = 0
    for name, n in counts.items():
        names = set(patents._norm(name).split())
        if words <= names or {tr_en.get(w, w) for w in words} <= names:
            best = max(best, n)
    return best


async def suggest_universities(firm: dict, query: str, city: str, fetch_missing: bool = True,
                               basis: set[str] | None = None, fields: set[str] | None = None) -> dict:
    use_pat, use_pub = not basis or "patent" in basis, not basis or "publication" in basis
    terms = firm_terms(firm, fields)
    unis = [u for u in all_universities() if not city or u["city"] == city]
    missing = [u for u in unis if patents._cache_load(f"uni-{u['id']}") is None]
    notes = []
    if missing and fetch_missing and city and use_pat:
        for u in missing[:12]:  # EPO sınırı: il başına en çok 12 yeni üniversite, sırayla
            try:
                await uni_patents(u)
            except Exception as exc:  # noqa: BLE001
                notes.append(f"EPO: {u['name']} patentleri alınamadı ({type(exc).__name__}).")
                break
            await asyncio.sleep(1.5)
    counts = await _openalex_counts(query) if use_pub else {}
    rows = []
    for u in unis:
        pats = patents._cache_load(f"uni-{u['id']}") if use_pat else None
        pubs = _uni_pubs(u, counts) if use_pub else 0
        score, matched, ev = 0.0, [], []
        if pats:
            score, matched = score_terms(uni_terms(pats), terms)
            ev = _matching_patents(pats, set(matched))
        score += min(pubs, 200) / 100
        if score <= 0.1:
            continue
        rows.append({"id": u["id"], "name": u["name"], "city": u["city"], "kind": u["kind"], "logo": u["logo"],
                     "website": u["website"], "score": round(score, 2), "matched": matched, "patents": ev,
                     "patent_total": None if pats is None else pats["total"], "publications": pubs})
    rows.sort(key=lambda r: -r["score"])
    left = sum(1 for u in unis if patents._cache_load(f"uni-{u['id']}") is None) if use_pat else 0
    if left:
        notes.append(f"{left} üniversitenin patentleri henüz alınmadı; bunlar yalnız yayın sayısıyla değerlendirildi.")
    return {"items": rows[:40], "total": len(rows), "notes": notes, "query": query}
