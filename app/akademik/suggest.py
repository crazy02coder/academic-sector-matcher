"""Akademisyene firma önerisi (yapay zekâsız, açıklanabilir).

Akademisyenin terimleri: ilgi alanları, yayın başlıkları ve anahtar kelimeleri, bölümü (TR/EN sözlükle genişletilir).
Firmanın terimleri: adı, sektörü/alanı, açıklaması. Sektör adları SECTOR_TERMS ile akademik terimlere açılır.
Puan: ortak terimlerin akademisyendeki ağırlığı × firmalar arasındaki nadirliği (IDF). Yayınlarda ortak yazar/adres
olarak geçen firma ayrıca öne alınır. Her önerinin yanında eşleşen terimler gösterilir.
"""
from __future__ import annotations

import hashlib
import html
import json
import math
import re
import time
from collections import Counter, defaultdict
from functools import lru_cache

from . import industry, patents
from .config import PROJECT
from .text import content_tokens, expand_bilingual, fold

DATA = PROJECT / "data"
SOURCE_LABELS = {"ozel": "Elle eklenen", "cordis": "AB projesi (CORDIS)", "arge": "Ar-Ge Merkezi", "tasarim": "Tasarım Merkezi", "tskgv": "TSKGV", "teknopark": "Teknopark",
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
           "review", "investigation", "policies", "policy", "support", "industry", "factor", "factors", "level", "levels",
           # patent özetlerinde sık geçen İngilizce dolgu kelimeleri
           "which", "one", "two", "three", "includes", "include", "including", "comprising", "comprises", "comprise", "under",
           "such", "high", "low", "fast", "has", "have", "having", "been", "being", "are", "was", "were", "that", "this", "these",
           "those", "said", "wherein", "thereof", "therein", "can", "may", "also", "more", "less", "least", "each", "other",
           "first", "second", "third", "least", "provided", "providing", "provide", "method", "methods", "invention", "present",
           "relates", "related", "device", "devices", "apparatus", "unit", "units", "part", "parts", "used", "using", "uses",
           "obtained", "obtain", "production", "produced", "producing", "process", "new", "least", "same", "different", "within",
           "without", "upon", "over", "out", "all", "any", "not", "but", "when", "where", "while", "than", "then", "there",
           "according", "particular", "particularly", "especially", "type", "form", "forms", "formed", "made", "make", "making",
           "element", "elements", "body", "end", "side", "surface", "least", "there", "being", "well", "good", "very", "much"}
GENERIC = {"sanay", "ticaret", "sistem", "system", "teknoloji", "technology", "muhendislik", "engineering", "hizmet",
           "uretim", "tasarim", "design", "gelistirme", "development", "arastirma", "research", "proje", "uygulama",
           "application", "danismanlik", "bilisim", "cozum", "urun", "study", "analysis", "analiz", "method", "yontem",
           "based", "using", "new", "approach", "case", "effect", "model", "performance", "data"}


# Turkish filler that survives stemming ("bulus", "ilgilidir", "saglayan", "uretilen", "kullanilarak"): matched by the
# beginning of the word, because every inflected form of these verbs says nothing about the field.
FILLER_RE = re.compile(r"^(?:bulus(?:u|un|lar|umuz|a|$)|ilgili|iliskin|sagla[ny]|saglar|saglamak|saglama$|kullanil|kullanan|kullanim|kullanic|"
                       r"uretilen|uretilm|uretilir|gelistiril|gelistiren|yapil|yapan|edil|eden$|olustur|olusan|icer[ei]|"
                       r"bulunan|bulundur|belirlen|elde$|sekil|sekild|ozellik|ozelli[gk]|amac|gerceklestir|hazirlan|konusu|"
                       r"alaninda|olarak|birlikte|sahip|yonelik|uygun|mevcut|tarafindan|sayesinde|vasitasi|ait$|"
                       r"wherein|compris|relat(?:es|ed|ing)$|obtain|provid|consist|characteri[sz]|preferab)")
GENERIC |= {"veri", "ver", "bilgi", "calisma", "calis", "incelen", "incelem", "inceleme", "degerlendirme", "degerlendir",
            "etki", "etkis", "karsilastir", "belirlenme", "kapsam", "ornek", "ornegi", "turkiye", "arac kullan", "result",
            "yonetim", "yonet", "management", "results",
            # stems of words that stand in any text: "sanayi", "ilişkin", "konularında", "süreçlerini", "deneyim", "gerçek"
            "sana", "ilisk", "yeni", "konu", "alan", "surec", "deneyim", "dijital", "digital", "real", "gercek", "onem", "farkli",
            "genel", "cesit", "sonras", "dunya", "duzen", "systems", "different", "using", "various", "properties", "property", "investig", "determin", "determination"}


def plain(text) -> str:
    """Source text without HTML: tags, entities ("&nbsp;") and repeated spaces go."""
    text = str(text or "")
    if "<" in text or "&" in text:
        text = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", html.unescape(html.unescape(text)))
        text = re.sub(r"</?[a-zA-Z!][^<>]{0,400}>", " ", text)
    text = " ".join(text.replace("\u200b", "").split())
    # labels a collector wrote before the firm's own words
    return re.sub(r"(?:Ürün / çözüm açıklaması|Çalışma odağı|Tanıtım|Açıklama)\s*\([^)]{3,30}\):\s*", "", text)


def _terms(text: str) -> list[str]:
    return [t for t in expand_bilingual(content_tokens(text)) if len(t) > 2 and t not in STOP_EN and not FILLER_RE.match(t)]


_SURFACE: dict[str, str] = {}


@lru_cache(maxsize=65536)
def _concept(term: str) -> str:
    """One key for a word, its inflected forms and its translation ("dokum", "casting")."""
    from .concepts import canon, label
    from .match import GLOSSARY
    c = canon(term)[0]
    return fold(label(GLOSSARY.get(term) or GLOSSARY.get(c) or c)).replace("defence", "defense")


@lru_cache(maxsize=200000)
def _stem(word: str) -> str:
    return (content_tokens(word) or [""])[0]


def readable(terms, limit: int = 8) -> list[str]:
    """Stems as words a person can read, one word for a concept ("batarya" and "battery" are the same topic)."""
    from .concepts import _tr_words, label
    by_stem, by_en = _tr_words()
    out, seen = [], set()
    for t in terms:
        c = _concept(t)
        if c in seen:
            continue
        seen.add(c)
        word = by_stem.get(t) or by_en.get(c) or by_en.get(t) or _SURFACE.get(t) or label(t)
        if word and fold(word) not in {fold(x) for x in out}:
            out.append(word)
    return out[:limit]


def snippet(firm: dict, terms, size: int = 190) -> str:
    """The sentence of the firm's own text that carries most of the matched terms; empty when only its sector matched."""
    want = {_concept(t) for t in terms}
    best = (0, "")
    for field in ("project", "about", "area"):
        for text in (firm.get("field_texts") or {}).get(field) or []:
            if text == PARK_ROLE:
                continue
            for part in re.split(r"(?<=[.!?;])\s+|\s[•|]\s", text)[:60]:
                n = len(want & {_concept(t) for t in _terms(part)})
                if n > best[0]:
                    best = (n, part.strip())
    text = best[1]
    return text if len(text) <= size else text[:size].rsplit(" ", 1)[0] + "…"


def _key(name: str) -> str:
    return " ".join(industry._tokens(name)[:2]) or fold(name)


_DIVISION = re.compile(r"\s*[-–—]\s+.*\b(ba[sş]kanl[iı][gğ][iı]|m[uü]d[uü]rl[uü][gğ][uü]|[sş]ubesi|fabrikas[iı]|tesisi|tesisleri|yerle[sş]kesi|kamp[uü]s[uü])\b.*$", re.I)


def _display(key: str, names: list[tuple[str, str]]) -> str:
    """The name a merged firm is shown under: the one the user saved, else the first one without its division
    ("X A.Ş. - Y Sektör Başkanlığı" -> "X A.Ş."). The key, and with it the id, never changes."""
    own = next((n for n, source in names if source == "ozel"), "")
    name = own or _DIVISION.sub("", names[0][0]).strip()
    return name if _key(name) == key else names[0][0]


@lru_cache(maxsize=1)
def pool() -> tuple[list[dict], dict[str, float]]:
    """Tüm firma kaynakları tek listede; aynı firma birden çok kaynaktaysa birleşir."""
    firms: dict[str, dict] = {}

    def add(name: str, source: str, city: str = "", text: str = "", fields: dict | None = None, **extra):
        name, text = plain(name), plain(text)
        if not name or len(fold(name)) < 2:
            return
        f = firms.setdefault(_key(name), {"name": name, "sources": [], "cities": [], "text": [], "links": {}, "parks": [],
                                          "field_texts": {}, "names": []})
        f["names"].append((name, source))
        if source not in f["sources"]:
            f["sources"].append(source)
        if city and city not in f["cities"]:
            f["cities"].append(city)
        if text:
            f["text"].append(text)
        for field, value in (fields or {}).items():
            value = plain(value)
            if value:
                f["field_texts"].setdefault(field, []).append(value)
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
        sector_text = f"{c.get('sector', '')} {SECTOR_TERMS.get(c.get('sector', ''), '')}"
        add(c["name"], "tasarim" if "Tasarım" in c.get("kind", "") else "arge", c.get("city", ""),
            sector_text, {"sector": sector_text}, sector=c.get("sector", ""))
    for c in json.loads((DATA / "teknopark_yonetimleri.json").read_text())["parks"]:
        for city in c["cities"]:
            add(c["name"], "yonetim", city, PARK_ROLE, {"about": PARK_ROLE}, website=c.get("website"))
    for c in json.loads((DATA / "tskgv.json").read_text())["firms"]:
        add(c["name"], "tskgv", c.get("city", ""), c.get("description", ""), {"about": c.get("description", "")},
            website=c.get("website"))
    for c in json.loads((DATA / "teknopark_firma_bilgileri.json").read_text())["firms"]:
        text = " ".join(c.get(k, "") for k in ("area", "project", "description"))
        add(c["name"], "teknopark", c.get("city", ""), text,
            {"area": c.get("area", ""), "project": c.get("project", ""), "about": c.get("description", "")},
            park=c.get("park"), website=c.get("website"),
            directory=c.get("detail_url") or c.get("source_url"))
    _add_cordis(firms, add)
    _add_manual(add)
    _add_collected(firms, add)
    out = []
    surface: dict[str, Counter] = defaultdict(Counter)
    for key, f in firms.items():
        for text in f["text"]:
            for word in set(re.findall(r"[^\W\d_]{4,}", text)):
                low = word.replace("I", "ı").replace("İ", "i").lower()
                if stem := _stem(low):
                    surface[stem][low] += 1
        f["id"] = hashlib.sha1(key.encode()).hexdigest()[:12]
        f["other_names"] = sorted({n for n, _ in f["names"]})
        f["name"] = _display(key, f.pop("names"))
        f["texts"] = list(f["text"])
        words = Counter(_terms(f["name"]))
        for t in f["text"]:
            words.update(_terms(t))
        f["terms"] = {t for t in words if t not in GENERIC}
        f["fields"] = {k: {t for v in vs for t in _terms(v) if t not in GENERIC} for k, vs in f["field_texts"].items()}
        # words of the firm's own name and texts; the rest of "terms" only comes from the sector it is registered under
        f["own"] = {t for t in _terms(f["name"]) if t not in GENERIC}.union(*(v for k, v in f["fields"].items() if k != "sector"))
        f["described"] = bool(f["text"])
        f["summary"] = next((t for t in f["text"] if t and not t.startswith(tuple(SECTOR_TERMS))), "")[:400]
        del f["text"]
        out.append(f)
    _SURFACE.clear()
    for stem, words in surface.items():  # the most common word of a stem; the shorter one when two are close
        top = words.most_common(1)[0][1]
        _SURFACE[stem] = min((w for w, n in words.items() if n * 2 >= top), key=len)
    df = Counter(t for f in out for t in f["terms"])
    idf = {t: math.log(len(out) / n) for t, n in df.items()}
    return out, idf


COLLECTED = DATA / "firma_bilgi.json"


def _add_collected(firms: dict, add) -> None:
    """data/firma_bilgi.json: tanıtım metni olmayan firmalar için sistemin topladığı metin (LinkedIn Hakkında,
    resmî site, Vikipedi, web araması). Yalnız havuzda zaten olan firmaya eklenir; firmanın kendi kaynağı değişmez."""
    if not COLLECTED.exists():
        return
    try:
        rows = json.loads(COLLECTED.read_text(encoding="utf-8")).get("firms") or {}
    except ValueError:
        return
    for key, c in rows.items():
        f = firms.get(key)
        if not f or not c.get("text"):
            continue
        text = plain(c["text"])
        f["text"].append(text)
        f["field_texts"].setdefault("about", []).append(text)
        for k in ("website", "linkedin", "logo"):
            if c.get(k) and k not in f["links"]:
                f["links"][k] = c[k]
        f["links"]["collected"] = c.get("date", "")


_UNVAN = {"sanayi", "sanayii", "ticaret", "anonim", "sirketi", "limited", "ltd", "sti", "san", "tic", "ve", "a.s"}


def thin(firm: dict) -> bool:
    """Firmanın kendi tanımı yok: çalışma alanı / hakkımızda alanı yok ya da yalnız firma adını, adresi tekrarlıyor
    (12'den az farklı anlamlı kelime). Öneriler genel kalır; firma açılınca sistem bilgiyi kendisi toplar."""
    own = set(fold(firm.get("name") or "").split()) | _UNVAN
    for k in ("area", "about"):
        for t in (firm.get("field_texts") or {}).get(k) or []:
            words = {w for w in fold(t).split() if len(w) > 2 and w not in own and not any(c.isdigit() for c in w)}
            if len(words) >= 12:
                return False
    return True


def collected_key(firm: dict) -> str:
    return _key(firm["name"])


def _add_manual(add) -> None:
    """data/ozel_firmalar.json: resmî listelerde olmayan, elle eklenen firmalar (ad, il, web, sektör, tanım).
    Aynı firma başka kaynakta da varsa adı eşleştiği için birleşir."""
    path = DATA / "ozel_firmalar.json"
    if not path.exists():
        return
    try:
        rows = json.loads(path.read_text(encoding="utf-8")).get("firms") or []
    except ValueError:
        return
    for c in rows:
        text, sector = c.get("text", ""), c.get("sector", "")
        add(c.get("name", ""), "ozel", c.get("city", ""), f"{text} {sector}".strip(),
            {"about": text, "sector": sector}, sector=sector, website=c.get("website"), info=c.get("source_url"),
            linkedin=c.get("linkedin"), logo=c.get("logo"))


def _cordis_name(raw: str) -> str:
    """CORDIS kurum adı büyük harfli ve Türkçe harfsizdir: okunur biçime getirilir (harf düzeltmesi yapılmaz)."""
    name = " ".join(w.capitalize() for w in raw.split())
    name = re.sub(r"\s+(Anonim\s*S[ie]rketi|As|A\.s\.?)$", " A.Ş.", name)
    return re.sub(r"\s+Limited\s*Sirketi$", " Ltd. Şti.", name).strip()


def _add_cordis(firms: dict, add) -> None:
    """AB projesine (H2020 / Horizon Europe) katılmış Türk kuruluşları — üniversiteler hariç — havuza eklenir.
    Aynı firma başka kaynakta varsa birleşir: anahtar aynıysa ya da ilk ayırt edici kelimesi tek bir firmaya çıkıyorsa."""
    path = DATA / "cordis_tr.json"
    if not path.exists():
        return
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        return
    provinces = sorted({c for f in firms.values() for c in f["cities"] if c}, key=lambda c: -len(fold(c)))
    heads: dict[str, set[str]] = {}
    for k in firms:
        heads.setdefault(k.split()[0] if k else "", set()).add(k)

    def province(city: str) -> str:
        fc = f" {re.sub(r'[^0-9a-z]+', ' ', fold(city))} "
        return next((c for c in provinces if f" {fold(c)} " in fc), "")

    for p in raw.get("projects") or []:
        titles = p.get("title", "")
        for o in p.get("orgs") or []:
            if o.get("country") != "TR" or o.get("type") == "HES" or not o.get("name"):
                continue
            name, key = o["name"], _key(o["name"])
            if key not in firms:
                head = key.split()[0] if key else ""
                cand = heads.get(head, set())
                pick = cand if len(cand) == 1 else {k for k in cand if k == head}  # "ASELSAN ELEKTRONIK…" → "Aselsan"
                if len(head) >= 5 and len(pick) == 1:
                    name = firms[next(iter(pick))]["name"]
                else:
                    name = _cordis_name(name)
            new = _key(name) not in firms
            # Başka kaynakta tanımı olan firmanın metnine proje başlığı eklenmez (profili proje diliyle bozulmasın);
            # yalnız CORDIS'te olan kuruluşun tek tanımı katıldığı projelerin başlıklarıdır.
            own = new or "cordis" in firms[_key(name)]["sources"] and not firms[_key(name)]["field_texts"].keys() - {"project"}
            add(name, "cordis", province(o.get("city") or ""), titles if own else "", {"project": titles} if own else None,
                cordis=f"https://cordis.europa.eu/project/id/{p['id']}")
            if new and _key(name) in firms:
                k = _key(name)
                heads.setdefault(k.split()[0] if k else "", set()).add(k)


# Kaynak önceliği: önce Ar-Ge ve Tasarım Merkezleri, sonra TSKGV, sonra teknopark firmaları ve yönetimleri
TIER = {"arge": 0, "tasarim": 0, "tskgv": 1, "teknopark": 2, "yonetim": 3, "cordis": 4, "ozel": 5}
TIER_LABELS = ["Ar-Ge ve Tasarım Merkezleri", "TSKGV şirketleri", "Teknopark ve teknokent firmaları", "Teknopark yönetimleri",
               "AB projesi yapmış kuruluşlar", "Elle eklenen firmalar"]


# Öneri temelleri. Firma tarafı: verideki alanlar; akademisyen tarafı: çalışma türleri.
FIRM_FIELDS = {"sector": "Sektör", "area": "Çalışma alanı", "project": "Projeler", "about": "Hakkımızda / tanım"}
WORK_BASIS = {"patent": "Patent", "article": "Makale", "proceeding": "Bildiri", "book": "Kitap", "thesis": "Tez",
              "interest": "İlgi alanları"}
PUB_TYPE = {"article": "article", "review": "article", "preprint": "article", "journal-article": "article", "letter": "article",
            "editorial": "article", "conference-paper": "proceeding", "proceedings": "proceeding",
            "proceedings-article": "proceeding", "book": "book", "book-chapter": "book", "monograph": "book",
            "dissertation": "thesis", "master thesis": "thesis", "doctoral thesis": "thesis", "thesis": "thesis"}


def parse_set(raw: str, allowed: dict) -> set[str] | None:
    """Virgüllü seçim; boş ya da hepsi seçiliyse None (süzgeç yok)."""
    picked = {x for x in (raw or "").split(",") if x in allowed}
    return picked if picked and picked != set(allowed) else None


def firm_terms(f: dict, fields: set[str] | None) -> set[str]:
    if not fields:
        return f["terms"]
    return set().union(*(f["fields"].get(k, set()) for k in fields))


def pub_kind(x: dict) -> str:
    return PUB_TYPE.get(fold(x.get("type") or "").replace("_", "-"), "other")


def tier_of(sources: list[str]) -> int:
    return min((TIER.get(s, 4) for s in sources), default=4)


def patent_text(p: dict) -> str:
    return " ".join([p.get("title") or "", p.get("title_en") or "", (p.get("abstract") or "")[:600],
                     patents.ipc_terms(p.get("ipc") or [])])


def weigh(parts: list[tuple[str, float]], drop: str = "") -> Counter:
    """(metin, ağırlık) listesinden terim ağırlıkları; her metin bir terimi bir kez sayar."""
    weights: Counter = Counter()
    for text, w in parts:
        for t in set(_terms(text)):
            weights[t] += w
    for t in GENERIC | set(_terms(drop)):
        weights.pop(t, None)
    return weights


# Sosyal bilim bölümleri: bu akademisyenlerin yayınlarındaki teknik kelimeler ("robot", "otomasyon") uzmanlık değil
# incelenen konudur (ör. "otomasyonun istihdama etkisi"); firmayla eşleşmede yayın terimleri hafif sayılır.
SOCIAL_DEPT = re.compile(r"iktisat|ekonomi|i[sş]letme|maliye|d[ıi][sş] ticaret|uluslararas[ıi]|kamu y[öo]netim|siyaset|"
                         r"sosyoloji|psikoloji|hukuk|tarih|edebiyat|felsefe|e[ğg]itim bilim|turizm|pazarlama|muhasebe|"
                         r"finans|bankac[ıi]l[ıi]k|halkla ili[sş]ki|ileti[sş]im fak|ilahiyat", re.I)


def is_social(result: dict) -> bool:
    p = result.get("profile") or {}
    return bool(SOCIAL_DEPT.search(f'{p.get("department") or ""} {p.get("faculty") or ""}'))


def academic_terms(result: dict, basis: set[str] | None = None) -> Counter:
    p = result.get("profile") or {}
    pub_w = .3 if is_social(result) else 1.0
    year = int(time.strftime("%Y"))
    parts = []
    if not basis or "interest" in basis:
        parts += [(i, 3) for i in p.get("interests") or []] + [(p.get("department") or "", 1)]
    parts += [(f"{x.get('title') or ''} {' '.join(x.get('keywords') or [])}", pub_w * (1.5 if (x.get("year") or 0) >= year - 8 else 1.0))
              for x in result.get("publications") or [] if not basis or pub_kind(x) in basis]
    if not basis or "patent" in basis:
        parts += [(patent_text(x), 2) for x in (result.get("patents") or {}).get("items") or []]
    return weigh(parts, p.get("institution") or "")


def firm_public(f: dict) -> dict:
    return {"id": f["id"], "name": f["name"], "sources": [SOURCE_LABELS[s] for s in f["sources"]], "source_keys": f["sources"],
            "tier": tier_of(f["sources"]), "cities": f["cities"], "sectors": f.get("sectors", []), "parks": f["parks"],
            "summary": f["summary"], "links": f["links"], "website": f["links"].get("website", ""), "logo": f["links"].get("logo", "")}


def firm_id_for(name: str) -> str:
    """Havuzdaki kimlik: aynı ada (ilk iki ayırt edici kelime) sahip kaynaklar tek firmada birleşir."""
    return hashlib.sha1(_key(name).encode()).hexdigest()[:12]


def firm_by_id(firm_id: str) -> dict | None:
    return next((f for f in pool()[0] if f["id"] == firm_id), None)


def _near(a: str, b: str) -> bool:
    """En çok bir harf eklenmiş, silinmiş ya da değişmiş mi."""
    if abs(len(a) - len(b)) > 1:
        return False
    i = 0
    while i < min(len(a), len(b)) and a[i] == b[i]:
        i += 1
    return a[i + 1:] == b[i + 1:] or a[i:] == b[i + 1:] or a[i + 1:] == b[i:]


def _fuzzy_name(words: list[str], name: list[str]) -> bool:
    return all(any(n.startswith(w) or (len(w) >= 4 and (_near(w, n) or _near(w, n[:len(w)]))) for n in name) for w in words)


def find_firms(q: str, city: str = "", limit: int = 40, list_all: bool = False) -> list[dict]:
    q = fold(q)
    hits = [f for f in pool()[0] if (not q or q in fold(f["name"]) or any(q in fold(n) for n in f["other_names"])) and (not city or city in f["cities"])]
    if not q and not city and not list_all:
        return []
    if q and not hits:  # yazım hatası: her kelime ad kelimesinin başı olmalı ya da en çok bir harf farklı ("eti maten")
        words = q.split()
        flat = q.replace(" ", "")
        hits = [f for f in pool()[0] if (not city or city in f["cities"])
                and (_fuzzy_name(words, fold(f["name"]).split()) or (len(flat) >= 5 and flat in fold(f["name"]).replace(" ", "")))]
    hits.sort(key=lambda f: (not fold(f["name"]).startswith(q) if q else 0, len(f["name"]) // 25 if q else 0,
                             tier_of(f["sources"]), not f["described"], len(f["name"])))
    return [firm_public(f) for f in hits[:limit]]


def score_terms(weights: Counter, terms: set[str]) -> tuple[float, list[str]]:
    """Every concept counts once: a word and its translation, or two forms of one word, are not two matches. A firm with
    a very long text is not ahead just because it has more words."""
    _, idf = pool()
    norm = math.sqrt(sum(w * w for w in weights.values())) or 1
    shared = sorted(((t, weights[t] * idf.get(t, 0)) for t in terms if t in weights), key=lambda x: -x[1])
    best: dict[str, float] = {}
    for t, s in shared:
        best.setdefault(_concept(t), s)
    score = sum(best.values()) / norm
    return score / max(1.0, len(terms) / 90) ** .3, [t for t, _ in shared[:12]]


def score_profile(result: dict, firm: dict, basis: set[str] | None = None, fields: set[str] | None = None) -> tuple[float, list[str]]:
    """Kayıtlı bir profilin bu firmaya uygunluğu (suggest ile aynı ölçü)."""
    return score_terms(academic_terms(result, basis), firm_terms(firm, fields))


def split_list(raw: str) -> set[str]:
    """Virgüllü çoklu seçim ("Ankara,İstanbul")."""
    return {x.strip() for x in (raw or "").split(",") if x.strip()}


def settle(score: float, shared: int, asked: int) -> float:
    """A strong score that rests on one shared topic out of many is not a strong match: the shown closeness (0-100, see pct() in
    static/app.js) shrinks with the share of the topics that really meet. The order between equally wide matches stays."""
    if score <= 0 or shared <= 0:
        return score
    wide = .4 + .6 * min(1.0, shared / min(4, max(1, asked)))
    return -3 * math.log(1 - wide * (1 - math.exp(-score / 3)) + 1e-9) if wide < 1 else score


def rank_firms(weights: Counter, sources: set[str] | None = None, city: str = "", coauthor: dict | None = None,
               limit_per_tier: int = 60, fields: set[str] | None = None, only: set[str] | None = None,
               past: dict | None = None, loose: bool = False) -> dict:
    """city: bir ya da virgülle birden çok il. only: kullanıcının kendi önerdiği firmalar — sistemin bulduklarına ek olarak
    ayrı grupta, puanı düşük olsa da, il/kaynak süzgecine takılmadan gösterilir."""
    firms, _ = pool()
    coauthor, past = coauthor or {}, past or {}
    cities = split_list(city)
    # one shared word is an accident when the profile is rich; it is enough when the query itself is one or two topics
    need = 1 if loose or len({_concept(t) for t in weights}) <= 3 else 2
    rows, mine = [], []
    for f in firms:
        picked = bool(only) and f["id"] in only
        if not picked:
            if sources and not sources & set(f["sources"]):
                continue
            if cities and not cities & set(f["cities"]):
                continue
        terms = firm_terms(f, fields)
        score, top = score_terms(weights, terms) if terms else (0.0, [])
        by_sector = bool(top) and not any(t in f["own"] for t in top)
        if by_sector:  # its sector is near, but nothing it says about itself names the topic
            score *= .5
        score = settle(score, len(readable(top)), len({_concept(t) for t in weights}))
        co = coauthor.get(_key(f["name"]))
        if co:
            score += 10
        before = past.get(_key(f["name"])) or []
        if before:
            score += 4 + min(len(before), 4) / 2
        weak = score <= (.02 if loose else .15) or len({_concept(t) for t in top}) < need
        if weak and not co and not before and not picked:
            continue
        row = firm_public(f) | {"score": round(score, 2), "matched": readable(top), "stems": top, "coauthor": bool(co),
                                "past": before[:4], "by_sector": by_sector,
                                "evidence": [e.get("text") or e.get("pub") or "" for e in (co or {}).get("evidence", [])][:3]}
        (mine if picked else rows).append(row)
    listed = {_key(r["name"]) for r in rows + mine}
    for key, e in coauthor.items():
        if key not in listed and not city:  # ilini bilmediğimiz firma il süzgecinde gösterilmez
            rows.append({"id": "", "name": e["name"], "score": 10.0, "sources": ["Yayın ortağı"], "source_keys": [], "tier": 0,
                         "cities": [], "parks": [], "sectors": [], "summary": "", "links": {}, "website": "", "matched": [], "coauthor": True,
                         "evidence": [ev.get("text") or ev.get("pub") or "" for ev in e.get("evidence", [])][:3]})
    rows.sort(key=lambda r: -r["score"])
    mine.sort(key=lambda r: -r["score"])
    by_id = {f["id"]: f for f in firms}
    for r in mine + rows[:150]:
        r["why"] = snippet(by_id[r["id"]], r["stems"]) if r.get("stems") and r["id"] in by_id else ""
    groups = [{"tier": "user", "label": "Sizin önerdikleriniz", "total": len(mine), "items": mine}] if mine else []
    for tier, label in enumerate(TIER_LABELS):
        items = [r for r in rows if r["tier"] == tier]
        if items:
            groups.append({"tier": tier, "label": label, "total": len(items), "items": items[:limit_per_tier]})
    return {"groups": groups, "total": len(rows) + len(mine), "terms": readable([t for t, _ in weights.most_common(40)], 12), "pool": len(firms)}


def nearest_firms(weights: Counter, sources: set[str] | None = None, city: str = "", fields: set[str] | None = None) -> dict:
    """rank_firms that does not come back empty: when nothing passes, the filters are loosened one by one and the answer
    says which one was ("loose"). The rows stay real matches with their own low score."""
    out = rank_firms(weights, sources, city, fields=fields)
    if out["total"] or not weights:
        return out
    steps = [("Aynı süzgeçle tam eşleşen firma yok; tek konuda örtüşen en yakın firmalar gösteriliyor.", (sources, city, fields)),
             ("Seçilen firma alanlarında eşleşme yok; firmanın bütün bilgisine bakıldı.", (sources, city, None)),
             ("Seçilen kaynakta eşleşme yok; bütün firma kaynaklarına bakıldı.", (None, city, None)),
             ("Seçilen ilde eşleşen firma yok; diğer illerdeki en yakın firmalar gösteriliyor.", (None, "", None))]
    for note, (src, place, flds) in steps:
        out = rank_firms(weights, src, place, fields=flds, loose=True)
        if out["total"]:
            return out | {"loose": note}
    return out


def pool_key(name: str) -> str:
    """Key of the pool firm a CORDIS organisation belongs to: the same key, else its first word when only one firm has it."""
    key = _key(_cordis_name(name))
    keys, heads = _pool_keys()
    if key in keys:
        return key
    head = key.split()[0] if key else ""
    found = heads.get(head) or []
    return found[0] if len(head) >= 5 and len(found) == 1 else key


@lru_cache(maxsize=1)
def _pool_keys() -> tuple[set, dict]:
    keys = {_key(f["name"]) for f in pool()[0]}
    heads: dict[str, list] = defaultdict(list)
    for k in keys:
        heads[k.split()[0]].append(k)
    return keys, heads


def query_terms(q: str) -> Counter:
    """Kullanıcının yazdığı arama anahtarları (virgülle ayrılmış); TR/EN karşılıklarıyla."""
    return weigh([(part, 1) for part in q.split(",") if part.strip()])


def suggest(result: dict, sources: set[str] | None = None, city: str = "", q: str = "",
            basis: set[str] | None = None, fields: set[str] | None = None, only: set[str] | None = None) -> dict:
    coauthor = {_key(e["name"]): e for e in result.get("industry") or []}
    weights = query_terms(q) if q.strip() else academic_terms(result, basis)
    if not weights:
        return {"groups": [], "total": 0, "terms": [], "pool": len(pool()[0]),
                "note": "Seçilen çalışma türlerinde bu profilde kayıt yok."}
    out = rank_firms(weights, sources, city, coauthor, fields=fields, only=only)
    if not out["total"]:
        out = nearest_firms(weights, sources, city, fields)
    return out | ({"note": out["loose"]} if out.get("loose") else {})
