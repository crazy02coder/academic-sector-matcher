"""Eşleştir: serbest metinden (firma sorunu ya da çağrı metni) terim çıkarır; uygun akademisyenleri ve firmaları sıralar.

Dil modeli kullanmaz; puanlama suggest.py ile aynıdır.
"""
from __future__ import annotations
import hashlib
import html
import json
import re
import time
from collections import Counter
from pathlib import Path
import httpx
from . import firm_academics, pipeline
from .config import USER_AGENT
from .suggest import GENERIC, STOP_EN, _key, _terms, academic_terms, pool, query_terms, rank_firms, score_terms
from .text import TR_EN, content_tokens, fold

# Sorun/çağrı metinlerinde sık geçen, konu taşımayan kelimeler (köklenmiş, katlanmış)
FILLER = set("""istiyoruz istiyor istek amac hedef kapsam cagri basvuru destek desteklenecek calisma yeni mevcut farkli cesitli genel ozel onemli
yuksek dusuk artirmak artir azaltmak azalt saglamak sagla olusum olusumunu yapmak etmek olmak ilgili yonelik alan konu sorun problem firma sirket
kurum ulusal uluslararasi bunun ayrica ancak tum bazi kadar gore beklenen beklenmektedir edilecek edilmesi yapilacak want need aim aims improve
increase reduce reducing call proposal project projects will our they
cagr cagri cagrisi cagrilar acil tubitak oner oneri onerilerinin onerilerinde sekretarya sekretaryasina kullanil kullanilmasi avrupa ortaklik ortakligi turkiye arastirmaci kurulus sure suresi tarih tarihi imza duyuru duyurusu dayali baslangic destekleme yil yili uzatildi program programi donem donemi acildi sonuc sonuclar
ocak subat mart nisan mayis haziran temmuz agustos eylul ekim kasim aralik pazartesi sali carsamba persembe cuma saat kadar itibaren kobi
basvurular basvurusu kabul degerlendirme bilgi detayli ulasmak tiklayiniz sayfa
grant grants proof concept principal main whose investigator investigators funded funding proposals after before holder holders applicant applicants
should must expected outcome outcomes scope objective objectives action actions topic topics activities activity results contribute contributing
european europe union commission horizon programme program work address addressing ensure ensuring including across towards order would could
available only draw substantially explore potential relevant specific general conditions eligible eligibility budget deadline submission
innovation research researchers stakeholders member states countries partners consortium consortia""".split())
CITY_XY = {"istanbul": (41.01, 28.98), "ankara": (39.93, 32.86), "izmir": (38.42, 27.14), "bursa": (40.19, 29.06), "kocaeli": (40.77, 29.94),
           "antalya": (36.89, 30.71), "adana": (37.0, 35.32), "konya": (37.87, 32.48), "gaziantep": (37.07, 37.38), "kayseri": (38.72, 35.49),
           "eskisehir": (39.78, 30.52), "mersin": (36.81, 34.64), "samsun": (41.29, 36.33), "trabzon": (41.0, 39.72), "erzurum": (39.9, 41.27),
           "diyarbakir": (37.91, 40.23), "sakarya": (40.77, 30.4), "manisa": (38.61, 27.43), "denizli": (37.78, 29.09), "tekirdag": (40.98, 27.51),
           "malatya": (38.35, 38.31), "van": (38.49, 43.38), "sivas": (39.75, 37.02), "elazig": (38.67, 39.22), "karabuk": (41.2, 32.62),
           "balikesir": (39.65, 27.89), "canakkale": (40.15, 26.41), "edirne": (41.68, 26.56), "isparta": (37.76, 30.55), "mugla": (37.22, 28.36),
           "hatay": (36.2, 36.16), "sanliurfa": (37.16, 38.79), "bolu": (40.74, 31.61), "duzce": (40.84, 31.16), "afyon": (38.76, 30.54)}


GLOSSARY = {
    "aluminyum": "aluminum", "celik": "steel", "dokum": "casting", "enjeksiyon": "injection", "gozenek": "porosity", "kaynak": "welding",
    "kompozit": "composite", "polimer": "polymer", "plastik": "plastic", "seramik": "ceramic", "kaplama": "coating", "korozyon": "corrosion",
    "asinma": "wear", "yorulma": "fatigue", "malzeme": "material", "alasim": "alloy", "tekstil": "textile", "kumas": "fabric", "lif": "fiber",
    "batarya": "battery", "pil": "battery", "gunes": "solar", "ruzgar": "wind", "hidrojen": "hydrogen", "yakit": "fuel", "motor": "engine",
    "arac": "vehicle", "elektrikli": "electric", "otomotiv": "automotive", "havacilik": "aerospace", "savunma": "defense", "insansiz": "unmanned",
    "sensor": "sensor", "algilayici": "sensor", "gomulu": "embedded", "yazilim": "software", "siber": "cyber", "bulut": "cloud",
    "imalat": "manufacturing", "eklemeli": "additive", "kalite": "quality", "bakim": "maintenance", "kestirimci": "predictive",
    "verimlilik": "efficiency", "lojistik": "logistics", "tarim": "agriculture", "gida": "food", "bitki": "plant", "toprak": "soil",
    "atik": "waste", "cevre": "environment", "iklim": "climate", "karbon": "carbon", "emisyon": "emission", "surdurulebilir": "sustainable",
    "ilac": "drug", "asi": "vaccine", "biyomedikal": "biomedical", "protez": "prosthesis", "implant": "implant", "tedavi": "treatment",
    "genetik": "genetic", "deprem": "earthquake", "beton": "concrete", "insaat": "construction", "ulasim": "transportation", "akilli": "smart",
    "omur": "lifetime", "omru": "lifetime", "omrun": "lifetime", "sicaklik": "temperature", "basinc": "pressure", "titresim": "vibration",
    "akis": "flow", "sogutma": "cooling", "kimyasal": "chemical", "lazer": "laser", "optik": "optical", "haberlesme": "communication",
    "anten": "antenna", "uydu": "satellite", "parca": "component",
    "tedavi": "treatment", "hucre": "cell", "hasta": "patient", "klinik": "clinical", "kanser": "cancer", "tumor": "tumor", "bagisiklik": "immune",
    "enfeksiyon": "infection", "bakteri": "bacteria", "virus": "virus", "protein": "protein", "molekul": "molecule", "biyoteknoloji": "biotechnology",
    "kisisellestirilmis": "personalized", "tip": "medicine", "saglik": "health", "cihaz": "device", "goruntuleme": "imaging", "teshis": "diagnosis",
    "yapay": "artificial", "zeka": "intelligence", "ogrenme": "learning", "veri": "data", "robot": "robot", "otonom": "autonomous", "enerji": "energy",
}


REVERSE = {v: k for k, v in {**TR_EN, **GLOSSARY}.items()}


def _gloss(token: str, stem: str = "") -> str | None:
    """Türkçe kelimenin İngilizce karşılığı: tam eşleşme, yoksa kök ile sözlük girdisi arasında önek eşleşmesi."""
    for key in (token, stem):
        if key and (key in GLOSSARY or key in TR_EN):
            return GLOSSARY.get(key) or TR_EN[key]
    base = stem or token
    if len(base) < 4:
        return None
    best = max((k for k in GLOSSARY if len(k) >= 5 and (k.startswith(base) or base.startswith(k))), key=len, default=None)
    return GLOSSARY[best] if best else None


def canon(term: str) -> str:
    """Akademisyen (çoğu İngilizce) ile firma (çoğu Türkçe kök) terimlerini aynı anahtara indirir."""
    token = fold(term)
    stems = content_tokens(token)
    return _gloss(token, stems[0] if stems else "") or token


def extract_terms(text: str, limit: int = 10) -> list[str]:
    """Metnin en ayırt edici terimleri: (metindeki geçiş sayısı x firma havuzundaki IDF). Türkçe terimin sözlükte karşılığı varsa İngilizcesi."""
    text = str(text or "")
    if len(text.strip()) < 20:
        return []
    counts: Counter = Counter()
    shown: dict[str, str] = {}
    for word in re.findall(r"[^\W\d_]+", text):
        stems = content_tokens(word)
        if not stems:
            continue
        stem, token = stems[0], fold(word)
        term = _gloss(token, stem)
        if len(stem) <= 3 or (term and len(term) <= 3) or {stem, token, term} & (STOP_EN | GENERIC | FILLER):
            continue
        key = term or stem
        counts[key] += 1
        shown.setdefault(key, term or word.lower())
    _, idf = pool()
    mean = sum(idf.values()) / len(idf) if idf else 1.0
    ranked = sorted(counts, key=lambda t: (-counts[t] * idf.get(t, mean), t))
    return [shown[t] for t in ranked[:limit]]


def _points(people: list[dict], firms: dict | None) -> list[dict]:
    seen: Counter = Counter()
    for p in people:
        name = fold(p.get("institution") or "")
        seen.update(c for c in CITY_XY if c in name)
    for g in (firms or {}).get("groups", []):
        for f in g["items"][:15]:
            seen.update(fold(c) for c in f.get("cities", [])[:1] if fold(c) in CITY_XY)
    return [{"city": c.title(), "lat": CITY_XY[c][0], "lon": CITY_XY[c][1], "count": n} for c, n in seen.most_common(8)]


async def match(terms: list[str], mode: str = "problem", sources: set[str] | None = None, city: str = "", fields: set[str] | None = None) -> dict:
    terms = list(dict.fromkeys(" ".join(t.split()) for t in terms if t.strip()))[:10]
    people, notes = {}, []
    async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
        await firm_academics.topic_search(client, terms[:8], None, people, notes)
    folded = [(t, fold(t)) for t in terms]
    rows = sorted(people.values(), key=lambda p: -p["score"])[:40]
    for p in rows:
        titles = " ".join(fold(w["title"]) for w in p["topic"])
        p["matched"] = [t for t, f in folded if f and (f in titles or (REVERSE.get(f) and REVERSE[f] in titles))]
        p["keys"] = list(dict.fromkeys(canon(t) for t in p["matched"]))
    # Firma metinleri Türkçe: İngilizce terimlerin Türkçe karşılıkları da sorguya girer
    firms = rank_firms(query_terms(", ".join(terms + [REVERSE[fold(t)] for t in terms if fold(t) in REVERSE])), sources, city, fields=fields)
    for group in firms.get("groups", []):
        for f in group["items"]:
            f["keys"] = list(dict.fromkeys(canon(t) for t in f.get("matched") or []))
    firm_keys = {_key(f["name"]): f["name"] for g in (firms or {}).get("groups", []) for f in g["items"]}
    wanted = set(_terms(", ".join(terms)))
    saved = []
    for item in pipeline.saved():
        result = pipeline.load(item["id"])
        if not result:
            continue
        score, matched = score_terms(academic_terms(result), wanted)
        if score > 0.15:
            shared = next((firm_keys[_key(e["name"])] for e in result.get("industry") or [] if e.get("name") and _key(e["name"]) in firm_keys), "")
            saved.append({**item, "score": round(score, 2), "matched": matched, "keys": list(dict.fromkeys(canon(t) for t in matched)), "note": f"{shared} ile ortak yayını var" if shared else ""})
    saved.sort(key=lambda p: -p["score"])
    return {"terms": terms, "mode": mode, "people": rows, "saved": saved[:20], "firms": firms, "notes": notes, "points": _points(rows, firms)}


# ------------------------------------------------------------------ güncel çağrılar (TÜBİTAK'ın resmî RSS akışı)
CALLS_FEED = "https://tubitak.gov.tr/tr/rss.xml"
_CALLS: dict = {"at": 0.0, "items": []}


async def calls() -> list[dict]:
    """TÜBİTAK duyuru akışındaki çağrı ve program duyuruları; bir saat bellekte tutulur."""
    if time.time() - _CALLS["at"] < 3600 and _CALLS["items"]:
        return _CALLS["items"]
    async with httpx.AsyncClient(timeout=20, headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        r = await client.get(CALLS_FEED)
        r.raise_for_status()
    out = []
    for item in r.text.split("<item>")[1:]:
        def tag(name):
            m = re.search(rf"<{name}>(.*?)</{name}>", item, re.S)
            return html.unescape(m[1]).strip() if m else ""
        title, link = tag("title"), tag("link")
        if "/duyuru/" not in link or not re.search(r"çağrı|program|destek|proje", title, re.I) or re.search(r"uzatıl|sonuç|açıklan", title, re.I):
            continue
        body = tag("description")
        body = body.split("</time>", 1)[-1]
        text = " ".join(html.unescape(re.sub(r"<[^>]+>", " ", body)).split())
        out.append({"id": hashlib.sha1(link.encode()).hexdigest()[:12], "title": title, "url": link, "date": tag("pubDate")[5:16],
                    "source": "TÜBİTAK", "text": f"{title}. {text}"[:20000]})
    try:
        out += await _horizon()
    except (httpx.HTTPError, ValueError, KeyError):
        pass  # AB portalı yanıt vermezse TÜBİTAK çağrıları yine listelenir
    _CALLS.update(at=time.time(), items=out)
    return out


HAMLE_FILE = Path(__file__).resolve().parents[2] / "data" / "hamle.json"


def hamle_calls() -> list[dict]:
    """Teknoloji Hamlesi (HAMLE) çağrıları, teknoloji alanına göre (data/hamle.json; Bakanlığın duyuru ve ürün listelerinden)."""
    today = time.strftime("%Y-%m-%d")
    day = lambda s: ".".join(reversed(s.split("-")))  # noqa: E731
    out = []
    for c in json.loads(HAMLE_FILE.read_text(encoding="utf-8")):
        on, kesin = c["on_basvuru"], c["kesin_basvuru"]
        date = (f"ön başvuru son gün {day(on)}" if today <= on else
                f"yeni başvuruya kapalı, kesin başvuru {day(kesin)}" if today <= kesin else f"başvuru kapandı ({day(kesin)})")
        out.append({"id": c["id"], "title": c["title"], "url": c["url"], "date": date, "source": "HAMLE", "terms": c["terms"], "text": c["text"]})
    return out


EU_SEARCH = "https://api.tech.ec.europa.eu/search-api/prod/rest/search"


async def _horizon(limit: int = 40) -> list[dict]:
    """AB Funding & Tenders portalının açık arama API'sinden başvuruya açık Horizon Europe konuları."""
    query = {"bool": {"must": [{"terms": {"type": ["1", "2"]}}, {"terms": {"status": ["31094502"]}}, {"terms": {"frameworkProgramme": ["43108390"]}}]}}
    files = {"query": (None, json.dumps(query), "application/json"), "languages": (None, '["en"]', "application/json"),
             "sort": (None, '{"field":"startDate","order":"DESC"}', "application/json")}
    async with httpx.AsyncClient(timeout=30, headers={"User-Agent": USER_AGENT}) as client:
        r = await client.post(EU_SEARCH, params={"apiKey": "SEDIA", "text": "***", "pageSize": limit, "pageNumber": 1}, files=files)
        r.raise_for_status()
    out = []
    for row in r.json().get("results", []):
        m = row.get("metadata") or {}
        first = lambda k: (m.get(k) or [""])[0]  # noqa: E731
        title, ident = first("title"), first("identifier")
        if not title:
            continue
        text = " ".join(html.unescape(re.sub(r"<[^>]+>", " ", first("descriptionByte"))).split())
        deadline = sorted(m.get("deadlineDate") or [""])[0][:10]
        out.append({"id": hashlib.sha1(ident.encode()).hexdigest()[:12], "title": title, "code": ident, "url": first("url") or row.get("url", ""),
                    "date": f"son başvuru {deadline}" if deadline else "", "source": "Horizon Europe", "text": f"{title}. {first('callTitle')}. {text}"[:20000]})
    return out
