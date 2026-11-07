"""Firmaya akademisyen önerisi (yapay zekâsız).

Üç kaynak, her öneride gerekçesiyle:
  1. Ortak yayın: OpenAlex'te adresinde firma adı geçen yazarla aynı yayında olan Türkiye'deki üniversite akademisyenleri.
  2. Konu: firmanın alan terimleriyle OpenAlex'te son yıllarda Türkiye'den yayın yapan üniversite akademisyenleri.
  3. Bu uygulamada profili çıkarılmış akademisyenler (firma önerisiyle aynı puan).
"""
from __future__ import annotations

import re
import time
from collections import defaultdict

import httpx

from . import industry, pipeline
from .config import OPENALEX_PARAMS, USER_AGENT
from .suggest import score_profile
from .text import TR_EN, fold

OPENALEX = "https://api.openalex.org"
SECTOR_EN = {
    "Yazılım": "software, machine learning, artificial intelligence, data analytics",
    "Bilgisayar ve İletişim Teknolojileri": "computer networks, cyber security, software engineering, cloud computing",
    "Elektronik": "embedded systems, electronic circuits, signal processing, antenna",
    "Savunma Sanayi": "radar, electronic warfare, guidance, defense systems",
    "Silah ve Mühimmat İmalatı": "ballistics, ammunition, energetic materials",
    "Havacılık": "aerospace, aircraft, aerodynamics, unmanned aerial vehicle",
    "Telekomünikasyon": "wireless communication, 5G, telecommunication networks",
    "Medya ve İletişim": "digital media, communication",
    "Makine ve Teçhizat İmalatı": "mechanical design, manufacturing, machining, vibration",
    "Otomotiv": "automotive, electric vehicle, battery, powertrain",
    "Otomotiv Yan Sanayi": "automotive components, vehicle, materials",
    "Otomotiv Tasarımı ve Mühendislik": "vehicle design, automotive engineering",
    "Kimya": "chemistry, polymer, catalysis, synthesis",
    "İlaç": "pharmaceutical, drug formulation, pharmacology",
    "Sağlık": "health, clinical, medical",
    "Medikal": "biomedical device, medical device, implant",
    "Enerji": "renewable energy, solar, wind, power systems, battery",
    "Gıda Sanayi": "food science, food processing, nutrition",
    "Tarım": "agriculture, plant, soil, seed",
    "Tekstil": "textile, fiber, fabric",
    "Demir ve Demir Dışı Metaller": "metallurgy, alloy, steel",
    "Dökümcülük": "casting, metallurgy",
    "Lastik-Plastik-Kauçuk": "polymer, rubber, composite",
    "İklimlendirme": "HVAC, heat transfer, refrigeration",
    "Dayanıklı Tüketim Malları": "home appliance, heat transfer, electric motor",
    "İnşaat": "construction, structural engineering, concrete, earthquake",
    "Mühendislik/Mimarlık Faaliyetleri": "engineering design, architecture, structural",
    "Bankacılık ve Finans": "finance, banking, risk, fintech",
    "Ulaştırma ve Lojistik": "logistics, supply chain, transportation, optimization",
    "Denizcilik": "maritime, ship, marine engineering",
    "Seramik ve Refrakter": "ceramic, refractory",
    "Cam ve Cam Ürünleri": "glass",
    "Madencilik": "mining, geology",
    "Petrol ve Petrol Ürünleri": "petroleum, refinery",
}


def default_query(firm: dict) -> str:
    """Önerilen arama terimleri: sektörün İngilizce karşılıkları ve açıklamadaki sözlükte bulunan kelimeler."""
    terms = []
    for sector in firm.get("sectors", []):
        terms += [t.strip() for t in SECTOR_EN.get(sector, "").split(",") if t.strip()]
    for text in firm.get("texts", []):
        for word in fold(text).split():
            if word in TR_EN and TR_EN[word] not in terms and len(TR_EN[word]) > 3:
                terms.append(TR_EN[word])
    return ", ".join(dict.fromkeys(terms))[:300]


def _tr_university(a: dict) -> dict | None:
    return next((i for i in a.get("institutions") or [] if i.get("country_code") == "TR" and i.get("type") == "education"), None)


def _add(people: dict, a: dict, uni: dict, work: dict, reason: str, weight: float):
    author = a.get("author") or {}
    key = author.get("id") or fold(author.get("display_name") or "")
    if not key or not author.get("display_name"):
        return
    p = people.setdefault(key, {"name": author["display_name"], "openalex": author.get("id", ""), "orcid": author.get("orcid") or "",
                                "institution": uni.get("display_name", ""), "score": 0.0, "coauthor": [], "topic": []})
    bucket = p[reason]
    if len(bucket) < 4 and not any(w["title"] == work["title"] for w in bucket):
        bucket.append(work)
    p["score"] += weight


async def from_openalex(firm: dict, query: str) -> tuple[dict, list[str]]:
    people, notes = {}, []
    brand = " ".join(industry._tokens(firm["name"])[:2])
    year = int(time.strftime("%Y")) - 8
    async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
        # 1) Ortak yayın: tek kısa kelimelik markalar (soyadı/şehir olabilir) atlanır
        if len(brand) >= 5:
            r = await client.get(f"{OPENALEX}/works", params={
                "filter": f'raw_affiliation_strings.search:"{brand}",institutions.country_code:TR', "per-page": 100,
                "select": "id,display_name,publication_year,doi,authorships", **OPENALEX_PARAMS})
            if r.status_code == 200:
                pattern = re.compile(r"\b" + re.escape(brand) + r"\b")
                for w in r.json().get("results") or []:
                    auths = w.get("authorships") or []
                    if not any(pattern.search(fold(s)) and not re.search(r"univers|universit", fold(s))
                               for a in auths for s in a.get("raw_affiliation_strings") or []):
                        continue
                    work = {"title": w.get("display_name") or "", "year": w.get("publication_year"), "url": w.get("doi") or w["id"]}
                    for a in auths:
                        if (uni := _tr_university(a)):
                            _add(people, a, uni, work, "coauthor", 5)
            else:
                notes.append(f"OpenAlex ortak yayın araması yanıt vermedi (HTTP {r.status_code}).")
        # 2) Konu
        terms = [t.strip() for t in query.split(",") if t.strip()][:8]
        if terms:
            r = await client.get(f"{OPENALEX}/works", params={
                "search": " OR ".join(f'"{t}"' if " " in t else t for t in terms),
                "filter": f"institutions.country_code:TR,publication_year:>{year - 1}", "per-page": 100,
                "select": "id,display_name,publication_year,doi,authorships", **OPENALEX_PARAMS})
            if r.status_code == 200:
                for w in r.json().get("results") or []:
                    work = {"title": w.get("display_name") or "", "year": w.get("publication_year"), "url": w.get("doi") or w["id"]}
                    for a in w.get("authorships") or []:
                        if (uni := _tr_university(a)):
                            _add(people, a, uni, work, "topic", 1)
            else:
                notes.append(f"OpenAlex konu araması yanıt vermedi (HTTP {r.status_code}).")
    return people, notes


async def suggest(firm: dict, query: str, limit: int = 40) -> dict:
    people, notes = await from_openalex(firm, query)
    rows = sorted(people.values(), key=lambda p: -p["score"])[:limit]
    saved = []
    for item in pipeline.saved():
        result = pipeline.load(item["id"])
        if not result:
            continue
        score, matched = score_profile(result, firm)
        if score > 0.15:
            saved.append({**item, "score": round(score, 2), "matched": matched})
    saved.sort(key=lambda p: -p["score"])
    return {"firm": {k: firm.get(k) for k in ("id", "name", "cities", "sectors", "parks", "summary", "links")},
            "query": query, "people": rows, "saved": saved[:20], "notes": notes}
