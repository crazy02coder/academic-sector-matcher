"""Firma ekleme: ad + il (+ isteğe bağlı site) → LinkedIn ilanları, resmî site ve Vikipedi/Wikidata → ozel_firmalar.json.

Akış kullanıcı düğmesiyle başlar; kendiliğinden bir şey çekilmez.
  * LinkedIn: giriş istemeyen ilan araması (jobs-guest). Kartlardan firma adayları (ad, LinkedIn sayfası, konum, ilan
    sayısı) çıkar; seçilen firmanın birkaç ilanının ayrıntısından sektör, iş alanı ve ilan metni alınır. Giriş/erişim
    duvarı gelirse durulur, aşılmaya çalışılmaz.
  * Resmî site: ana sayfa ve "Hakkımızda / Ürünler / Hizmetler" gibi en çok 8 iç sayfa, statik okuma. Engel (403, bot
    sayfası) gelirse o sayfa atlanır.
  * Vikipedi (tr) şirket bilgi kutusu + giriş paragrafı, Wikidata (sektör, site, kuruluş, çalışan, merkez).
Önizleme kullanıcıya düzenlenebilir gelir; yalnız "Kaydet" ile data/ozel_firmalar.json'a yazılır ve firma havuzuna girer.
"""
from __future__ import annotations

import asyncio
import html as html_lib
import json
import random
import re
import time
from html.parser import HTMLParser
from urllib.parse import urlencode, urljoin, urlsplit

import httpx

from . import tr_places
from .config import PROJECT, USER_AGENT
from .text import clean, fold

DATA = PROJECT / "data"
MANUAL = DATA / "ozel_firmalar.json"
MAX_SEARCH_CARDS = 25
MAX_JOB_DETAILS = 6
MAX_SITE_PAGES = 8

# Firma adı karşılaştırmasında ayırt edici olmayan kelimeler (Akademik İz firm_jobs ile aynı).
STOP = {"a", "as", "s", "ltd", "sti", "san", "ve", "tic", "anonim", "sirketi", "company", "inc",
        "savunma", "sanayi", "sanayii", "elektronik", "muhendislik", "holding", "grup", "group", "systems",
        "turkiye", "turkey", "nin", "in", "un", "the", "otomobili"}


def _same_company(wanted: str, found: str) -> bool:
    """Tek kelimelik ad o kelimeyle, çok kelimeli ad ilk iki ayırt edici kelimesiyle birlikte eşleşir."""
    b = set(re.findall(r"[a-z0-9]+", fold(found)))
    a = [x for x in re.findall(r"[a-z0-9]+", fold(wanted)) if x not in STOP and len(x) > 1]
    return bool(a) and (set(a[:2]) <= b if len(a) > 1 else a[0] in b)


# ------------------------------------------------------------------ LinkedIn (giriş istemeyen ilan uçları)
def _search_url(name: str, city: str = "", start: int = 0) -> str:
    params = {"keywords": name, "location": f"{city}, Türkiye" if city else "Türkiye"}
    if not city:
        params["geoId"] = "102105699"  # Türkiye
    if start:
        params["start"] = str(start)
    return "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search/?" + urlencode(params)


def _blocked(page) -> bool:
    url = (page.url or "").lower()
    head = (page.html or "")[:50000].lower()
    return any(x in url for x in ("authwall", "login", "checkpoint")) or any(x in head for x in ("authwall", "checkpoint", "captcha"))


def _texts(selector, css: str) -> list[str]:
    try:
        return [clean(x) for x in selector.css(css).getall() if clean(x)]
    except Exception:  # noqa: BLE001 — LinkedIn işaretlemesi sık değişir; eksik seçici hata değildir
        return []


def _company_url(href: str) -> str:
    m = re.search(r"linkedin\.com/company/([^/?#]+)", href or "")
    return f"https://www.linkedin.com/company/{m.group(1)}/" if m else ""


def _cards(html: str) -> list[dict]:
    if not html or len(html.strip()) < 100:
        return []
    from .net import parse
    sel = parse(html, "https://www.linkedin.com/jobs-guest/jobs/api/")
    rows = []
    for card in sel.css("li"):
        title = next(iter(_texts(card, ".base-search-card__title::text")), "")
        href = next(iter(_texts(card, "a.base-card__full-link::attr(href)")), "")
        m = re.search(r"/jobs/view/(?:[^/?#]+-)?(\d{8,12})", href)
        if not title or not m:
            continue
        company = " ".join(_texts(card, ".base-search-card__subtitle ::text"))
        rows.append({"id": m.group(1), "title": title[:200], "company": company[:160],
                     "company_url": _company_url(next(iter(_texts(card, ".base-search-card__subtitle a::attr(href)")), "")),
                     "logo": next(iter(_texts(card, "img::attr(data-delayed-url)")), ""),
                     "location": next(iter(_texts(card, ".job-search-card__location::text")), "")[:160],
                     "posted": next(iter(_texts(card, "time::attr(datetime)")), "")[:10]})
    return rows


async def _fetch(url: str):
    from .net import fetch_static
    return await fetch_static(url, timeout=20)


def _meta(html: str, key: str) -> str:
    m = re.search(r'<meta[^>]+(?:property|name)=["\']' + re.escape(key) + r'["\'][^>]*content=["\']([^"\']*)', html, re.I) or \
        re.search(r'<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' + re.escape(key) + r'["\']', html, re.I)
    return clean(html_lib.unescape(m.group(1))) if m else ""


def _guess_slugs(name: str) -> list[str]:
    """Ad → olası LinkedIn şirket adresleri ("Arca Savunma" → arca-savunma, arcasavunma, arca)."""
    words = re.findall(r"[a-z0-9]+", fold(name))
    keep = [w for w in words if w not in STOP or len(words) <= 2]
    out = ["-".join(words), "".join(words), "-".join(keep)]
    if keep:
        out.append(keep[0])
    return [x for x in dict.fromkeys(out) if len(x) >= 3][:4]


async def _company_page(url: str) -> dict | None:
    """Herkese açık LinkedIn şirket sayfası (statik). Giriş duvarı/engel varsa None: atlanır, aşılmaz."""
    try:
        page = await _fetch(url)
    except Exception:  # noqa: BLE001
        return None
    if page.status >= 400 or _blocked(page) or not page.html or "/company/" not in (page.url or url):
        return None
    html = page.html
    title = _LI_TITLE.sub("", _meta(html, "og:title")).strip(" |-–—")
    if not title or _JUNK_TITLE.match(title):
        return None
    about = _meta(html, "og:description") or _meta(html, "description")
    loc = ""
    m = re.search(r'"addressLocality"\s*:\s*"([^"]+)"', html)
    if m:
        loc = clean(m.group(1))
    industry = ""
    m = re.search(r'data-test-id="about-us__industry"[^>]*>.*?<dd[^>]*>\s*([^<]+)', html, re.S)
    if m:
        industry = clean(m.group(1))
    return {"company": title[:160], "linkedin_url": _company_url(page.url or url) or url, "about": about[:400],
            "logo": _meta(html, "og:image"), "location": loc, "industry": industry}


async def linkedin_candidates(name: str, city: str = "") -> dict:
    """LinkedIn'de FİRMA araması (ilan değil): şirket sayfaları genel web aramasıyla ve addan tahmin edilen
    adreslerle bulunur, herkese açık şirket sayfası statik okunur. İlanı olmayan firma da bulunur.
    LinkedIn'in kendi şirket araması giriş istediği için kullanılmaz (giriş/duvar aşılmaz)."""
    name, city = clean(name)[:120], clean(city)[:60]
    search_url = "https://www.linkedin.com/search/results/companies/?" + urlencode({"keywords": name})
    found = await linkedin_company_pages(name, city)
    known = {x["linkedin_url"] for x in found}
    guesses = [f"https://www.linkedin.com/company/{slug}/" for slug in _guess_slugs(name)]
    # Önce adı uyan arama sonuçları, sonra tahmin edilen adresler; LinkedIn'e en çok 6 istek, aralarında bekleme
    order = [x["linkedin_url"] for x in found if _same_company(name, x["company"])] + \
            [u for u in guesses if u not in known] + [x["linkedin_url"] for x in found if not _same_company(name, x["company"])]
    pages: dict[str, dict] = {}
    for k, url in enumerate(list(dict.fromkeys(order))[:6]):
        if k:
            await asyncio.sleep(random.uniform(1.0, 1.5))
        got = await _company_page(url)
        if got:
            pages[url] = got
        if sum(_same_company(name, g["company"]) for g in pages.values()) >= 3:
            break
    items: list[dict] = []
    for x in found:  # arama sonucu: sayfa okunabildiyse onun bilgisi, okunamadıysa arama motorunun başlık/özeti
        pg = pages.pop(x["linkedin_url"], None) or {}
        items.append({**x, **{k: v for k, v in pg.items() if v}})
    items += pages.values()  # yalnız tahminle bulunan (doğrulanmış) sayfalar
    out, seen = [], set()
    for g in items:
        url = _company_url(g.get("linkedin_url", "")) or g.get("linkedin_url", "")
        if not url or url in seen:
            continue
        seen.add(url)
        spot = tr_places.place(g.get("location", "")) if g.get("location") else {"label": ""}
        out.append({"company": g["company"], "linkedin_url": url, "logo": g.get("logo", ""), "about": g.get("about", ""),
                    "industry": g.get("industry", ""), "locations": [spot["label"] or g["location"]] if g.get("location") else [],
                    "jobs": [], "from_search": True, "match": _same_company(name, g["company"])})
    matched = [g for g in out if g["match"]]
    others = [g for g in out if not g["match"]][:8]
    error = "" if matched else f"LinkedIn'de \"{name}\" adıyla şirket sayfası bulunamadı. LinkedIn olmadan devam edebilirsiniz."
    return {"items": matched[:12], "others": others, "search_url": search_url, "error": error}


_LI_TITLE = re.compile(r"\s*[|\-–—]\s*LinkedIn.*$", re.I)


# LinkedIn giriş duvarı sayfalarının başlıkları firma adı değildir ("Join now", "Sign in" …)
_JUNK_TITLE = re.compile(r"^(join now|sign in|sign up|log in|login|linkedin|katıl|katilin|oturum aç|giriş yap|üye ol|"
                         r"linkedin login.*|linkedin: log in.*|linkedin'e katılın.*)$", re.I)


def _slug_name(url: str) -> str:
    """linkedin.com/company/arca-savunma/ → "Arca Savunma" (başlık işe yaramazsa ad adresten çıkarılır)."""
    m = re.search(r"/company/([^/?#]+)", url or "")
    if not m:
        return ""
    from urllib.parse import unquote
    words = [w for w in re.split(r"[-_]+", unquote(m.group(1))) if w and not w.isdigit()]
    return " ".join(w[:1].upper() + w[1:] for w in words)[:160]


async def linkedin_company_pages(name: str, city: str = "") -> list[dict]:
    """LinkedIn şirket sayfalarını genel web aramasıyla (site:linkedin.com) bulur; LinkedIn'e istek gitmez,
    yalnız arama motorunun başlık, özet ve adresi kullanılır. Hata olursa boş döner, ilan araması yine çalışır."""
    from . import websearch
    rows = []
    queries = [f'"{name}" company', f"{name} {city}".strip(), f"{name} linkedin company"]
    for query in dict.fromkeys(q for q in queries if q.strip()):
        try:
            got = await websearch.site_results("https://www.linkedin.com", query, k=10)
        except Exception:  # noqa: BLE001 — arama motoru hatası adayları boşaltmasın
            got = []
        for r in got:
            url = _company_url(r.get("url") or "")
            if not url or any(x["linkedin_url"] == url for x in rows):
                continue
            title = _LI_TITLE.sub("", clean(r.get("title") or "")).strip(" |-–—")
            slug = _slug_name(url)
            if not title or _JUNK_TITLE.match(title) or not _same_company(name, title) and _same_company(name, slug):
                title = slug  # duvar başlığı ya da alakasız başlık: adres daha güvenilir
            if not title:
                continue
            rows.append({"company": title, "linkedin_url": url,
                         "about": clean(r.get("snippet") or r.get("body") or r.get("description") or "")[:300]})
        if any(_same_company(name, x["company"]) for x in rows):
            break
    rows.sort(key=lambda x: not _same_company(name, x["company"]))
    return rows[:8]


def _detail(page, company: str, job: dict) -> dict | None:
    if _blocked(page) or not page.html or len(page.html.strip()) < 100:
        return None
    from .net import parse
    sel = parse(page.html, page.url)
    found = next(iter(_texts(sel, ".topcard__org-name-link::text")), "") or \
        next(iter(_texts(sel, ".top-card-layout__second-subline a::text")), "")
    if found and company and fold(found) != fold(company) and not _same_company(company, found):
        return None
    criteria = {}
    for item in sel.css("li.description__job-criteria-item"):
        label = clean(" ".join(item.css("h3::text").getall()))
        value = clean(" ".join(item.css("span::text").getall()))
        if label and value:
            criteria[label] = value
    text = "\n".join(dict.fromkeys(_texts(sel, ".show-more-less-html__markup ::text") or _texts(sel, ".description__text ::text")))
    return {**job, "criteria": criteria, "description": text[:6000]}


def _criteria(rows: list[dict], *words: str) -> list[str]:
    out = []
    for r in rows:
        for label, value in (r.get("criteria") or {}).items():
            if any(w in fold(label) for w in words):
                for v in re.split(r",| and | ve ", value):
                    v = clean(v)
                    if v and v not in out:
                        out.append(v)
    return out


async def linkedin_profile(company: str, jobs: list[dict]) -> dict:
    """Seçilen firmanın en çok MAX_JOB_DETAILS ilanının ayrıntısı → sektör, iş alanları, eşleştirme metni."""
    rows, failed = [], 0
    for job in jobs[:MAX_JOB_DETAILS]:
        if not re.fullmatch(r"\d{8,12}", str(job.get("id") or "")):
            continue
        try:
            page = await _fetch(f"https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{job['id']}")
            if page.status == 429:
                await asyncio.sleep(2)
                page = await _fetch(f"https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{job['id']}")
            row = _detail(page, company, {k: job.get(k, "") for k in ("id", "title", "location", "url")})
            if row:
                rows.append(row)
            else:
                failed += 1
        except Exception:  # noqa: BLE001 — bir ilan okunamazsa diğerleri kalır
            failed += 1
        await asyncio.sleep(random.uniform(1.0, 1.6))
    industries = _criteria(rows, "industr", "sektor")
    functions = _criteria(rows, "function", "fonksiyon", "is alani")
    titles = list(dict.fromkeys(r["title"] for r in rows if r.get("title")))
    descr = [r["description"][:1500] for r in rows if r.get("description")]
    text = " ".join(filter(None, [" · ".join(titles), " · ".join(industries), " · ".join(functions), *descr]))[:7000]
    note = "LinkedIn bazı ilan ayrıntılarını vermedi (hız sınırı ya da duvar)." if failed and rows else \
        "LinkedIn ilan ayrıntılarını vermedi; biraz sonra tekrar deneyin." if failed else ""
    return {"industries": industries, "functions": functions, "titles": titles, "jobs": len(rows), "text": text, "note": note}


# ------------------------------------------------------------------ resmî site (statik okuma)
class _Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.title = ""
        self.jsonld: list[str] = []
        self.links: list[str] = []
        self.text: list[str] = []
        self._hidden = 0
        self._tag = ""
        self._script_type = ""
        self._buf: list[str] = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        self._tag = tag
        if tag == "meta" and a.get("content"):
            key = (a.get("property") or a.get("name") or "").casefold()
            if key:
                self.meta[key] = a["content"].strip()
        elif tag == "script":
            self._script_type = (a.get("type") or "").casefold()
            self._buf = []
            self._hidden += 1
        elif tag in {"style", "noscript", "svg", "nav", "footer", "header", "form"}:
            self._hidden += 1
        elif tag == "a" and a.get("href"):
            self.links.append(a["href"])

    def handle_data(self, data):
        if self._script_type and self._hidden:
            self._buf.append(data)
        elif self._tag == "title" and not self.title:
            self.title = clean(data)
        elif not self._hidden:
            t = clean(data)
            if t:
                self.text.append(t)

    def handle_endtag(self, tag):
        if tag == "script" and self._hidden:
            if "ld+json" in self._script_type:
                self.jsonld.append("".join(self._buf))
            self._script_type, self._buf = "", []
            self._hidden -= 1
        elif tag in {"style", "noscript", "svg", "nav", "footer", "header", "form"} and self._hidden:
            self._hidden -= 1
        self._tag = ""


def _nested(value):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from _nested(child)
    elif isinstance(value, list):
        for child in value:
            yield from _nested(child)


def _schema(p: _Page) -> dict:
    """JSON-LD Organization kaydı: kuruluş, sektör, tanım, LinkedIn bağlantısı."""
    out = {}
    for raw in p.jsonld:
        try:
            obj = json.loads(raw)
        except (ValueError, TypeError):
            continue
        for item in _nested(obj):
            types = item.get("@type", [])
            types = [types] if isinstance(types, str) else types
            if not any(k in str(t).casefold() for t in types for k in ("organization", "corporation", "localbusiness")):
                continue
            if item.get("foundingDate"):
                out["founded"] = str(item["foundingDate"])[:4]
            if item.get("industry"):
                ind = item["industry"]
                out["industry"] = ", ".join(map(str, ind)) if isinstance(ind, list) else str(ind)
            if item.get("description"):
                out["description"] = clean(str(item["description"]))[:700]
            same = item.get("sameAs") or []
            for u in [same] if isinstance(same, str) else same:
                if "linkedin.com/company/" in str(u).casefold():
                    out["linkedin_url"] = _company_url(str(u))
    return out


PAGE_HINT = re.compile(r"hakk[ıi]m[ıi]zda|hakk[ıi]nda|about|kurumsal|corporate|biz-kimiz|who-we-are|[üu]r[üu]n|product|"
                       r"hizmet|service|[çc][öo]z[üu]m|solution|faaliyet|uzmanl[ıi]k|capabilit|teknoloji|technolog|"
                       r"sekt[öo]r|industr|ar-?ge|r-?d|proje|project", re.I)
SKIP_LINK = re.compile(r"\.(pdf|jpe?g|png|gif|zip|docx?|xlsx?|mp4)(\?|$)|mailto:|tel:|javascript:|#|/(en|de|ru|ar)/|"
                       r"kariyer|career|iletisim|contact|haber|news|blog|kvkk|gizlilik|privacy|cookie|cerez", re.I)


def normalize_site(url: str) -> str:
    url = (url or "").strip()
    if not url:
        return ""
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    parts = urlsplit(url)
    if not parts.hostname or "." not in parts.hostname or parts.hostname in ("localhost",) or \
            re.fullmatch(r"[\d.]+", parts.hostname or ""):
        return ""
    return f"{parts.scheme.lower()}://{parts.netloc.lower()}{parts.path or '/'}"


async def site_profile(url: str) -> dict:
    """Ana sayfa + en çok MAX_SITE_PAGES iç sayfa. Engelli sayfa atlanır; tamamen engelliyse hata döner."""
    from .discover import registrable
    from .net import wall_reason

    url = normalize_site(url)
    if not url:
        return {"error": "Site adresi geçersiz."}
    try:
        home = await _fetch(url)
    except Exception as exc:  # noqa: BLE001
        return {"error": f"Site açılamadı ({type(exc).__name__})."}
    wall = wall_reason(home.status, home.html) if home.status < 400 else f"HTTP {home.status}"
    if wall:
        return {"error": f"Site okunamadı ({wall}); site bu tür okumaya izin vermiyor olabilir."}
    root = registrable(urlsplit(home.url).hostname or "")
    p = _Page()
    p.feed(home.html)
    facts = _schema(p)
    description = facts.get("description") or p.meta.get("og:description") or p.meta.get("description") or ""
    pages, seen_lines, chunks = [home.url], set(), []

    def take(page: _Page):
        out, size = [], 0
        for line in page.text:
            k = fold(line)
            if len(line) < 40 or k in seen_lines:
                continue
            seen_lines.add(k)
            out.append(line)
            size += len(line)
            if size > 1500:
                break
        if out:
            chunks.append(" ".join(out))

    take(p)
    picks = []
    for href in p.links:
        full = urljoin(home.url, href.strip())
        host = urlsplit(full).hostname or ""
        if not full.startswith(("http://", "https://")) or registrable(host) != root or SKIP_LINK.search(full):
            continue
        if PAGE_HINT.search(urlsplit(full).path) and full.split("#")[0] not in picks and full.rstrip("/") != home.url.rstrip("/"):
            picks.append(full.split("#")[0])
    skipped = 0
    for link in picks[:MAX_SITE_PAGES]:
        await asyncio.sleep(0.4)
        try:
            sub = await _fetch(link)
        except Exception:  # noqa: BLE001
            skipped += 1
            continue
        if sub.status >= 400 or wall_reason(sub.status, sub.html):
            skipped += 1
            continue
        sp = _Page()
        sp.feed(sub.html)
        facts = {**_schema(sp), **facts}
        take(sp)
        pages.append(sub.url)
        if sum(map(len, chunks)) > 9000:
            break
    text = " ".join(chunks)[:9000]
    return {"url": home.url, "title": p.meta.get("og:site_name") or p.title, "description": clean(description)[:700],
            "industry": facts.get("industry", ""), "founded": facts.get("founded", ""),
            "linkedin_url": facts.get("linkedin_url", ""), "text": text, "pages": pages,
            "note": f"{skipped} sayfa okunamadı." if skipped else "",
            "error": "" if text or description else "Sitede okunabilir metin bulunamadı (sayfa tarayıcıda çiziliyor olabilir)."}


# ------------------------------------------------------------------ Vikipedi + Wikidata
COMPANY_BOX = r"\{\{\s*(?:Şirket bilgi kutusu|Bilgi kutusu şirket|Infobox company|Kuruluş bilgi kutusu)"


def _wikitext_value(raw: str) -> str:
    v = re.sub(r"<ref[^>]*/>", "", raw)
    v = re.sub(r"<ref[^>]*>.*?</ref>", "", v, flags=re.S)
    v = re.sub(r"<!--.*?-->", "", v, flags=re.S)
    v = re.sub(r"<br\s*/?>", ", ", v, flags=re.I)
    for _ in range(3):
        v = re.sub(r"\{\{\s*(?:küçük|small|nowrap|lang\|[a-z]+)\s*\|([^{}]*)\}\}", r"\1", v, flags=re.I)
        v = re.sub(r"\{\{[^{}]*\}\}", "", v)
    v = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", v)
    v = re.sub(r"\[https?://\S+\s+([^\]]+)\]", r"\1", v)
    v = re.sub(r"<[^>]+>", "", v)
    v = html_lib.unescape(v).replace("'''", "").replace("''", "")
    return clean(v.strip(" ,;"))


def _infobox(text: str) -> dict:
    m = re.search(COMPANY_BOX, text, re.I)
    if not m:
        return {}
    depth, i = 0, m.start()
    while i < len(text):
        if text.startswith("{{", i):
            depth, i = depth + 1, i + 2
        elif text.startswith("}}", i):
            depth, i = depth - 1, i + 2
            if depth == 0:
                break
        else:
            i += 1
    fields = {}
    for line in re.split(r"\n(?=\s*\|)", text[m.end():i - 2]):
        kv = re.match(r"\s*\|\s*([^=|]+?)\s*=(.*)", line, re.S)
        if kv:
            fields[fold(kv.group(1)).replace("_", " ")] = _wikitext_value(kv.group(2))
    return {k: v for k, v in fields.items() if v}


def _pick(box: dict, *keys: str) -> str:
    return next((box[k] for k in keys if box.get(k)), "")


def _claims(entity: dict, prop: str) -> list[dict]:
    return [c for c in entity.get("claims", {}).get(prop, []) if c.get("mainsnak", {}).get("datavalue")]


async def _wikidata(client, qid: str) -> dict:
    if not qid:
        return {}
    r = await client.get("https://www.wikidata.org/w/api.php", params={
        "action": "wbgetentities", "ids": qid, "props": "claims", "format": "json"})
    e = r.json().get("entities", {}).get(qid, {})
    out = {}
    if c := _claims(e, "P571"):
        out["founded"] = c[0]["mainsnak"]["datavalue"]["value"]["time"][1:5]
    if c := _claims(e, "P856"):
        out["website"] = c[0]["mainsnak"]["datavalue"]["value"]
    emp = [((c.get("qualifiers", {}).get("P585") or [{}])[0].get("datavalue", {}).get("value", {}).get("time", ""),
            c["mainsnak"]["datavalue"]["value"]) for c in _claims(e, "P1128")]
    if emp:
        when, val = max(emp, key=lambda x: x[0])
        out["employees"] = f"{int(float(val['amount'])):,}".replace(",", ".") + (f" ({when[1:5]})" if when else "")
    ids = [c["mainsnak"]["datavalue"]["value"]["id"] for c in _claims(e, "P159")[:1]]
    ind = [c["mainsnak"]["datavalue"]["value"]["id"] for c in _claims(e, "P452")[:3]]
    if ids or ind:
        lr = await client.get("https://www.wikidata.org/w/api.php", params={
            "action": "wbgetentities", "ids": "|".join(ids + ind), "props": "labels", "languages": "tr|en", "format": "json"})
        names = {k: (v.get("labels", {}).get("tr") or v.get("labels", {}).get("en") or {}).get("value", "")
                 for k, v in lr.json().get("entities", {}).items()}
        if ids:
            out["hq"] = names.get(ids[0], "")
        out["industry"] = ", ".join(n for n in (names.get(i, "") for i in ind) if n)
    return {k: v for k, v in out.items() if v}


async def wiki_profile(name: str) -> dict:
    """Başlığı firma adıyla başlayan ve şirket bilgi kutusu taşıyan Vikipedi sayfası; yoksa boş (tahmin yok)."""
    name = clean(name)
    short = re.sub(r"\s+(A\.?\s?Ş\.?|Ltd\.?.*|Anonim Şirketi|San\.?.*|Tic\.?.*)$", "", name, flags=re.I).strip() or name
    api = "https://tr.wikipedia.org/w/api.php"
    try:
        async with httpx.AsyncClient(timeout=20, follow_redirects=True, headers={"User-Agent": USER_AGENT}) as client:
            s = await client.get(api, params={"action": "query", "list": "search", "srsearch": f"{short} şirket",
                                              "srlimit": 3, "format": "json"})
            titles = [short, f"{short} (şirket)"] + [h["title"] for h in s.json().get("query", {}).get("search", [])]
            seen = set()
            for title in titles:
                if title in seen or not fold(title).startswith(fold(short)):
                    continue
                seen.add(title)
                r = await client.get(api, params={"action": "query", "prop": "revisions|pageprops|extracts",
                                                  "rvprop": "content", "rvslots": "main", "exintro": 1, "explaintext": 1,
                                                  "format": "json", "redirects": 1, "titles": title})
                page = next(iter(r.json().get("query", {}).get("pages", {}).values()), {})
                box = _infobox((page.get("revisions") or [{}])[0].get("slots", {}).get("main", {}).get("*", ""))
                if not box:
                    continue
                qid = page.get("pageprops", {}).get("wikibase_item", "")
                wd = await _wikidata(client, qid)
                industry = next((v for v in (_pick(box, "endustri", "sektor", "faaliyet alani"), wd.get("industry", ""))
                                 if v and "listesi" not in fold(v)), "")
                return {"title": page.get("title", ""), "url": f"https://tr.wikipedia.org/wiki/{page.get('title', '').replace(' ', '_')}",
                        "summary": clean(page.get("extract") or "")[:1500], "industry": industry,
                        "products": _pick(box, "urunler", "urun", "hizmetler"), "founded": wd.get("founded", ""),
                        "employees": wd.get("employees", ""), "hq": _pick(box, "merkez", "genel merkez") or wd.get("hq", ""),
                        "website": wd.get("website", ""), "wikidata": f"https://www.wikidata.org/wiki/{qid}" if qid else ""}
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        return {"error": f"Vikipedi okunamadı ({type(exc).__name__})."}
    return {}


# ------------------------------------------------------------------ önizleme ve kayıt
def _province(city: str) -> str:
    spot = tr_places.place(city or "")
    return spot["province"] or ""


async def preview(name: str, city: str = "", website: str = "", company: str = "", linkedin_url: str = "",
                  jobs: list[dict] | None = None, auto_linkedin: bool = False, about: str = "", industry: str = "") -> dict:
    """Üç kaynaktan düzenlenebilir firma kaydı. auto_linkedin: aday seçilmediyse adı uyan ve en çok ilanı olanı al."""
    from . import suggest

    name, city = clean(name)[:160], _province(city)
    linkedin_note = ""
    about, industry = clean(about)[:600], clean(industry)[:160]
    if auto_linkedin and not linkedin_url:
        found = await linkedin_candidates(name, city)
        best = next((g for g in found["items"] if g["match"]), None)
        if best:
            company, linkedin_url, jobs = best["company"], best["linkedin_url"], best["jobs"]
            about, industry = about or best.get("about", ""), industry or best.get("industry", "")
        linkedin_note = found.get("error", "") if not best else ""

    async def nothing():
        return {}

    wiki, li = await asyncio.gather(wiki_profile(name), linkedin_profile(company or name, jobs) if jobs else nothing())
    site_url = normalize_site(website) or normalize_site(wiki.get("website", ""))
    site = await site_profile(site_url) if site_url else {}
    linkedin_url = _company_url(linkedin_url) or site.get("linkedin_url", "")
    sector = wiki.get("industry") or site.get("industry") or industry or next(iter(li.get("industries") or []), "")
    parts = [site.get("description", ""), wiki.get("summary", ""),
             f"Ürünler: {wiki['products']}" if wiki.get("products") else "", site.get("text", ""), about, li.get("text", "")]
    text = re.sub(r"\s+", " ", " ".join(dict.fromkeys(p for p in parts if p))).strip()[:16000]
    sources = [s for s in (
        {"label": "Resmî site", "url": site.get("url", "")} if site.get("text") or site.get("description") else None,
        {"label": "Vikipedi", "url": wiki.get("url", "")} if wiki.get("url") else None,
        {"label": "Wikidata", "url": wiki.get("wikidata", "")} if wiki.get("wikidata") else None,
        {"label": "LinkedIn şirket sayfası", "url": linkedin_url} if linkedin_url else None,
        {"label": f"LinkedIn ilanları ({li.get('jobs', 0)})", "url": (jobs or [{}])[0].get("url", "")} if li.get("jobs") else None,
    ) if s and s["url"]]
    existing = [f for f in suggest.find_firms(name, "", 5) if _same_company(name, f["name"]) or fold(f["name"]) == fold(name)]
    return {"record": {"name": name, "city": city, "website": site.get("url") or site_url, "linkedin": linkedin_url,
                       "sector": sector[:120], "text": text, "sources": sources},
            "parts": {"site": site, "wiki": wiki, "linkedin": {**li, "company": company}},
            "notes": [n for n in (linkedin_note, li.get("note", ""), site.get("note", ""), site.get("error", ""),
                                  wiki.get("error", "")) if n],
            "existing": existing}


def _safe_url(u: str) -> str:
    u = (u or "").strip()
    return u if re.match(r"^https?://[^\s<>\"']+$", u) else ""


def save(record: dict) -> dict:
    """Kaydı data/ozel_firmalar.json'a yazar (aynı ad varsa yerine geçer) ve firma havuzunu yeniler."""
    from . import opportunities, suggest

    name = clean(record.get("name"))[:160]
    if len(fold(name)) < 2:
        raise ValueError("Firma adı en az 2 harf olmalı.")
    text = clean(record.get("text"))[:20000]
    sector = clean(record.get("sector"))[:120]
    if not text and not sector:
        raise ValueError("Tanım ya da sektör boş olamaz; eşleştirme bu metinle yapılır.")
    sources = [{"label": clean(s.get("label"))[:80], "url": _safe_url(s.get("url"))}
               for s in (record.get("sources") or [])[:10] if isinstance(s, dict) and _safe_url(s.get("url"))]
    website, linkedin = _safe_url(normalize_site(record.get("website") or "")), _safe_url(record.get("linkedin") or "")
    entry = {"name": name, "city": _province(record.get("city") or ""), "website": website, "linkedin": linkedin,
             "sector": sector, "text": text,
             "source_url": next((s["url"] for s in sources), website or linkedin),
             "sources": sources, "added": time.strftime("%Y-%m-%d")}
    try:
        data = json.loads(MANUAL.read_text(encoding="utf-8")) if MANUAL.exists() else {}
    except ValueError as exc:
        raise ValueError("ozel_firmalar.json okunamadı; dosyayı elle düzeltin.") from exc
    firms = [f for f in (data.get("firms") or []) if fold(f.get("name", "")) != fold(name)]
    firms.append(entry)
    data = {"note": data.get("note") or "Resmî listelerde olmayan firmalar elle eklenir. Her kayıtta bilginin kaynağı "
                                         "(source_url) ve eklenme tarihi bulunur.", **data, "firms": firms}
    tmp = MANUAL.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(MANUAL)
    suggest.pool.cache_clear()
    opportunities.source_info.cache_clear()
    firm = next((f for f in suggest.pool()[0] if f["id"] == suggest.firm_id_for(name)), None)
    return {"firm": suggest.firm_public(firm) if firm else None, "entry": entry}
