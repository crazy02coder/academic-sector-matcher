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

from . import industry, iz, patents, pipeline
from .config import OPENALEX_PARAMS, USER_AGENT
from .suggest import GENERIC, _concept, _terms, firm_terms, patent_text, readable, score_terms, settle, weigh
from .text import TR_EN, fold, name_tokens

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


# Firma tanıtım metnindeki sanayi kelimesi → İngilizce arama terimi. Yalnız firma odağı için: akademik sözlük TR_EN'e
# karışmaz (yayın eşleştirme ve tekilleştirme etkilenmez)
FOCUS_TR_EN = {
    "otobus": "bus", "kamyon": "truck", "uretim": "manufacturing", "imalat": "manufacturing", "kalite": "quality",
    "yazilim": "software", "arac": "vehicle", "tasit": "vehicle", "savunma": "defense", "havacilik": "aviation",
    "otomasyon": "automation", "dokum": "casting", "plastik": "plastic", "tekstil": "textile", "gida": "food",
    "ilac": "pharmaceutical", "elektronik": "electronics", "haberlesme": "communication", "lojistik": "logistics",
    "insaat": "construction", "malzeme": "materials", "kompozit": "composite", "transformator": "transformer",
    "kablo": "cable", "sensor": "sensor", "batarya": "battery", "sarj": "charging", "gunes": "solar", "ruzgar": "wind",
    "hidrolik": "hydraulic", "pnomatik": "pneumatic", "konveyor": "conveyor", "vinc": "crane", "kalip": "mold",
    "seramik": "ceramic", "celik": "steel", "aluminyum": "aluminium", "boya": "coating", "polimer": "polymer",
    "ambalaj": "packaging", "medikal": "medical", "biyomedikal": "biomedical", "biyoteknoloji": "biotechnology",
    "tarim": "agriculture", "optik": "optics", "lazer": "laser", "radar": "radar", "anten": "antenna", "uydu": "satellite",
    "simulasyon": "simulation", "oyun": "game", "odeme": "payment", "bulut": "cloud", "gomulu": "embedded",
    "mobilya": "furniture", "atik": "waste", "turbin": "turbine", "kompresor": "compressor", "pompa": "pump",
    "valf": "valve", "rulman": "bearing", "disli": "gear", "mekatronik": "mechatronics", "robotik": "robotics",
    "elektromekanik": "electromechanical", "metalurji": "metallurgy", "nanoteknoloji": "nanotechnology",
    "telekom": "telecommunication", "kozmetik": "cosmetics", "elektrik": "electric",
    "akustik": "acoustic", "titresim": "vibration", "fotonik": "photonics", "mikrodalga": "microwave",
    "hidrojen": "hydrogen", "kaucuk": "rubber", "maden": "mining", "madencilik": "mining", "cimento": "cement",
    "siber": "cyber", "mobil": "mobile", "uzay": "aerospace", "denizcilik": "maritime", "gemi": "shipbuilding",
    "otomotiv": "automotive", "rayli": "railway", "talasli": "machining", "reduktor": "gearbox",
    "vana": "valve", "jenerator": "generator", "aydinlatma": "lighting",
    "iklimlendirme": "air conditioning", "isitma": "heating", "sogutma": "cooling", "yalitim": "insulation",
    "kimya": "chemistry", "genetik": "genetics", "protez": "prosthesis", "isitme": "hearing", "gurultu": "noise",
    "muhimmat": "ammunition", "silah": "weapon", "balistik": "ballistics", "zirh": "armor", "drone": "drone",
    "elektromanyetik": "electromagnetic", "kablosuz": "wireless", "sonar": "sonar", "ortopedi": "orthopedics",
    "semiconductor": "semiconductor",
    # site kalıplarında da geçen kelimeler eklenmedi: donanımlı (ekip), reklam/analytics (çerez), navigation, harita, kargo
    "makina": "machine", "metal": "metal", "turizm": "tourism", "telekomunikasyon": "telecommunication",
    "yayincilik": "publishing", "hayvancilik": "livestock", "giyim": "apparel", "tohum": "seed", "petrol": "petroleum",
    "farma": "pharmaceutical", "biyolojik": "biological", "marine": "maritime", "magazacilik": "retail",
    "gayrimenkul": "real estate",
}
# Tek başına firmanın işini anlatmayan kelimeler: aramayı sulandırır, firma odağına girmez (iki kelimelik karşılıkları
# FOCUS_PHRASES'te: "kalite kontrol" → quality control, "sinir ağı" → neural network)
FOCUS_SKIP = {"time", "large", "real", "support", "system", "selection", "model", "data", "analysis", "method",
              "application", "year", "article", "journal", "publication", "proceedings", "author", "citation",
              "target", "text", "comparison", "evaluation", "decision", "prediction", "language", "natural",
              "education", "neural", "learning", "deep", "processing", "network", "detection", "artificial",
              "intelligence", "supplier", "quality", "control", "co", "remote", "vision", "mission"}
# Tek başına çok genel; yalnız başka terim yoksa kalır ("Topfiyt Dijital Platform" → digital)
FOCUS_WEAK = {"management", "digital"}
FOCUS_PHRASES = {
    # dolgu kalıplar: terim üretmez, yalnız metinden silinir (kelimeleri tek tek yanlış terime dönüşmesin)
    "ayni zamanda": "", "gercek zaman": "", "is sagligi": "", "is guvenlig": "", "kisisel veri": "",
    "kalite politika": "", "kalite belge": "", "musteri memnuniyet": "", "aydinlatma metni": "",
    # Türkçe
    "yapay zeka": "artificial intelligence", "makine ogrenme": "machine learning", "derin ogrenme": "deep learning",
    "goruntu isleme": "image processing", "bilgisayarli goru": "computer vision", "siber guvenlik": "cyber security",
    "veri analiti": "data analytics", "veri bilim": "data science", "buyuk veri": "big data", "veri merkez": "data center",
    "is zekas": "business intelligence", "gomulu yazilim": "embedded software", "gomulu sistem": "embedded systems",
    "otonom surus": "autonomous driving", "elektrikli arac": "electric vehicle", "sarj istasyon": "charging station",
    "yenilenebilir enerji": "renewable energy", "guc elektroni": "power electronics", "guc aktarim": "power transmission",
    "zaman kayis": "timing belt", "nesnelerin interneti": "internet of things", "sinir ag": "neural network",
    "eklemeli imalat": "additive manufacturing", "talasli imalat": "machining", "insansiz hava": "unmanned aerial vehicle",
    "su aritma": "water treatment", "geri donusum": "recycling", "is akis": "workflow",
    "surec yonetim": "business process management", "e ticaret": "e-commerce", "kalite kontrol": "quality control",
    "tedarik zincir": "supply chain", "kontrol sistem": "control systems", "egitim teknoloji": "educational technology",
    "dijital donusum": "digital transformation", "uzaktan algila": "remote sensing", "remote sensing": "remote sensing",
    "iot": "internet of things", "erp": "enterprise resource planning", "veri madencilig": "data mining",
    "yari iletken": "semiconductor", "cografi bilgi": "geographic information systems",
    # İngilizce tanıtım metinleri
    "artificial intelligence": "artificial intelligence", "machine learning": "machine learning",
    "deep learning": "deep learning", "computer vision": "computer vision", "image processing": "image processing",
    "natural language processing": "natural language processing", "mobile robot": "mobile robot",
    "material handling": "material handling", "fleet management": "fleet management", "electric vehicle": "electric vehicle",
    "renewable energy": "renewable energy", "power electronics": "power electronics", "internet of things": "internet of things",
    "cyber security": "cyber security", "cybersecurity": "cyber security", "embedded software": "embedded software",
    "embedded system": "embedded systems", "additive manufacturing": "additive manufacturing",
    "3d printing": "additive manufacturing", "supply chain": "supply chain", "business process": "business process management",
    "quality control": "quality control", "data analytics": "data analytics", "big data": "big data", "digital twin": "digital twin",
    "data mining": "data mining", "unmanned aerial": "unmanned aerial vehicle", "uav": "unmanned aerial vehicle",
    "geographic information": "geographic information systems", "machine vision": "computer vision",
}
# kelime başında eşleşir ("giriş akışı" içindeki "iş akış" sayılmaz); ekli biçim de silinir ("kalite kontrolü")
_PHRASE_RE = [(re.compile(r"\b" + re.escape(ph) + r"\w*"), en) for ph, en in FOCUS_PHRASES.items()]
TR_SUFFIX = ("lari", "leri", "lar", "ler", "nin", "nun", "in", "un", "si", "su", "yi", "yu", "i", "u", "e", "a",
             "da", "de", "ta", "te", "dan", "den", "tan", "ten", "ya", "ye", "ini", "unu", "ine", "una", "inde", "unda",
             "deki", "daki", "li", "lu", "lik", "luk", "sel", "sal")


def default_query(firm: dict, fields: set[str] | None = None) -> str:
    """Önerilen arama terimleri: sektörün İngilizce karşılıkları ve seçilen alanlarda sözlükte bulunan kelimeler."""
    terms = []
    if not fields or "sector" in fields:
        for sector in firm.get("sectors", []):
            terms += [t.strip() for t in SECTOR_EN.get(sector, "").split(",") if t.strip()]
    texts = firm.get("texts", []) if not fields else [t for k in fields for t in firm.get("field_texts", {}).get(k, [])]
    rank = lambda count: [t for t, _ in sorted(count.items(), key=lambda kv: -kv[1]) if t not in terms]  # noqa: E731
    # metinde en sık geçen iş alanı önce (OpenAlex aramasına ilk 8 terim gider)
    terms += rank(_focus_count(texts))[:10]
    few = len(terms) < 4
    if not fields or few:  # unvandaki iş alanı da: "ALEF Güç Aktarım Sistemleri" → power transmission, "X Yazılım" → software
        terms += rank(_focus_count([firm.get("name") or ""]))[:3]
    if few:  # az terim çıktıysa (ör. yalnız AB proje başlığı olan kuruluş) geniş sözlük ve proje dili de kullanılır
        inside = {w for t in terms if " " in t for w in t.split()}  # "supply chain" varken "supply", "chain" ayrıca gelmez
        terms += [t for t in _extra_terms(texts + [firm.get("name") or ""], set(terms)) if t not in FOCUS_SKIP and t not in inside]
    if not terms:  # metin de sözlük de boşsa: adındaki iş alanı ("X Bilişim" → software)
        terms = [NAME_EN[w] for w in fold(firm.get("name") or "").split() if w in NAME_EN]
    if any(t not in FOCUS_WEAK for t in terms):
        terms = [t for t in terms if t not in FOCUS_WEAK]
    return ", ".join(dict.fromkeys(terms))[:300]


def _focus_count(texts: list[str]) -> dict[str, int]:
    """Metinlerdeki iş alanı terimleri ve geçme sayıları (kalıp ifadeler iki sayılır)."""
    vocab = {**TR_EN, **FOCUS_TR_EN}
    en_words = {v for v in vocab.values() if " " not in v and len(v) >= 3} - FOCUS_SKIP
    count: dict[str, int] = {}
    for text in texts:
        folded = fold(text)
        for rx, en in _PHRASE_RE:  # "yapay zekâ" / "machine learning" → tek terim; dolgu kalıp ("aynı zamanda") yalnız silinir
            folded, n = rx.subn(" ", folded)
            if n and en:
                count[en] = count.get(en, 0) + n * 2
        for word in folded.split():
            # çekim ekli biçimler de ("üretimi", "kamyonlar"): yalnız gerçek Türkçe ek atılır ("verimli" → "veri" olmaz)
            hit = next((word[:len(word) - len(sfx)] for sfx in ("", *TR_SUFFIX) if word.endswith(sfx)
                        and len(word) - len(sfx) >= 4 and word[:len(word) - len(sfx)] in vocab), "")
            en = vocab.get(hit, "")
            if not en:  # İngilizce metin ("autonomous mobile robots"): sözlükteki İngilizce karşılığın kendisi
                en = next((w for w in (word, word[:-1] if word.endswith("s") else "") if w in en_words), "")
            if en and len(en) >= 3 and en not in FOCUS_SKIP:
                count[en] = count.get(en, 0) + 1
    return count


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


def person_works(item: dict, stems, n: int = 3) -> list[dict]:
    """Publications of a saved person that carry the matched terms, the best first."""
    want = {_concept(t) for t in stems}
    scored = [(len(want & {_concept(t) for t in _terms(w["title"])}), w) for w in item.get("works") or []]
    return [w for hit, w in sorted((x for x in scored if x[0]), key=lambda x: -x[0])[:n]]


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
                       inst: list[str] | None = None, strict: bool = False) -> None:
    """strict: the topic has to stand in the title or the abstract; without it a mention in the full text is enough.
    OpenAlex konu araması: terimlerle son yıllarda yayın yapan Türkiye üniversitelerindeki yazarlar (firma gerektirmez)."""
    year = int(time.strftime("%Y")) - 8
    filters = _type_filters(basis) if (not basis or basis & {"article", "proceeding", "book", "thesis"}) else []
    for extra in filters if terms else []:
        ask = " OR ".join(f'"{t}"' if " " in t else t for t in (re.sub(r'[,|:"]', " ", t).strip() for t in terms))
        r = await client.get(f"{OPENALEX}/works", params={
            **({} if strict else {"search": ask}),
            "filter": (f"title_and_abstract.search:{ask}," if strict else "") + f"institutions.country_code:TR,publication_year:>{year - 1}{extra}"
                      + (f",authorships.institutions.id:{'|'.join(inst)}" if inst else ""), "per-page": 200 if strict else 100,
            "select": "id,display_name,publication_year,doi,authorships,type,primary_topic", **OPENALEX_PARAMS})
        if r.status_code == 200:
            social = _social_ok(terms)
            for w in r.json().get("results") or []:
                domain = (((w.get("primary_topic") or {}).get("domain") or {}).get("display_name") or "")
                if domain == "Social Sciences" and not social:
                    continue
                title = fold(w.get("display_name") or "")
                named = [t for t in terms if all(x[:7] in title for x in fold(t).split())]
                work = {"title": w.get("display_name") or "", "year": w.get("publication_year"), "url": w.get("doi") or w["id"],
                        "type": w.get("type") or "", "named": named}
                for a in w.get("authorships") or []:
                    if (uni := _tr_university(a)):  # the topic standing in the title counts more than a word in the abstract
                        _add(people, a, uni, work, "topic", 1 + 1.2 * len(named))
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


_PATENT_FILES: dict[str, tuple[float, list]] = {}


def _patent_rows(path) -> list[tuple[Counter, dict]]:
    """Bir üniversitenin patent önbelleği, terimleri çıkarılmış hâlde; dosya değişmedikçe yeniden okunmaz."""
    try:
        mtime = path.stat().st_mtime
        hit = _PATENT_FILES.get(str(path))
        if hit and hit[0] == mtime:
            return hit[1]
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    rows = [(weigh([(patent_text(p), 1)]), p) for p in data.get("items") or []]
    _PATENT_FILES[str(path)] = (mtime, rows)
    return rows


def _name_toks(name: str) -> list[str]:
    return name_tokens(patents._norm(name))  # patents.same_person'ın karşılaştırdığı kelimeler


def _focus_items(query: str) -> list[list[set]]:
    """Odak terimleri (virgüllü): her terim bir kavram; kavramın her kelimesi Türkçe/İngilizce karşılığıyla birlikte."""
    items = []
    for x in (query or "").split(","):
        words = [a for a in (set(_terms(w)) - GENERIC for w in x.split()) if a]
        if words:
            items.append(words)
    return items


def _distinct(items: list[list[set]]) -> int:
    """Odaktaki ayrı kavram sayısı: önceki terimin kelimelerinden oluşan terim ("cyber security"den sonra "cyber") sayılmaz."""
    seen, n = set(), 0
    for words in items:
        sig = set().union(*words)
        n += not sig <= seen
        seen |= sig
    return n


def _patent_match(weights: Counter, items: list[list[set]], terms: set[str]) -> tuple[float, list[str]] | None:
    """Patent firmanın konusuna yakın mı. items: odak terimleri. Bir kavram ancak bütün kelimeleriyle tutar ("power
    transmission" yalnız "transmission" ile tutmaz). Odakta üç ve daha çok ayrı kavram varsa en az ikisi tutmalı ve biri
    baştaki ana terimlerden olmalı. Aynı kelimeyle tutan ikinci terim ("electric vehicle" ve "electric") ya da bir kavramın
    iki dili ayrı sayılmaz. Odak boşsa eski ölçü (firma terimleri)."""
    if not items:
        score, matched = score_terms(weights, terms)
        return (score, matched) if score >= 1.2 and len(matched) >= 2 else None
    hit, used = [], set()
    for i, words in enumerate(items):
        got = [{t for t in alt if t in weights} for alt in words]
        if all(got):
            got = set().union(*got)
            if got - used:
                hit.append(i)
                used |= got
    if not hit or len(hit) < (2 if _distinct(items) >= 3 else 1) or hit[0] >= max(3, (len(items) + 1) // 2):
        return None
    score, matched = score_terms(weights, terms)
    return (score, matched) if score >= 1.2 else None


def from_patents(firm: dict, people: dict, fields: set[str] | None = None, only: set[str] | None = None,
                 query: str = "") -> int:
    """Önbellekteki üniversite patentlerinden firmanın konusuna yakın olanların buluş sahipleri (EPO).
    only: il/üniversite süzgeci varsa yalnız o üniversitelerin mucitleri yeni kişi olarak eklenir; süzgeçte zaten
    atılacak başka üniversite mucitleri listenin başını doldurup seçilen kurumun hocalarını dışarıda bırakmasın.
    Listede olan kişi (OpenAlex) her dosyadaki patentini yine alır. query: odak terimleri (virgüllü)."""
    items = _focus_items(query)
    terms = {t for words in items for alt in words for t in alt} if items else firm_terms(firm, fields)
    n = 0
    by_id = {u["id"]: u for u in json.loads((patents.PROJECT / "data" / "universiteler.json").read_text(encoding="utf-8"))["universities"]}
    # Aynı kişi araması: same_person için birinin soyadı ötekinin adında geçmeli. Herkesi taramak yerine
    # soyada ve ad kelimelerine göre dizin; adaylar eklenme sırasıyla denenir (sonuç eskisiyle aynı, hızlı).
    order: dict[str, int] = {}
    by_last: dict[str, set] = defaultdict(set)
    by_word: dict[str, set] = defaultdict(set)

    def index(key: str, name: str) -> None:
        order.setdefault(key, len(order))
        toks = _name_toks(name)
        if toks:
            by_last[toks[-1]].add(key)
            for t in toks:
                by_word[t].add(key)

    for k, v in people.items():
        index(k, v.get("name") or "")
    for path in patents.CACHE_DIR.glob("uni-*.json"):
        uid = path.stem[4:]
        uni, open_new = by_id.get(uid), only is None or uid in only
        for weights, p in _patent_rows(path):
            found = _patent_match(weights, items, terms)
            if not found:
                continue
            score, matched = found
            n += open_new
            work = {"title": p.get("title") or "", "year": p.get("year"), "url": p.get("url") or "", "matched": readable(matched, 4)}
            for inv in p.get("inventors") or []:
                name = _inventor_name(inv)
                if not name:
                    continue
                toks = _name_toks(name)
                cands = set(by_word.get(toks[-1], ())) if toks else set()
                for t in toks:
                    cands |= by_last.get(t, set())
                key = next((k for k in sorted(cands, key=order.__getitem__) if patents.same_person(people[k]["name"], name)), None)
                if key is None:
                    if not open_new:
                        continue
                    key = "pat:" + fold(name)
                    if key not in people:
                        people[key] = {"name": name, "openalex": "", "orcid": "", "institution": uni["name"] if uni else "",
                                       "score": 0.0, "coauthor": [], "topic": [], "patent": []}
                        index(key, name)
                person = people[key]
                person.setdefault("patent", [])
                if len(person["patent"]) < 4 and not any(w["title"] == work["title"] for w in person["patent"]):
                    person["patent"].append(work)
                    person["score"] += 2 + min(score, 4) / 2
                    n += not open_new
    return n


def _inventor_name(raw: str) -> str:
    """EPO "SARIKOC, Selcuk" → "Selcuk Sarikoc"."""
    raw = re.sub(r"\[[A-Z]{2}\]", "", raw).strip(" ,")
    if "," in raw:
        last, first = [x.strip() for x in raw.split(",", 1)]
        raw = f"{first} {last}"
    return " ".join(w.capitalize() for w in raw.split()) if len(raw.split()) >= 2 else ""


async def suggest(firm: dict, query: str, limit: int = 40, basis: set[str] | None = None, unis: set[str] | None = None,
                  fields: set[str] | None = None, only: set[str] | None = None) -> dict:
    """only: il/üniversite süzgecinden geçecek üniversite kimlikleri (patent mucitleri yalnız bunlardan eklenir)."""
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
    if (not basis or "patent" in basis) and from_patents(firm, people, fields, only, query) == 0:
        notes.append("Önbellekteki üniversite patentlerinde bu firmanın konusuna yakın patent bulunamadı.")
    rows = sorted(people.values(), key=lambda p: -p["score"])[:limit]
    saved = []
    wanted = firm_terms(firm, fields)
    kinds = (basis or set()) & {"patent", "article", "proceeding", "book", "thesis"} or None
    topics = _topics(query)
    for item in (pipeline.index() if not basis or basis - {"coauthor"} else []):
        row = _saved_row(item, topics, wanted, kinds, query)
        if row:
            saved.append(row)
    rows = _join(rows, saved)
    saved.sort(key=lambda p: -p["score"])
    return {"firm": {k: firm.get(k) for k in ("id", "name", "cities", "sectors", "parks", "summary", "links")},
            "query": query, "people": rows, "saved": saved[:20], "notes": notes}


# ------------------------------------------------------------------ collected profiles against the topics in the box
_TITLES: dict[tuple, list[set]] = {}


def _topics(query: str) -> list[tuple[str, list[set]]]:
    """Topics of the box with the concepts of their words ("defense" and "savunma" are one concept)."""
    out, seen = [], set()
    for raw in (query or "").split(","):
        words = [{_concept(t) for t in alt} for alt in (set(_terms(w)) - GENERIC for w in raw.split()) if alt]
        sig = frozenset().union(*words) if words else frozenset()
        if words and not sig <= seen:
            seen |= sig
            out.append((raw.strip(), words))
    return out


def _titles(item: dict) -> list[set]:
    """Concepts of every publication title and interest of a collected person."""
    key = (item["id"], item.get("created_at"))
    if key not in _TITLES:
        if len(_TITLES) > 4000:
            _TITLES.clear()
        texts = [w["title"] for w in item.get("works") or []] + list(item.get("interests") or []) + [item.get("department") or ""]
        _TITLES[key] = [c for c in ({_concept(t) for t in _terms(x)} for x in texts) if c]
    return _TITLES[key]


def _topic_hits(item: dict, topics: list, kinds: set[str] | None) -> list[tuple[int, str, int]]:
    """(place in the box, topic, number of works). All words of a topic must stand in one title; patents are kept as a bag."""
    bag = {_concept(t) for t in iz.weights(item, kinds)} if kinds and len(kinds) < 5 else None
    patent = {_concept(t) for t in iz.weights(item, {"patent"})} if not kinds or "patent" in kinds else set()
    hits = []
    for i, (label, words) in enumerate(topics):
        n = sum(1 for title in _titles(item) if all(w & title for w in words)) if bag is None or all(w & bag for w in words) else 0
        n = n or int(all(w & patent for w in words))
        if n:
            hits.append((i, label, n))
    return hits


def _saved_row(item: dict, topics: list, wanted: set[str], kinds: set[str] | None, query: str, always: bool = False) -> dict | None:
    """always: the user asked for this person by name, so the row comes back even without a shared topic."""
    if topics:
        hits = _topic_hits(item, topics, kinds)
        # one title on one topic among many is an accident; two topics, or two works on one topic, are not
        if not always and (not hits or len(topics) >= 3 and len(hits) < 2 and hits[0][2] < 2):
            return None
        score = 5 * sum(min(1.0, .4 + .15 * n) for _, _, n in hits) / min(4, max(2, len(topics)))
        matched = [label for _, label, _ in hits]
        want = [words for k, (_, words) in enumerate(topics) if any(k == i for i, _, _ in hits)]
        works = [w for w in item.get("works") or [] if any(all(a & t for a in words) for t in [{_concept(x) for x in _terms(w["title"])}] for words in want)][:3]
    else:
        score, stems = score_terms(iz.weights(item, kinds), wanted)
        matched, works = readable(stems), person_works(item, stems)
        score = settle(score, len(matched), len(wanted))
        if not always and (len(matched) < 2 and len(wanted) > 6 or score <= .15):
            return None
    if item.get("social") and not _social_ok([t.strip() for t in query.split(",") if t.strip()]):
        score *= .3  # an economist is not proposed to an engineering firm because of one topic word
        if not always and score <= .15:
            return None
    return {k: v for k, v in item.items() if k not in ("by", "works", "social")} | {"score": round(score, 2), "matched": matched, "works": works,
        "interest": [x for x in item.get("interests") or [] if any(all(a & {_concept(t) for t in _terms(x)} for a in words) for _, words in topics)][:3]}


def person_key(p: dict) -> str:
    """Full name and university, however the university was written ("Ostim Technical University", "Ostim Teknik")."""
    from .opportunities import match_university
    raw = p.get("institution") or p.get("university") or ""
    if raw not in _UNI:
        _UNI[raw] = (match_university(raw) or {}).get("id") or fold(raw)
    name = fold(p.get("name") or "")
    return f"{name}|{_UNI[raw]}" if " " in name and _UNI[raw] else ""


_UNI: dict[str, str] = {}


def same_card(p: dict, rows: list[dict]) -> dict | None:
    """The row that is the same person: the same ORCID, else the same full name at the same university. Two different
    ORCIDs, or two namesakes to choose from, are never joined."""
    oid = iz._bare(p.get("orcid"))
    if oid and (hit := next((r for r in rows if iz._bare(r.get("orcid")) == oid), None)):
        return hit
    key = person_key(p)
    hits = [r for r in rows if key and person_key(r) == key and not (oid and r.get("orcid"))]
    return hits[0] if len(hits) == 1 else None


def _join(rows: list[dict], saved: list[dict]) -> list[dict]:
    """One card for one person: what OpenAlex and EPO show about somebody already listed goes to that card."""
    from .match import mark_saved
    out = []
    for p in rows:
        home = same_card(p, saved)
        mine = home is not None
        home = home or same_card(p, out)
        if not home:
            out.append(p)
            continue
        for k in ("coauthor", "topic", "patent"):
            have = {w["title"] for w in home.get(k) or []}
            home[k] = (home.get(k) or []) + [w for w in p.get(k) or [] if w["title"] not in have]
        for k in ("openalex", "orcid"):
            home[k] = home.get(k) or p.get(k) or ""
        home["score"] = round(home["score"] + (.5 if mine and p.get("coauthor") else 0 if mine else p.get("score") or 0), 2)
    mark_saved(out)
    return out


def one(firm: dict, job_id: str, query: str) -> dict | None:
    """A person chosen by name, measured against the firm like everybody else in the list."""
    item = next((x for x in pipeline.index() if x["id"] == job_id), None)
    if item is None:
        result = iz.load(job_id) if iz.JOB_ID.fullmatch(job_id) else pipeline.load(job_id)
        if not result:
            return None
        prof = result.get("profile") or {}
        item = iz._entry({"id": job_id, "name": prof.get("name") or "", "title": prof.get("title") or "", "institution": prof.get("institution") or "",
                          "papers": result.get("unique_count") or len(result.get("publications") or []), "interests": (prof.get("interests") or [])[:6],
                          "photo": prof.get("photo") or "", "created_at": result.get("refreshed_at") or ""}, result)
    return _saved_row(item, _topics(query), firm_terms(firm, None), None, query, always=True)
