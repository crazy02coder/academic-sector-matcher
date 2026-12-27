"""İki taraf (akademisyen, firma, üniversite) arasındaki benzerlik: dosyalar hazırlanır, Gemini kanıta dayalı analiz yapar.

Her kalem (yayın, patent, açıklama) bir kimlik alır (P3, T1, D1...). Gemini yalnız bu kimliklere atıf yapabilir;
dosyada olmayan kimlikler atılır. Gemini yoksa ya da yanıt vermezse terim örtüşmesine dayalı yerel analiz döner.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import time
from collections import Counter

import httpx

from . import ai, patents, pipeline, universities
from .config import OPENALEX_PARAMS, ROOT, USER_AGENT, redact
from .suggest import academic_terms, firm_by_id, firm_public, patent_text, readable, score_terms, weigh
from .text import fold

CACHE = ROOT / "similarity"
VERSION = 2


def _pat_item(p: dict, pid: str) -> dict:
    return {"id": pid, "type": "patent", "title": p.get("title") or "", "year": p.get("year") or "",
            "text": (p.get("abstract") or "")[:400], "ipc": p.get("ipc") or [], "inventors": (p.get("inventors") or [])[:6],
            "applicants": (p.get("applicants") or [])[:3], "abstract": p.get("abstract") or "", "title_en": p.get("title_en") or "", "url": p.get("url") or "", "numbers": p.get("numbers") or []}


async def academic_dossier(pid: str) -> dict:
    result = pipeline.load(pid)
    if not result:
        raise LookupError("Profil bulunamadı.")
    result = await pipeline.ensure_patents(result)
    p = result.get("profile") or {}
    pubs = sorted(result.get("publications") or [], key=lambda x: -(x.get("year") or 0))[:30]
    items = [{"id": f"P{i + 1}", "type": "yayın", "title": x.get("title") or "", "year": x.get("year") or "",
              "text": ", ".join(x.get("keywords") or [])[:200], "url": x.get("url") or (f"https://doi.org/{x['doi']}" if x.get("doi") else "")}
             for i, x in enumerate(pubs)]
    items += [_pat_item(x, f"T{i + 1}") for i, x in enumerate((result.get("patents") or {}).get("items") or [])]
    return {"kind": "academic", "id": pid, "name": p.get("name") or "", "subtitle": " · ".join(filter(None, [p.get("title"), p.get("institution")])),
            "facts": {"Bölüm": p.get("department") or "", "İlgi alanları": ", ".join(p.get("interests") or []),
                      "Projeleri": " | ".join(x["title"][:120] for x in (result.get("projects") or [])[:8])},
            "items": items, "weights": academic_terms(result)}


async def author_dossier(author: str, name: str, institution: str) -> dict:
    """Firma → Akademisyen sonuçlarındaki (profili çıkarılmamış) OpenAlex yazarı."""
    works = []
    if author.startswith("https://openalex.org/A"):
        async with httpx.AsyncClient(timeout=40, headers={"User-Agent": USER_AGENT}) as client:
            r = await client.get("https://api.openalex.org/works", params={
                "filter": f"author.id:{author.rsplit('/', 1)[-1]}", "sort": "publication_year:desc", "per-page": 30,
                "select": "id,display_name,publication_year,doi,keywords", **OPENALEX_PARAMS})
        works = r.json().get("results") or [] if r.status_code == 200 else []
    elif not name:
        raise LookupError("Yazar bulunamadı.")
    items = [{"id": f"P{i + 1}", "type": "yayın", "title": w.get("display_name") or "", "year": w.get("publication_year") or "",
              "text": ", ".join(k.get("display_name", "") for k in w.get("keywords") or [])[:200], "url": w.get("doi") or w["id"]}
             for i, w in enumerate(works)]
    pats = {"items": []}
    try:
        pats = await patents.cached_person_patents(hashlib.sha1(fold(name + institution).encode()).hexdigest()[:16], name, [institution])
    except Exception:  # noqa: BLE001
        pass
    items += [_pat_item(x, f"T{i + 1}") for i, x in enumerate(pats.get("items") or [])]
    weights = weigh([(f"{x['title']} {x['text']}", 2 if x["type"] == "patent" else 1) for x in items], institution)
    return {"kind": "author", "id": author, "name": name, "subtitle": institution, "facts": {}, "items": items, "weights": weights}


async def firm_dossier(fid: str) -> dict:
    f = firm_by_id(fid)
    if not f:
        raise LookupError("Firma bulunamadı.")
    items = [{"id": f"D{i + 1}", "type": "açıklama", "title": "Firma tanımı", "year": "", "text": t[:700], "url": ""}
             for i, t in enumerate(dict.fromkeys(f.get("texts") or []))][:4]
    pats = {"items": []}
    try:
        pats = await patents.cached_firm_patents(fid, f["name"])
    except Exception:  # noqa: BLE001
        pass
    items += [_pat_item(x, f"T{i + 1}") for i, x in enumerate((pats.get("items") or [])[:25])]
    pub = firm_public(f)
    weights = Counter({t: 1.0 for t in f["terms"]})
    return {"kind": "firm", "id": fid, "name": f["name"], "subtitle": " · ".join(pub["sources"] + pub["cities"][:2]),
            "facts": {"Sektör": ", ".join(pub["sectors"]), "Teknopark": ", ".join(pub["parks"])},
            "items": items, "weights": weights, "website": f["links"].get("website", "")}


async def university_dossier(uid: str) -> dict:
    u = universities.by_id(uid)
    if not u:
        raise LookupError("Üniversite bulunamadı.")
    pats = await universities.uni_patents(u)
    items = [_pat_item(x, f"T{i + 1}") for i, x in enumerate(pats.get("items") or [])]
    return {"kind": "university", "id": uid, "name": u["name"], "subtitle": f"{u['city']} · {u['kind']}",
            "facts": {"Patent": str(pats["total"])}, "items": items, "weights": universities.uni_terms(pats),
            "logo": u["logo"], "website": u.get("website", "")}


async def dossier(side: dict) -> dict:
    kind = side.get("kind")
    if kind == "academic":
        return await academic_dossier(side.get("id", ""))
    if kind == "author":
        return await author_dossier(side.get("id", ""), side.get("name", ""), side.get("institution", ""))
    if kind == "firm":
        return await firm_dossier(side.get("id", ""))
    if kind == "university":
        return await university_dossier(side.get("id", ""))
    raise LookupError("Bilinmeyen taraf.")


def _focus(d: dict, other_terms: set[str], n: int) -> list[dict]:
    """Uzun listelerde karşı tarafa en yakın kalemler (üniversite patentleri yüzlerce olabilir)."""
    if len(d["items"]) <= n:
        return d["items"]
    def hits(x):
        return len(other_terms & set(weigh([(f"{x['title']} {x['text']} {' '.join(x.get('ipc') or [])}", 1)])))
    ranked = sorted(d["items"], key=lambda x: (-hits(x), x["id"]))
    return sorted(ranked[:n], key=lambda x: x["id"])


def _brief(d: dict, items: list[dict]) -> str:
    lines = [f"Ad: {d['name']}", f"Tür: {d['kind']}", f"Özet: {d['subtitle']}"]
    lines += [f"{k}: {v}" for k, v in d["facts"].items() if v]
    for x in items:
        extra = f" | IPC: {', '.join(x['ipc'])}" if x.get("ipc") else ""
        lines.append(f"[{x['id']}] ({x['type']}, {x['year']}) {x['title']} — {x['text']}{extra}")
    return "\n".join(lines)


SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "score": {"type": "INTEGER", "description": "0-100 iş birliği uygunluğu"},
        "verdict": {"type": "STRING", "description": "En fazla 6 kelimelik hüküm"},
        "summary": {"type": "STRING", "description": "2-3 cümle Türkçe özet"},
        "themes": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "title": {"type": "STRING"}, "explanation": {"type": "STRING"},
            "strength": {"type": "INTEGER", "description": "0-100"},
            "evidence_a": {"type": "ARRAY", "items": {"type": "STRING"}},
            "evidence_b": {"type": "ARRAY", "items": {"type": "STRING"}}},
            "required": ["title", "explanation", "strength", "evidence_a", "evidence_b"]}},
        "ideas": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "title": {"type": "STRING"}, "description": {"type": "STRING"}}, "required": ["title", "description"]}},
        "caveats": {"type": "ARRAY", "items": {"type": "STRING"}},
    },
    "required": ["score", "verdict", "summary", "themes", "ideas", "caveats"],
}

SYSTEM = ("Sen üniversite-sanayi iş birliği analistisin. İki tarafın dosyasını karşılaştırıp somut, kanıta dayalı bir "
          "uygunluk analizi yaparsın. Yalnız dosyadaki bilgilere dayan; her temada iki taraftan da köşeli parantezdeki "
          "kimliklerle (ör. P3, T1, D1) kanıt göster. Doğrudan aynı konu olmasa da uygulama alanı örtüşmelerini yakala "
          "(ör. hukuk yazılımı yapan firma ile adli bilişim çalışan akademisyen). Zayıf eşleşmeyi abartma; puanı dürüst ver. "
          "Türkçe yaz, kısa ve kurumsal bir dille.")


def _local(a: dict, b: dict) -> dict:
    sa, ma = score_terms(a["weights"], set(b["weights"]))
    sb, mb = score_terms(b["weights"], set(a["weights"]))
    shared = list(dict.fromkeys(ma + mb))[:8]
    score = round(90 * (1 - math.exp(-(sa + sb) / 5)))
    themes = []
    for t in shared[:5]:
        ea = [x["id"] for x in a["items"] if t in set(weigh([(f"{x['title']} {x['text']}", 1)]))][:3]
        eb = [x["id"] for x in b["items"] if t in set(weigh([(f"{x['title']} {x['text']}", 1)]))][:3]
        themes.append({"title": (readable([t]) or [t])[0], "explanation": "İki tarafın metinlerinde ortak geçen terim.", "strength": 50,
                       "evidence_a": ea, "evidence_b": eb})
    return {"score": score, "verdict": "Terim örtüşmesi" if shared else "Ortak terim yok",
            "summary": ("Yapay zekâ analizi yapılamadı; sonuç yalnız ortak terimlere dayanıyor: " + ", ".join(readable(shared)) + ".")
            if shared else "Yapay zekâ analizi yapılamadı ve ortak terim bulunamadı.",
            "themes": themes, "ideas": [], "caveats": ["Yerel terim karşılaştırması; anlamsal yakınlığı göremez."]}


ID_RX = re.compile(r"\b(?:([AB])\s*[-:]\s*)?([PTD]\d{1,3})\b")


def _evidence(t: dict, ids_a: set[str], ids_b: set[str]) -> tuple[list[str], list[str]]:
    """Gemini kimlikleri bazen "B-T10", "[T10]" biçiminde ya da yanlış tarafta verir; kimlikler doğru tarafa
    yerleştirilir, açıklamadaki köşeli parantez atıfları da eklenir. Dosyada olmayan kimlik atılır."""
    a, b = [], []

    def put(side: str | None, i: str, default: str):
        side = side or default
        if side == "A" and i not in ids_a and i in ids_b:
            side = "B"
        elif side == "B" and i not in ids_b and i in ids_a:
            side = "A"
        target, ids = (a, ids_a) if side == "A" else (b, ids_b)
        if i in ids and i not in target:
            target.append(i)

    for default, key in (("A", "evidence_a"), ("B", "evidence_b")):
        for raw in t.get(key) or []:
            for m in ID_RX.finditer(str(raw)):
                put(m.group(1), m.group(2), default)
    for m in ID_RX.finditer(t.get("explanation") or ""):
        if m.group(1) or (m.group(2) in ids_a) != (m.group(2) in ids_b):
            put(m.group(1), m.group(2), "A" if m.group(2) in ids_a else "B")
    return a[:5], b[:5]


def _side_public(d: dict, items: list[dict]) -> dict:
    return {k: d.get(k, "") for k in ("kind", "id", "name", "subtitle", "logo", "website")} | {
        "facts": d["facts"], "items": items, "patents": sum(1 for x in d["items"] if x["type"] == "patent"),
        "publications": sum(1 for x in d["items"] if x["type"] == "yayın")}


_SCORES: dict[str, int] | None = None


def pair_key(a: dict, b: dict) -> str:
    """One name for a pair whichever side it was opened from: the firm always stands last."""
    x, y = sorted((a, b), key=lambda s: (s["kind"] == "firm", f"{s['kind']}:{s['id']}"))
    return f"{x['kind']}:{x['id']}|{y['kind']}:{y['id']}"


def scores() -> dict[str, int]:
    """Every pair measured so far with its score, so a card shows the same number as the analysis behind it."""
    global _SCORES
    if _SCORES is None:
        found = {}
        for path in sorted(CACHE.glob("*.json"), key=lambda p: p.stat().st_mtime) if CACHE.exists() else []:
            try:
                d = json.loads(path.read_text(encoding="utf-8"))
                found[pair_key(d["a"], d["b"])] = int(d["analysis"]["score"])
            except (OSError, ValueError, KeyError, TypeError):
                continue
        _SCORES = found
    return _SCORES


async def analyse(side_a: dict, side_b: dict, refresh: bool = False) -> dict:
    key = hashlib.sha1(json.dumps([VERSION, side_a, side_b], sort_keys=True).encode()).hexdigest()[:20]
    path = CACHE / f"{key}.json"
    if path.exists() and not refresh and time.time() - path.stat().st_mtime < 7 * 86400:
        return json.loads(path.read_text(encoding="utf-8")) | {"cached": True}
    started = time.time()
    a, b = await dossier(side_a), await dossier(side_b)
    ia, ib = _focus(a, set(b["weights"]), 40), _focus(b, set(a["weights"]), 40)
    engine, note = "local", ""
    if ai.enabled():
        prompt = (f"A TARAFI\n{_brief(a, ia)}\n\nB TARAFI\n{_brief(b, ib)}\n\n"
                  "Bu iki taraf arasında iş birliği uygunluğunu değerlendir. evidence_a yalnız A kimlikleri, evidence_b yalnız B kimlikleri içersin. "
                  "Kimlikleri yalnız kendi alanlarına yaz (ör. evidence_a: [\"P3\"], evidence_b: [\"T10\"]); her temada iki taraftan da en az bir kimlik göster. "
                  "Fikir ve çekince metinlerinde kimliğe atıf yaparken [A-P3] ya da [B-T10] biçimini kullan. En fazla 5 tema, 3 proje fikri, 3 çekince.")
        try:
            res = await ai.generate_json(SYSTEM, prompt, SCHEMA)
            engine = "gemini"
        except Exception as exc:  # noqa: BLE001
            res, note = _local(a, b), f"Gemini yanıt vermedi ({redact(str(exc))[:120]}); yerel analiz gösteriliyor."
    else:
        res, note = _local(a, b), "Gemini anahtarı tanımlı değil (Ayarlar); yerel analiz gösteriliyor."
    ids_a, ids_b = {x["id"] for x in ia}, {x["id"] for x in ib}
    for t in res.get("themes") or []:
        t["evidence_a"], t["evidence_b"] = _evidence(t, ids_a, ids_b)
        t["strength"] = max(0, min(100, int(t.get("strength") or 0)))
    res["score"] = max(0, min(100, int(res.get("score") or 0)))
    out = {"a": _side_public(a, ia), "b": _side_public(b, ib), "analysis": res, "engine": engine, "note": note,
           "model": ai.settings.gemini_model() if engine == "gemini" else "", "elapsed": round(time.time() - started, 1)}
    if engine == "gemini":
        CACHE.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
        scores()[pair_key(side_a, side_b)] = res["score"]
    return out
