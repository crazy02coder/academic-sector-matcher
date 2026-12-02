"""Türkçe firma metni ↔ İngilizce proje/patent metni için kavram eşlemesi (yalnız Fırsatlar bölümü kullanır).

Firma tanımları Türkçe, CORDIS projeleri İngilizcedir; ortak terim aranırken iki dil aynı kavrama indirgenir
("siber" → cyber, "havacılık" → aviation/aerospace). Kural tabanlıdır; yapay zekâ kullanılmaz.
Ayrıca ardışık kavram çiftleri ("komuta kontrol" ~ "command and control") tek ve güçlü bir eşleşme sayılır.
"""
from __future__ import annotations

import re
from functools import lru_cache

from .suggest import STOP_EN
from .text import TR_EN, content_tokens, fold

# Türkçe kelime → İngilizce karşılık(lar). Anahtarlar doğal yazılır; kök bulucudan geçirilip eşlenir.
_PAIRS = """
siber:cyber|güvenlik:security|yazılım:software|donanım:hardware|uzay:space|havacılık:aviation aerospace|hava:air
savunma:defence defense|komuta:command|kontrol:control|denetim:control|simülasyon:simulation|simülatör:simulator
eğitim:training education|yönetim:management|uydu:satellite|haberleşme:communication telecommunication|iletişim:communication
kablosuz:wireless|anten:antenna|radar:radar|elektronik:electronic electronics|elektrik:electric electrical
optik:optical optics|lazer:laser|algılayıcı:sensor|sensör:sensor|görüntüleme:imaging|görüntü:image
yapay:artificial|zeka:intelligence|öğrenme:learning|bulut:cloud|nesnelerin:things|internet:internet|blokzincir:blockchain
akıllı:smart|şehir:city cities|ulaşım:transport mobility|trafik:traffic|demiryolu:railway rail|raylı:rail
denizcilik:maritime|gemi:ship vessel|liman:port|deniz:marine sea|otomotiv:automotive vehicle|araç:vehicle
elektrikli:electric|batarya:battery|pil:battery cell|hidrojen:hydrogen|yakıt:fuel|güneş:solar|rüzgar:wind
enerji:energy|şebeke:grid|depolama:storage|verimlilik:efficiency|ısı:heat thermal|soğutma:cooling
iklim:climate|karbon:carbon|emisyon:emission|çevre:environment environmental|atık:waste
su:water|arıtma:treatment wastewater|kirlilik:pollution
maden:mining mineral|madencilik:mining|bor:boron|bakır:copper|metal:metal|çelik:steel|alüminyum:aluminium aluminum
malzeme:material materials|kompozit:composite|seramik:ceramic|cam:glass|polimer:polymer|plastik:plastic
kimya:chemical chemistry|kimyasal:chemical|kaplama:coating|nano:nano|nanoteknoloji:nanotechnology
ilaç:pharmaceutical drug|aşı:vaccine|biyoteknoloji:biotechnology|genetik:genetic genomic|gen:gene
sağlık:health|tıbbi:medical|tıp:medical medicine|hastane:hospital|hasta:patient|tanı:diagnosis diagnostic
kanser:cancer|cerrahi:surgical surgery|medikal:medical|biyomedikal:biomedical|protez:prosthesis
gıda:food|beslenme:nutrition|besin:nutrient food|tarım:agriculture agricultural farming|hayvancılık:livestock|süt:dairy milk|tohum:seed
bitki:plant crop|toprak:soil|sulama:irrigation|balık:fish aquaculture|orman:forest forestry|ağaç:wood timber
tekstil:textile|kumaş:fabric|lif:fibre fiber|deri:leather|mobilya:furniture
inşaat:construction building|bina:building|beton:concrete|çimento:cement
makine:machine machinery|otomasyon:automation|robot:robot robotic robotics|robotik:robotic robotics|üretim:manufacturing
imalat:manufacturing|endüstriyel:industrial|dijital:digital|veri:data|analitik:analytics
oyun:game gaming|mobil:mobile|finans:finance financial|bankacılık:banking|sigorta:insurance|lojistik:logistics
tedarik:supply|zincir:chain|perakende:retail|turizm:tourism|kültür:cultural heritage|miras:heritage
afet:disaster|deprem:earthquake seismic|yangın:fire|acil:emergency|kriz:crisis|göç:migration
kuantum:quantum|yarıiletken:semiconductor|mikroelektronik:microelectronics|fotonik:photonic photonics
hassas:precision|ölçüm:measurement metrology|test:testing|kalibrasyon:calibration|akustik:acoustic
nükleer:nuclear|füze:missile|balistik:ballistic|mühimmat:ammunition|silah:weapon|zırh:armour armor|insansız:unmanned
drone:drone uav|iha:uav drone|helikopter:helicopter|uçak:aircraft|motor:engine|türbin:turbine|pervane:propeller
dokuma:weaving|boya:paint dye|ambalaj:packaging|kağıt:paper|petrol:petroleum oil|doğalgaz:gas|gaz:gas
rafineri:refinery|beyaz eşya:appliance|eşya:appliance household|tüketim:consumption consumer|dayanıklı:durable|titreşim:vibration|mekanik:mechanical|telekomünikasyon:telecommunication|harp:warfare|güdüm:guidance|sonar:sonar|aviyonik:avionics|petrokimya:petrochemical|jeotermal:geothermal|biyokütle:biomass|biyogaz:biogas
kaynaklı:welded welding|kaynakçı:welder welding|kaynakçılık:welding|tahribatsız:nondestructive
"""


def _stems(text: str) -> list[str]:
    return [t for t in content_tokens(text) if len(t) > 2 and t not in STOP_EN]


DISPLAY: dict[str, str] = {}


def label(term: str) -> str:
    _table()
    return " ".join(DISPLAY.get(w, w) for w in term.split())


@lru_cache(maxsize=1)
def _table() -> dict[str, tuple[str, ...]]:
    table: dict[str, tuple[str, ...]] = {}
    show = DISPLAY
    for pair in re.split(r"[|\n]", _PAIRS):
        if ":" not in pair:
            continue
        tr, en = pair.split(":", 1)
        targets = tuple(dict.fromkeys(t for t in _stems(en)))
        for word in en.split():  # kök → okunur İngilizce kelime ("text" → "textile")
            for t in _stems(word):
                show.setdefault(t, word)
        for key in _stems(tr) if " " not in tr.strip() else [" ".join(_stems(tr))]:
            table[key] = tuple(dict.fromkeys(table.get(key, ()) + targets))
    for tr, en in TR_EN.items():  # genel sözlükteki tek kelimelik karşılıklar
        if " " not in tr and tr not in table:
            table[tr] = tuple(_stems(en)) or (en,)
    return table


@lru_cache(maxsize=65536)
def canon(term: str) -> tuple[str, ...]:
    """Terim → kavram(lar). Türkçe kök İngilizce karşılığa çevrilir; İngilizce olduğu gibi kalır."""
    table = _table()
    if term in table:
        return table[term]
    for key, val in table.items():  # çekimli biçimler: "havacilig" ~ "havac"
        # kısaltılmış kök yalnız neredeyse tam kelimeyse sayılır: "hidro" ≠ hidrojen, "beyaz" ≠ "beyaz eşya"
        if len(key) >= 5 and (term.startswith(key) or (len(term) >= max(5, len(key) - 2) and " " not in key and key.startswith(term))):
            return val
    return (term,)


def concepts(terms) -> set[str]:
    return {c for t in terms for c in canon(t)}


def concept_weights(weights: dict[str, float]) -> dict[str, float]:
    out: dict[str, float] = {}
    for t, w in weights.items():
        for c in canon(t):
            out[c] = max(out.get(c, 0.0), w)
    return out


def bigrams(text: str) -> set[str]:
    """Ardışık kavram çiftleri: "komuta kontrol" ve "command and control" ikisi de command+control olur."""
    out = set()
    for part in re.split(r"[.,;:!?()\[\]/\n]+", text or ""):
        seq = [canon(t)[0] for t in _stems(part) if t not in FILLER]
        out |= {f"{a}+{b}" for a, b in zip(seq, seq[1:]) if a != b}
    return out


# Firma tanıtım metinlerinde sık geçen, alan bilgisi taşımayan Türkçe dolgu kökleri
FILLER = set(_stems(
    "sağlayan sağlar sağlamak kullanıcı kullanım kullanılan yapan yapılan alanında alan olan olarak geliştiren geliştirir "
    "geliştirme çalışan çalışma açıklama metin dizin kategori odağı odak kaynak kaynağı firma firması şirket şirketi "
    "sanayi ticaret limited anonim ltd şti com web şube merkez merkezi sektör sektörü arge teknokent teknopark üniversite "
    "bilgi yüksek yeni genel özel farklı çeşitli hizmet hizmetleri çözüm çözümleri ürün ürünleri kalite güçlü etkin "
    "marmara anadolu karadeniz akdeniz ege trakya south north east west europe european işletme işletmeleri müdürlüğü başkanlığı bakanlığı kurumu teknoloji teknolojileri sistem sistemleri müşteri proje projeler faaliyet faaliyetleri amaç hedef konusunda konularında ilgili kapsamında yönelik"))


@lru_cache(maxsize=1)
def _tr_words() -> tuple[dict[str, str], dict[str, str]]:
    """Kök → doğal Türkçe kelime ve İngilizce kavram → Türkçe kelime (ilk geçen), yalnız elle yazılmış çiftlerden."""
    by_stem, by_en = {}, {}
    for pair in re.split(r"[|\n]", _PAIRS):
        if ":" not in pair:
            continue
        tr, en = (x.strip() for x in pair.split(":", 1))
        for key in _stems(tr) if " " not in tr else [" ".join(_stems(tr))]:
            by_stem.setdefault(key, tr)
        for t in _stems(en):
            by_en.setdefault(t, tr)
    return by_stem, by_en


def turkish_keywords(texts: list[str], limit: int = 6) -> list[str]:
    """Türkçe arama ekranları (ör. TÜRKAK ASİST) için firmanın konu kelimeleri: metindeki Türkçe sözlük kelimeleri,
    İngilizce metinde ise kavramın Türkçe karşılığı ("hydrogen" → hidrojen). Sık geçen önce."""
    by_stem, by_en = _tr_words()
    count: dict[str, int] = {}
    for text in texts:
        for t in _stems(text or ""):
            if t in FILLER:
                continue
            word = by_stem.get(t) or by_en.get(t)
            if word:
                count[word] = count.get(word, 0) + 1
    return sorted(count, key=lambda w: -count[w])[:limit]


def useful(term: str) -> bool:
    return len(term) >= 3 and term not in FILLER and not term.isdigit()
