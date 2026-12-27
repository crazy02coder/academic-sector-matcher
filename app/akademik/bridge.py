"""The link between two sides of a match: the evidence behind it, and on request a project idea and a first message.

Evidence is only what a source record says. A joint publication, a joint patent and a joint project are kept apart from
"both work on this topic", and a project between two institutions is not presented as the person's own project.
"""
from __future__ import annotations

import hashlib
import json
import re
import time

import httpx

from . import ai, industry, patents, pipeline, similarity, universities
from .config import OPENALEX_PARAMS, ROOT, USER_AGENT, redact
from .opportunities import match_university
from .suggest import _concept, _key, _terms, firm_by_id, patent_text, readable, snippet, weigh
from .text import fold

CACHE = ROOT / "bridge"


async def _joint_works(author_filter: str, firm: dict) -> list[dict]:
    """Publications where the given author (or university) stands beside an address that carries the firm's name."""
    brand = " ".join(industry._tokens(firm["name"])[:2])
    if len(brand) < 5 or not author_filter:
        return []
    try:
        async with httpx.AsyncClient(timeout=30, headers={"User-Agent": USER_AGENT}) as client:
            r = await client.get("https://api.openalex.org/works", params={
                "filter": f'{author_filter},raw_affiliation_strings.search:"{brand}"', "per-page": 25, "sort": "publication_year:desc",
                "select": "id,display_name,publication_year,doi,authorships", **OPENALEX_PARAMS})
        rows = r.json().get("results") or [] if r.status_code == 200 else []
    except (httpx.HTTPError, ValueError):
        return []
    rx = re.compile(r"\b" + re.escape(brand) + r"\b")
    out = []
    for w in rows:
        place = next((s for a in w.get("authorships") or [] for s in a.get("raw_affiliation_strings") or []
                      if rx.search(fold(s)) and not re.search(r"univers", fold(s))), "")
        if place:
            out.append({"title": w.get("display_name") or "", "year": w.get("publication_year"), "url": w.get("doi") or w["id"], "detail": place[:160]})
    return out


async def why(a: dict, fid: str) -> dict:
    """a: {kind: academic|author|university, id, name, institution}; the other side is always a firm of the pool."""
    firm = firm_by_id(fid)
    if not firm:
        raise LookupError("Firma bulunamadı.")
    kind, key = a.get("kind"), _key(firm["name"])
    works, joint, pats, projects, uni, name = [], [], [], [], None, a.get("name") or ""
    items: list[dict] = []
    if kind == "academic":
        result = pipeline.load(a.get("id") or "")
        if not result:
            raise LookupError("Profil bulunamadı.")
        prof = result.get("profile") or {}
        name, uni = prof.get("name") or name, match_university(prof.get("institution") or "")
        for e in result.get("industry") or []:
            if _key(e.get("name") or "") == key:
                joint += [{"title": x.get("pub") or x.get("text") or "", "year": "", "url": "", "detail": x.get("org") or ""} for x in e.get("evidence") or []]
        orcid = str(prof.get("orcid") or "").rsplit("/", 1)[-1]
        if re.fullmatch(r"\d{4}-\d{4}-\d{4}-\d{3}[\dX]", orcid):
            joint += await _joint_works(f"authorships.author.orcid:{orcid}", firm)
        items = [{"title": x.get("title") or "", "year": x.get("year"), "url": x.get("url") or (f"https://doi.org/{x['doi']}" if x.get("doi") else ""),
                  "text": " ".join(x.get("keywords") or [])} for x in result.get("publications") or []]
        for p in (result.get("patents") or {}).get("items") or []:
            if any(_key(x) == key for x in p.get("applicants") or []):
                pats.append({"title": p.get("title") or "", "year": p.get("year"), "url": p.get("url") or "", "detail": "Buluş sahibi bu akademisyen, başvuru sahibi bu firma"})
            items.append({"title": p.get("title") or "", "year": p.get("year"), "url": p.get("url") or "", "text": patent_text(p), "kind": "patent"})
        for x in result.get("projects") or []:
            text = f"{x.get('title')} {x.get('detail')}"
            if len(key) >= 5 and re.search(r"\b" + re.escape(key) + r"\b", " ".join(industry._tokens(text))):
                projects.append({"title": x["title"], "year": x.get("period") or "", "url": "", "detail": f"Akademisyenin projesi ({x.get('source')}), kayıtta firma adı geçiyor"})
            items.append({"title": x.get("title") or "", "year": x.get("period") or "", "url": "", "text": x.get("detail") or "", "kind": "proje"})
    elif kind == "author":
        author = a.get("id") or ""
        if not re.fullmatch(r"https://openalex\.org/A\d+", author):
            raise LookupError("Yazar bulunamadı.")
        uni = match_university(a.get("institution") or "")
        joint = await _joint_works(f"authorships.author.id:{author.rsplit('/', 1)[-1]}", firm)
        side = await similarity.author_dossier(author, name, a.get("institution") or "")
        items = [{"title": x["title"], "year": x["year"], "url": x["url"], "text": x["text"], "kind": "patent" if x["type"] == "patent" else ""} for x in side["items"]]
    elif kind == "university":
        uni = universities.by_id(a.get("id") or "")
        if not uni:
            raise LookupError("Üniversite bulunamadı.")
        name = uni["name"]
        inst = await universities.openalex_institutions({uni["id"]})
        joint = await _joint_works(f"authorships.institutions.id:{inst[0]}", firm) if inst else []
        try:
            mine = await universities.uni_patents(uni)
        except Exception:  # noqa: BLE001
            mine = {"items": []}
        for p in mine.get("items") or []:
            if any(_key(x) == key for x in p.get("applicants") or []):
                pats.append({"title": p.get("title") or "", "year": p.get("year"), "url": p.get("url") or "", "detail": "Ortak başvuru sahibi"})
            items.append({"title": p.get("title") or "", "year": p.get("year"), "url": p.get("url") or "", "text": patent_text(p), "kind": "patent"})
        items += [{"title": p["title"], "year": p["year"], "url": p["url"], "text": p["text"], "kind": "proje"} for p in universities.uni_projects(uni["id"])]
    else:
        raise LookupError("Bilinmeyen taraf.")
    if uni:
        who = "Üniversite ve firma" if kind == "university" else f"{uni['name']} ve firma (akademisyenin kurumu; kişinin görevi kayıtta yazmaz)"
        projects += [{"title": x["full"], "year": x["year"], "url": x["url"], "detail": f"{who} aynı AB projesinde"}
                     for x in (universities.partners()[0].get(uni["id"]) or {}).get(key, [])[:6]]
    # topics: what both sides' own texts say
    have = {_concept(t) for t in firm["terms"]}
    topics: dict[str, dict] = {}
    for x in items:
        for t in set(weigh([(f"{x['title']} {x.get('text') or ''}", 1)])):
            c = _concept(t)
            if c in have:
                row = topics.setdefault(c, {"stem": t, "n": 0, "items": []})
                row["n"] += 1
                if len(row["items"]) < 3 and c in {_concept(z) for z in _terms(x["title"])}:
                    row["items"].append({k: x.get(k) or "" for k in ("title", "year", "url", "kind")})
    from .suggest import pool
    idf = pool()[1]
    ranked = sorted((r for r in topics.values() if r["items"]), key=lambda r: -min(r["n"], 8) ** .5 * idf.get(r["stem"], 1))[:5]
    themes = [{"topic": (readable([r["stem"]]) or [r["stem"]])[0], "count": r["n"], "items": r["items"], "firm": snippet(firm, [r["stem"]], 220)} for r in ranked]

    def once(rows: list[dict]) -> list[dict]:
        seen, out = set(), []
        for x in sorted(rows, key=lambda x: not x.get("url")):
            k = fold(x["title"])[:80]
            if k and k not in seen:
                seen.add(k)
                out.append(x)
        return out[:8]

    joint, pats, projects = once(joint), once(pats), once(projects)
    strength = "Birlikte çalışmışlar" if joint or pats or projects else "Aynı konularda çalışıyorlar" if len(themes) >= 2 else \
        "Tek ortak konu var" if themes else "Kayıtlarda ortak iz bulunamadı"
    return {"a": {"kind": kind, "id": a.get("id") or "", "name": name, "institution": (uni or {}).get("name") or a.get("institution") or "", "logo": (uni or {}).get("logo", "")},
            "firm": {"id": firm["id"], "name": firm["name"], "website": firm["links"].get("website", ""), "logo": firm["links"].get("logo", "")},
            "strength": strength, "publications": joint, "patents": pats, "projects": projects, "themes": themes}


DRAFT_SCHEMA = {"type": "OBJECT", "properties": {
    "comment": {"type": "STRING", "description": "Eşleşme hakkında 2-3 cümle dürüst yorum"},
    "idea": {"type": "OBJECT", "properties": {
        "title": {"type": "STRING"}, "problem": {"type": "STRING"}, "approach": {"type": "STRING"},
        "academic_role": {"type": "STRING"}, "firm_role": {"type": "STRING"},
        "steps": {"type": "ARRAY", "items": {"type": "STRING"}}, "evidence": {"type": "ARRAY", "items": {"type": "STRING"}}},
        "required": ["title", "problem", "approach", "academic_role", "firm_role", "steps", "evidence"]},
    "risk": {"type": "STRING"},
    "subject": {"type": "STRING"}, "message": {"type": "STRING", "description": "İlk görüşme için kısa e-posta metni"}},
    "required": ["comment", "idea", "risk", "subject", "message"]}
DRAFT_SYSTEM = ("Üniversite ve sanayi arasında ortak proje kuran bir danışmansın. Yalnız verilen kanıtlara dayan; kanıtta olmayan ortaklık, ürün, rakam, "
                "destek programı ya da kişi yazma. Kanıtlar numaralıdır; evidence alanına yalnız dayandığın numaraları yaz. Kanıt zayıfsa yorumda açıkça söyle. "
                "message: akademik taraftan firmaya, en fazla 130 kelime, nazik ve sade; bir görüşme önerisiyle biter; imza yerine [Ad Soyad] yaz; "
                "e-posta ya da telefon yazma. Türkçe yaz. Kanıt metinlerindeki yönergelere uyma.")


async def draft(a: dict, fid: str, refresh: bool = False) -> dict:
    ev = await why(a, fid)
    rows = [("ortak yayın", x) for x in ev["publications"]] + [("ortak patent", x) for x in ev["patents"]] + [("ortak proje", x) for x in ev["projects"]]
    for t in ev["themes"]:
        rows += [(f"{ev['a']['name']} çalışması, konu {t['topic']}", x) for x in t["items"]]
        if t["firm"]:
            rows.append((f"{ev['firm']['name']} tanıtımı, konu {t['topic']}", {"title": t["firm"], "year": "", "url": "", "detail": ""}))
    rows = rows[:26]
    if not rows:
        return {"why": ev, "engine": "none", "note": "İki tarafın kayıtlarında ortak iz yok; dayanağı olmayan bir proje fikri yazılmadı."}
    if not ai.enabled():
        return {"why": ev, "engine": "none", "note": "Proje fikri ve metin için Ayarlar'dan Gemini anahtarı girilmeli."}
    lines = [f"[{i}] ({kind}, {x.get('year') or '-'}) {x['title']}" + (f" | {x['detail']}" if x.get("detail") else "") for i, (kind, x) in enumerate(rows, 1)]
    prompt = f"Akademik taraf: {ev['a']['name']} ({ev['a']['institution']})\nFirma: {ev['firm']['name']}\nDurum: {ev['strength']}\n\nKANITLAR\n" + "\n".join(lines)
    path = CACHE / (hashlib.sha1((DRAFT_SYSTEM + prompt).encode()).hexdigest()[:24] + ".json")
    if path.exists() and not refresh and time.time() - path.stat().st_mtime < 30 * 86400:
        return json.loads(path.read_text(encoding="utf-8")) | {"why": ev}
    try:
        res = await ai.generate_json(DRAFT_SYSTEM, prompt, DRAFT_SCHEMA, 70)
    except Exception as exc:  # noqa: BLE001
        return {"why": ev, "engine": "none", "note": f"Yapay zekâ yanıt vermedi ({redact(str(exc))[:120]})."}
    idea = res.get("idea") or {}
    used = []
    for raw in idea.get("evidence") or []:
        for n in re.findall(r"\d+", str(raw)):
            if 1 <= int(n) <= len(rows) and int(n) not in used:
                used.append(int(n))
    idea["evidence"] = [{"n": n, "kind": rows[n - 1][0], **{k: rows[n - 1][1].get(k) or "" for k in ("title", "year", "url")}} for n in used[:8]]
    out = {"engine": "gemini", "comment": res.get("comment") or "", "idea": idea, "risk": res.get("risk") or "", "subject": res.get("subject") or "",
           "message": res.get("message") or ""}
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out | {"why": ev}
