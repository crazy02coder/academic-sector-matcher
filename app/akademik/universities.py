"""Üniversite ↔ firma eşleştirme. Üniversitenin konu profili: başvuru sahibi olduğu patentler (EPO).

Üniversite → Firma: patent başlıkları, özetleri ve IPC sınıfları firma havuzunda puanlanır (suggest.rank_firms).
Firma → Üniversite: firmanın terimleri her üniversitenin patent profiliyle karşılaştırılır; ek olarak OpenAlex'te bu
konularda Türkiye'den yayın yapan üniversitelerin yayın sayısı gösterilir.
"""
from __future__ import annotations

import asyncio
import json
import math
import re
from collections import Counter
from functools import lru_cache

import httpx

from . import patents
from .config import OPENALEX_PARAMS, PROJECT, ROOT, USER_AGENT
from .suggest import _concept, _key, _terms, nearest_firms, patent_text, pool_key, rank_firms, readable, weigh
from .text import fold

OPENALEX = "https://api.openalex.org"


@lru_cache(maxsize=1)
def all_universities() -> list[dict]:
    rows = json.loads((PROJECT / "data" / "universiteler.json").read_text(encoding="utf-8"))["universities"]
    for u in rows:  # YÖK's own picture server does not answer browsers; the site serves the logo itself
        u["logo"] = f"/api/uni-logo/{u['id']}"
    return rows


def by_id(uid: str) -> dict | None:
    return next((u for u in all_universities() if u["id"] == uid), None)


def cities() -> list[str]:
    return sorted({u["city"] for u in all_universities() if u["city"]}, key=fold)


def search(q: str = "", city: str = "") -> list[dict]:
    q = fold(q)
    out = [u for u in all_universities() if (not q or q in fold(u["name"])) and (not city or u["city"] == city)]
    for u in out:
        cached = patents._cache_load(f"uni-{u['id']}")
        u["patents"] = None if cached is None else cached["total"]
    return sorted(out, key=lambda u: (u["kind"] != "Devlet", fold(u["name"])))


async def uni_patents(u: dict) -> dict:
    return await patents.university_patents(u["raw"], u["id"])


def uni_terms(pats: dict) -> Counter:
    return weigh([(patent_text(p), 1) for p in pats.get("items") or []], "universite university")


@lru_cache(maxsize=1)
def partners() -> tuple[dict, dict]:
    """Who worked with whom in EU projects (CORDIS): university → {firm key: projects} and firm key → {university: projects}."""
    from .opportunities import cordis, match_university
    unis: dict[str, dict] = {}
    firms: dict[str, dict] = {}
    names: dict[str, str] = {}
    for p in ((cordis() or {}).get("projects") or {}).values():
        ids, keys = set(), {}
        for o in p["orgs"]:
            if o["country"] != "TR":
                continue
            if o.get("type") == "HES":
                if o["name"] not in names:
                    names[o["name"]] = (match_university(o["name"]) or {}).get("id", "")
                ids.add(names[o["name"]])
            else:
                keys[pool_key(o["name"])] = o["name"]
        ids.discard("")
        row = {"title": p.get("acronym") or p["title"], "full": p["title"], "year": str(p.get("start") or "")[:4], "url": p["url"]}
        for uid in ids:
            for key, name in keys.items():
                unis.setdefault(uid, {}).setdefault(key, []).append(row | {"firm": name})
                firms.setdefault(key, {}).setdefault(uid, []).append(row)
    return unis, firms


def uni_projects(uid: str) -> list[dict]:
    """EU projects the university took part in."""
    from .opportunities import cordis, match_university
    out = []
    for p in ((cordis() or {}).get("projects") or {}).values():
        if any(o["country"] == "TR" and o.get("type") == "HES" and _is_uni(o["name"], uid) for o in p["orgs"]):
            out.append({"title": p["title"], "acronym": p.get("acronym") or "", "year": str(p.get("start") or "")[:4], "url": p["url"],
                        "text": p.get("objective") or ""})
    return sorted(out, key=lambda x: x["year"], reverse=True)


@lru_cache(maxsize=4096)
def _is_uni(name: str, uid: str) -> bool:
    from .opportunities import match_university
    return (match_university(name) or {}).get("id") == uid


_VOLUME: dict[str, dict] = {}


async def uni_volume(uid: str) -> dict:
    """Publication volume of the university: AkademikIz facts when it runs, else the OpenAlex institution record."""
    if uid in _VOLUME:
        return _VOLUME[uid]
    from . import iz
    out: dict = {}
    if iz.available():
        try:
            name = (by_id(uid) or {}).get("name", "")
            iz_id = await asyncio.to_thread(iz.university_id, name, uid)
            facts = await asyncio.to_thread(iz.get, f"/api/universities/{iz_id}/facts", 25) if iz_id else {}
            r = facts.get("research") or {}
            out = {"works": r.get("works"), "citations": r.get("citations"), "h_index": r.get("h_index"), "trend": r.get("trend") or [],
                   "topics": r.get("topics") or [], "partners": r.get("partners") or [], "scale": facts.get("scale") or {},
                   "identity": facts.get("identity") or {}, "source": "OpenAlex (AkademikIz)"}
        except iz.IzError:
            out = {}
    if not out.get("works"):
        inst = await openalex_institutions({uid})
        if inst:
            try:
                async with httpx.AsyncClient(timeout=20, headers={"User-Agent": USER_AGENT}) as client:
                    r = await client.get(f"{OPENALEX}/institutions/{inst[0]}", params={
                        "select": "id,works_count,cited_by_count,summary_stats,counts_by_year", **OPENALEX_PARAMS})
                d = r.json() if r.status_code == 200 else {}
            except (httpx.HTTPError, ValueError):
                d = {}
            if d:
                out |= {"works": d.get("works_count"), "citations": d.get("cited_by_count"), "h_index": (d.get("summary_stats") or {}).get("h_index"),
                        "trend": [{"year": x.get("year"), "works": x.get("works_count")} for x in d.get("counts_by_year") or []][::-1], "source": "OpenAlex"}
    if out.get("works"):
        _VOLUME[uid] = out
    return out


_TOPICS: dict[str, list] = {}


async def uni_topics(u: dict) -> list[tuple[str, int, bool]]:
    """Üniversitenin son 8 yıldaki yayınlarının OpenAlex konu başlıkları: (konu, yayın sayısı, sosyal bilim mi).
    Kurum kaydı adıyla bulunur; iki group_by isteği (sosyal bilim dışı / sosyal bilim). Bellekte saklanır."""
    if u["id"] in _TOPICS:
        return _TOPICS[u["id"]]
    import time
    inst = await openalex_institutions({u["id"]})
    out: list[tuple[str, int, bool]] = []
    if inst:
        base = f"authorships.institutions.id:{inst[0]},publication_year:>{int(time.strftime('%Y')) - 9}"
        async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
            ask = lambda flt: client.get(f"{OPENALEX}/works", params={"filter": flt, "group_by": "primary_topic.id",
                                                                       "per-page": 200, **OPENALEX_PARAMS})
            try:
                r1, r2 = await ask(base + NO_SOCIAL), await ask(base + ",primary_topic.domain.id:2")
                if r1.status_code == 400:  # alan filtresi kabul edilmezse hepsi tek listede, sosyal ayrımı yapılmaz
                    r1, r2 = await ask(base), None
                for r, social in ((r1, False), (r2, True)):
                    if r is not None and r.status_code == 200:
                        out += [(g.get("key_display_name") or "", g.get("count", 0), social)
                                for g in r.json().get("group_by") or [] if g.get("key_display_name")]
            except httpx.HTTPError:
                out = []
    out.sort(key=lambda x: -x[1])
    _TOPICS[u["id"]] = out[:60]
    return _TOPICS[u["id"]]


def _merge_weights(pat: Counter, topics: list[tuple[str, int, bool]]) -> Counter:
    """Patent terimleri + yayın konuları. Sosyal bilim konuları hafif (×0.3); yayın tarafı patentleri bastırmasın diye
    en güçlü yayın terimi en güçlü patent teriminin %70'ine ölçeklenir. Patent yoksa yalnız yayınlar kullanılır."""
    import math
    pub = weigh([(name, (.3 if social else 1) * math.log1p(n)) for name, n, social in topics], "universite university")
    if not pub:
        return pat
    if not pat:
        return pub
    k = .7 * max(pat.values()) / max(pub.values())
    out = Counter(pat)
    for t, w in pub.items():
        out[t] += w * k
    return out


async def suggest_firms(uid: str, sources: set[str] | None, city: str, q: str = "", fields: set[str] | None = None,
                        only: set[str] | None = None, title: bool = False) -> dict:
    u = by_id(uid)
    pats = patents._cache_load(f"uni-{uid}")
    if q.strip():
        from .topic import grouped
        out = await grouped(q, sources, city, fields, only, title)
        past = partners()[0].get(uid) or {}
        for g in out["groups"]:
            for f in g["items"]:
                f["past"] = (past.get(_key(f["name"])) or [])[:4]
        return out | {"university": u, "patent_total": (pats or {}).get("total")}
    if pats is None:  # the background reader takes it next; publications and projects answer meanwhile
        patents.want(uid)
        pats = {"items": [], "total": 0}
    topics = await uni_topics(u)
    projects = uni_projects(uid)
    past = partners()[0].get(uid) or {}
    weights = _merge_weights(uni_terms(pats), topics)
    own = weigh([(p["title"], 1) for p in projects], "universite university")
    if own:
        k = .6 * (max(weights.values()) if weights else 1) / max(own.values())
        for t, w in own.items():
            weights[t] += w * k
    if not weights:
        return {"groups": [], "total": 0, "terms": [], "university": u, "patent_total": pats["total"],
                "note": "Bu üniversitenin patenti yok ve OpenAlex'te yayın konusu bulunamadı; arama anahtarı yazın."}
    out = rank_firms(weights, sources, city, fields=fields, only=only, past=past)
    if not out["total"]:
        out = nearest_firms(weights, sources, city, fields)
    basis = {"patents": pats["total"], "topics": [{"name": n, "count": c} for n, c, _ in topics[:12]],
             "projects": len(projects), "partners": len(past)}
    # Kanıt: her firma için en çok örtüşen patentler ve eşleşen yayın konuları
    for g in out["groups"]:
        for f in g["items"]:
            hit = set(f.get("stems") or [])
            f["patents"] = _matching_patents(pats, hit)
            f["topics"] = [name for name, _, social in topics if not social and hit & set(weigh([(name, 1)]))][:3]
    return out | {"university": u, "patent_total": pats["total"], "topic_total": len(topics), "basis": basis}


def _matching_patents(pats: dict, terms: set[str], n: int = 3) -> list[dict]:
    """Konu terimlerinden en az ikisini (tek terim varsa onu) taşıyan patentler; tek genel kelimeyle eşleşen gösterilmez."""
    need = 2 if len(terms) >= 2 else 1
    scored = []
    for p in pats.get("items") or []:
        hit = terms & set(weigh([(patent_text(p), 1)]))
        if len(hit) >= need:
            scored.append((len(hit), p))
    return [p | {"hit": readable(sorted(terms & set(weigh([(patent_text(p), 1)]))), 5)}
            for _, p in sorted(scored, key=lambda x: -x[0])[:n]]


def _search(query: str) -> str:
    terms = [t.strip() for t in query.split(",") if t.strip()][:8]
    return " OR ".join(f'"{t}"' if " " in t else t for t in terms)


NO_SOCIAL = ",primary_topic.domain.id:!2"  # OpenAlex alanı 2 = Social Sciences


def _social_ok(query: str) -> bool:
    """Firma terimleri sosyal bilim ağırlıklı mı (kural firm_academics ile aynı)."""
    from .firm_academics import _social_ok as ok
    return ok([t.strip() for t in query.split(",") if t.strip()])


async def _uni_works(query: str, ids: dict[str, str], per: int = 6) -> dict[str, list[dict]]:
    """Önerilen üniversitelerin bu konudaki örnek yayınları — tek OpenAlex isteğiyle (kurum kimlikleri OR'lanır).
    ids: üniversite kimliği → OpenAlex kurum kimliği."""
    if not ids or not _search(query):
        return {}
    import time
    back = {v: k for k, v in ids.items()}
    try:
        async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
            r = await client.get(f"{OPENALEX}/works", params={
                "search": _search(query),
                "filter": f"authorships.institutions.id:{'|'.join(list(back)[:50])},publication_year:>{int(time.strftime('%Y')) - 9}",
                "per-page": 200, "select": "id,display_name,publication_year,doi,authorships,primary_topic", **OPENALEX_PARAMS})
    except httpx.HTTPError:
        return {}
    if r.status_code != 200:
        return {}
    out: dict[str, list[dict]] = {}
    social = _social_ok(query)
    for w in r.json().get("results") or []:
        if not w.get("display_name"):
            continue
        if not social and ((w.get("primary_topic") or {}).get("domain") or {}).get("display_name") == "Social Sciences":
            continue
        names: dict[str, list[str]] = {}  # üniversite → bu yayındaki o üniversiteden yazarlar
        for a in w.get("authorships") or []:
            for inst in a.get("institutions") or []:
                uid = back.get((inst.get("id") or "").rsplit("/", 1)[-1])
                if uid:
                    names.setdefault(uid, []).append((a.get("author") or {}).get("display_name") or "")
        for uid, who in names.items():
            if len(out.setdefault(uid, [])) < per:
                out[uid].append({"title": w["display_name"], "year": w.get("publication_year"), "url": w.get("doi") or w["id"],
                                 "authors": [x for x in dict.fromkeys(who) if x][:3]})
    return out


_OA_INST: dict[str, str] = {}
OA_FILE = ROOT / "data" / "openalex-kurumlar.json"
OA_RENAMED = {"İstanbul Bilim Üniversitesi": "demiroglu-bilim-universitesi",
              "Adana Science and Technology University": "adana-alparslan-turkes-bilim-ve-teknoloji-universitesi"}  # OpenAlex still lists the former names


async def _oa_map() -> dict[str, str]:
    """Our universities and their OpenAlex ids, read once for the whole country and kept for sixty days."""
    import time
    if len(_OA_INST) > 100:
        return _OA_INST
    try:
        if time.time() - OA_FILE.stat().st_mtime < 60 * 24 * 3600:
            _OA_INST.update(json.loads(OA_FILE.read_text(encoding="utf-8")))
            return _OA_INST
    except (OSError, ValueError):
        pass
    from .links import uni_of_name
    found: dict[str, str] = {}
    try:
        async with httpx.AsyncClient(timeout=30, headers={"User-Agent": USER_AGENT}) as client:
            pages = await asyncio.gather(*(client.get(f"{OPENALEX}/institutions", params={
                "filter": "country_code:TR", "sort": "works_count:desc", "per-page": 200, "page": n, "select": "id,display_name,display_name_alternatives", **OPENALEX_PARAMS}) for n in (1, 2, 3)))
        rows = [x for r in pages if r.status_code == 200 for x in r.json().get("results") or []]
        rows = [x for x in rows if x.get("display_name") and "hosp" not in fold(x["display_name"]) and "hastane" not in fold(x["display_name"])]
        plain = lambda t: re.sub(r"^tc|[^a-z0-9]", "", fold(t))  # noqa: E731
        ours, used = {plain(u["name"]): u["id"] for u in all_universities()} | {plain(k): v for k, v in OA_RENAMED.items()}, set()
        names = lambda x: [x["display_name"], *(x.get("display_name_alternatives") or [])]  # noqa: E731
        # the exact name first, then the English form of the main name, then the other names OpenAlex lists
        for find in (lambda x: next((ours[plain(t)] for t in names(x) if plain(t) in ours), None),
                     lambda x: (uni_of_name(x["display_name"]) or {}).get("id"),
                     lambda x: next((m["id"] for t in names(x)[1:] if (m := uni_of_name(t))), None)):
            for x in rows:
                oid = x["id"].rsplit("/", 1)[-1]
                if oid not in used and (uid := find(x)) and uid not in found:
                    found[uid] = oid
                    used.add(oid)
    except (httpx.HTTPError, ValueError):
        return _OA_INST
    if len(found) > 100:
        OA_FILE.parent.mkdir(parents=True, exist_ok=True)
        OA_FILE.write_text(json.dumps(found), encoding="utf-8")
    _OA_INST.update(found)
    return _OA_INST


async def openalex_institutions(uids: set[str]) -> list[str]:
    """YÖK üniversitesi → OpenAlex kurum kimliği (ülke listesi, yoksa ad araması); bellekte ve dosyada saklanır."""
    await _oa_map()
    out = []
    async with httpx.AsyncClient(timeout=30, headers={"User-Agent": USER_AGENT}) as client:
        for uid in list(uids)[:12]:
            if uid not in _OA_INST:
                u = by_id(uid)
                if not u:
                    continue
                try:
                    r = await client.get(f"{OPENALEX}/institutions", params={
                        "search": u["name"], "filter": "country_code:TR", "per-page": 5, "select": "id,display_name", **OPENALEX_PARAMS})
                    rows = r.json().get("results") or [] if r.status_code == 200 else []
                except httpx.HTTPError:
                    rows = []
                counts = {fold(x.get("display_name") or ""): (1, (x.get("id") or "").rsplit("/", 1)[-1]) for x in rows}
                _OA_INST[uid] = _uni_pubs(u, counts)[1]
            if _OA_INST.get(uid):
                out.append(_OA_INST[uid])
    return out


async def _openalex_counts(query: str) -> dict[str, tuple[int, str]]:
    """Firma terimleriyle son 8 yılda Türkiye'deki kurumların yayın sayısı ve OpenAlex kurum kimliği (group_by)."""
    terms = [t.strip() for t in query.split(",") if t.strip()][:8]
    if not terms:
        return {}
    import time
    base = f"institutions.country_code:TR,publication_year:>{int(time.strftime('%Y')) - 9}"
    async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
        ask = lambda flt: client.get(f"{OPENALEX}/works", params={
            "search": " OR ".join(f'"{t}"' if " " in t else t for t in terms), "filter": flt,
            "group_by": "authorships.institutions.id", "per-page": 200, **OPENALEX_PARAMS})
        r = await ask(base + ("" if _social_ok(query) else NO_SOCIAL))
        if r.status_code == 400:  # alan filtresi kabul edilmezse sayılar eski sorguyla alınır (yayın etkisi kaybolmasın)
            r = await ask(base)
    if r.status_code != 200:
        return {}
    return {fold(g.get("key_display_name") or ""): (g.get("count", 0), (g.get("key") or "").rsplit("/", 1)[-1])
            for g in r.json().get("group_by") or []}


def _uni_pubs(u: dict, counts: dict[str, tuple[int, str]]) -> tuple[int, str]:
    """OpenAlex kurum adı (çoğu İngilizce) ↔ YÖK adı: ayırt edici kelimelerin hepsi geçen en büyük sayı ve kurum kimliği."""
    words = set(patents._norm(u["raw"]).split()) - patents.UNI_WORDS
    tr_en = {"teknik": "technical", "dogu": "east", "orta": "middle", "bogazici": "bogazici"}
    best = (0, "")
    for name, (n, oid) in counts.items():
        names = set(patents._norm(name).split())
        if (words <= names or {tr_en.get(w, w) for w in words} <= names) and n > best[0]:
            best = (n, oid)
    return best


_PATENT_SETS: dict[str, tuple[float, list]] = {}
_ANSWERS: dict[tuple, tuple[float, dict]] = {}


def _patent_sets(uid: str) -> list[tuple[set, dict]] | None:
    """Concepts of each patent of a university; read again only when its file changes. None: not collected yet."""
    path = patents.CACHE_DIR / f"uni-{uid}.json"
    try:
        at = path.stat().st_mtime
        if uid not in _PATENT_SETS or _PATENT_SETS[uid][0] != at:
            items = json.loads(path.read_text(encoding="utf-8")).get("items") or []
            _PATENT_SETS[uid] = (at, [({_concept(t) for t in _terms(patent_text(p))}, p) for p in items])
    except (OSError, ValueError):
        return None
    return _PATENT_SETS[uid][1]


async def suggest_universities(firm: dict, query: str, city: str, basis: set[str] | None = None, fields: set[str] | None = None,
                               only: set[str] | None = None) -> dict:
    """Universities for the topics of the box: how much they publish on them, which patents carry them, and past joint projects.
    city: one or more provinces. only: universities the user named; they are listed apart, whatever their score."""
    import time
    from .firm_academics import _topics
    key = (firm.get("id") or firm.get("name"), query, city, frozenset(basis or ()), frozenset(only or ()))
    hit = _ANSWERS.get(key)
    if hit and time.time() - hit[0] < 3600:
        return hit[1]
    use_pat, use_pub = not basis or "patent" in basis, not basis or "publication" in basis
    cities_, only = {x.strip() for x in (city or "").split(",") if x.strip()}, only or set()
    topics = _topics(query)
    counts, oa = (await asyncio.gather(_openalex_counts(query), _oa_map())) if use_pub else ({}, {})
    by_oa, taken = {oid: n for n, oid in counts.values()}, set(oa.values())
    loose = {name: v for name, v in counts.items() if v[1] not in taken}  # names that belong to no known university id
    together = partners()[1].get(_key(firm.get("name") or "")) or {}
    rows, mine = [], []
    for u in all_universities():
        picked = u["id"] in only
        if cities_ and u["city"] not in cities_ and not picked:
            continue
        sets = _patent_sets(u["id"])
        hits: dict[str, int] = {}
        ev = []
        for have, p in (sets or []) if use_pat else []:
            named = [label for label, words in topics if all(w & have for w in words)]
            if named:
                ev.append((len(named), p | {"hit": named[:4]}))
                for label in named:
                    hits[label] = hits.get(label, 0) + 1
        oid = oa.get(u["id"], "")
        pubs, oid = (by_oa.get(oid, 0), oid) if oid else _uni_pubs(u, loose)
        joint = together.get(u["id"]) or []
        score = 1.1 * math.log10(1 + pubs) + 1.2 * math.log2(1 + len(ev)) + (2 + min(len(joint), 4) / 2 if joint else 0)
        if score <= .3 and not picked:
            continue
        ev.sort(key=lambda x: (-x[0], -int(str(x[1].get("year") or 0)[:4] or 0)))
        (mine if picked else rows).append({"id": u["id"], "name": u["name"], "city": u["city"], "kind": u["kind"], "logo": u["logo"], "website": u["website"],
                                           "score": round(score, 2), "matched": sorted(hits, key=lambda k: -hits[k])[:6], "patents": [p for _, p in ev[:6]],
                                           "patent_hits": len(ev), "past": joint[:4], "patent_total": None if sets is None else len(sets), "publications": pubs, "oa": oid})
    rows.sort(key=lambda r: -r["score"])
    mine.sort(key=lambda r: -r["score"])
    shown = [r for r in mine + rows[:49] if r["publications"] and r["oa"]][:50]
    works = await _uni_works(query, {r["id"]: r["oa"] for r in shown}) if use_pub and shown else {}
    for r in mine + rows:
        r["works"] = works.get(r["id"], [])
        for w in r["works"]:
            have = {_concept(t) for t in _terms(w["title"])}
            r["matched"] += [label for label, words in topics if label not in r["matched"] and all(x & have for x in words)]
        r["matched"] = r["matched"][:6]
        if r["patent_total"] is None:
            patents.want(r["id"])
    out = {"items": rows[:60], "total": len(rows), "picked": mine, "notes": [], "query": query}
    if len(_ANSWERS) > 300:
        _ANSWERS.clear()
    if rows:
        _ANSWERS[key] = (time.time(), out)
    return out


async def works(u: dict, q: str = "", page: int = 1) -> dict:
    """Publications of the university: the most cited of the last five years, or the ones on a topic."""
    import time
    inst = await openalex_institutions({u["id"]})
    if not inst:
        return {"items": [], "total": 0, "page": page, "per": 25}
    ask = re.sub(r'[,|:"]', " ", q).strip()
    flt = f"authorships.institutions.id:{inst[0]},publication_year:>{int(time.strftime('%Y')) - (9 if ask else 6)}" + (f",title_and_abstract.search:{ask}" if ask else "")
    async with httpx.AsyncClient(timeout=30, headers={"User-Agent": USER_AGENT}) as client:
        r = await client.get(f"{OPENALEX}/works", params={"filter": flt, "sort": "cited_by_count:desc", "per-page": 25, "page": page,
                                                          "select": "id,display_name,publication_year,doi,cited_by_count,keywords,primary_topic,authorships", **OPENALEX_PARAMS})
    r.raise_for_status()
    d = r.json()
    items = [{"title": w["display_name"], "year": w.get("publication_year"), "url": w.get("doi") or w["id"], "citations": w.get("cited_by_count") or 0,
              "keywords": [k.get("display_name") for k in w.get("keywords") or [] if k.get("display_name")][:5], "area": (w.get("primary_topic") or {}).get("display_name") or "",
              "authors": [(a.get("author") or {}).get("display_name") for a in w.get("authorships") or []
                          if any((i.get("id") or "").endswith("/" + inst[0]) for i in a.get("institutions") or [])][:4]}
             for w in d.get("results") or [] if w.get("display_name")]
    return {"items": items, "total": (d.get("meta") or {}).get("count") or 0, "page": page, "per": 25}
