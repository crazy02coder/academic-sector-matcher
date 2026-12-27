"""TÜBİTAK projects from the two open lists.

ARDEB: project records of TR Dizin (ULAKBİM), read by university, by person or by the firm named in the summary.
TEYDEB: the public "Tamamlanmış Projeler" query of PRODİS, read by company name; it carries no team and no university.
Order: local file, then the source. A failed read is never stored as "no projects".
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import re
import time
from html import unescape

import httpx

from . import industry
from .config import ROOT, USER_AGENT
from .text import fold, name_tokens

TRDIZIN = "https://search.trdizin.gov.tr/api/defaultSearch/publication/"
TRDIZIN_PAGE = "https://search.trdizin.gov.tr/tr/yayin/detay/"
TEYDEB = "https://eteydeb.tubitak.gov.tr/teydebtamamlanmisprojeler.htm"
STORE = ROOT / "data" / "tubitak"
KEEP = 60 * 24 * 3600
PER = 40
ROLES = {"MANAGER": "Yürütücü", "RESEARCHER": "Araştırmacı", "CONSULTANT": "Danışman", "ADVISOR": "Danışman",
         "SCHOLARSHIP_STUDENT": "Bursiyer"}
FIELDS = {"Proje Adı": "title", "Kuruluş Adı": "firm", "Kuruluş İli": "city", "Anahtar Kelimeler": "keywords",
          "Proje Başlama-Bitiş Tarihi": "dates", "Bilimsel Teknolojik Faaliyet Alanı": "field", "Projenin Özeti": "summary"}


def _client(timeout: float = 40) -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=timeout, headers={"User-Agent": USER_AGENT}, follow_redirects=True)


def _load(key: str):
    path = STORE / f"{key}.json"
    try:
        if time.time() - path.stat().st_mtime < KEEP:
            return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    return None


def _save(key: str, data) -> None:
    STORE.mkdir(parents=True, exist_ok=True)
    tmp = STORE / f"{key}.tmp"
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    tmp.replace(STORE / f"{key}.json")


def _clean(text) -> str:
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", str(text or "")))).strip()


# ------------------------------------------------------------------ ARDEB (TR Dizin)
async def _ask(client, q: str = "", page: int = 1, limit: int = PER, org: str = "", order: str = "publicationYear-DESC") -> dict:
    params = {"q": re.sub(r'[\\{}\[\]"]', " ", q).strip(), "order": order, "page": page, "limit": limit, "facet-documentType": "PROJECT"}
    if org:
        params["facet-facetAuthorInstitution"] = org
    r = await client.get(TRDIZIN, params=params)
    r.raise_for_status()
    return r.json()


def _sources(data: dict) -> list[dict]:
    return [h["_source"] for h in (data.get("hits") or {}).get("hits") or []]


def _total(data: dict) -> int:
    return int((((data.get("hits") or {}).get("total")) or {}).get("value") or 0)


def _buckets(data: dict, name: str) -> list[dict]:
    a = (data.get("aggregations") or {}).get(name) or {}
    return (a.get("values") or a).get("buckets") or []


def _roots(author: dict) -> list[str]:
    t = (author.get("institution") or {}).get("rootTitle") or []
    return [t] if isinstance(t, str) else t


def _row(s: dict) -> dict:
    texts = s.get("abstracts") or []
    team = [{"name": _clean(a.get("name")), "role": ROLES.get(a.get("duty"), ""), "institution": ", ".join(_roots(a))}
            for a in sorted(s.get("authors") or [], key=lambda a: a.get("order") or 0) if a.get("name")]
    return {"title": _clean(next((x.get("title") for x in texts if x.get("title")), s.get("orderTitle"))), "year": s.get("publicationYear"),
            "group": s.get("projectGroup") or "", "number": s.get("projectnumber") or "", "url": f"{TRDIZIN_PAGE}{s.get('id')}",
            "summary": _clean(next((x.get("abstract") for x in texts if x.get("abstract")), ""))[:500], "team": team[:8]}


async def _org_name(client, u: dict) -> str:
    """The university's name as TR Dizin writes it ("İSTANBUL ÜNİVERSİTESİ - CERRAHPAŞA")."""
    from .opportunities import match_university
    data = await _ask(client, u["name"], limit=1)
    for b in _buckets(data, "facet-facetAuthorInstitution"):
        if (match_university(b["key"]) or {}).get("id") == u["id"]:
            return b["key"]
    return ""


async def university(u: dict, q: str = "", page: int = 1) -> dict:
    """Projects with somebody from this university in the team, the newest first."""
    key = f"uni-{u['id']}-{page}"
    if not q and (hit := _load(key)):
        return hit
    async with _client() as client:
        data = await _ask(client, q, page, org=u["raw"])
        if not _total(data) and (org := await _org_name(client, u)) and org != u["raw"]:
            data = await _ask(client, q, page, org=org)
    out = {"items": [_row(s) for s in _sources(data)], "total": _total(data), "page": page, "per": PER,
           "areas": [{"name": b["key"].rsplit(" > ", 1)[-1], "count": b["doc_count"]} for b in _buckets(data, "facet-subject")[:8]]}
    if not q:
        _save(key, out)
    return out


async def person(name: str, institution: str = "", orcid: str = "") -> list[dict]:
    """Projects of one person: the same ORCID, or the same full name at the same university. A bare name is not enough."""
    want, bare, home = sorted(name_tokens(name)), orcid.rsplit("/", 1)[-1], fold(institution)
    if len(want) < 2 or not (bare or home):
        return []
    key = "person-" + hashlib.sha256(f"{' '.join(want)}|{home}|{bare}".encode()).hexdigest()[:24]
    if (hit := _load(key)) is not None:
        return hit
    async with _client() as client:
        data = await _ask(client, name, order="relevance-DESC")
    out = []
    for s in _sources(data):
        for a in s.get("authors") or []:
            theirs = str(a.get("orcid") or "").rsplit("/", 1)[-1]
            if bare and theirs:
                mine = bare == theirs
            else:
                mine = bool(home) and sorted(name_tokens(a.get("name") or "")) == want and any(fold(t) == home for t in _roots(a))
            if mine:
                out.append(_row(s) | {"role": ROLES.get(a.get("duty"), "")})
                break
    out.sort(key=lambda x: -(x["year"] or 0))
    _save(key, out)
    return out


# ------------------------------------------------------------------ firms
# Words that may follow the brand without making it another company ("ASELSAN ELEKTRONİK SAN." is Aselsan, while
# "ASELSAN BİLKENT MİKRO NANO" is not).
PLAIN = set("""elektronik san tic ve anonim sirketi sirket as a s ltd sti limited sanayi sanayii ticaret ith ihr ithalat ihracat
dis paz pazarlama uretim imalat muhendislik muh danismanlik hizmetleri hizm taahhut insaat ins bilisim yazilim teknoloji teknolojileri
teknolojik sistemleri sistem makina makine mak urunleri endustri endustrisi endustriyel fabrikalari fabrikasi isletmeleri turk turkiye tek""".split())


def same_firm(a: str, b: str) -> bool:
    ta, tb = industry._tokens(a), industry._tokens(b)
    if not ta or not tb:
        return False
    n = min(len(ta), len(tb))
    near = lambda x, y: x == y or len(min(x, y, key=len)) >= 3 and (x.startswith(y) or y.startswith(x))  # noqa: E731
    if ta[0] != tb[0] or not all(near(x, y) for x, y in zip(ta[1:n], tb[1:n])):
        return False
    rest = (ta if len(ta) > n else tb)[n:]
    if ta[0] in industry.GENERIC and n < 2 and rest:
        return False
    return not rest or len(ta[0]) >= 4 and set(rest) <= PLAIN


def _brand(name: str) -> list[str]:
    """The first words of the written name that carry the brand, with their own spelling."""
    out = []
    for w in re.split(r"\s[-–]\s|\(", name)[0].split():
        if industry._tokens(w):
            out.append(w.strip(".,;'’\""))
        elif out:
            break
    return out


def _upper_tr(text: str) -> str:
    return text.replace("i", "İ").replace("ı", "I").upper()


def _teydeb_rows(html: str) -> list[dict]:
    out = []
    for block in re.findall(r'id="projeBilgileri_\d+".*?</table>', html, re.S):
        row = {}
        for label, value in re.findall(r"<td><b>(.*?)</b></td>\s*<td>(.*?)</td>", block, re.S):
            if key := FIELDS.get(_clean(label).strip(" :")):
                row[key] = _clean(value)
        if row.get("title"):
            end = (row.get("dates") or "").partition("-")[2].strip()
            out.append({"title": row["title"], "firm": row.get("firm") or "", "city": row.get("city") or "", "dates": row.get("dates") or "",
                        "year": int(end[-4:]) if end[-4:].isdigit() else None, "field": row.get("field") or "",
                        "keywords": [k.strip() for k in (row.get("keywords") or "").split(",") if k.strip()][:6],
                        "summary": (row.get("summary") or "")[:500]})
    return out


async def _teydeb_pages(client, field: str, value: str, pages: int) -> tuple[list[dict], int]:
    slots = asyncio.Semaphore(4)

    async def page(n: int) -> str:
        async with slots:
            r = await client.get(TEYDEB, params={"submit": "Ara", field: value, "d-16544-p": n})
        r.raise_for_status()
        return r.text
    first = await page(1)
    m = re.search(r"Toplam\s*([\d.]+)\s*kay", re.sub(r"<[^>]+>", " ", first))
    total = int(m.group(1).replace(".", "")) if m else 0
    rest = await asyncio.gather(*(page(n) for n in range(2, min(pages, -(-total // 10)) + 1)))
    return [r for html in (first, *rest) for r in _teydeb_rows(html)], total


async def firm_teydeb(firm: dict, pages: int = 6) -> list[dict]:
    """Completed TEYDEB projects whose company name is this firm."""
    key = f"teydeb-{firm['id']}"
    if (hit := _load(key)) is not None:
        return hit
    words = _brand(firm["name"])
    if not words:
        return []
    ask = words[:1] if len(words[0]) >= 4 and fold(words[0]) not in industry.GENERIC else words[:2]
    async with _client(60) as client:
        rows, _ = await _teydeb_pages(client, "kurulusAdi", _upper_tr(" ".join(ask)), pages)
    out = [r for r in rows if same_firm(firm["name"], r["firm"])]
    out.sort(key=lambda r: -(r["year"] or 0))
    _save(key, out)
    return out


async def firm_ardeb(firm: dict) -> list[dict]:
    """Academic projects whose summary names the firm in a sentence about working together; the sentence is the evidence."""
    key = f"ardeb-{firm['id']}"
    if (hit := _load(key)) is not None:
        return hit
    words = _brand(firm["name"])
    if words and (len(fold(words[0])) < 5 or fold(words[0]) in industry.GENERIC):
        words = words[:2] if len(words) > 1 else []
    else:
        words = words[:1] if len(industry._tokens(firm["name"])) == 1 or set(industry._tokens(firm["name"])[1:]) <= PLAIN else words[:2]
    if not words:
        return []
    brand = fold(" ".join(words))
    named = re.compile(r"(?<!\w)" + re.escape(brand) + r"(?!\w)")
    async with _client() as client:
        data = await _ask(client, " ".join(words), order="relevance-DESC")
    out = []
    for s in _sources(data):
        text = " ".join(_clean(f"{x.get('title') or ''}. {x.get('abstract') or ''}") for x in s.get("abstracts") or [])
        quote = next((x for x in re.split(r"(?<=[.!?])\s+(?=[A-ZÇĞİÖŞÜ])", text) if industry.COOP_CUE.search(x) and named.search(fold(x))
                      and any(w[:1].isupper() and fold(w).startswith(brand.split()[0]) for w in re.findall(r"\w+", x))), "")
        if quote:
            out.append(_row(s) | {"quote": quote if len(quote) <= 320 else quote[:317] + "…"})
    out.sort(key=lambda x: -(x["year"] or 0))
    _save(key, out)
    return out


# ------------------------------------------------------------------ by topic
def _carries(text: str, phrase: str) -> bool:
    """Every word of the phrase stands in the text, in any inflection or in the other language."""
    from .suggest import _concept, _terms
    have, words = {_concept(t) for t in _terms(text)}, re.findall(r"[a-z0-9]+", fold(text))
    for part in re.findall(r"[^\W_]+", phrase):
        w = fold(part)
        if not ({_concept(t) for t in _terms(part)} & have or any(x.startswith(w) for x in words) if len(w) > 3 else w in words):
            return False
    return True


def _place(name: str) -> str:
    low = name.replace("I", "ı").replace("İ", "i").lower()
    return {"i": "İ"}.get(low[:1], low[:1].upper()) + low[1:]


async def _teydeb_phrase(client, phrase: str) -> list[dict]:
    key = "konu-" + hashlib.sha256(fold(phrase).encode()).hexdigest()[:24]
    if (hit := _load(key)) is not None:
        return hit
    rows, total = await _teydeb_pages(client, "projeAdi", _upper_tr(phrase), 6)
    if not total and " " in phrase:  # titles bend the words ("batarya yönetimi"), so the longest one is asked and the rest checked
        rows, _ = await _teydeb_pages(client, "projeAdi", _upper_tr(max(phrase.split(), key=len)[:9]), 6)
    out = [r for r in rows if _carries(" ".join([r["title"], *r["keywords"], r["summary"]]), phrase)]
    _save(key, out)
    return out


async def topic_teydeb(phrases: list[str]) -> dict:
    """Companies with a completed TEYDEB project on the topic. A company of our own list opens its page, the others can be added."""
    from .suggest import _key, firm_public, pool
    async with _client(55) as client:
        parts = await asyncio.gather(*(_teydeb_phrase(client, p) for p in phrases[:3]), return_exceptions=True)
    good = [p for p in parts if not isinstance(p, BaseException)]
    if not good:
        raise parts[0] if parts else ValueError("no phrase")
    mine: dict[str, list] = {}
    for f in pool()[0]:
        mine.setdefault(_key(f["name"]).split()[0], []).append(f)
    firms: dict[str, dict] = {}
    seen, years = set(), {}
    for r in (r for p in good for r in p):
        if (fold(r["title"]), fold(r["firm"])) in seen:
            continue
        seen.add((fold(r["title"]), fold(r["firm"])))
        if r["year"]:
            years[r["year"]] = years.get(r["year"], 0) + 1
        key = _key(r["firm"])
        if key not in firms:
            own = next((f for f in mine.get(key.split()[0], []) if same_firm(f["name"], r["firm"])), None)
            firms[key] = (firm_public(own) if own else {"id": "", "name": r["firm"], "cities": [_place(r["city"])] if r["city"] else [],
                                                        "website": "", "logo": "", "sources": []}) | {"projects": []}
        firms[key]["projects"].append({k: r[k] for k in ("title", "year", "keywords", "summary", "field")})
    out = sorted(firms.values(), key=lambda f: (-len(f["projects"]), -max(p["year"] or 0 for p in f["projects"])))
    for f in out:
        f["count"] = len(f["projects"])
        f["projects"] = sorted(f["projects"], key=lambda p: -(p["year"] or 0))[:6]
    return {"items": out[:80], "firms": len(out), "projects": len(seen), "years": sorted(years.items()), "partial": len(good) < len(parts)}


async def topic_ardeb(phrases: list[str]) -> dict:
    """TÜBİTAK's academic projects on the topic, with their teams."""
    key = "konu-ardeb-" + hashlib.sha256("|".join(map(fold, phrases[:3])).encode()).hexdigest()[:24]
    if (hit := _load(key)) is not None:
        return hit
    async with _client() as client:
        parts = await asyncio.gather(*(_ask(client, p, order="relevance-DESC") for p in phrases[:3]))
    out, seen = [], set()
    for phrase, data in zip(phrases, parts):
        for s in _sources(data):
            row = _row(s)
            if row["url"] not in seen and _carries(f'{row["title"]} {row["summary"]}', phrase):
                seen.add(row["url"])
                out.append(row)
    out = {"items": sorted(out, key=lambda x: -(x["year"] or 0))[:60]}
    _save(key, out)
    return out
