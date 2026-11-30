"""Firma için fırsatlar (yapay zekâsız, deterministik). Sunucu yalnız data/ altındaki dosyaları okur; istek anında dış
kaynağa gidilmez.

  Ar-Ge haritası  : data/arge_merkezleri.json — il başına Ar-Ge/Tasarım merkezi işleten firma sayısı.
  Tamamlayıcı     : farklı sektörden, aynı üniversite profiline uyan firma. Üniversite profili: önbellekteki EPO
                    patentleri (data/patents/uni-*.json) ve CORDIS projeleri (data/cordis_tr.json).
  Konsorsiyum     : data/cordis_tr.json (scripts/cordis_cache.py) — firma terimleriyle eşleşen AB projeleri.
  Regülasyon      : data/regulations.json (elle, tarihler resmî kaynaktan; doğrulanamayan tarih boş).
Puanlar suggest.score_terms / weigh ile hesaplanır; her sonuçta kaynak, alınma tarihi ve eşleşen terimler döner.
"""
from __future__ import annotations

import json
import math
import os
import re
import threading
import time
from collections import Counter, defaultdict
from functools import lru_cache

from . import patents
from .firm_academics import _inventor_name
from .suggest import DATA, SOURCE_LABELS, _key, firm_public, firm_terms, patent_text, pool, score_terms, weigh
from .text import fold
from .universities import all_universities

CORDIS_FILE = DATA / "cordis_tr.json"
REG_FILE = DATA / "regulations.json"
SOURCE_FILES = {"arge": "arge_merkezleri.json", "tasarim": "arge_merkezleri.json", "tskgv": "tskgv.json",
                "teknopark": "teknopark_firma_bilgileri.json", "yonetim": "teknopark_yonetimleri.json"}
CORDIS_URL = "https://cordis.europa.eu/project/id/{}"


def _date_in(text: str) -> str:
    m = re.search(r"\d{4}-\d{2}-\d{2}", text or "")
    return m.group(0) if m else ""


def _mdate(path) -> str:
    return time.strftime("%Y-%m-%d", time.localtime(path.stat().st_mtime))


@lru_cache(maxsize=1)
def source_info() -> dict[str, dict]:
    """Firma kaynaklarının adı ve alınma tarihi (dosyada yazdığı kadarıyla; yoksa boş)."""
    out = {}
    for key, name in SOURCE_FILES.items():
        d = json.loads((DATA / name).read_text(encoding="utf-8"))
        src = d.get("source", "")
        out[key] = {"label": SOURCE_LABELS[key], "source": src, "date": d.get("imported") or _date_in(src)}
    return out


def firm_sources(f: dict) -> list[dict]:
    info = source_info()
    link = f["links"].get("directory") or ""
    return [info[s] | ({"url": link} if s == "teknopark" and link else {}) for s in f["sources"] if s in info]


# ------------------------------------------------------------------ Ar-Ge haritası
@lru_cache(maxsize=1)
def _arge_rows() -> tuple[dict, dict[str, set[str]]]:
    d = json.loads((DATA / "arge_merkezleri.json").read_text(encoding="utf-8"))
    by_city: dict[str, set[str]] = defaultdict(set)
    for c in d["centers"]:
        if c.get("city"):
            by_city[c["city"]].add(_key(c["name"]))
    return {"source": d.get("source", ""), "date": d.get("imported", "")}, by_city


def arge_map() -> dict:
    meta, by_city = _arge_rows()
    cities = sorted(({"city": c, "count": len(k)} for c, k in by_city.items()), key=lambda x: (-x["count"], fold(x["city"])))
    total = len(set().union(*by_city.values())) if by_city else 0
    return {"total": total, "cities": cities, "source": meta["source"], "date": meta["date"],
            "note": "Sütun yüksekliği o ildeki Ar-Ge ya da tasarım merkezi işleten firma sayısıdır."}


def city_firms(city: str) -> dict:
    meta, by_city = _arge_rows()
    keys = by_city.get(city)
    if not keys:
        return {"city": city, "items": [], "source": meta["source"], "date": meta["date"]}
    firms = [f for f in pool()[0] if _key(f["name"]) in keys]
    firms.sort(key=lambda f: fold(f["name"]))
    return {"city": city, "items": [firm_public(f) for f in firms], "source": meta["source"], "date": meta["date"]}


# ------------------------------------------------------------------ CORDIS
def _sig(path) -> float:
    try:
        return path.stat().st_mtime
    except OSError:
        return 0.0


_CORDIS: dict = {"sig": None, "data": None}
_LOCK = threading.Lock()


def cordis() -> dict | None:
    """CORDIS verisi, proje terimleri ve Türk kuruluş dizinleriyle (dosya değişince yeniden okunur)."""
    sig = _sig(CORDIS_FILE)
    if not sig:
        return None
    with _LOCK:
        if _CORDIS["sig"] == sig:
            return _CORDIS["data"]
        raw = json.loads(CORDIS_FILE.read_text(encoding="utf-8"))
        by_key: dict[str, list[str]] = defaultdict(list)
        projects = {}
        for p in raw.get("projects") or []:
            p["terms"] = set(weigh([(p["title"], 2), (p.get("objective") or "", 1), (" ".join(p.get("scivoc") or []), 2)]))
            p["url"] = CORDIS_URL.format(p["id"])
            for o in p["orgs"]:
                if o["country"] == "TR":
                    by_key[_key(o["name"])].append(p["id"])
            projects[p["id"]] = p
        data = {"fetched": raw.get("fetched", ""), "license": raw.get("license") or {}, "sources": raw.get("sources") or [],
                "projects": projects, "by_key": by_key}
        _CORDIS.update(sig=sig, data=data)
        return data


# CORDIS kurum adları çoğu zaman İngilizce: YÖK adına çevirmek için kelime karşılıkları
EN_TR = {"middle": "orta", "east": "dogu", "technical": "teknik", "technology": "teknoloji", "institute": "enstitusu",
         "medical": "tip", "fine": "guzel", "arts": "sanatlar", "economics": "ekonomi", "and": "ve"}


def _uni_words(name: str) -> set[str]:
    name = patents._norm(name).replace("institute of technology", "yuksek teknoloji enstitusu")
    return {EN_TR.get(w, w) for w in re.sub(r"[^0-9a-z]+", " ", name).split()} - patents.UNI_WORDS - {"vakif", "vakfi", "foundation", "of", "the"}


@lru_cache(maxsize=4096)
def match_university(org_name: str) -> dict | None:
    """CORDIS kurumu → YÖK üniversitesi. Ayırt edici kelimeler aynı olmalı ya da CORDIS adı YÖK adının kısaltması olmalı
    ("BILKENT" → "İhsan Doğramacı Bilkent"); fazladan ayırt edici kelime ("ISTANBUL SEHIR") eşleşmeyi engeller."""
    if not re.search(r"univers|enstitu|institute", fold(org_name)):
        return None
    words, best = _uni_words(org_name), None
    for u in all_universities():
        need = _uni_words(u["raw"])
        if words and need and words <= need:
            gap = len(need - words)
            if best is None or gap < best[0]:
                best = (gap, u)
    return best[1] if best else None


# ------------------------------------------------------------------ Üniversite profilleri (patent + CORDIS)
_PROFILES: dict = {"sig": None, "data": []}


def _patent_sig() -> tuple:
    try:
        entries = [e for e in os.scandir(patents.CACHE_DIR) if e.name.startswith("uni-")]
    except OSError:
        return (0, 0.0)
    return (len(entries), max((e.stat().st_mtime for e in entries), default=0.0))


_PLOCK = threading.Lock()


def uni_profiles() -> list[dict]:
    sig = (_patent_sig(), _sig(CORDIS_FILE))
    if _PROFILES["sig"] == sig:
        return _PROFILES["data"]
    with _PLOCK:
        if _PROFILES["sig"] != sig:
            _PROFILES.update(sig=sig, data=_build_profiles())
    return _PROFILES["data"]


def _build_profiles() -> list[dict]:
    c = cordis()
    projects_of: dict[str, list[dict]] = defaultdict(list)
    for p in (c or {}).get("projects", {}).values():
        for o in p["orgs"]:
            u = match_university(o["name"]) if o["country"] == "TR" else None
            if u and all(x["id"] != p["id"] for x in projects_of[u["id"]]):
                projects_of[u["id"]].append(p)
    out = []
    for u in all_universities():
        path = patents.CACHE_DIR / f"uni-{u['id']}.json"
        pats, pat_date = None, ""
        if path.exists():
            try:
                pats, pat_date = json.loads(path.read_text(encoding="utf-8")), _mdate(path)
            except ValueError:
                pats = None
        projs = projects_of.get(u["id"], [])
        weights = Counter()
        if pats:
            weights.update(weigh([(patent_text(p), 1) for p in pats.get("items") or []], "universite university"))
        for p in projs:
            weights.update({t: 1.0 for t in p["terms"]})
        if weights:
            out.append({"uni": u, "weights": weights, "top": {t for t, _ in weights.most_common(300)},
                        "patents": pats, "patent_date": pat_date, "projects": projs})
    return out


def _uni_public(u: dict) -> dict:
    return {k: u.get(k) for k in ("id", "name", "city", "kind", "logo", "website")}


def _uni_evidence(prof: dict, terms: set[str], c: dict | None) -> dict:
    """Üniversitenin bu terimlere en yakın patenti (buluş sahibiyle) ve CORDIS projeleri."""
    ev = {"patent": None, "teacher": "", "projects": [], "sources": []}
    best = (0, None)
    for p in (prof["patents"] or {}).get("items") or []:
        hit = len(terms & set(weigh([(patent_text(p), 1)])))
        if hit > best[0]:
            best = (hit, p)
    if best[1]:
        p = best[1]
        ev["patent"] = {k: p.get(k) for k in ("title", "year", "url", "numbers")}
        ev["teacher"] = next((n for n in map(_inventor_name, p.get("inventors") or []) if n), "")
    if prof["patents"]:
        ev["sources"].append({"label": "EPO patentleri (önbellek)", "url": "https://worldwide.espacenet.com/",
                              "date": prof["patent_date"]})
    projs = sorted(prof["projects"], key=lambda p: -len(terms & p["terms"]))
    ev["projects"] = [{"acronym": p["acronym"], "title": p["title"], "url": p["url"]} for p in projs[:2] if terms & p["terms"]]
    if prof["projects"] and c:
        ev["sources"].append({"label": "CORDIS açık verisi", "url": "https://cordis.europa.eu/projects", "date": c["fetched"]})
    return ev


# ------------------------------------------------------------------ A1 Tamamlayıcı firma
def complementary(firm: dict, limit: int = 12) -> dict:
    ta = firm_terms(firm, None)
    if not ta:
        return {"items": [], "note": "Bu firmanın terimi yok; tamamlayıcı firma aranamadı."}
    profiles = uni_profiles()
    if not profiles:
        return {"items": [], "note": "Üniversite profili bulunamadı: patent önbelleği (scripts/patent_cache.py) ve CORDIS "
                                     "verisi (scripts/cordis_cache.py) boş."}
    ranked = sorted(((score_terms(p["weights"], ta), p) for p in profiles), key=lambda x: -x[0][0])
    unis = [(s, top, p) for (s, top), p in ranked[:5] if s > 0.15]
    if not unis:
        return {"items": [], "note": "Firmanın terimleriyle örtüşen üniversite profili bulunamadı."}
    sec_a, cities_a = set(firm.get("sectors") or []), set(firm["cities"])
    firms = [f for f in pool()[0] if f["id"] != firm["id"] and f.get("sectors") and not sec_a & set(f["sectors"])]
    best: dict[str, dict] = {}
    c = cordis()
    for sa, top_a, prof in unis:
        # İlk 200 aday: üniversite profilinin baş terimleriyle örtüşme sayısı; sonra puan
        cands = sorted(((len(f["terms"] & prof["top"]), f) for f in firms), key=lambda x: -x[0])[:200]
        for n, f in cands:
            if not n:
                break
            sb, top_b = score_terms(prof["weights"], f["terms"])
            if sb <= 0.15:
                continue
            score = math.sqrt(sa * sb)
            if f["id"] not in best or score > best[f["id"]]["score"]:
                best[f["id"]] = {"score": score, "firm": f, "prof": prof, "a_terms": top_a[:5], "b_terms": top_b[:5]}
    rows = sorted(best.values(), key=lambda r: (not cities_a & set(r["firm"]["cities"]), -r["score"]))[:limit]
    items = []
    for r in rows:
        f, prof = r["firm"], r["prof"]
        items.append({"score": round(r["score"], 2), "same_city": bool(cities_a & set(f["cities"])),
                      "b": firm_public(f) | {"sources_info": firm_sources(f)},
                      "university": _uni_public(prof["uni"]), "a_terms": r["a_terms"], "b_terms": r["b_terms"],
                      "shared": sorted(set(r["a_terms"]) & set(r["b_terms"])),
                      "evidence": _uni_evidence(prof, set(r["a_terms"]) | set(r["b_terms"]), c)})
    return {"items": items, "a": firm_public(firm) | {"sources_info": firm_sources(firm)},
            "note": "" if items else "Farklı sektörde, aynı üniversite profiline uyan firma bulunamadı."}


# ------------------------------------------------------------------ A2 CORDIS konsorsiyum
def consortium(firm: dict, max_projects: int = 15) -> dict:
    c = cordis()
    if not c:
        return {"projects": [], "nodes": [], "note": "CORDIS verisi yok: scripts/cordis_cache.py çalıştırılmamış."}
    weights = weigh([(t, 1) for t in firm.get("texts") or []] + [(firm["name"], 1)])
    ta = firm_terms(firm, None)
    weights = Counter({t: w for t, w in weights.items() if t in ta}) or Counter({t: 1 for t in ta})
    own = set(c["by_key"].get(_key(firm["name"]), []))
    scored = []
    for p in c["projects"].values():
        s, top = score_terms(weights, p["terms"])
        if s > 0.2 or p["id"] in own:
            scored.append((s + (5 if p["id"] in own else 0), top, p))
    scored.sort(key=lambda x: -x[0])
    chosen = scored[:max_projects]
    nodes: dict[str, dict] = {}
    for s, top, p in chosen:
        for o in p["orgs"]:
            tr = o["country"] == "TR"
            if tr and (o["type"] != "HES" or _key(o["name"]) == _key(firm["name"])):
                continue
            u = match_university(o["name"]) if tr else None
            n = nodes.setdefault(o["name"], {"name": u["name"] if u else o["name"].title(), "raw": o["name"],
                                             "country": o["country"], "city": u["city"] if u else o["city"],
                                             "type": o["type"], "kind": "tr" if tr else "eu", "uni_id": u["id"] if u else "",
                                             "projects": [], "score": 0.0})
            if p["id"] not in n["projects"]:
                n["projects"].append(p["id"])
                n["score"] += s
    tr_nodes = sorted((n for n in nodes.values() if n["kind"] == "tr"), key=lambda n: -n["score"])[:10]
    eu_nodes = sorted((n for n in nodes.values() if n["kind"] == "eu"), key=lambda n: (-len(n["projects"]), -n["score"]))[:24 - len(tr_nodes)]
    ring = tr_nodes + eu_nodes
    for i, n in enumerate(ring):  # ön hesaplı halka: Türk üniversiteleri üstte, sonra Avrupalı ortaklar
        a = -math.pi / 2 + 2 * math.pi * i / max(len(ring), 1)
        n.update(x=round(math.cos(a), 3), y=round(math.sin(a), 3), score=round(n["score"], 2))
    in_ring = {n["raw"] for n in ring}
    projects = []
    for s, top, p in chosen:
        projects.append({"id": p["id"], "acronym": p["acronym"], "title": p["title"], "programme": p["programme"],
                         "start": p["start"], "end": p["end"], "url": p["url"], "updated": p.get("updated", ""),
                         "score": round(s, 2), "matched": top[:6], "firm_in": p["id"] in own,
                         "tr": [match_university(o["name"])["name"] if match_university(o["name"]) else o["name"].title()
                                for o in p["orgs"] if o["country"] == "TR"][:8],
                         "partners": [o["name"].title() for o in p["orgs"] if o["country"] != "TR" and o["name"] in in_ring][:8],
                         "countries": sorted({o["country"] for o in p["orgs"] if o["country"] != "TR"})})
    return {"projects": projects, "nodes": ring, "own": [p["acronym"] for p in projects if p["firm_in"]],
            "source": {"label": "CORDIS açık verisi (Avrupa Komisyonu)", "date": c["fetched"], "license": c["license"],
                       "datasets": c["sources"]},
            "note": "" if projects else "Firmanın terimleriyle eşleşen, Türk katılımcılı H2020 / Horizon Europe projesi bulunamadı."}


# ------------------------------------------------------------------ A4 Regülasyon radarı
def regulations(firm: dict) -> dict:
    if not REG_FILE.exists():
        return {"items": [], "note": "data/regulations.json yok."}
    raw = json.loads(REG_FILE.read_text(encoding="utf-8"))
    sectors, terms = set(firm.get("sectors") or []), firm["terms"]
    items = []
    for r in raw.get("items") or []:
        by_sector = sorted(sectors & set(r.get("sectors") or []))
        by_term = sorted(terms & set(weigh([(r.get("triggers") or "", 1)])))[:6]
        items.append(r | {"matched_sectors": by_sector, "matched_terms": by_term, "match": bool(by_sector or by_term)})
    items.sort(key=lambda r: (not r["match"], -len(r["matched_sectors"]), -len(r["matched_terms"])))
    hits = sum(r["match"] for r in items)
    return {"items": items, "checked": raw.get("checked", ""), "disclaimer": raw.get("disclaimer", ""), "matched": hits,
            "note": "" if hits else "Firmanın sektörüne ya da terimlerine bağlanan düzenleme bulunamadı; tüm kayıtlar listeleniyor."}


def warm() -> None:
    """Açılışı 300 ms altında tutmak için dosya dizinleri arka planda bir kez hazırlanır."""
    try:
        pool()
        cordis()
        uni_profiles()
        source_info()
        _arge_rows()
    except Exception:  # noqa: BLE001 — ısınma başarısızsa ilk istek aynı işi yapar
        pass


threading.Thread(target=warm, daemon=True, name="opportunities-warm").start()
