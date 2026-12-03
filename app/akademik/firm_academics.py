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

import json
from collections import Counter

from . import industry, patents, pipeline
from .config import OPENALEX_PARAMS, USER_AGENT
from .suggest import firm_terms, is_social, patent_text, score_profile, score_terms, weigh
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


def default_query(firm: dict, fields: set[str] | None = None) -> str:
    """Önerilen arama terimleri: sektörün İngilizce karşılıkları ve seçilen alanlarda sözlükte bulunan kelimeler."""
    terms = []
    if not fields or "sector" in fields:
        for sector in firm.get("sectors", []):
            terms += [t.strip() for t in SECTOR_EN.get(sector, "").split(",") if t.strip()]
    texts = firm.get("texts", []) if not fields else [t for k in fields for t in firm.get("field_texts", {}).get(k, [])]
    for text in texts:
        for word in fold(text).split():
            if word in TR_EN and TR_EN[word] not in terms and len(TR_EN[word]) > 3:
                terms.append(TR_EN[word])
    if len(terms) < 4:  # az terim çıktıysa (ör. yalnız AB proje başlığı olan kuruluş) geniş sözlük ve proje dili de kullanılır
        terms += _extra_terms(texts + [firm.get("name") or ""], set(terms))
    if not terms:  # metin de sözlük de boşsa: adındaki iş alanı ("X Bilişim" → software)
        terms = [NAME_EN[w] for w in fold(firm.get("name") or "").split() if w in NAME_EN]
    return ", ".join(dict.fromkeys(terms))[:300]


# Tanıtım metni olmayan firmalarda adındaki iş alanı kelimesi (yalnız ad için; Fırsatlar eşleşmesini etkilemez)
NAME_EN = {"bilisim": "software", "muhendislik": "engineering", "games": "game", "oyun": "game", "finansal": "finance",
           "finans": "finance", "medya": "media", "kozmetik": "cosmetics", "makina": "machinery", "reklam": "advertising",
           "reklamcilik": "advertising", "odeme": "payment", "pazarlama": "marketing", "endustri": "industrial",
           "magazacilik": "retail", "yapi": "construction", "yayincilik": "publishing", "mimarlik": "architecture",
           "elektromekanik": "electromechanical", "kimya": "chemistry", "lojistik": "logistics", "egitim": "education"}


def _extra_terms(texts: list[str], have: set[str], limit: int = 8) -> list[str]:
    """Türkçe kelime → kavram sözlüğündeki İngilizce karşılık ("Maden" → mining); İngilizce kelime hem sözlükte kavram
    hem en az iki CORDIS projesinde geçiyorsa olduğu gibi ("hydrogen"). Dolgu ve yer adları atılır."""
    from .concepts import FILLER, _stems, _table, label
    from .opportunities import cordis
    table, vocab = _table(), (cordis() or {}).get("cdf") or {}
    found, plain = [], []
    for text in texts:
        for word in re.findall(r"[^\W\d_]{3,}", text or ""):
            for t in _stems(word):
                if t in FILLER:
                    continue
                if t in table:
                    found += [label(c) for c in table[t][:1]]
                elif vocab.get(t, 0) >= 2 and len(t) > 3 and fold(word) == word.lower():
                    plain.append(word.lower())
    known = {c for v in table.values() for c in v}  # düz İngilizce kelime yalnız sözlükteki bir kavramsa ("hydrogen" evet, "shore" hayır)
    plain = [w for w in plain if any(t in known for t in _stems(w))]
    out = [w for w in dict.fromkeys(found + plain) if w not in have]
    return out[:limit]


def _tr_university(a: dict) -> dict | None:
    return next((i for i in a.get("institutions") or [] if i.get("country_code") == "TR" and i.get("type") == "education"), None)


def _add(people: dict, a: dict, uni: dict, work: dict, reason: str, weight: float):
    author = a.get("author") or {}
    key = author.get("id") or fold(author.get("display_name") or "")
    if not key or not author.get("display_name"):
        return
    p = people.setdefault(key, {"name": author["display_name"], "openalex": author.get("id", ""), "orcid": author.get("orcid") or "",
                                "institution": uni.get("display_name", ""), "score": 0.0, "coauthor": [], "topic": [], "patent": []})
    bucket = p[reason]
    if len(bucket) < 4 and not any(w["title"] == work["title"] for w in bucket):
        bucket.append(work)
    p["score"] += weight


OA_TYPES = {"article": "article|review|preprint", "book": "book|book-chapter", "thesis": "dissertation"}


def _type_filters(basis: set[str] | None) -> list[str]:
    """OpenAlex konu araması için ek süzgeçler (her biri ayrı sorgu). Bildiriler: kaynak türü konferans."""
    if not basis or {"article", "proceeding", "book", "thesis"} <= basis:
        return [""]
    out = []
    types = "|".join(OA_TYPES[k] for k in ("article", "book", "thesis") if k in basis)
    if types:
        out.append(f",type:{types}")
    if "proceeding" in basis:
        out.append(",primary_location.source.type:conference")
    return out


# Sosyal bilim ağırlıklı firma terimleri: bunlar sorgunun yarısından azsa sosyal bilim yayınları elenir
# ("robot, automation" diye arayınca "otomasyonun istihdama etkisi" gibi iktisat makaleleri gelmesin)
SOCIAL = {"finance", "financial", "banking", "insurance", "marketing", "economics", "economy", "tourism", "education",
          "training", "management", "logistics", "retail", "law", "legal", "media", "advertising", "cultural", "heritage",
          "psychology", "consumer", "consumption", "publishing", "architecture", "migration"}


def _social_ok(terms: list[str]) -> bool:
    hits = sum(1 for t in terms if set(t.lower().split()) & SOCIAL)
    return bool(terms) and hits * 2 >= len(terms)


async def topic_search(client, terms: list[str], basis: set[str] | None, people: dict, notes: list[str],
                       inst: list[str] | None = None) -> None:
    """OpenAlex konu araması: terimlerle son yıllarda yayın yapan Türkiye üniversitelerindeki yazarlar (firma gerektirmez)."""
    year = int(time.strftime("%Y")) - 8
    filters = _type_filters(basis) if (not basis or basis & {"article", "proceeding", "book", "thesis"}) else []
    for extra in filters if terms else []:
        r = await client.get(f"{OPENALEX}/works", params={
            "search": " OR ".join(f'"{t}"' if " " in t else t for t in terms),
            "filter": f"institutions.country_code:TR,publication_year:>{year - 1}{extra}"
                      + (f",authorships.institutions.id:{'|'.join(inst)}" if inst else ""), "per-page": 100,
            "select": "id,display_name,publication_year,doi,authorships,type,primary_topic", **OPENALEX_PARAMS})
        if r.status_code == 200:
            social = _social_ok(terms)
            for w in r.json().get("results") or []:
                domain = (((w.get("primary_topic") or {}).get("domain") or {}).get("display_name") or "")
                if domain == "Social Sciences" and not social:
                    continue
                work = {"title": w.get("display_name") or "", "year": w.get("publication_year"), "url": w.get("doi") or w["id"],
                        "type": w.get("type") or ""}
                for a in w.get("authorships") or []:
                    if (uni := _tr_university(a)):
                        _add(people, a, uni, work, "topic", 1)
        else:
            notes.append(f"OpenAlex konu araması yanıt vermedi (HTTP {r.status_code}).")


async def from_openalex(firm: dict, query: str, basis: set[str] | None = None,
                       inst: list[str] | None = None) -> tuple[dict, list[str]]:
    people, notes = {}, []
    brand = " ".join(industry._tokens(firm["name"])[:2])
    year = int(time.strftime("%Y")) - 8
    async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
        # 1) Ortak yayın: tek kısa kelimelik markalar (soyadı/şehir olabilir) atlanır
        if len(brand) >= 5 and (not basis or "coauthor" in basis):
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
        await topic_search(client, [t.strip() for t in query.split(",") if t.strip()][:8], basis, people, notes, inst)
    return people, notes


def from_patents(firm: dict, people: dict, fields: set[str] | None = None) -> int:
    """Önbellekteki üniversite patentlerinden firmanın konusuna yakın olanların buluş sahipleri (EPO)."""
    terms, n = firm_terms(firm, fields), 0
    unis = {u["raw"]: u for u in json.loads((patents.PROJECT / "data" / "universiteler.json").read_text(encoding="utf-8"))["universities"]}
    for path in patents.CACHE_DIR.glob("uni-*.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except ValueError:
            continue
        uid = path.stem[4:]
        uni = next((u for u in unis.values() if u["id"] == uid), None)
        for p in data.get("items") or []:
            score, matched = score_terms(weigh([(patent_text(p), 1)]), terms)
            if score < 1.2 or len(matched) < 2:
                continue
            n += 1
            work = {"title": p.get("title") or "", "year": p.get("year"), "url": p.get("url") or "", "matched": matched[:4]}
            for inv in p.get("inventors") or []:
                name = _inventor_name(inv)
                if not name:
                    continue
                key = next((k for k, v in people.items() if patents.same_person(v["name"], name)), "pat:" + fold(name))
                person = people.setdefault(key, {"name": name, "openalex": "", "orcid": "", "institution": uni["name"] if uni else "",
                                                 "score": 0.0, "coauthor": [], "topic": [], "patent": []})
                person.setdefault("patent", [])
                if len(person["patent"]) < 4 and not any(w["title"] == work["title"] for w in person["patent"]):
                    person["patent"].append(work)
                    person["score"] += 2 + min(score, 4) / 2
    return n


def _inventor_name(raw: str) -> str:
    """EPO "SARIKOC, Selcuk" → "Selcuk Sarikoc"."""
    raw = re.sub(r"\[[A-Z]{2}\]", "", raw).strip(" ,")
    if "," in raw:
        last, first = [x.strip() for x in raw.split(",", 1)]
        raw = f"{first} {last}"
    return " ".join(w.capitalize() for w in raw.split()) if len(raw.split()) >= 2 else ""


async def suggest(firm: dict, query: str, limit: int = 40, basis: set[str] | None = None, unis: set[str] | None = None,
                  fields: set[str] | None = None) -> dict:
    inst, pre = None, []
    if unis:  # üniversite seçildiyse konu araması doğrudan o kurumlarda yapılır (Türkiye geneli ilk 100'de kaybolmasın)
        from .universities import openalex_institutions
        found = await openalex_institutions(unis)
        if len(found) == len(unis):
            inst = found
        else:  # biri bile bulunamazsa o kurum dışarıda kalmasın: Türkiye geneli arama + kurum süzgeci
            pre.append("Seçilen üniversitelerden birinin OpenAlex kaydı bulunamadı; Türkiye geneli sonuçlar süzüldü.")
    people, notes = await from_openalex(firm, query, basis, inst)
    notes = pre + notes
    if (not basis or "patent" in basis) and from_patents(firm, people, fields) == 0:
        notes.append("Önbellekteki üniversite patentlerinde bu firmanın konusuna yakın patent bulunamadı.")
    rows = sorted(people.values(), key=lambda p: -p["score"])[:limit]
    saved = []
    for item in (pipeline.saved() if not basis or basis - {"coauthor"} else []):
        result = pipeline.load(item["id"])
        if not result:
            continue
        score, matched = score_profile(result, firm, (basis or set()) & {"patent", "article", "proceeding", "book", "thesis"} or None, fields)
        if is_social(result) and not _social_ok([t.strip() for t in query.split(",") if t.strip()]):
            score *= .3  # iktisat/işletme hocası teknik firmaya yalnız yayın konusu yüzünden önerilmesin
        if score > 0.15:
            saved.append({**item, "score": round(score, 2), "matched": matched})
    saved.sort(key=lambda p: -p["score"])
    return {"firm": {k: firm.get(k) for k in ("id", "name", "cities", "sectors", "parks", "summary", "links")},
            "query": query, "people": rows, "saved": saved[:20], "notes": notes}
