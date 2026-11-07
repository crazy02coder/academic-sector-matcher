"""Akademisyene firma önerisi (yapay zekâsız, açıklanabilir).

Akademisyenin terimleri: ilgi alanları, yayın başlıkları ve anahtar kelimeleri, bölümü (TR/EN sözlükle genişletilir).
Firmanın terimleri: adı, sektörü/alanı, açıklaması. Sektör adları SECTOR_TERMS ile akademik terimlere açılır.
Puan: ortak terimlerin akademisyendeki ağırlığı × firmalar arasındaki nadirliği (IDF). Yayınlarda ortak yazar/adres
olarak geçen firma ayrıca öne alınır. Her önerinin yanında eşleşen terimler gösterilir.
"""
from __future__ import annotations

import hashlib
import json
import math
import time
from collections import Counter, defaultdict
from functools import lru_cache

from . import industry
from .config import PROJECT
from .text import content_tokens, expand_bilingual, fold

DATA = PROJECT / "data"
SOURCE_LABELS = {"arge": "Ar-Ge Merkezi", "tasarim": "Tasarım Merkezi", "tskgv": "TSKGV", "teknopark": "Teknopark",
                 "yonetim": "Teknopark yönetimi"}
# 4691 sayılı kanunda TGB yönetici şirketinin görevleri; teknoparkın kendisini önermek için kullanılır
PARK_ROLE = ("Teknoloji geliştirme bölgesi yönetici şirketi: teknoloji transferi, girişimcilik, kuluçka merkezi, "
             "üniversite sanayi iş birliği, Ar-Ge ve yenilik projeleri, inovasyon yönetimi. Technology transfer, "
             "entrepreneurship, incubation, university industry collaboration, innovation management.")

# Sektör → akademik terimler (TR + EN). Firmada yalnızca sektör yazıyorsa eşleşmeyi bunlar sağlar.
SECTOR_TERMS = {
    "Yazılım": "yazılım software bilgisayar computer veri data algoritma algorithm yapay zeka artificial intelligence machine learning",
    "Bilgisayar ve İletişim Teknolojileri": "bilgisayar computer ağ network iletişim communication yazılım software veri data siber cyber security",
    "Elektronik": "elektronik electronic devre circuit sinyal signal sensör sensor gömülü embedded anten antenna mikrodalga microwave",
    "Savunma Sanayi": "savunma defense radar füze missile güdüm guidance elektronik harp electronic warfare sonar balistik ballistic",
    "Silah ve Mühimmat İmalatı": "mühimmat ammunition balistik ballistic patlayıcı explosive",
    "Havacılık": "havacılık aerospace aircraft uçak aerodinamik aerodynamic uydu satellite insansız unmanned",
    "Telekomünikasyon": "telekomünikasyon telecommunication kablosuz wireless 5g anten antenna network",
    "Medya ve İletişim": "medya media iletişim communication",
    "Makine ve Teçhizat İmalatı": "makine machine mekanik mechanical tasarım design üretim manufacturing titreşim vibration",
    "Otomotiv": "otomotiv automotive araç vehicle motor engine batarya battery elektrikli electric",
    "Otomotiv Yan Sanayi": "otomotiv automotive araç vehicle parça component malzeme material",
    "Otomotiv Tasarımı ve Mühendislik": "otomotiv automotive tasarım design araç vehicle",
    "Kimya": "kimya chemistry chemical polimer polymer kataliz catalysis sentez synthesis",
    "İlaç": "ilaç drug pharmaceutical farmakoloji pharmacology formülasyon formulation",
    "Sağlık": "sağlık health tıp medicine medical klinik clinical hasta patient",
    "Medikal": "medikal medical biyomedikal biomedical cihaz device implant",
    "Enerji": "enerji energy güneş solar rüzgar wind batarya battery güç power şebeke grid",
    "Gıda Sanayi": "gıda food beslenme nutrition mikrobiyoloji microbiology",
    "Tarım": "tarım agriculture bitki plant toprak soil tohum seed",
    "Tekstil": "tekstil textile lif fiber kumaş fabric",
    "Demir ve Demir Dışı Metaller": "metal metallurgy malzeme material alaşım alloy çelik steel",
    "Dökümcülük": "döküm casting metal metallurgy",
    "Lastik-Plastik-Kauçuk": "polimer polymer plastik plastic kauçuk rubber kompozit composite",
    "İklimlendirme": "iklimlendirme hvac ısı heat transfer termal thermal soğutma cooling",
    "Dayanıklı Tüketim Malları": "beyaz eşya appliance ısı heat motor",
    "İnşaat": "inşaat construction yapı structure beton concrete deprem earthquake",
    "Mühendislik/Mimarlık Faaliyetleri": "mühendislik engineering mimarlık architecture tasarım design yapı structure",
    "Bankacılık ve Finans": "finans finance bankacılık banking risk ekonomi economics",
    "Ulaştırma ve Lojistik": "lojistik logistics ulaştırma transportation tedarik supply chain optimizasyon optimization",
    "Denizcilik": "denizcilik maritime gemi ship marine",
    "Seramik ve Refrakter": "seramik ceramic malzeme material",
    "Cam ve Cam Ürünleri": "cam glass malzeme material",
    "Madencilik": "maden mining jeoloji geology",
    "Petrol ve Petrol Ürünleri": "petrol petroleum rafineri refinery",
}
# Yayın başlıklarında sık geçen, alan bilgisi taşımayan kelimeler ve yer adları
STOP_EN = {"with", "from", "for", "and", "the", "its", "their", "role", "roles", "case", "study", "studies", "turk", "turkey",
           "turkiye", "turkish", "university", "universit", "universite", "ankara", "istanbul", "izmir", "ostim", "among",
           "between", "towards", "toward", "into", "via", "through", "use", "role", "impact", "effects", "evaluation",
           "review", "investigation", "policies", "policy", "support", "industry", "factor", "factors", "level", "levels"}
GENERIC = {"sanay", "ticaret", "sistem", "system", "teknoloji", "technology", "muhendislik", "engineering", "hizmet",
           "uretim", "tasarim", "design", "gelistirme", "development", "arastirma", "research", "proje", "uygulama",
           "application", "danismanlik", "bilisim", "cozum", "urun", "study", "analysis", "analiz", "method", "yontem",
           "based", "using", "new", "approach", "case", "effect", "model", "performance", "data"}


def _terms(text: str) -> list[str]:
    return [t for t in expand_bilingual(content_tokens(text)) if len(t) > 2 and t not in STOP_EN]


def _key(name: str) -> str:
    return " ".join(industry._tokens(name)[:2]) or fold(name)


@lru_cache(maxsize=1)
def pool() -> tuple[list[dict], dict[str, float]]:
    """Tüm firma kaynakları tek listede; aynı firma birden çok kaynaktaysa birleşir."""
    firms: dict[str, dict] = {}

    def add(name: str, source: str, city: str = "", text: str = "", **extra):
        if not name or len(fold(name)) < 2:
            return
        f = firms.setdefault(_key(name), {"name": name, "sources": [], "cities": [], "text": [], "links": {}, "parks": []})
        if source not in f["sources"]:
            f["sources"].append(source)
        if city and city not in f["cities"]:
            f["cities"].append(city)
        if text:
            f["text"].append(text)
        for k, v in extra.items():
            if k == "park" and v and v not in f["parks"]:
                f["parks"].append(v)
            elif k == "sector" and v:
                f.setdefault("sectors", [])
                if v not in f["sectors"]:
                    f["sectors"].append(v)
            elif v and k not in f["links"]:
                f["links"][k] = v

    for c in json.loads((DATA / "arge_merkezleri.json").read_text())["centers"]:
        add(c["name"], "tasarim" if "Tasarım" in c.get("kind", "") else "arge", c.get("city", ""),
            f"{c.get('sector', '')} {SECTOR_TERMS.get(c.get('sector', ''), '')}", sector=c.get("sector", ""))
    for c in json.loads((DATA / "teknopark_yonetimleri.json").read_text())["parks"]:
        for city in c["cities"]:
            add(c["name"], "yonetim", city, PARK_ROLE, website=c.get("website"))
    for c in json.loads((DATA / "tskgv.json").read_text())["firms"]:
        add(c["name"], "tskgv", c.get("city", ""), c.get("description", ""), website=c.get("website"))
    for c in json.loads((DATA / "teknopark_firma_bilgileri.json").read_text())["firms"]:
        text = " ".join(c.get(k, "") for k in ("area", "project", "description"))
        add(c["name"], "teknopark", c.get("city", ""), text, park=c.get("park"), website=c.get("website"),
            directory=c.get("detail_url") or c.get("source_url"))
    out = []
    for key, f in firms.items():
        f["id"] = hashlib.sha1(key.encode()).hexdigest()[:12]
        f["texts"] = list(f["text"])
        words = Counter(_terms(f["name"]))
        for t in f["text"]:
            words.update(_terms(t))
        f["terms"] = {t for t in words if t not in GENERIC}
        f["described"] = bool(f["text"])
        f["summary"] = next((t for t in f["text"] if t and not t.startswith(tuple(SECTOR_TERMS))), "")[:400]
        del f["text"]
        out.append(f)
    df = Counter(t for f in out for t in f["terms"])
    idf = {t: math.log(len(out) / n) for t, n in df.items()}
    return out, idf


def academic_terms(result: dict) -> Counter:
    p = result.get("profile") or {}
    weights: Counter = Counter()
    for interest in p.get("interests") or []:
        for t in set(_terms(interest)):
            weights[t] += 3
    for t in set(_terms(p.get("department") or "")):
        weights[t] += 1
    year = int(time.strftime("%Y"))
    for paper in result.get("publications") or []:
        recent = 1.5 if (paper.get("year") or 0) >= year - 8 else 1.0
        for t in set(_terms(paper.get("title") or "") + _terms(" ".join(paper.get("keywords") or []))):
            weights[t] += recent
    for t in GENERIC | set(_terms(p.get("institution") or "")):
        weights.pop(t, None)
    return weights


def firm_by_id(firm_id: str) -> dict | None:
    return next((f for f in pool()[0] if f["id"] == firm_id), None)


def find_firms(q: str, limit: int = 30) -> list[dict]:
    q = fold(q)
    if len(q) < 2:
        return []
    hits = [f for f in pool()[0] if q in fold(f["name"])]
    hits.sort(key=lambda f: (not fold(f["name"]).startswith(q), -len(f["sources"]), len(f["name"])))
    return [{"id": f["id"], "name": f["name"], "sources": [SOURCE_LABELS[s] for s in f["sources"]], "cities": f["cities"],
             "sectors": f.get("sectors", []), "parks": f["parks"], "summary": f["summary"], "links": f["links"]}
            for f in hits[:limit]]


def score_profile(result: dict, firm: dict) -> tuple[float, list[str]]:
    """Kayıtlı bir profilin bu firmaya uygunluğu (suggest ile aynı ölçü)."""
    _, idf = pool()
    weights = academic_terms(result)
    norm = math.sqrt(sum(w * w for w in weights.values())) or 1
    shared = sorted(((t, weights[t] * idf.get(t, 0)) for t in firm["terms"] if t in weights), key=lambda x: -x[1])
    return sum(s for _, s in shared) / norm, [t for t, _ in shared[:8]]


def suggest(result: dict, sources: set[str] | None = None, city: str = "", limit: int = 40) -> dict:
    firms, idf = pool()
    weights = academic_terms(result)
    norm = math.sqrt(sum(w * w for w in weights.values())) or 1
    coauthor = {_key(e["name"]): e for e in result.get("industry") or []}
    rows = []
    for f in firms:
        if sources and not sources & set(f["sources"]):
            continue
        if city and city not in f["cities"]:
            continue
        shared = [(t, weights[t] * idf.get(t, 0)) for t in f["terms"] if t in weights]
        score = sum(s for _, s in shared) / norm
        co = coauthor.get(_key(f["name"]))
        if co:
            score += 10
        if score <= 0.15 and not co:
            continue
        top = [t for t, _ in sorted(shared, key=lambda x: -x[1])[:8]]
        rows.append({"name": f["name"], "score": round(score, 2), "sources": [SOURCE_LABELS[s] for s in f["sources"]],
                     "cities": f["cities"], "parks": f["parks"], "sectors": f.get("sectors", []), "summary": f["summary"],
                     "links": f["links"], "matched": top, "coauthor": bool(co),
                     "evidence": [e.get("text") or e.get("pub") or "" for e in (co or {}).get("evidence", [])][:3]})
    listed = {_key(r["name"]) for r in rows}
    for key, e in coauthor.items():
        if key not in listed and not city:  # ilini bilmediğimiz firma il süzgecinde gösterilmez
            rows.append({"name": e["name"], "score": 10.0, "sources": ["Yayın ortağı"], "cities": [], "parks": [],
                         "sectors": [], "summary": "", "links": {}, "matched": [], "coauthor": True,
                         "evidence": [ev.get("text") or ev.get("pub") or "" for ev in e.get("evidence", [])][:3]})
    rows.sort(key=lambda r: -r["score"])
    top_terms = [t for t, _ in weights.most_common(15)]
    return {"items": rows[:limit], "total": len(rows), "terms": top_terms, "pool": len(firms)}
