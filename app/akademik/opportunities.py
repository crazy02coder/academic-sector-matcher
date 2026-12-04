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
from .concepts import _table as concept_table, bigrams, canon, concepts, label, useful
from .suggest import DATA, SOURCE_LABELS, _key, _terms, firm_public, firm_terms, patent_text, pool, weigh
from .text import fold
from .universities import all_universities

CORDIS_FILE = DATA / "cordis_tr.json"
REG_FILE = DATA / "regulations.json"
LAB_FILE = DATA / "akredite.json"
SOURCE_FILES = {"arge": "arge_merkezleri.json", "tasarim": "arge_merkezleri.json", "tskgv": "tskgv.json",
                "teknopark": "teknopark_firma_bilgileri.json", "yonetim": "teknopark_yonetimleri.json", "cordis": "cordis_tr.json",
                "ozel": "ozel_firmalar.json"}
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
        src = d.get("source", "") or ("CORDIS açık verisi (Avrupa Komisyonu)" if key == "cordis" else "")
        out[key] = {"label": SOURCE_LABELS[key], "source": src, "date": d.get("imported") or d.get("fetched") or _date_in(src)}
    return out


def firm_sources(f: dict) -> list[dict]:
    info = source_info()
    link = f["links"].get("directory") or ""
    urls = {"teknopark": link, "cordis": f["links"].get("cordis") or ""}
    return [info[s] | ({"url": urls[s]} if urls.get(s) else {}) for s in f["sources"] if s in info]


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
            p["concepts"] = concepts(p["terms"])
            p["bigrams"] = bigrams(f'{p["title"]}. {p.get("objective") or ""}. {". ".join(p.get("scivoc") or [])}')
            p["url"] = CORDIS_URL.format(p["id"])
            for o in p["orgs"]:
                if o["country"] == "TR":
                    by_key[_key(o["name"])].append(p["id"])
            projects[p["id"]] = p
        data = {"fetched": raw.get("fetched", ""), "license": raw.get("license") or {}, "sources": raw.get("sources") or [],
                "projects": projects, "by_key": by_key, "n": max(len(projects), 1),
                "cdf": Counter(c for p in projects.values() for c in p["concepts"]),
                "bdf": Counter(b for p in projects.values() for b in p["bigrams"])}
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


# ------------------------------------------------------------------ Kavram tabanlı eşleşme
def firm_profile(firm: dict) -> dict:
    """Firma → {kavram grubu: ağırlık} ve kavram çiftleri. Dolgu ("sağlayan", "kullanıcı") ve marka adı
    (havuzda 3'ten az firmada geçen ad kelimesi) atılır; Türkçe terim İngilizce kavrama çevrilir."""
    weights = weigh([(t, 1) for t in firm.get("texts") or []] + [(firm["name"], .5)])
    in_text = set(weigh([(t, 1) for t in firm.get("texts") or []]))
    # Yalnız adda geçen kelime ("Eti", "İşletmeleri", "Havelsan") kavram değilse atılır; "Tekstil", "Maden" kalır
    table = concept_table()
    name_only = {t for t in _terms(firm["name"]) if t not in in_text and t not in table}  # "Hastavuk" ≠ hasta
    ta = {t for t in firm_terms(firm, None) if useful(t) and t not in name_only}
    by_head: dict[str, tuple] = {}
    raw: dict[str, float] = {}
    for t, w in weights.items():
        if t in ta:
            g = canon(t)
            by_head[g[0]] = tuple(dict.fromkeys(by_head.get(g[0], ()) + g))  # "maden" ve "madencilik" tek kavram
            raw[g[0]] = max(raw.get(g[0], 0.0), w)
    groups = {by_head[h]: w for h, w in raw.items()}
    if not groups:
        groups = {canon(t): 1.0 for t in ta}
    return {"groups": groups, "bigrams": bigrams(" . ".join(firm.get("texts") or []))}


def _gdf(g: tuple, df: Counter) -> int:
    return max(df.get(c, 0) for c in g)


def match_terms(prof: dict, have: set[str], bis: set[str], df: Counter, bdf: Counter, n: int,
                min_groups: int = 2) -> tuple[float, list[str], set[str]]:
    """Kavram örtüşmesi: en az iki ayrı kavram ya da bir kavram çifti ("komuta kontrol") gerekir.
    Her kavram, karşı tarafta ne kadar seyrekse o kadar ağır sayılır (genel kelimeler hafif kalır)."""
    idf = lambda g: math.log(n / (1 + _gdf(g, df)))
    vocab = (cordis() or {}).get("cdf") or {}
    # Sözlükte ya da proje dilinde (en az iki CORDIS projesinde) geçmeyen kelime ("yürüttüğü", "ayıran") zayıf sayılır
    strong = lambda g: canon(g[0]) != (g[0],) or len(g) > 1 or vocab.get(g[0], 0) >= 2
    hit = [(g, w * idf(g) * (1 if strong(g) else .3)) for g, w in prof["groups"].items() if have & set(g)]
    bh = {x for x in prof["bigrams"] & bis if bdf.get(x, 0) >= 2}  # tek projeye/kuruma özgü başlık çiftleri sayılmaz
    if sum(1 for g, _ in hit if strong(g)) < min_groups and not bh:
        return 0.0, [], set()
    norm = math.sqrt(sum((w * idf(g)) ** 2 for g, w in prof["groups"].items())) or 1
    parts = [(b.replace("+", " "), 2 * math.log(n / (1 + bdf.get(b, 0)))) for b in bh] + [(g[0], v) for g, v in hit]
    parts.sort(key=lambda x: -x[1])
    out, seen = [], set()
    for name, _ in parts:
        shown = label(name)
        if shown not in seen:
            seen.add(shown)
            out.append(shown)
    keys = {w for name, _ in parts for w in name.split()}  # karşılaştırma için kökler; gösterim için out
    return sum(v for _, v in parts) / norm, out, keys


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
            cw: Counter = Counter()
            for t, w in weights.items():
                if useful(t):
                    for cc in canon(t):
                        cw[cc] = max(cw[cc], w)
            bis = set()
            for p in projs:
                bis |= p["bigrams"]
            for p in (pats or {}).get("items") or []:
                bis |= bigrams(f'{p.get("title") or ""}. {p.get("title_en") or ""}')
            out.append({"uni": u, "weights": weights, "cw": cw, "have": set(cw), "top": {t for t, _ in cw.most_common(300)},
                        "bigrams": bis, "patents": pats, "patent_date": pat_date, "projects": projs})
    df = Counter(cc for prof in out for cc in prof["have"])
    bdf = (c or {}).get("bdf") or Counter()  # kavram çifti en az iki ayrı projede geçmeli (tek proje başlığı sayılmaz)
    for prof in out:
        prof["df"], prof["bdf"], prof["n"] = df, bdf, len(out)
    return out


def _uni_public(u: dict) -> dict:
    return {k: u.get(k) for k in ("id", "name", "city", "kind", "logo", "website")}


def _uni_evidence(prof: dict, terms: set[str], c: dict | None) -> dict:
    """Üniversitenin bu terimlere en yakın patenti (buluş sahibiyle) ve CORDIS projeleri."""
    ev = {"patent": None, "patents": [], "teacher": "", "projects": [], "sources": []}
    hits = []
    items = (prof["patents"] or {}).get("items") or []
    if "_pc" not in prof:  # patent kavramları üniversite başına bir kez
        prof["_pc"] = [concepts(weigh([(patent_text(p), 1)])) for p in items]
    for p, pc in zip(items, prof["_pc"]):
        shared = terms & pc
        if shared:
            hits.append((len(shared), sorted(shared), p))
    hits.sort(key=lambda x: -x[0])
    ev["patents"] = [{k: p.get(k) for k in ("title", "year", "url", "numbers")} | {
        "inventors": [n for n in map(_inventor_name, p.get("inventors") or []) if n][:4], "hit": sorted({label(t) for t in shared})[:5]}
        for _, shared, p in hits[:3]]
    if ev["patents"]:
        ev["patent"] = ev["patents"][0]
        ev["teacher"] = next(iter(ev["patents"][0]["inventors"]), "")
    if prof["patents"]:
        ev["sources"].append({"label": "EPO patentleri (önbellek)", "url": "https://worldwide.espacenet.com/",
                              "date": prof["patent_date"]})
    projs = sorted(prof["projects"], key=lambda p: -len(terms & p["concepts"]))
    ev["projects"] = [{"acronym": p["acronym"], "title": p["title"], "url": p["url"], "start": p["start"], "end": p["end"],
                       "hit": sorted({label(t) for t in terms & p["concepts"]})[:5]} for p in projs[:3] if len(terms & p["concepts"]) >= 2]
    if prof["projects"] and c:
        ev["sources"].append({"label": "CORDIS açık verisi", "url": "https://cordis.europa.eu/projects", "date": c["fetched"]})
    return ev


# ------------------------------------------------------------------ A1 Tamamlayıcı firma
_FPROF: dict = {"sig": None, "data": {}}


def _firm_profiles() -> dict[str, dict]:
    """Sektörü bilinen tüm firmaların kavram profilleri (havuz değişmedikçe bir kez)."""
    firms = pool()[0]
    if _FPROF["sig"] != id(firms):
        _FPROF.update(sig=id(firms), data={f["id"]: firm_profile(f) for f in firms if f.get("sectors")})
    return _FPROF["data"]


def complementary(firm: dict, limit: int = 12) -> dict:
    pa = firm_profile(firm)
    if not pa["groups"]:
        return {"items": [], "note": "Bu firmanın terimi yok; tamamlayıcı firma aranamadı."}
    profiles = uni_profiles()
    if not profiles:
        return {"items": [], "note": "Üniversite profili bulunamadı: patent önbelleği (scripts/patent_cache.py) ve CORDIS "
                                     "verisi (scripts/cordis_cache.py) boş."}
    ranked = []
    for prof in profiles:
        sa, top_a, keys_a = match_terms(pa, prof["have"], prof["bigrams"], prof["df"], prof["bdf"], prof["n"])
        if sa > 0:
            ranked.append((sa, top_a, keys_a, prof))
    ranked.sort(key=lambda x: -x[0])
    unis = [r for r in ranked[:5] if r[0] >= .5 * ranked[0][0]]
    if not unis:
        return {"items": [], "note": "Firmanın en az iki kavramıyla örtüşen üniversite profili bulunamadı."}
    sec_a, cities_a = set(firm.get("sectors") or []), set(firm["cities"])
    fprofs = _firm_profiles()
    firms = [f for f in pool()[0] if f["id"] != firm["id"] and f.get("sectors") and not sec_a & set(f["sectors"])]
    best: dict[str, dict] = {}
    c = cordis()
    for sa, top_a, keys_a, prof in unis:
        # Aday: üniversitenin baş kavramlarıyla en az iki ortak kavramı olan ilk 200 firma; sonra puan
        # A'nın üniversiteyle ortak alanı: B bu alandan en az bir kavram taşımalı (aynı konuda, farklı sektörde)
        bridge = keys_a
        cands = []
        for f in firms:
            fp = fprofs.get(f["id"])
            if not fp or not any(bridge & set(g) for g in fp["groups"]):
                continue
            k = sum(1 for g in fp["groups"] if prof["top"] & set(g))
            if k >= 2:
                cands.append((k, f, fp))
        cands.sort(key=lambda x: -x[0])
        for _, f, fp in cands[:200]:
            sb, top_b, keys_b = match_terms(fp, prof["have"], prof["bigrams"], prof["df"], prof["bdf"], prof["n"])
            if sb <= 0:
                continue
            shown_bridge = {label(w) for w in bridge}
            link = [x for x in top_b if set(x.split()) & shown_bridge]
            sb *= 1 + .5 * len(link)  # A ile aynı alandaki ortak kavramlar B'yi öne alır
            top_b = link + [x for x in top_b if x not in link]
            score = math.sqrt(sa * sb)
            if f["id"] not in best or score > best[f["id"]]["score"]:
                best[f["id"]] = {"score": score, "firm": f, "prof": prof, "a_terms": top_a[:5], "b_terms": top_b[:5],
                                 "keys": keys_a | keys_b}
    rows = sorted(best.values(), key=lambda r: -r["score"])
    floor = rows[0]["score"] * .45 if rows else 0
    rows = sorted((r for r in rows if r["score"] >= floor), key=lambda r: (not cities_a & set(r["firm"]["cities"]), -r["score"]))[:limit]
    items = []
    for r in rows:
        f, prof = r["firm"], r["prof"]
        terms = r["keys"]
        items.append({"score": round(r["score"], 2), "same_city": bool(cities_a & set(f["cities"])),
                      "b": firm_public(f) | {"sources_info": firm_sources(f), "terms_all": r["b_terms"]},
                      "university": _uni_public(prof["uni"]), "a_terms": r["a_terms"], "b_terms": r["b_terms"],
                      "shared": sorted(set(r["a_terms"]) & set(r["b_terms"])),
                      "evidence": _uni_evidence(prof, terms, c)})
    return {"items": items, "a": firm_public(firm) | {"sources_info": firm_sources(firm)},
            "note": "" if items else "Farklı sektörde, aynı üniversite profiline en az iki kavramla uyan firma bulunamadı."}


# ------------------------------------------------------------------ A2 CORDIS konsorsiyum
def consortium(firm: dict, max_projects: int = 15) -> dict:
    c = cordis()
    if not c:
        return {"projects": [], "nodes": [], "note": "CORDIS verisi yok: scripts/cordis_cache.py çalıştırılmamış."}
    prof = firm_profile(firm)
    own = set(c["by_key"].get(_key(firm["name"]), []))
    scored = []
    for p in c["projects"].values():
        s, top, _ = match_terms(prof, p["concepts"], p["bigrams"], c["cdf"], c["bdf"], c["n"])
        if s > 0 or p["id"] in own:
            scored.append((s, top, p))
    best = max((s for s, _, p in scored if p["id"] not in own), default=0)
    scored = [(s + (5 if p["id"] in own else 0), top, p) for s, top, p in scored if p["id"] in own or s >= .35 * best]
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
    for i, n in enumerate(ring):  # ön hesaplı halka: Türk üniversiteleri üstte, sonra yabancı ortaklar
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
                         "countries": sorted({o["country"] for o in p["orgs"] if o["country"] != "TR"}),
                         "status": p.get("status", ""), "objective": p.get("objective", ""), "scivoc": p.get("scivoc") or [],
                         "orgs": [{"name": (match_university(o["name"]) or {}).get("name") or o["name"].title(),
                                   "country": o["country"], "city": o["city"], "type": o["type"], "role": o["role"]}
                                  for o in p["orgs"]][:40]})
    return {"projects": projects, "nodes": ring, "own": [p["acronym"] for p in projects if p["firm_in"]],
            "source": {"label": "CORDIS açık verisi (Avrupa Komisyonu)", "date": c["fetched"], "license": c["license"],
                       "datasets": c["sources"]},
            "note": "" if projects else "Firmanın en az iki kavramıyla eşleşen, Türk katılımcılı H2020 / Horizon Europe projesi bulunamadı."}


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


_LABS: dict = {"sig": None, "data": None}


def _labs() -> dict | None:
    """data/akredite.json (TÜRKAK ASİST'ten elle alınır: scripts/turkak_console.js); dosya değişince yeniden okunur."""
    sig = _sig(LAB_FILE)
    if not sig:
        return None
    with _LOCK:
        if _LABS["sig"] == sig:
            return _LABS["data"]
        raw = json.loads(LAB_FILE.read_text(encoding="utf-8"))
        labs = []
        for lab in raw.get("labs") or []:
            text = f'{lab.get("name", "")}. {lab.get("scope", "")}'
            terms = set(weigh([(lab.get("name", ""), 2), ((lab.get("scope") or "").replace("|", "."), 1)]))
            labs.append(lab | {"_have": concepts(terms), "_bis": bigrams(text.replace("|", ".")), "_key": _key(lab.get("name", ""))})
        n = max(len(labs), 1)
        data = {"labs": labs, "n": n, "df": Counter(c for x in labs for c in x["_have"]),
                "bdf": Counter(b for x in labs for b in x["_bis"]),
                "source": {"label": raw.get("source") or "TÜRKAK ASİST", "url": raw.get("url") or "", "date": raw.get("fetched") or _mdate(LAB_FILE)}}
        _LABS.update(sig=sig, data=data)
        return data


def accredited_labs(firm: dict, limit: int = 20) -> dict:
    """Firmanın konusundaki akredite deney/kalibrasyon laboratuvarları: firma kavramları ↔ laboratuvar adı ve kapsamı.
    Çok laboratuvarda geçen genel kavramlar (ör. "deney", "ölçüm") sayılmaz; aynı ildeki laboratuvar biraz öne çıkar.
    Firmanın kendi akredite laboratuvarı ayrıca işaretlenir."""
    d = _labs()
    if not d:
        return {"items": [], "missing": True}
    prof = firm_profile(firm)
    common = {c for c, k in d["df"].items() if k > .25 * d["n"]}
    # yalnız sözlükte karşılığı olan kavramlar: proje başlığındaki düz kelime ("Hydrogen Shore" → shore) laboratuvar
    # kapsamında başka anlama gelebilir ("Shore sertliği")
    known = {c for v in concept_table().values() for c in v}
    prof = prof | {"groups": {g: w for g, w in prof["groups"].items() if not set(g) <= common and set(g) & known}}
    cities = set(firm.get("cities") or [])
    head = " ".join(w for w in _key(firm["name"]).split() if len(w) >= 3)[:40].split()[:2]
    rows = []
    for lab in d["labs"]:
        own = bool(head) and all(w in lab["_key"].split() for w in head)
        score, shown, keys = match_terms(prof, lab["_have"], lab["_bis"], d["df"], d["bdf"], d["n"], min_groups=1)
        if not score and not own:
            continue
        if lab.get("city") in cities:
            score *= 1.15
        rows.append((score + (100 if own else 0), shown, keys, own, lab))
    rows.sort(key=lambda r: -r[0])
    best = max((r[0] for r in rows if not r[3]), default=0)
    items = []
    for score, shown, keys, own, lab in rows:
        if not own and score < .35 * best:
            continue
        segs = [s.strip() for s in (lab.get("scope") or "").split("|") if s.strip()]
        hit = [s for s in segs if keys & concepts(set(weigh([(s, 1)])))][:3]
        items.append({k: lab.get(k, "") for k in ("code", "name", "type", "city", "standard", "validity", "website", "cert", "status")}
                     | {"score": round(score - (100 if own else 0), 2), "matched": shown[:6], "own": own, "scope_hits": hit,
                        "has_scope": bool(segs)})
        if len(items) >= limit:
            break
    return {"items": items, "total": len(d["labs"]), "source": d["source"],
            "note": "" if items else "Firmanın konusuyla eşleşen akredite laboratuvar bulunamadı."}


# ------------------------------------------------------------------ Ana sayfa atlası (Ar-Ge · TGB · Teknoloji)
def _city_pairs(rows, top: int = 14) -> list[dict]:
    """Aynı firmanın (tam unvan) birden çok ilde kaydı varsa iller arası bağ. rows: (unvan, il)."""
    by: dict[str, set[str]] = defaultdict(set)
    for name, city in rows:
        if city:
            by[fold(name)].add(city)
    cnt: Counter = Counter()
    for cities in by.values():
        if 1 < len(cities) <= 6:  # her ilde şubesi olan dev firmalar bağları boğmasın
            cs = sorted(cities)
            for i, a in enumerate(cs):
                for b in cs[i + 1:]:
                    cnt[(a, b)] += 1
    return [{"a": a, "b": b, "n": n} for (a, b), n in cnt.most_common(top)]


def _counts(rows) -> list[dict]:
    by: dict[str, set[str]] = defaultdict(set)
    for name, city in rows:
        if city:
            by[city].add(fold(name))
    return sorted(({"city": c, "count": len(k)} for c, k in by.items()), key=lambda x: (-x["count"], fold(x["city"])))


def _clean_city(c: str) -> str:
    return (c or "").split("/")[0].strip()


@lru_cache(maxsize=1)
def atlas() -> dict:
    arge = json.loads((DATA / "arge_merkezleri.json").read_text(encoding="utf-8"))
    tek = json.loads((DATA / "teknopark_firma_bilgileri.json").read_text(encoding="utf-8"))
    yon = json.loads((DATA / "teknopark_yonetimleri.json").read_text(encoding="utf-8"))
    a_rows = [(c["name"], c.get("city") or "") for c in arge["centers"]]
    t_rows = [(f["name"], _clean_city(f.get("city"))) for f in tek["firms"]]
    parks: Counter = Counter(c for p in yon["parks"] for c in p.get("cities") or [])
    a_src = {"label": arge.get("source", ""), "date": arge.get("imported", "")}
    t_src = {"label": tek.get("source", ""), "date": _date_in(tek.get("source", ""))}
    y_src = {"label": yon.get("source", ""), "date": yon.get("imported") or _date_in(yon.get("source", "")) or _mdate(DATA / "teknopark_yonetimleri.json")}
    # Teknoloji: Ar-Ge/Tasarım merkezlerinin sektörü (Bakanlık kaydı) il il
    by_city: dict[str, Counter] = defaultdict(Counter)
    sec_rows: dict[str, list] = defaultdict(list)
    for c in arge["centers"]:
        s, city = c.get("sector") or "Diğer", c.get("city") or ""
        if city:
            by_city[city][s] += 1
            sec_rows[s].append((c["name"], city))
    sectors = sorted(((s, len(r)) for s, r in sec_rows.items()), key=lambda x: -x[1])
    a_cities, t_cities = _counts(a_rows), _counts(t_rows)
    return {
        "arge": {"title": "Ar-Ge haritası", "unit": "firma", "cities": a_cities, "total": len({fold(n) for n, _ in a_rows}),
                 "pairs": _city_pairs(a_rows), "sources": [a_src],
                 "note": "Sütun: o ilde Ar-Ge ya da tasarım merkezi işleten firma sayısı. Yay: aynı firmanın iki ilde de merkezi var."},
        "tgb": {"title": "TGB haritası", "unit": "teknopark firması",
                "cities": [x | {"parks": parks.get(x["city"], 0)} for x in t_cities]
                + [{"city": c, "count": 0, "parks": n} for c, n in parks.items() if c not in {x["city"] for x in t_cities}],
                "total": len({fold(n) for n, _ in t_rows}), "parks": len(yon["parks"]), "pairs": _city_pairs(t_rows), "sources": [t_src, y_src],
                "note": "Sütun: o ildeki teknoloji geliştirme bölgelerinde (teknopark) kayıtlı firma sayısı. Yay: aynı firma iki ilin teknoparkında."},
        "tech": {"title": "Teknoloji haritası", "unit": "merkez",
                 "sectors": [{"name": s, "count": n} for s, n in sectors],
                 "cities": [{"city": c, "count": sum(v.values()), "by": dict(v.most_common())} for c, v in by_city.items()],
                 "pairs": {s: _city_pairs(r, 8) for s, r in sec_rows.items()}, "sources": [a_src],
                 "note": "Sektör, Bakanlık Ar-Ge/Tasarım merkezi kaydındaki faaliyet alanıdır. Sektör seç: sütunlar o sektördeki merkez sayısı."},
    }


def atlas_city(kind: str, city: str, sector: str = "") -> dict:
    if kind == "arge":
        return city_firms(city) | {"kind": kind}
    if kind == "tgb":
        tek = json.loads((DATA / "teknopark_firma_bilgileri.json").read_text(encoding="utf-8"))
        yon = json.loads((DATA / "teknopark_yonetimleri.json").read_text(encoding="utf-8"))
        firms = sorted((f for f in tek["firms"] if _clean_city(f.get("city")) == city), key=lambda f: (f.get("park") or "", fold(f["name"])))
        return {"kind": kind, "city": city, "parks": [p for p in yon["parks"] if city in (p.get("cities") or [])],
                "items": [{"name": f["name"], "park": f.get("park") or "", "website": f.get("website") or "", "url": f.get("source_url") or ""} for f in firms],
                "sources": atlas()["tgb"]["sources"]}
    arge = json.loads((DATA / "arge_merkezleri.json").read_text(encoding="utf-8"))
    rows = [c for c in arge["centers"] if c.get("city") == city and (not sector or (c.get("sector") or "Diğer") == sector)]
    rows.sort(key=lambda c: ((c.get("sector") or ""), fold(c["name"])))
    return {"kind": kind, "city": city, "sector": sector,
            "items": [{"name": c["name"], "sector": c.get("sector") or "", "center": c.get("kind") or "", "since": c.get("since") or ""} for c in rows],
            "sources": atlas()["tech"]["sources"]}


def warm() -> None:
    """Açılışı 300 ms altında tutmak için dosya dizinleri arka planda bir kez hazırlanır."""
    try:
        pool()
        cordis()
        uni_profiles()
        _firm_profiles()
        source_info()
        _arge_rows()
        atlas()
    except Exception:  # noqa: BLE001 — ısınma başarısızsa ilk istek aynı işi yapar
        pass


threading.Thread(target=warm, daemon=True, name="opportunities-warm").start()
