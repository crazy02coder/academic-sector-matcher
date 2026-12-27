"""Search that starts from a topic: firms, universities or academics that worked on it, ready teams and open calls."""
from __future__ import annotations

import asyncio
import math
import re
import time
from collections import Counter

import httpx

from . import firm_academics, iz, match, pipeline, universities
from .config import USER_AGENT
from .opportunities import match_university
from .suggest import _concept, _key, _terms, academic_terms, readable, split_list, weigh
from .text import fold


async def terms_of(q: str) -> list[dict]:
    """A comma separated list is taken as typed; a sentence is turned into topics first."""
    q = " ".join(q.split())
    if len(q) > 70 and q.count(",") < 2:
        found = await match.extract(q)
        if found["terms"]:
            return await match.pair_terms(found["terms"], {r["tr"]: r["en"] for r in found["pairs"]})
    return await match.pair_terms([t.strip() for t in q.split(",") if t.strip()][:8])


def _flat(firms: dict, limit: int) -> list[dict]:
    return sorted((f for g in firms.get("groups") or [] for f in g["items"]), key=lambda f: -f["score"])[:limit]


async def firms(q: str, cities: str = "", sources: set[str] | None = None, limit: int = 60) -> dict:
    rows = await terms_of(q)
    out = match.rank_for(rows, sources, cities)
    return {"terms": rows, "items": _flat(out, limit), "total": out["total"], "note": out.get("loose", "")}


async def academics(q: str, cities: str = "", unis: set[str] | None = None, limit: int = 60) -> dict:
    rows = await terms_of(q)
    places = split_list(cities)
    keep_ids = {u["id"] for u in universities.all_universities() if (not unis or u["id"] in unis) and (not places or u["city"] in places)}
    narrowed = bool(unis or places)
    uni_of = lambda p: match_university(p.get("institution") or "") or {}  # noqa: E731
    keep = (lambda p: uni_of(p).get("id") in keep_ids) if narrowed else None
    people, notes, inst = {}, [], None
    if narrowed and len(keep_ids) <= 12:
        found = await universities.openalex_institutions(keep_ids)
        inst = found if len(found) == len(keep_ids) else None
    async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
        english = [r["en"] for r in rows]
        await firm_academics.topic_search(client, english, None, people, notes, inst)
        if len(people) < 6:
            await firm_academics.topic_search(client, [w for t in english for w in t.split() if len(w) > 3][:8], None, people, notes, inst)
    found = sorted(people.values(), key=lambda p: -p["score"])
    if keep:
        found = [p for p in found if keep(p)]
    for p in found[:limit]:
        named = {n for w in p["topic"] for n in w.get("named") or []}
        u = uni_of(p)
        p |= {"matched": [r["tr"] for r in rows if r["en"] in named], "works": p["topic"], "city": u.get("city", ""), "uni_id": u.get("id", ""),
              "logo": u.get("logo", "")}
    match.mark_saved(found[:limit])
    saved = match.saved_people(set(match.firm_weights(rows)), keep, 30)
    ids = {p["id"] for p in saved}
    note = "" if found or saved else "Seçilen kurumda bu konuda yayın bulunamadı; il ya da üniversite seçimini genişletin."
    return {"terms": rows, "items": [p for p in found[:limit] if p.get("saved_id") not in ids], "saved": saved,
            "total": len(found) + len(saved), "note": note or " ".join(notes)}


async def unis(q: str, cities: str = "", limit: int = 40) -> dict:
    rows = await terms_of(q)
    pseudo = {"name": "", "terms": set(match.firm_weights(rows)), "fields": {}, "texts": [], "field_texts": {}}
    out = await universities.suggest_universities(pseudo, ", ".join(r["en"] for r in rows), cities, fetch_missing=False)
    return {"terms": rows, "items": out["items"][:limit], "total": out["total"], "note": "" if out["items"] else
            "Seçilen ilde bu konuda yayını ya da patenti olan üniversite bulunamadı."}


# ------------------------------------------------------------------ ready team: firm + academic + university
async def team(q: str, cities: str = "", unis_: set[str] | None = None, limit: int = 6) -> dict:
    rows = await terms_of(q)
    text = ", ".join(r["tr"] for r in rows)
    f, a, u = await asyncio.gather(firms(text, cities, None, 40), academics(text, cities, unis_, 60), unis(text, cities, 40))
    if not a["items"] and not a["saved"] and cities:
        a = await academics(text, "", unis_, 60)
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
    return {"terms": rows, "items": out, "notes": notes, "counts": {"firms": f["total"], "people": a["total"], "universities": u["total"]}}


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
    return {"items": out[:limit], "checked": len(calls), "at": time.strftime("%d.%m.%Y"),
            "note": "" if out else f"Açık {len(calls)} çağrının hiçbiri bu akademisyenin konularıyla yeterince örtüşmüyor."}
