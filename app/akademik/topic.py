"""Search that starts from a topic: firms, universities or academics that worked on it, ready teams and open calls."""
from __future__ import annotations

import asyncio
import json
import math
import re
import threading
import time
from collections import Counter

import httpx

from . import config, firm_academics, match, programs, tubitak, universities, websearch, widen
from .config import ROOT, USER_AGENT
from .opportunities import match_university
from .suggest import _concept, _key, _terms, academic_terms, firm_public, pool, rank_firms, readable, snippet, split_list
from .text import fold


TITLE_FILE = ROOT / "data" / "konu-baslik.json"  # topics read from titles of publications, projects and patents


def _titles() -> dict:
    try:
        return json.loads(TITLE_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


async def terms_of(q: str, title: bool = False) -> list[dict]:
    """A comma separated list is taken as typed; a sentence, or the title of a work, is turned into topics first."""
    q = " ".join(q.split())
    if title or len(q) > 70 and q.count(",") < 2:
        saved = _titles()
        if (key := fold(q)[:400]) in saved:
            return saved[key]
        found = await match.extract(q, 12 if title else 40)
        if found["terms"]:
            rows = await match.pair_terms(found["terms"][:5] if title else found["terms"], {r["tr"]: r["en"] for r in found["pairs"]})
            if found["engine"] == "ai":
                saved[key] = rows
                TITLE_FILE.parent.mkdir(parents=True, exist_ok=True)
                TITLE_FILE.write_text(json.dumps(dict(list(saved.items())[-3000:]), ensure_ascii=False), encoding="utf-8")
            return rows
    return await match.pair_terms([t.strip() for t in q.split(",") if t.strip()][:8])


_ASKED: dict[tuple, tuple[float, dict]] = {}


_LOCKS: dict[tuple, threading.Lock] = {}


async def understand(q: str, exact: bool = False, title: bool = False) -> dict:
    """The topic as the searches use it: typed terms with their spelling put right, terms that mean the same, neighbouring fields.
    A page asks several searches at once; the first one works the topic out and the others take its answer."""
    key = (fold(q), exact, title)
    if (hit := _ASKED.get(key)) and time.time() - hit[0] < 3600:
        return hit[1]
    if len(_LOCKS) > 500:
        _LOCKS.clear()
    lock = _LOCKS.setdefault(key, threading.Lock())
    held = lock.acquire(timeout=30)  # every request runs its own loop in its own thread, so waiting here holds up nobody else
    try:
        if (hit := _ASKED.get(key)) and time.time() - hit[0] < 3600:
            return hit[1]
        text, fixed = (q, []) if exact else widen.spell(q)
        if title or len(text) > 70:
            rows = await terms_of(text, title)
            more = await widen.widen(rows, ask_ai=not title)  # a title already names several topics
        else:
            typed = [{"tr": t.strip(), "en": t.strip()} for t in text.split(",") if t.strip()][:8]
            rows, more = await asyncio.gather(terms_of(text), widen.widen(typed))
        out = {"terms": rows, "fixed": fixed, **more}
        if len(_ASKED) > 500:
            _ASKED.clear()
        _ASKED[key] = (time.time(), out)
        return out
    finally:
        if held:
            lock.release()


# ------------------------------------------------------------------ firms
_CONCEPTS: dict[str, tuple[set, set]] = {}
_DF: Counter = Counter()


def _firm_concepts() -> dict[str, tuple[set, set]]:
    """Every firm's concepts: from its own name and texts, and the wider set that includes its registered sector."""
    if not _CONCEPTS:
        rows = {f["id"]: ({_concept(t) for t in f["own"]}, {_concept(t) for t in f["terms"]}) for f in pool()[0]}
        _DF.clear()
        _DF.update(c for _, every in rows.values() for c in every)
        _CONCEPTS.update(rows)
    return _CONCEPTS


# words with a second, everyday meaning: the firm's text has to show the technical one
SENSE = {"kaynak": re.compile(r"kaynak\s*(makin|robot|otomasyon|teknoloji|işle|atölye|hizmet|elektrod|tel|ağz|dikiş|imalat|ekipman|sarf)|kaynaklı\s*(imalat|birleş)|"
                              r"(robot\w*|lazer|ark|punta|gazaltı|argon|tig|mig|spot|metal|boru|sac)\s*kayna|kaynakçı|\bweld", re.I)}


def _means(firm: dict, word: str) -> bool:
    return bool(SENSE[word].search(" ".join([firm["name"], *firm["texts"]]))) if word in SENSE else True


def _ways(row: dict) -> list[list[set]]:
    """A topic in Turkish and in English; one of the two has to be complete in the firm's words."""
    return [words for text in dict.fromkeys((row["tr"], row["en"])) for _, words in firm_academics._topics(text.replace(",", " "))]


def _rarity(ways: list, size: int) -> float:
    each = [sum(math.log(size / (1 + max((_DF[c] for c in w), default=0))) for w in words) / len(words) for words in ways]
    return max(.5, min(each, default=.5))


def rank(asked: dict, sources: set[str] | None = None, cities: str = "", fields: set[str] | None = None) -> list[dict]:
    """Firms of the pool for a topic. "direct": the firm's own words carry the topic. "near": they carry a neighbouring field.
    "sector": only the sector it is registered under does."""
    known, firms_ = _firm_concepts(), pool()[0]
    places, size = split_list(cities), len(firms_)
    plan = []
    for kind, weight in (("terms", 1.0), ("same", .8), ("near", .4)):
        for r in asked[kind]:
            ways = _ways(r)
            if not ways:
                continue
            if kind != "terms":  # a neighbour that a large part of the pool carries says nothing
                hits = sum(1 for own, _ in known.values() if any(all(w & own for w in words) for words in ways))
                if hits > size * .03:
                    continue
            plan.append((kind, r["tr"], ways, weight * _rarity(ways, size)))
            if kind == "terms":  # "alüminyum döküm": a foundry that does not write "alüminyum" is still a neighbour
                for words in ways[:1]:
                    rare = {next(iter(w)): _rarity([[w]], size) for w in words} if len(words) > 1 else {}
                    for w in words if rare else ():
                        if rare[next(iter(w))] >= .75 * max(rare.values()) and sum(1 for own, _ in known.values() if w & own) <= size * .03:
                            name = next((x for x in r["tr"].split() if any(_concept(t) in w for t in _terms(x))), r["tr"])
                            plan.append(("near", name, [[w]], .45 * rare[next(iter(w))]))
    out = []
    for f in firms_:
        if sources and not sources & set(f["sources"]) or places and not places & set(f["cities"]):
            continue
        own, every = known[f["id"]]
        if fields:
            own = {_concept(t) for k in fields if k != "sector" for t in f["fields"].get(k, ())}
            every = own | ({_concept(t) for t in f["fields"].get("sector", ())} if "sector" in fields else set())
        score, labels, kinds, used = 0.0, [], set(), set()
        for kind, label, ways, weight in plan:
            mine = next((words for words in ways if all(w & own for w in words)), None)
            if (mine or label in SENSE) and not _means(f, label):
                continue
            wide = mine or next((words for words in ways if all(w & every for w in words)), None)
            if not wide:
                continue
            kinds.add(("near" if kind == "near" else "direct") if mine else "sector" if kind != "near" else "")
            if mine or kind != "near":
                score += weight * (1 if mine else .35)
                labels.append(label)
                used |= set().union(*wide)
        kinds.discard("")
        if kinds:
            kind = next(k for k in ("direct", "near", "sector") if k in kinds)
            out.append({"f": f, "kind": kind, "score": score * (1 if f["described"] else .9), "matched": labels, "used": used})
    order = {"direct": 0, "near": 1, "sector": 2}
    return sorted(out, key=lambda r: (order[r["kind"]], -r["score"], fold(r["f"]["name"])))


def _show(r: dict) -> dict:
    stems = [t for t in r["f"]["terms"] if _concept(t) in r["used"]]
    return firm_public(r["f"]) | {"kind": r["kind"], "score": round(r["score"], 2), "matched": list(dict.fromkeys(r["matched"]))[:6], "stems": stems,
                                  "why": snippet(r["f"], stems) if r["kind"] != "sector" else ""}


ROOM = {"direct": 80, "near": 40, "sector": 24}


async def firms(q: str, cities: str = "", sources: set[str] | None = None, limit: int = 0, exact: bool = False, title: bool = False,
                fields: set[str] | None = None) -> dict:
    asked, note = await understand(q, exact, title), ""
    rows = rank(asked, sources, cities, fields)
    if not rows and (cities or sources or fields):
        rows = rank(asked)
        note = "Seçtiğiniz süzgeçle firma çıkmadı; bütün iller ve kaynaklar gösteriliyor." if rows else ""
    counts = Counter(r["kind"] for r in rows)
    shown = [_show(r) for k in ROOM for r in [r for r in rows if r["kind"] == k][:ROOM[k]]]
    return {**asked, "items": shown[:limit] if limit else shown, "total": len(rows), "counts": counts, "note": note,
            "cities": Counter(c for r in rows if r["kind"] != "sector" for c in r["f"]["cities"][:1]).most_common(12)}


GROUPS = {"direct": "Doğrudan bu konuda çalışanlar", "near": "Yakın alanda çalışanlar", "sector": "Yalnız sektörü yakın olanlar"}


async def grouped(q: str, sources: set[str] | None = None, city: str = "", fields: set[str] | None = None, only: set[str] | None = None,
                  title: bool = False) -> dict:
    """The topic search in the shape of the suggestion pages (groups of firm cards)."""
    out = await firms(q, city, sources, title=title, fields=fields)
    groups = [{"tier": i, "label": label, "total": out["counts"].get(k, 0), "items": [f | {"tier": i, "by_sector": k == "sector"} for f in out["items"] if f["kind"] == k]}
              for i, (k, label) in enumerate(GROUPS.items()) if out["counts"].get(k)]
    if only:
        picked = rank_firms(match.firm_weights(out["terms"]), None, "", only=only)["groups"]
        groups = [g for g in picked if g["tier"] == "user"] + groups
    fixed = " ".join(f'“{x["from"]}” yerine “{x["to"]}” arandı.' for x in out["fixed"])
    return {"groups": groups, "total": sum(g["total"] for g in groups), "terms": [r["tr"] for r in out["terms"]], "near": [r["tr"] for r in out["near"]],
            "pool": len(pool()[0]), "note": " ".join(x for x in (fixed, out["note"]) if x)}


# ------------------------------------------------------------------ TÜBİTAK projects, company sites and open calls on the topic
def _phrases(asked: dict) -> list[str]:
    """What is asked in the project lists: the typed topics, then one that means the same and the closest neighbour."""
    typed = [r["tr"] for r in asked["terms"]][:3]
    new = lambda rows: [r["tr"] for r in rows if not any(fold(t) in fold(r["tr"]) for t in typed)][:1]  # noqa: E731
    return (typed + new(asked["same"]) + new(asked["near"]))[:3] if len(typed) == 1 else typed


async def projects(q: str, part: str, exact: bool = False) -> dict:
    phrases = _phrases(await understand(q, exact))
    return await (tubitak.topic_ardeb if part == "ardeb" else tubitak.topic_teydeb)(phrases) | {"asked": phrases}


# sites that write about firms but are not one
NOT_FIRM = re.compile(r"wikipedia|youtube|facebook|instagram|twitter|x\.com|pinterest|tiktok|sahibinden|hepsiburada|trendyol|n11|amazon|gittigidiyor|ciceksepeti|akakce|"
                      r"cimri|alibaba|aliexpress|made-in-china|indeed|kariyer|eleman|yenibiris|glassdoor|dergipark|academia|researchgate|sciencedirect|springer|"
                      r"wiley|mdpi|scribd|slideshare|docplayer|eksisozluk|medium\.com|blogspot|wordpress|haber|news|gazete|milliyet|hurriyet|sozluk|nedir|"
                      r"\.edu|\.gov|\.k12|\.bel\.|\.org|google|yandex|bing|quora|reddit|donanimhaber|technopat|europages|kompass|globalpiyasa|etsy|ebay")
CLAIM = re.compile(r"\büret|imalat|manufactur|tedarik|supplier|\bfirma|şirket|company|sanayi|a\.\s?ş|ltd|ürünlerimiz|hizmetlerimiz|hakkımızda", re.I)
WEB_FILE = ROOT / "data" / "konu-web"


async def web(q: str, exact: bool = False) -> dict:
    """Company pages outside our list: LinkedIn company pages and firms' own sites whose text carries the topic."""
    asked = await understand(q, exact)
    topic_ = asked["terms"][0]["tr"] if asked["terms"] else q
    path = WEB_FILE / (re.sub(r"[^a-z0-9]+", "-", fold(topic_))[:80] + ".json")
    if path.exists() and time.time() - path.stat().st_mtime < 60 * 24 * 3600:
        return json.loads(path.read_text(encoding="utf-8"))
    engines = ("serper", "ddgs") if config.SERPER_API_KEY else ("ddgs",)
    asks = [f"{topic_} üreticisi firma Türkiye", f"{topic_} imalatı sanayi ltd şti", f"site:linkedin.com/company {topic_} Türkiye"]
    parts = await asyncio.gather(*(websearch.web_results(a, k=10, providers=engines) for a in asks))
    out, seen = [], {_key(f["name"]): f["id"] for f in pool()[0]}
    hosts = set()
    for row in (r for part in parts for r in part):
        text, m = f'{row["title"]} {row["snippet"]}', re.match(r"https?://(?:www\.|tr\.)?([^/]+)", row["url"])
        host = (m.group(1) if m else "").lower()
        linkedin = re.search(r"linkedin\.com/company/([^/?#]+)", row["url"])
        if not host or not linkedin and ("linkedin" in host or NOT_FIRM.search(host)) or not tubitak._carries(text, topic_) or not linkedin and not CLAIM.search(text):
            continue
        name = re.split(r"\s[|–-]\s|: ", row["title"])[0].strip()[:90] if linkedin else host
        mark = linkedin.group(1) if linkedin else host
        if mark in hosts:
            continue
        hosts.add(mark)
        out.append({"name": name, "url": re.sub(r"[?&]srsltid=[^&]*", "", row["url"]), "text": row["snippet"][:260], "linkedin": bool(linkedin), "website": "" if linkedin else f"https://{host}",
                    "id": seen.get(_key(name), "") if linkedin else ""})
    out = {"items": out[:18], "topic": topic_}
    if out["items"]:
        WEB_FILE.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out


async def calls_near(q: str, exact: bool = False) -> dict:
    """Open calls whose text carries the topic, the typed one first."""
    asked, calls = await understand(q, exact), await all_calls()
    out = []
    for call in calls:
        have, score, labels, direct = _call_terms(call), 0.0, [], False
        for kind, weight in (("terms", 1.0), ("same", .8), ("near", .35)):
            for r in asked[kind]:
                hit = next((words for words in _ways(r) if all(any(c in have for c in w) for w in words)), None)
                if hit:
                    score += weight * sum(max(have.get(c, 0) for c in w) for w in hit) / len(hit)
                    labels.append(r["tr"])
                    direct |= kind != "near"
        if score:
            out.append({k: call.get(k) for k in ("id", "title", "url", "date", "source", "code")}
                       | {"score": round(score, 2), "matched": list(dict.fromkeys(labels))[:6], "direct": direct})
    out.sort(key=lambda c: (not c["direct"], -c["score"]))
    return {"items": out[:12], "checked": len(calls), "at": time.strftime("%d.%m.%Y"), "programs": programs.programs(), "contests": _contests_near(asked)}


def _contest_terms(contest: dict) -> dict[str, float]:
    return _call_terms({"id": contest["id"], "title": "", "terms": contest["terms"]})


def _contests_near(asked: dict, limit: int = 6) -> list[dict]:
    """TEKNOFEST contests whose subject list carries the topic or one of its neighbours."""
    out = []
    for contest in programs.contests():
        have, score, labels = _contest_terms(contest), 0.0, []
        for kind, weight in (("terms", 1.0), ("same", .8), ("near", .4)):
            for r in asked[kind]:
                if any(all(any(c in have for c in w) for w in words) for words in _ways(r)):
                    score += weight
                    labels.append(r["tr"])
        if score:
            out.append(programs.shape(contest, list(dict.fromkeys(labels)), score))
    return sorted(out, key=lambda c: (-c["score"], c["state"] != "open"))[:limit]


# ------------------------------------------------------------------ academics and universities
async def academics(q: str, cities: str = "", unis: set[str] | None = None, limit: int = 100, exact: bool = False) -> dict:
    asked = await understand(q, exact)
    rows = asked["terms"]
    places = split_list(cities)
    keep_ids = {u["id"] for u in universities.all_universities() if (not unis or u["id"] in unis) and (not places or u["city"] in places)}
    narrowed = bool(unis or places)
    uni_of = lambda p: match_university(p.get("institution") or "") or {}  # noqa: E731
    keep = (lambda p: uni_of(p).get("id") in keep_ids) if narrowed else None
    people, close, notes, inst = {}, {}, [], None
    if narrowed and len(keep_ids) <= 12:
        found = await universities.openalex_institutions(keep_ids)
        inst = found if len(found) == len(keep_ids) else None
    async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
        main, near = [r["en"] for r in rows + asked["same"]], [r["en"] for r in asked["near"]]
        await asyncio.gather(firm_academics.topic_search(client, main, None, people, notes, inst, strict=True),
                             firm_academics.topic_search(client, near, None, close, notes, inst, strict=True))
    label = {r["en"]: r["tr"] for k in ("terms", "same", "near") for r in asked[k]}

    def tidy(found: dict, kind: str) -> list[dict]:
        out = []
        for p in sorted(found.values(), key=lambda p: -p["score"]):
            if keep and not keep(p):
                continue
            named = [n for w in p["topic"] for n in w.get("named") or []]
            if kind == "near" and not named:  # a neighbouring word in an abstract is not enough to call it near
                continue
            u = uni_of(p)
            out.append(p | {"kind": kind, "matched": list(dict.fromkeys(label.get(n, n) for n in named)), "works": p["topic"], "city": u.get("city", ""),
                            "uni_id": u.get("id", ""), "institution": u.get("name") or p.get("institution") or "", "logo": u.get("logo", "")})
        return out
    first = tidy(people, "direct")
    second = tidy({k: p for k, p in close.items() if k not in people}, "near")
    found = first[:limit] + second[:max(0, 60 - len(first) // 2)]
    match.mark_saved(found)
    saved = match.saved_people(set(match.firm_weights(rows + asked["same"][:2])), keep, 30)
    ids = {p["id"] for p in saved}
    note = "" if found or saved else "Seçilen kurumda bu konuda yayın bulunamadı; il ya da üniversite seçimini genişletin."
    return {**asked, "items": [p for p in found if p.get("saved_id") not in ids], "saved": saved,
            "total": len(first) + len(second) + len(saved), "note": note or " ".join(dict.fromkeys(notes))}


async def unis(q: str, cities: str = "", limit: int = 60, exact: bool = False) -> dict:
    asked = await understand(q, exact)
    pseudo = {"name": "", "terms": set(), "fields": {}, "texts": [], "field_texts": {}}
    out = await universities.suggest_universities(pseudo, ", ".join(r["en"] for r in asked["terms"] + asked["same"][:3]), cities)
    return {**asked, "items": out["items"][:limit], "total": out["total"], "note": "" if out["items"] else
            "Seçilen ilde bu konuda yayını ya da patenti olan üniversite bulunamadı."}


# ------------------------------------------------------------------ ready team: firm + academic + university
async def team(q: str, cities: str = "", unis_: set[str] | None = None, limit: int = 8, exact: bool = False) -> dict:
    asked = await understand(q, exact)
    f, a, u, proven = await asyncio.gather(firms(q, cities, None, exact=exact), academics(q, cities, unis_, 60, exact), unis(q, cities, 60, exact),
                                           asyncio.wait_for(projects(q, "teydeb", exact), 14), return_exceptions=True)
    for x in (f, a, u):
        if isinstance(x, BaseException):
            raise x
    f["items"] = [x for x in f["items"] if x["kind"] != "sector"][:60] or f["items"]
    if not isinstance(proven, BaseException):  # a completed TÜBİTAK project is the strongest proof a firm can have
        have, places = {x["id"]: x for x in f["items"]}, split_list(cities)
        top = max((x["score"] for x in f["items"]), default=6)
        for p in proven["items"]:
            if not p["id"] or places and not places & set(p["cities"]):
                continue
            text = f'TÜBİTAK sanayi projesi: {p["projects"][0]["title"]}'
            if p["id"] in have:
                have[p["id"]].update(score=have[p["id"]]["score"] + top, why=text)
            else:
                f["items"].append(p | {"kind": "direct", "score": top * (1 + .1 * p["count"]), "matched": [r["tr"] for r in asked["terms"]][:3], "stems": [], "why": text})
                f["total"] += 1
        f["items"].sort(key=lambda x: -x["score"])
    if not a["items"] and not a["saved"] and cities:
        a = await academics(q, "", unis_, 60, exact)
        a["note"] = "Seçilen ilde bu konuda akademisyen bulunamadı; diğer illerden öneriliyor."
    by_uni = {x["id"]: x for x in u["items"]}
    past = universities.partners()[0]
    people = []
    top_saved = max((p["score"] for p in a["saved"]), default=1) or 1
    top_found = max((p["score"] for p in a["items"]), default=1) or 1
    for p, top in [(p, top_saved) for p in a["saved"]] + [(p, top_found) for p in a["items"]]:
        uni = match_university(p.get("institution") or "")
        if uni:
            people.append((p, uni, p["score"] / top))
    top_firm = max((x["score"] for x in f["items"]), default=1) or 1
    top_uni = max((x["score"] for x in u["items"]), default=1) or 1
    trios = []
    for firm in f["items"]:
        for p, uni, fit in people:
            joint = (past.get(uni["id"]) or {}).get(_key(firm["name"])) or []
            co = any(_key(n) == _key(firm["name"]) for n in p.get("partners") or [])
            same = uni["city"] and uni["city"] in firm["cities"]
            own = by_uni.get(uni["id"]) or {}
            covered = {_concept(t) for t in firm.get("stems") or []} | {fold(t) for t in p.get("matched") or []}
            score = 1.2 * firm["score"] / top_firm + 1.2 * fit + .6 * own.get("score", 0) / top_uni + .3 * bool(same) + .5 * bool(joint) + .8 * co \
                + .03 * min(len(covered), 8)
            trios.append((score, firm, p, uni, own, joint, co, same))
    trios.sort(key=lambda t: -t[0])
    out, used_f, used_p = [], Counter(), Counter()
    for score, firm, p, uni, own, joint, co, same in trios:
        pid = p.get("id") or p.get("openalex") or p["name"]
        if used_f[firm["id"]] or used_p[pid]:
            continue
        used_f[firm["id"]] += 1
        used_p[pid] += 1
        ties = ([f"{p['name']} ile {firm['name']} arasında ortak yayın var"] if co else []) \
            + [f"{uni['name']} ve {firm['name']} \"{x['title']}\" AB projesinde birlikte yer aldı ({x['year']})" for x in joint[:2]] \
            + ([f"İkisi de {uni['city']} ilinde"] if same else [])
        out.append({"firm": firm, "person": p, "university": {k: uni[k] for k in ("id", "name", "city", "logo")}
                    | {"publications": own.get("publications", 0), "works": (own.get("works") or [])[:2], "patents": (own.get("patents") or [])[:2]},
                    "ties": ties, "score": round(score, 2)})
        if len(out) >= limit:
            break
    notes = [x for x in (f["note"], a["note"], u["note"]) if x]
    return {**asked, "items": out, "notes": notes, "counts": {"firms": f["total"], "people": a["total"], "universities": u["total"]}}


# ------------------------------------------------------------------ open calls <-> academic
def _open(call: dict) -> bool:
    return not re.search(r"başvuru kapandı|yeni başvuruya kapalı", call.get("date") or "")


async def all_calls() -> list[dict]:
    out = match.hamle_calls()
    try:
        out = out + await match.calls()
    except httpx.HTTPError:
        pass
    return [c for c in out if _open(c)]


_CALL_TERMS: dict[str, dict] = {}


def _call_terms(call: dict) -> dict[str, float]:
    if call["id"] not in _CALL_TERMS:
        if len(_CALL_TERMS) > 500:
            _CALL_TERMS.clear()
        out: dict[str, float] = {}
        for text, w in ((call["title"], 3.0), (" ".join(call.get("terms") or []), 3.0), (call.get("text") or "", 1.0)):
            for t in set(_terms(text[:7000])):
                if t in match.FILLER:
                    continue
                c = _concept(t)
                out[c] = max(out.get(c, 0), w)
        _CALL_TERMS[call["id"]] = out
    return _CALL_TERMS[call["id"]]


async def calls_for(result: dict, limit: int = 12) -> dict:
    """Open calls near the academic's own work. At least three shared topics, one of them in the call's title or term list."""
    calls = await all_calls()
    mine: dict[str, tuple[float, str]] = {}
    for t, w in academic_terms(result).most_common(260):
        c = _concept(t)
        if c not in mine:
            mine[c] = (w, t)
    top = max((w for w, _ in mine.values()), default=1)
    df = Counter(c for call in calls for c in _call_terms(call))
    out = []
    for call in calls:
        terms = _call_terms(call)
        shared = sorted(((mine[c][0] / top) ** .5 * w * math.log(1 + len(calls) / df[c]), c) for c, w in terms.items() if c in mine)[::-1]
        head = [c for _, c in shared if terms[c] >= 3]
        if len(shared) < 3 or not head:
            continue
        out.append({k: call.get(k) for k in ("id", "title", "url", "date", "source", "code")}
                   | {"score": round(sum(s for s, _ in shared[:10]), 2), "matched": readable([mine[c][1] for _, c in shared], 6)})
    out.sort(key=lambda c: -c["score"])
    contests = []
    for contest in programs.contests():
        hits = [t for t in contest["terms"] if (c := {_concept(x) for x in _terms(t)}) and c <= set(mine)]
        if len(hits) >= 2:
            contests.append(programs.shape(contest, hits, sum(max(mine[_concept(x)][0] for x in _terms(t)) for t in hits)))
    contests.sort(key=lambda c: -c["score"])
    return {"items": out[:limit], "checked": len(calls), "at": time.strftime("%d.%m.%Y"), "programs": programs.programs(), "contests": contests[:6],
            "note": "" if out else f"Açık {len(calls)} çağrının hiçbiri bu akademisyenin konularıyla yeterince örtüşmüyor."}
