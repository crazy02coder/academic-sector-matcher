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
    if not a:
        return False
    if (set(a[:2]) <= b if len(a) > 1 else a[0] in b):
        return True
    # bulunan ad uzun unvanın kısaltılmışı: ilk ayırt edici kelimeyi taşıyor ve fazladan kelimesi yok ("Aselsannet")
    extra = {x for x in b if x not in STOP and x not in LEGAL and len(x) > 1}
    return len(a[0]) >= 5 and a[0] in b and extra <= set(a)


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
    # "…/company/arca-savunma&trk=…" gibi arama motoru adreslerinde & sonrası takip parametresidir
    m = re.search(r"linkedin\.com/company/([^/?#&]+)", href or "")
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


def _about_field(html: str, key: str) -> str:
    """Herkese açık şirket sayfasındaki "Hakkında" alanı: <div data-test-id="about-us__KEY"> … <dd>DEĞER</dd>."""
    m = re.search(r'data-test-id="about-us__' + key + r'"[^>]*>(.*?)</(?:div|section)>', html, re.S)
    if not m:
        return ""
    block = m.group(1)
    dd = re.search(r"<dd[^>]*>(.*?)</dd>", block, re.S)
    raw = dd.group(1) if dd else block
    if key == "website":
        href = re.search(r'href="([^"]+)"', raw)
        if href:
            from urllib.parse import parse_qs, unquote
            u = html_lib.unescape(href.group(1))
            q = parse_qs(urlsplit(u).query).get("url")  # linkedin.com/redir/redirect?url=…
            return unquote(q[0]) if q else u
    return clean(html_lib.unescape(re.sub(r"<[^>]+>", " ", raw)))


def _ld_org(html: str) -> dict:
    for m in re.finditer(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', html, re.S):
        try:
            data = json.loads(html_lib.unescape(m.group(1)))
        except ValueError:
            continue
        for node in (data.get("@graph") or [data]) if isinstance(data, dict) else data if isinstance(data, list) else []:
            if isinstance(node, dict) and "Organization" in str(node.get("@type", "")):
                return node
    return {}


async def _company_page(url: str, note: bool = False, about_page: bool = False) -> dict | None:
    """Herkese açık LinkedIn şirket sayfası (statik). about_page: önce /about/ (Hakkında: tanım, site, sektör,
    büyüklük, genel merkez, kuruluş). Giriş duvarı/engel varsa sayfa atlanır, aşılmaz."""
    base = _company_url(url) or url
    tries = [base.rstrip("/") + "/about/", base] if about_page else [base]
    page, status = None, 0
    for k, u in enumerate(tries):
        if k:
            await asyncio.sleep(random.uniform(1.0, 1.5))
        try:
            got = await _fetch(u)
        except Exception:  # noqa: BLE001
            continue
        status = got.status
        if got.status < 400 and not _blocked(got) and got.html and "/company/" in (got.url or u):
            page = got
            break
    if not page:
        return {"note": f"LinkedIn şirket sayfası giriş olmadan okunamadı (HTTP {status}); sayfa atlandı.", "status": status} if note else None
    html = page.html
    title = _LI_TITLE.sub("", _meta(html, "og:title")).strip(" |-–—")
    if not title or _JUNK_TITLE.match(title):
        return {"note": "LinkedIn şirket sayfası giriş sayfasına yönlendi; atlandı."} if note else None
    org = _ld_org(html)
    addr = org.get("address") if isinstance(org.get("address"), dict) else {}
    about = _about_field(html, "description") or clean(str(org.get("description") or "")) or \
        _meta(html, "og:description") or _meta(html, "description")
    loc = _about_field(html, "headquarters") or ", ".join(x for x in (clean(str(addr.get("addressLocality") or "")),
                                                                       clean(str(addr.get("addressRegion") or ""))) if x)
    website = _about_field(html, "website") or str(org.get("sameAs") or org.get("url") or "")
    if "linkedin.com" in website:
        website = ""
    emp = org.get("numberOfEmployees")
    size = _about_field(html, "size") or (clean(str(emp.get("value") or "")) if isinstance(emp, dict) else "")
    return {"company": title[:160], "linkedin_url": _company_url(page.url or base) or base, "about": about[:4000],
            "logo": _meta(html, "og:image"), "location": loc[:120], "industry": _about_field(html, "industry")[:160],
            "website": normalize_site(website) if website else "", "size": size[:60],
            "founded": (_about_field(html, "foundedOn") or str(org.get("foundingDate") or ""))[:20],
            "type": _about_field(html, "organizationType")[:60]}


async def linkedin_candidates(name: str, city: str = "") -> dict:
    """LinkedIn'de FİRMA araması (ilan değil): şirket sayfaları genel web aramasıyla ve addan tahmin edilen
    adreslerle bulunur, herkese açık şirket sayfası statik okunur. İlanı olmayan firma da bulunur.
    LinkedIn'in kendi şirket araması giriş istediği için kullanılmaz (giriş/duvar aşılmaz)."""
    name, city = clean(name)[:120], clean(city)[:60]
    search_url = "https://www.linkedin.com/search/results/companies/?" + urlencode({"keywords": name})
    logs: list[str] = []
    found = await linkedin_company_pages(name, city, logs)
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
        if got and got.get("company"):
            pages[url] = got  # okunamayan (duvar/404) sayfa adayı silmez: LinkedIn girişsiz ziyaretçiye sık 404 döner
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
    error = "" if matched else f"LinkedIn'de \"{name}\" adıyla şirket sayfası bulunamadı. LinkedIn olmadan devam edebilirsiniz." + \
        ("" if found else " (Arama: " + " · ".join(logs[-4:] or ["motor yanıt vermedi"]) + ")")
    return {"items": matched[:12], "others": others, "search_url": search_url, "error": error}


_LI_TITLE = re.compile(r"\s*[|\-–—]\s*LinkedIn.*$", re.I)


# LinkedIn giriş duvarı sayfalarının başlıkları firma adı değildir ("Join now", "Sign in" …)
_JUNK_TITLE = re.compile(r"^(join now|sign in|sign up|log in|login|linkedin|katıl|katilin|oturum aç|giriş yap|üye ol|"
                         r"linkedin login.*|linkedin: log in.*|linkedin'e katılın.*)$", re.I)


def _slug_name(url: str) -> str:
    """linkedin.com/company/arca-savunma/ → "Arca Savunma" (başlık işe yaramazsa ad adresten çıkarılır)."""
    m = re.search(r"/company/([^/?#&]+)", url or "")
    if not m:
        return ""
    from urllib.parse import unquote
    words = [w for w in re.split(r"[-_]+", unquote(m.group(1))) if w and not w.isdigit()]
    return " ".join(w[:1].upper() + w[1:] for w in words)[:160]


async def linkedin_company_pages(name: str, city: str = "", logs: list | None = None) -> list[dict]:
    """LinkedIn şirket sayfalarını genel web aramasıyla (site:linkedin.com) bulur; LinkedIn'e istek gitmez,
    yalnız arama motorunun başlık, özet ve adresi kullanılır. Hata olursa boş döner, ilan araması yine çalışır."""
    from . import websearch
    rows = []
    queries = [f'"{name}" company', f"{name} {city}".strip(), f"{name} linkedin company"]
    for query in dict.fromkeys(q for q in queries if q.strip()):
        try:
            async def log(msg: str):
                if logs is not None:
                    logs.append(msg)
            got = await websearch.site_results("https://www.linkedin.com", query, log=log, k=10)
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
                         "about": _snippet_clean(r.get("snippet") or r.get("body") or r.get("description") or "", name)[:300]})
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


# Her sitede olan, firmanın işini anlatmayan kalıp satırlar (çerez/KVKK uyarısı, telif, bülten)
_BOILER = re.compile(r"\b(cerez|cookie|kvkk|kisisel veri|gizlilik politika|aydinlatma metni|tum haklari sakli|all rights reserved|"
                     r"copyright|bultenimize|newsletter|abone ol|javascript|tarayicinizi|browser does not support)")


async def _render(url: str) -> tuple[int, str, str]:
    """İçeriği JavaScript ile çizilen site: sıradan (gizlemesiz) başsız Chromium ile ana sayfa bir kez açılır.
    Yalnız statik okuma engelsiz dönüp metin vermediğinde kullanılır; giriş/CAPTCHA/engel varsa sonuç atılır (aşılmaz)."""
    from playwright.async_api import async_playwright
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        try:
            page = await browser.new_page(locale="tr-TR")
            resp = await page.goto(url, wait_until="load", timeout=20000)
            await page.wait_for_timeout(2000)  # geç yüklenen içerik
            return (resp.status if resp else 0), page.url, await page.content()
        finally:
            await browser.close()


async def site_profile(url: str, render: bool = False) -> dict:
    """Ana sayfa + en çok MAX_SITE_PAGES iç sayfa. Engelli sayfa atlanır; tamamen engelliyse hata döner.
    render: ana sayfa statik okunur ama metin çıkmazsa (JS ile çiziliyorsa) sıradan tarayıcıyla bir kez açılır."""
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
    rendered = False
    if render and not any(len(x) >= 40 for x in p.text) and not (p.meta.get("og:description") or p.meta.get("description")):
        try:
            r_status, r_url, r_html = await _render(home.url)
        except Exception:  # noqa: BLE001 — tarayıcı yoksa ya da açılamazsa statik sonuçla devam
            r_status, r_url, r_html = 0, "", ""
        if r_html and 0 < r_status < 400 and not wall_reason(r_status, r_html):
            p, rendered = _Page(), True
            p.feed(r_html)
    facts = _schema(p)
    description = facts.get("description") or p.meta.get("og:description") or p.meta.get("description") or ""
    pages, seen_lines, chunks = [home.url], set(), []

    def take(page: _Page):
        out, size = [], 0
        for line in page.text:
            k = fold(line)
            if len(line) < 40 or k in seen_lines or _BOILER.search(k):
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
# Resmî site sayılmayacak alan adları (sosyal ağ, rehber, haber, ilan siteleri)
NOT_OFFICIAL = ("linkedin.", "facebook.", "instagram.", "twitter.", "x.com", "youtube.", "wikipedia.", "wikidata.",
                "kariyer.net", "secretcv", "yenibiris", "indeed.", "glassdoor.", "google.", "yandex.", "bing.", "bloomberg",
                "zoominfo", "dnb.com", "crunchbase", "rocketreach", "tiktok.", "pinterest.", "eksisozluk", "sikayetvar",
                "firmasec", "bulurum", "rehberi", "infobel", "kompass", "europages", "cylex", "firmabul", "turkiyefirmarehberi",
                "ihaleler", "ekap", "biddetail", "findcompany", "b2bhint", "emis.com", "tobb.org.tr", "ticaretsicil", "opencorporates", "apollo.io", "tracxn")


# Arama özetlerinde firmanın işini anlatmayan parçalar: iletişim, adres, iş ilanı, kariyer sayfası
# (fold edilmiş metinde aranır: noktalama boşluk olur, "No:44" → "no 44", "E-Posta" → "e posta")
_NOISE = re.compile(r"\+?\d[\d ()-]{8,}\d|\b(adres|telefon|tel\b|faks|fax|e ?posta|iletisim|is ilan|ilanini|basvur|kariyer|"
                    r"calismak|cerez|cookie|mahallesi|bulvari|caddesi|sokak|no \d|posta kodu|vergi|ihale|benzer firma|"
                    r"subesi|ilcesindeki|ilcesinde|ilinin|sicil|mersis|unvan|market conditions|company profile|firma rehber|"
                    r"kurulus tarihi|faaliyet kodu|nace\b|mah\b|sk\b|cad\b|plaza|is a company|head office|yerleske|"
                    r"headquartered in|based in turk|teknoloji gelistirme bolgesi|hizmet veren bir|firmasina ait|\d{5}\b)")
# Başka bir firmanın unvanı: rehber/teknopark liste sayfasında komşu firmanın cümlesi
_OTHER_FIRM = re.compile(r"\b(a s|ltd|sti|san|tic|inc|llc|gmbh|limited|anonim|sirketi)\b")

# Ticaret unvanındaki hukuki/ticari ekler: aramada ve "özet bir şey anlatıyor mu" ölçümünde sayılmaz
LEGAL = {"sanayi", "sanayii", "san", "ticaret", "tic", "insaat", "taahhut", "limited", "ltd", "sirketi", "sirket", "sti",
         "anonim", "as", "a", "s", "ithalat", "ihracat", "ith", "ihr", "ve", "pazarlama", "dis", "ic", "musavirlik"}


def short_name(name: str) -> str:
    """"Aselsannet Elektronik Ve Haberleşme Sistemleri Sanayi Ticaret İnşaat Ve Taahhüt Limited Şirketi"
    → "Aselsannet Elektronik Ve Haberleşme Sistemleri": ilk hukuki/ticari ekten sonrası atılır (en az bir kelime kalır)."""
    words = re.sub(r"\s*\([^)]*\)", "", name).split()
    for i, w in enumerate(words):
        if i and fold(w).strip(".,") in LEGAL - {"ve", "a", "s", "dis", "ic"} or i and re.fullmatch(r"a\.?ş\.?|aş", w.lower()):
            words = words[:i]
            break
    while len(words) > 1 and fold(words[-1]) in {"ve", "&", "-"}:
        words.pop()
    return " ".join(words) or name


def _host_named(host: str, tokens: list[str]) -> bool:
    """Alan adı firma adını taşıyor mu: bir etiket ilk kelimenin kendisi ya da ilk iki kelimenin bitişiği
    ("man.com.tr", "manturkiye.com"); kısa kelime başka kelimenin içinde ("germanwings") eşleşmez."""
    labels = re.split(r"[.-]", host.lower())
    first, joined = tokens[0], "".join(tokens[:2])
    return any(lb == first or lb == joined or len(first) >= 5 and lb.startswith(first) for lb in labels)


# Firma adının başında olup tek başına ayırt etmeyen kelimeler ("New Mind", "Akıllı Sistem"): ikinci kelime de aranır
GENERIC_NAME = {"new", "smart", "global", "digital", "best", "first", "one", "my", "yeni", "akilli", "dijital", "ileri",
                "modern", "mega", "super", "grup", "teknik", "tek", "turk", "anadolu", "ankara", "istanbul", "izmir"}


def _site_ok(tokens: list[str], prof: dict) -> bool:
    """Site gerçekten bu firmanın mı: sayfa okunabildi ve başlık/tanım/metinde firma adı tam kelime olarak geçiyor
    (ilk kelime kısa ya da genelse ikinci kelimesi de, ya da ikisinin bitişiği: "newmind")."""
    if not tokens or not (prof.get("text") or prof.get("description")):
        return False
    hay = fold(" ".join((prof.get("title") or "", prof.get("description") or "", (prof.get("text") or "")[:4000])))
    has = lambda w: bool(re.search(rf"\b{re.escape(w)}\b", hay))  # noqa: E731
    if len(tokens) > 1 and (len(tokens[0]) < 4 or tokens[0] in GENERIC_NAME):
        return has(tokens[0]) and has(tokens[1]) or has(tokens[0] + tokens[1])
    return has(tokens[0])


def _guess_sites(tokens: list[str]) -> list[str]:
    """Son çare: firma adından alan adı tahmini (aselsannet.com.tr, aselsannet.com). Yalnız açılıp içinde firma adı
    geçerse kabul edilir (_site_ok); kısa/genel adlarda tahmin yapılmaz."""
    if not tokens or len(tokens[0]) < 5:
        return []
    return [f"https://www.{tokens[0]}.com.tr/", f"https://www.{tokens[0]}.com/"]


def _snippet_clean(snippet: str, name: str = "") -> str:
    """Özetten firmanın işini anlatan cümleler: iletişim/rehber/ihale parçaları ve yalnız firma adını tekrarlayan
    parçalar ("ASELSANNET ... LİMİTED ŞİRKETİ HAB ORGANİZE SANAYİ ŞUBESİ") atılır."""
    own = set(re.findall(r"[a-z0-9]+", fold(name))) | LEGAL | STOP
    mine = [w for w in re.findall(r"[a-z0-9]+", fold(name)) if w not in STOP and w not in LEGAL and len(w) > 2][:2]
    parts = re.split(r"\s*(?:\.\.\.|…|·|;|\|)\s*|(?<=[.!?:])\s+", clean(snippet))
    keep = []
    for p in parts:
        fp = fold(p)
        words = fp.split()
        if len(p.strip()) <= 25 or "@" in p or p.strip().startswith("(") or _NOISE.search(fp):
            continue
        if len([w for w in re.findall(r"[a-z]{3,}", fp) if w not in own]) < 4:
            continue  # yalnız firma adı ve unvan ekleri
        if sum(w in tr_places._BY_NAME for w in words) >= 3:
            continue  # il listesi ("Tokat, Trabzon, Tunceli, Uşak…")
        if mine and _OTHER_FIRM.search(fp) and not any(w in words for w in mine):
            continue  # başka firmanın unvanı geçiyor, bu firmanın adı geçmiyor
        keep.append(p.strip(" ."))
    return ". ".join(keep) + ("." if keep else "")


async def web_lookup(name: str, city: str = "") -> dict:
    """Genel web araması: firmanın resmî sitesi (adı alan adında ya da başlıkta geçen ilk uygun sonuç),
    firma adının geçtiği arama özetleri (il tahmini yapılmaz: yanlış il yazmasın). Hata olursa boş döner; diğer kaynaklar yine çalışır."""
    from . import websearch
    logs: list[str] = []

    async def log(msg: str):
        logs.append(msg)

    tokens = [w for w in re.findall(r"[a-z0-9]+", fold(name)) if w not in STOP and len(w) > 2] or \
        [w for w in re.findall(r"[a-z0-9]+", fold(name)) if len(w) > 2]
    rows, query = [], ""
    for query in dict.fromkeys(q.strip() for q in (f'"{name}" {city}', f"{name} {city}", f"{name} firma")):
        try:
            rows = await websearch.web_results(query, log=log, k=10)
        except Exception as exc:  # noqa: BLE001
            logs.append(f"Arama hatası: {type(exc).__name__}")
            rows = []
        if rows and any(t in fold(r["title"] + " " + r["snippet"]) for r in rows for t in tokens[:1]):
            break  # adın geçtiği sonuç var; yoksa sıradaki sorgu denenir
    if rows and not any(r.get("snippet") for r in rows):
        # Brave arama sayfası özet vermez (motor sırası değişmez): özet ve e-posta alan adı için özetli motor bir kez
        try:
            extra = await websearch.web_results(query, log=log, k=10, providers=tuple(
                p for p in websearch.provider_order() if p not in ("brave_page", "google")))
        except Exception:  # noqa: BLE001
            extra = []
        known = {r["url"] for r in rows}
        rows = rows + [r for r in extra if r["url"] not in known]
    site, snippets, mail_sites, titled = "", [], [], ""
    for r in rows:
        host = (urlsplit(r["url"]).hostname or "").lower()
        hay = fold(r["title"] + " " + r["snippet"])
        named = bool(tokens) and all(t in hay for t in tokens[:2])
        if tokens and not any(x in host for x in NOT_OFFICIAL):
            # alan adında firma adı geçen sonuç önce; yalnız başlığında geçen (haber/rehber sayfası olabilir) yedek
            if not site and _host_named(host, tokens):
                site = normalize_site(f"{urlsplit(r['url']).scheme}://{host}/")
            elif not titled and named and re.search(rf"\b{re.escape(tokens[0])}\b", fold(r["title"])):
                titled = normalize_site(f"{urlsplit(r['url']).scheme}://{host}/")
        if named:  # özetteki kurumsal e-posta alan adı (info@firma.com.tr) resmî site adayıdır
            for dom in re.findall(r"[\w.+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)", r["snippet"].lower()):
                if not re.search(r"gmail|hotmail|yahoo|outlook|yandex|icloud|mail\.ru", dom) and _host_named(dom, tokens):
                    mail_sites.append(normalize_site(f"https://www.{dom.removeprefix('www.')}/"))
        if named and r["snippet"]:
            snippets.append(_snippet_clean(r["snippet"], name))
    site = site or titled
    text = " ".join(dict.fromkeys(s for s in snippets if s))[:2500]
    note = ""
    if not rows:
        note = "Web araması sonuç vermedi (resmî site bulunamadı). " + " · ".join(logs[-4:])
    elif not site and not text:
        note = f"Web aramasında \"{name}\" adının geçtiği sonuç ya da resmî site bulunamadı; site linkini elle yazabilirsiniz."
    return {"site": site, "text": text, "note": note.strip(), "mail_sites": list(dict.fromkeys(mail_sites))[:2],
            "search_url": "https://duckduckgo.com/?" + urlencode({"q": query})}


def _province(city: str) -> str:
    spot = tr_places.place(city or "")
    return spot["province"] or ""


async def preview(name: str, city: str = "", website: str = "", company: str = "", linkedin_url: str = "",
                  jobs: list[dict] | None = None, auto_linkedin: bool = False, about: str = "", industry: str = "",
                  logo: str = "") -> dict:
    """Üç kaynaktan düzenlenebilir firma kaydı. auto_linkedin: aday seçilmediyse adı uyan ve en çok ilanı olanı al."""
    from . import suggest

    name, city = clean(name)[:160], _province(city)
    look = short_name(name)  # aramada ticaret unvanı ekleri ve "(Ar-Ge -1)" gibi parantezler olmadan
    linkedin_note = ""
    about, industry = clean(about)[:600], clean(industry)[:160]
    if auto_linkedin and not linkedin_url:
        found = await linkedin_candidates(look, city)
        best = next((g for g in found["items"] if g["match"]), None)
        if best:
            company, linkedin_url, jobs = best["company"], best["linkedin_url"], best["jobs"]
            about, industry = about or best.get("about", ""), industry or best.get("industry", "")
            logo = logo or best.get("logo", "")
        linkedin_note = found.get("error", "") if not best else ""

    async def nothing():
        return {}

    linkedin_url = _company_url(linkedin_url)

    async def li_page():
        # Seçilen şirket sayfası herkese açıksa tanıtım/sektör/konum oradan (duvar varsa atlanır)
        return (await _company_page(linkedin_url, note=True, about_page=True) or {}) if linkedin_url else {}

    wiki, li, web, lip = await asyncio.gather(wiki_profile(look), linkedin_profile(company or look, jobs) if jobs else nothing(),
                                              web_lookup(look, city), li_page())
    # Hakkında sayfasının tanımı aramadaki kısa özetten uzun ve doğrudur
    about = lip.get("about", "") if len(lip.get("about", "")) > len(about) else about
    industry = industry or lip.get("industry", "")
    facts = "; ".join(f"{k}: {v}" for k, v in (("Sektör", lip.get("industry")), ("Büyüklük", lip.get("size")),
                                                  ("Genel merkez", lip.get("location")), ("Kuruluş", lip.get("founded")),
                                                  ("Tür", lip.get("type"))) if v)
    if not city and lip.get("location"):
        city = _province(lip["location"])
    # Site adayları sırayla denenir (yazılan, LinkedIn, Vikipedi/Wikidata, web araması, özetteki e-posta alan adı);
    # açılan ve içinde firma adı geçen ilk site alınır. Eski/kapalı ya da başka firmaya ait adres kayda girmez.
    tokens = [w for w in re.findall(r"[a-z0-9]+", fold(look)) if w not in STOP and len(w) > 1] or re.findall(r"[a-z0-9]+", fold(look))
    cands = list(dict.fromkeys(u for u in (normalize_site(website), normalize_site(lip.get("website", "")),
                                           normalize_site(wiki.get("website", "")), web.get("site", ""), *(web.get("mail_sites") or []),
                                           *_guess_sites(tokens)) if u))
    site, site_url, rejected = {}, "", []
    trusted = {normalize_site(website), normalize_site(lip.get("website", ""))} - {""}
    for u in cands[:7]:
        # tarayıcıyla açma yalnız güvenilir adayda: yazılan, LinkedIn'deki ya da alan adı firma adını taşıyan
        prof = await site_profile(u, render=u in trusted or bool(tokens) and _host_named(urlsplit(u).hostname or "", tokens))
        if _site_ok(tokens, prof):
            site, site_url = prof, u
            break
        rejected.append(u)
    if not site_url and normalize_site(lip.get("website", "")):  # LinkedIn sayfasının kendi site alanı güvenilir (sayfa okunamasa da)
        site_url = normalize_site(lip["website"])
        rejected = [u for u in rejected if u != site_url]
    site_note = (f"Şu site adresi kullanılmadı (açılmadı ya da içinde firma adı geçmiyor): {', '.join(rejected)}" if rejected else "")
    linkedin_url = _company_url(linkedin_url) or site.get("linkedin_url", "")
    sector = wiki.get("industry") or site.get("industry") or industry or next(iter(li.get("industries") or []), "")
    parts = [site.get("description", ""), wiki.get("summary", ""),
             f"Ürünler: {wiki['products']}" if wiki.get("products") else "", site.get("text", ""), about, facts, li.get("text", ""),
             web.get("text", "") if len(" ".join([site.get("text", ""), wiki.get("summary", ""), about])) < 600 else ""]
    text = re.sub(r"\s+", " ", " ".join(dict.fromkeys(p for p in parts if p))).strip()[:16000]
    web["used"] = bool(web.get("text")) and web["text"] in text
    sources = [s for s in (
        {"label": "Resmî site", "url": site.get("url", "")} if site.get("text") or site.get("description") else None,
        {"label": "Vikipedi", "url": wiki.get("url", "")} if wiki.get("url") else None,
        {"label": "Wikidata", "url": wiki.get("wikidata", "")} if wiki.get("wikidata") else None,
        {"label": "LinkedIn şirket sayfası", "url": linkedin_url} if linkedin_url else None,
        {"label": "Web araması özetleri", "url": web.get("search_url", "")} if web.get("text") and web.get("used") else None,
        {"label": f"LinkedIn ilanları ({li.get('jobs', 0)})", "url": (jobs or [{}])[0].get("url", "")} if li.get("jobs") else None,
    ) if s and s["url"]]
    existing = [f for f in suggest.find_firms(name, "", 5) if _same_company(name, f["name"]) or fold(f["name"]) == fold(name)]
    if not sector and existing:
        sector = ", ".join(existing[0].get("sectors") or [])
    logo = _safe_url(lip.get("logo", "") or logo or site.get("logo", ""))
    return {"record": {"name": name, "city": city, "website": site.get("url") or site_url, "linkedin": linkedin_url, "logo": logo,
                       "sector": sector[:120], "text": text, "sources": sources},
            "parts": {"site": site, "wiki": wiki, "linkedin": {**li, "company": company}},
            "notes": [n for n in (linkedin_note, site_note, web.get("note", ""), lip.get("note", "") if len(text) < 300 else "",
                                  li.get("note", ""), site.get("note", ""), site.get("error", ""),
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
             "logo": _safe_url(record.get("logo") or ""),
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


# ------------------------------------------------------------------ tanımı olmayan firma için kendiliğinden bilgi
COLLECT_MAX_AGE = 60 * 24 * 3600   # toplanan bilgi 60 gün geçerli
COLLECT_RETRY = 7 * 24 * 3600      # bulunamadıysa 7 gün yeniden denenmez


def _collected() -> dict:
    from .suggest import COLLECTED
    try:
        return json.loads(COLLECTED.read_text(encoding="utf-8")) if COLLECTED.exists() else {}
    except ValueError:
        return {}


def collect_state(firm: dict) -> str:
    """"" (gerek yok) | "due" (toplanmalı) | "fresh" (yakın zamanda toplandı/denendi)."""
    from . import suggest
    row = (_collected().get("firms") or {}).get(suggest.collected_key(firm))
    if row:
        age = time.time() - row.get("at", 0)
        if age < (COLLECT_MAX_AGE if row.get("text") else COLLECT_RETRY):
            return "fresh"
    return "due" if suggest.thin(firm) else ""


async def collect(firm: dict) -> dict:
    """Firma Ekle'deki toplayıcının aynısı (LinkedIn şirket sayfası, resmî site, Vikipedi, web araması), kullanıcı
    onayı beklemeden: tanımı olmayan firmanın metni data/firma_bilgi.json'a kaynak ve tarihle yazılır."""
    from . import opportunities, suggest
    name = re.sub(r"\s*\([^)]*\)", "", firm["name"]).strip() or firm["name"]  # "MAN Türkiye A.Ş. (Ar-Ge -1)" → "MAN Türkiye A.Ş."
    out = await preview(name, (firm.get("cities") or [""])[0], (firm.get("links") or {}).get("website", ""), auto_linkedin=True)
    rec = out.get("record") or {}
    text = clean(rec.get("text") or "")
    sector = " ".join(firm.get("sectors") or [])
    if text and sector and fold(text).strip() == fold(sector).strip():
        text = ""
    data = _collected()
    rows = data.setdefault("firms", {})
    rows[suggest.collected_key(firm)] = {
        "name": firm["name"], "text": text[:16000], "website": _safe_url(rec.get("website") or ""),
        "linkedin": _safe_url(rec.get("linkedin") or ""), "logo": _safe_url(rec.get("logo") or ""),
        "sources": [s for s in (out.get("sources") or rec.get("sources") or []) if isinstance(s, dict)][:10],
        "date": time.strftime("%Y-%m-%d"), "at": time.time()}
    data["note"] = ("Tanıtım metni olmayan firmalar için sistemin topladığı bilgi (LinkedIn, resmî site, Vikipedi, web "
                    "araması). Her kayıtta kaynak ve tarih var; 60 gün sonra yenilenir.")
    path = suggest.COLLECTED
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)
    suggest.pool.cache_clear()
    suggest._pool_keys.cache_clear()
    opportunities.source_info.cache_clear()
    return {"found": bool(text), "notes": out.get("notes") or [], "sources": rows[suggest.collected_key(firm)]["sources"]}
