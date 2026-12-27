"""Akademisyen profili: YÖK + kurum sitesi + açık kaynaklar (OpenAlex, Crossref, ORCID, Scholar, TR Dizin, OpenAIRE,
Tez Merkezi). Akademik İz'in akışının yapay zekâsız kopyası: sayfa okuma, eksik alan tamamlama ve TR/EN başlık
hakemliği kapalıdır; yerlerine kural tabanlı yollar çalışır."""
from __future__ import annotations

import asyncio
import json
import re
import time
from urllib.parse import urlparse

from . import industry, iz, patents, recipes, trsources, yokdir
from .config import ROOT, redact
from .consensus import save_run, verify_papers, verify_profile
from .dedup import resolve
from .discover import Profile, locate, registrable
from .openalex_twins import split_author_works
from .sources import crossref_works, openalex_by_doi, openalex_works, orcid_works, scholar_works, yok_works
from .text import detect_title, fold
from .yok_rate import URGENT

PROFILES = ROOT / "profiles"
SITE_TIMEOUT = 60


async def _locate(data: dict, name: str, log) -> tuple[Profile, dict]:
    profile = Profile(query_name=name, name=data["name"])
    report = {"start_url": data.get("url", ""), "strategy": ["yok"], "crawl": {"pages": 0}, "walls": []}
    if data.get("url"):
        try:
            profile, report = await asyncio.wait_for(locate(data["url"], name, log, None), SITE_TIMEOUT)
        except Exception as exc:  # noqa: BLE001
            await log("scrape", "warning", f"Kurum sitesi okunamadı ({type(exc).__name__}); YÖK ile devam ediliyor.")
    else:
        await log("scrape", "warning", "Kurum sitesi bulunamadı; profil YÖK ve açık kaynaklardan hazırlanıyor.")
    profile.name = profile.name or data["name"]
    profile.links["yok"] = data["yok_url"]
    profile.set("institution", data.get("university", ""), "yok", data["yok_url"])
    profile.set("department", data.get("department", ""), "yok", data["yok_url"])
    return profile, report


async def run(job: dict, data: dict) -> None:
    """job["events"]'e adım kayıtları, bitince job["result"]'a profil yazar."""
    async def log(step: str, status: str, message: str):
        job["events"].append({"step": step, "status": status, "message": message, "t": round(time.time() - job["started"], 1)})

    URGENT.set(True)  # kullanıcının beklediği iş: YÖK isteklerinde arka plan taramalarının önüne geçer

    try:
        name = re.sub(r"^[\s\"“”'‘’]+|[\s\"“”'‘’]+$", "", data["name"])
        if not data.get("url"):
            data["url"] = await yokdir.person_site(data.get("university", ""), data.get("email", ""))
        profile, report = await _locate(data, name, log)
        await log("scrape", "done" if profile.found else "warning",
                  f"{profile.name or name} · {profile.get('title', 'unvan ?')} · {profile.get('department', 'bölüm ?')}")
        # YÖK'ü beklemeyenler hemen başlar; TR Dizin ve OpenAIRE kişiyle eşleştirmeyi YÖK bitince yapar.
        identity_ready = asyncio.Event()
        scholar_task = asyncio.create_task(scholar_works(profile, log))
        early = [asyncio.create_task(trsources.trdizin_works(profile, log, identity_ready)),
                 asyncio.create_task(trsources.openaire_works(profile, log, identity_ready)),
                 asyncio.create_task(trsources.tez_works(profile, log))]
        await log("yok", "running", "YÖK Akademik okunuyor.")
        try:
            yok_records, _ = await asyncio.wait_for(yok_works(profile, log), timeout=150)
            await log("yok", "done", f"YÖK: {len(yok_records)} kayıt.")
        except Exception as exc:  # noqa: BLE001
            yok_records = []
            await log("yok", "warning", f"YÖK atlandı ({type(exc).__name__}); akış devam ediyor.")
        finally:
            identity_ready.set()

        await log("publications", "running", "OpenAlex, Crossref, ORCID, TR Dizin, OpenAIRE, Tez Merkezi ve Scholar.")
        labels = ("OpenAlex", "Crossref", "ORCID", "Scholar", "TR Dizin", "OpenAIRE", "Tez Merkezi")
        results = await asyncio.gather(openalex_works(profile, log), crossref_works(profile, log), orcid_works(profile, log),
                                       scholar_task, *early, return_exceptions=True)
        records, meta = list(yok_records), {}
        for label, res in zip(labels, results):
            if isinstance(res, Exception):
                await log("publications", "warning", f"{label} erişilemedi ({type(res).__name__}).")
                continue
            recs, m = res if isinstance(res, tuple) else (res, None)
            records.extend(recs)
            if m:
                meta[label.lower()] = m
        sch = meta.get("scholar") or {}
        if sch.get("affiliation"):
            profile.observe("title", detect_title(sch["affiliation"]), "scholar", profile.links.get("scholar", ""))
        if sch.get("interests"):
            profile.observe("interests", sch["interests"], "scholar", profile.links.get("scholar", ""))
            if not profile.get("interests"):
                profile.set("interests", sch["interests"], "scholar", profile.links.get("scholar", ""))
        try:
            records.extend(await asyncio.wait_for(split_author_works(records, profile, meta.get("openalex"), log), 60))
        except Exception as exc:  # noqa: BLE001
            await log("publications", "warning", f"OpenAlex bölünmüş yazar kayıtları bakılamadı ({type(exc).__name__}).")
        try:
            records.extend(await openalex_by_doi(records, profile.name or profile.query_name, log))
        except Exception as exc:  # noqa: BLE001
            await log("publications", "warning", f"OpenAlex DOI ile tamamlama atlandı ({type(exc).__name__}).")
        await log("publications", "done", f"{len(records)} ham kayıt toplandı.")

        await log("dedup", "running", "Aynı yayının farklı kaynaklardaki kayıtları birleştiriliyor.")
        papers, stats = await resolve(records, profile.name or profile.query_name, None, log)
        await log("dedup", "done", f"{stats['raw']} ham kayıt → {stats['unique']} benzersiz yayın.")

        fact_key = f"{recipes.person_key(profile.query_name)}@{registrable(urlparse(data.get('url') or '').hostname or '')}"
        verification, history = verify_profile(profile, fact_key, [])
        paper_ver = verify_papers(papers, history)
        save_run(fact_key, history, verification, papers)
        prof = profile.to_dict()
        await log("patents", "running", "EPO'da buluş sahibi olduğu patentler aranıyor.")
        pats = await _patents(prof)
        await log("patents", "done" if not pats.get("error") else "warning",
                  pats.get("error") or f"{len(pats['items'])} patent (kurum eşleşmeli), {len(pats.get('possible') or [])} olası.")
        result = {"patents": pats, "id": job["id"], "profile": prof, "publications": papers, "raw_count": stats["raw"],
                  "unique_count": stats["unique"], "paper_verification": paper_ver,
                  "industry": industry.collaborations(papers, prof), "input": data,
                  "elapsed": round(time.time() - job["started"], 1), "created_at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
        await log("verify", "done", f"{paper_ver['verified']}/{len(papers)} yayın birden çok kaynakta doğrulandı; "
                                    f"yayınlarda {len(result['industry'])} firma ortaklığı.")
        PROFILES.mkdir(parents=True, exist_ok=True)
        (PROFILES / f"{job['id']}.json").write_text(json.dumps(result, ensure_ascii=False, default=str), encoding="utf-8")
        job["result"] = result
    except Exception as exc:  # noqa: BLE001
        job["error"] = f"Profil çıkarılamadı: {type(exc).__name__}: {redact(str(exc))[:200]}"
    finally:
        job["done"] = True


async def _patents(prof: dict) -> dict:
    name = prof.get("name") or ""
    inst = [prof.get("institution") or ""]
    if not patents.enabled() or not name:
        return {"items": [], "possible": [], "total": 0, "error": "EPO anahtarı yok; patentler alınmadı."}
    try:
        return await asyncio.wait_for(patents.cached_person_patents(recipes.person_key(name) + "-" + fold(inst[0])[:40].replace(" ", "-"),
                                                                    name, inst), timeout=90)
    except Exception as exc:  # noqa: BLE001
        return {"items": [], "possible": [], "total": 0, "error": f"EPO patent araması atlandı ({type(exc).__name__})."}


async def ensure_patents(result: dict) -> dict:
    """Patent alanı olmadan kaydedilmiş eski profiller için patentleri bir kez alıp kaydeder."""
    if "patents" in result and not (result["patents"] or {}).get("error"):
        return result
    if result.get("iz"):
        result["patents"] = await asyncio.to_thread(iz.patents, result)
        return result
    result["patents"] = await _patents(result.get("profile") or {})
    path = PROFILES / f"{result['id']}.json"
    if path.exists():
        path.write_text(json.dumps(result, ensure_ascii=False, default=str), encoding="utf-8")
    return result


def load(job_id: str) -> dict | None:
    if iz.JOB_ID.fullmatch(job_id):
        return iz.load(job_id)
    path = PROFILES / f"{job_id}.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def index() -> list[dict]:
    """Saved people with their term weights: AkademikIz records, then this project's own older records."""
    rows = iz.index()
    seen = {(fold(r["name"]), fold(r["institution"])[:14]) for r in rows}
    for item in own_saved():
        if (fold(item["name"]), fold(item.get("institution") or "")[:14]) in seen:
            continue
        path = PROFILES / f"{item['id']}.json"
        key = (item["id"], path.stat().st_mtime)
        if key not in _OWN:
            result = load(item["id"])
            if not result:
                continue
            _OWN[key] = iz._entry(item, result)
        rows.append(_OWN[key])
    return iz.unique(rows)


_OWN: dict = {}


def saved() -> list[dict]:
    rows = iz.saved() if iz.available() else []
    seen = {(fold(r["name"]), fold(r["institution"])[:14]) for r in rows}
    return rows + [r for r in own_saved() if (fold(r["name"]), fold(r.get("institution") or "")[:14]) not in seen]


def own_saved() -> list[dict]:
    out = []
    for path in sorted(PROFILES.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:50]:
        try:
            r = json.loads(path.read_text(encoding="utf-8"))
        except ValueError:
            continue
        p = r.get("profile") or {}
        out.append({"id": r.get("id"), "name": p.get("name"), "title": p.get("title"), "institution": p.get("institution"),
                    "department": p.get("department"), "papers": r.get("unique_count"),
                    "patents": len((r.get("patents") or {}).get("items") or []), "created_at": r.get("created_at")})
    return out
