"""Bridge to AkademikIz, which owns the academic data.

Profiles, department staff and university facts come from the AkademikIz server on the same machine, so both projects use
one set of sources, one refresh rule (local copy, then the shared Git copy, then the live source) and one store. When
AkademikIz does not answer, the callers fall back to this project's own collectors.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
from collections import Counter

import httpx

from .config import ROOT
from .text import fold

BASE = os.getenv("AKADEMIK_IZ_URL", "http://127.0.0.1:8000").rstrip("/")
JOB_ID = re.compile(r"[0-9a-f]{12}")
IMAGE_PATH = re.compile(r"/api/(?:yok-photo/[A-Za-z0-9-]{8,64}|jobs/[0-9a-f]{12}/photo|organization-logo/(?:firm|firms|university|universities)/[a-z0-9-]{1,120})")
INDEX = ROOT / "iz-index.json"
_UP = {"at": 0.0, "ok": False}
_MEMORY: dict[str, tuple[float, object]] = {}
_CLIENT = httpx.Client(base_url=BASE, timeout=30)


class IzError(RuntimeError):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def available() -> bool:
    """Is AkademikIz running at the configured address? Remembered for a minute (ten seconds when it is down)."""
    if time.time() - _UP["at"] < (60 if _UP["ok"] else 10):
        return _UP["ok"]
    try:
        r = _CLIENT.get("/api/settings/yok-speed", timeout=4)
        ok = r.status_code == 200 and "levels" in r.json()
    except (httpx.HTTPError, ValueError):
        ok = False
    _UP.update(at=time.time(), ok=ok)
    return ok


def call(method: str, path: str, *, params: dict | None = None, body: dict | None = None, timeout: float = 60):
    try:
        r = _CLIENT.request(method, path, params=params, json=body, timeout=timeout)
    except httpx.HTTPError as exc:
        raise IzError(502, f"AkademikIz yanıt vermedi ({type(exc).__name__}).") from exc
    if r.status_code >= 400:
        try:
            detail = r.json().get("detail")
        except (ValueError, AttributeError):
            detail = ""
        raise IzError(r.status_code, detail if isinstance(detail, str) and detail else f"AkademikIz HTTP {r.status_code} döndürdü.")
    return r.json()


def get(path: str, timeout: float = 60, keep: float = 0, **params):
    """GET with an optional memory copy (`keep` seconds)."""
    key = path + json.dumps(params, sort_keys=True)
    hit = _MEMORY.get(key)
    if keep and hit and time.time() - hit[0] < keep:
        return hit[1]
    out = call("GET", path, params=params or None, timeout=timeout)
    if keep:
        if len(_MEMORY) > 400:
            _MEMORY.clear()
        _MEMORY[key] = (time.time(), out)
    return out


def image(path: str) -> tuple[bytes, str] | None:
    """A photo or logo served by AkademikIz (only the known image addresses)."""
    if not IMAGE_PATH.fullmatch(path):
        return None
    try:
        r = _CLIENT.get(path, timeout=20, follow_redirects=False)
    except httpx.HTTPError:
        return None
    kind = r.headers.get("content-type", "").split(";")[0]
    return (r.content, kind) if r.status_code == 200 and kind.startswith("image/") else None


def person(p: dict) -> dict:
    """A staff or search row; its portrait is asked for by YÖK id when the row comes into view (/api/people/photos)."""
    out = {k: p.get(k) or "" for k in ("name", "title", "university", "faculty", "department", "program", "url", "email", "orcid", "yok_id")}
    return out | {"photo": ""}


def university_id(name: str, uid: str = "") -> str:
    """AkademikIz id of a university: the same id, else the same folded name."""
    rows = get("/api/universities", keep=3600).get("items") or []
    if any(u.get("id") == uid for u in rows):
        return uid
    want = fold(name)
    return next((u["id"] for u in rows if fold(u.get("name") or "") == want), "")


# ------------------------------------------------------------------ profiles
def _projects(prof: dict) -> list[dict]:
    yok, out, seen = prof.get("yok") or {}, [], set()
    for x in (yok.get("sections") or {}).get("projects") or []:
        out.append({"title": x.get("title") or "", "detail": x.get("detail") or "", "period": x.get("extra") or "",
                    "labels": x.get("labels") or [], "url": x.get("url") or "", "source": "YÖK Akademik"})
    for x in yok.get("tr_projects") or []:
        out.append({"title": x.get("title") or "", "detail": (x.get("abstract") or "")[:400], "period": str(x.get("year") or ""),
                    "labels": [t for t in ("TÜBİTAK", x.get("group"), x.get("number")) if t], "url": x.get("url") or "", "source": "TR Dizin"})
    rows = []
    for x in out:
        key = fold(x["title"])[:90]
        if key and key not in seen:
            seen.add(key)
            rows.append(x)
    return rows


# Labels that say what kind of record a publication is, not what it is about.
_KIND = re.compile(r"\b(ulusal|uluslararasi|hakemli|hakemsiz|makale|bildiri|bildirisi|kitap|kitabi|bolum|bolumu|tez|tezi|ozet|poster|derleme|editor\w*|indeks|index|sci|ssci|ahci|esci|expanded|scopus|avesis|"
                   r"dergipark|yok|arsivi|arsiv|bilim|lisans|doktora|uzmanlik|sanatta|dizin|endeks\w*|sozlu|sunum|tam metin|yayin|yayimlanmis|q[1-4])\b")


def _subjects(labels) -> list[str]:
    return [x for x in labels or [] if isinstance(x, str) and " " in x and not _KIND.search(fold(x))]


def _interests(result: dict, prof: dict) -> list[str]:
    """Every research interest the record holds: YÖK, the checked ones, the person's own university page and, when those
    are few, the person's own Google Scholar page (never one that was only found by a name search)."""
    scholar = ((result.get("recon") or {}).get("sources_meta") or {}).get("scholar") or {}
    out, seen = [], set()

    def take(rows) -> None:
        for x in rows or []:
            x = " ".join(str(x.get("value") if isinstance(x, dict) else x or "").split()).strip(" .,;:-")
            key = " ".join(sorted(fold(x).split()))
            if 2 < len(x) < 80 and "@" not in x and not re.search(r"\d{3}", x) and key not in seen:
                seen.add(key)
                out.append(x)
    take(prof.get("interests"))
    take((prof.get("verification") or {}).get("interests"))
    take((prof.get("site") or {}).get("interests"))
    if len(out) < 6 and scholar.get("mode") != "search":
        take(scholar.get("interests"))
    return out[:20]


def shape(result: dict, jid: str) -> dict:
    """AkademikIz record in the form this project reads; course history, career and set-aside rows are not carried."""
    prof = result.get("profile") or {}
    keep = {k: prof.get(k) for k in ("name", "query_name", "title", "department", "institution", "interests", "bio", "orcid", "links", "source_url")}
    keep["interests"] = _interests(result, prof)
    counts = Counter(x for p in result.get("publications") or [] for x in dict.fromkeys(_subjects(p.get("labels"))))
    keep["subjects"] = [x for x, n in counts.most_common(10) if n > 1]  # what the publications are about, most frequent first
    keep["faculty"] = next(iter(((prof.get("yok") or {}).get("path") or [])[1:2]), "")
    keep["photo"] = f"/api/iz/image?path=/api/jobs/{jid}/photo"
    pubs = [{k: x.get(k) for k in ("title", "year", "doi", "venue", "authors", "url", "citations", "type", "source", "sources", "orgs", "quartile")}
            | {"keywords": _subjects(x.get("labels")), "abstract": (x.get("abstract") or "")[:900]} for x in result.get("publications") or []]
    pats = result.get("patents")
    return {"id": jid, "iz": True, "profile": keep, "publications": pubs, "unique_count": result.get("unique_count") or len(pubs),
            "raw_count": result.get("raw_count"), "by_source": result.get("by_source") or {}, "projects": _projects(prof),
            "industry": result.get("industry") or [], "analysis": {k: (result.get("analysis") or {}).get(k) for k in ("summary", "areas", "methods")},
            "input": result.get("input") or {}, "refreshed_at": result.get("refreshed_at") or result.get("created_at") or ""} \
        | ({"patents": pats} if isinstance(pats, dict) and "items" in pats else {})


def load(jid: str) -> dict | None:
    hit = _MEMORY.get("p:" + jid)
    if hit and time.time() - hit[0] < 600:
        return hit[1]
    try:
        out = shape(call("GET", f"/api/jobs/{jid}/result"), jid)
    except IzError:
        return None
    for key in [k for k in _MEMORY if k.startswith("p:")][:-7]:  # a few open profiles, not the whole archive
        _MEMORY.pop(key, None)
    _MEMORY["p:" + jid] = (time.time(), out)
    return out


def forget(jid: str) -> None:
    _MEMORY.pop("p:" + jid, None)
    for key in [k for k in _MEMORY if k.startswith("/api/chats")]:
        _MEMORY.pop(key, None)


def patents(result: dict) -> dict:
    """Patents of a saved profile: read once by AkademikIz, which writes them into its own record."""
    try:
        d = call("POST", f"/api/jobs/{result['id']}/patents", timeout=100)
    except IzError as exc:
        return {"items": [], "possible": [], "total": 0, "error": str(exc)}
    found = d.get("patents") if isinstance(d.get("patents"), dict) else d
    if not d.get("enabled", True):
        return {"items": [], "possible": [], "total": 0, "error": "EPO anahtarı yok; patentler alınmadı."}
    return {"items": found.get("items") or [], "possible": found.get("possible") or [], "total": found.get("total") or len(found.get("items") or [])}


def saved() -> list[dict]:
    """People already collected in AkademikIz, newest first; older records of the same person are left out."""
    return [r for r in _records() if r["id"] not in _OLDER]


def _records() -> list[dict]:
    try:
        rows = get("/api/chats", keep=60, timeout=20)
    except IzError:
        return []
    out, seen = [], set()
    for c in rows if isinstance(rows, list) else []:
        jid = str(c.get("job_id") or "")
        if not JOB_ID.fullmatch(jid) or jid in seen or "hogwarts" in fold(c.get("institution") or ""):
            continue
        seen.add(jid)
        out.append({"id": jid, "name": c.get("name") or "", "title": c.get("title") or "", "institution": c.get("institution") or "",
                    "department": "", "papers": c.get("papers") or 0, "patents": 0, "interests": (c.get("interests") or [])[:6],
                    "photo": f"/api/iz/image?path=/api/jobs/{jid}/photo", "created_at": c.get("updated") or c.get("created") or ""})
    return out


# ------------------------------------------------------------------ term index of the saved people
_OLDER: set[str] = set()  # records that repeat a person whose fuller or newer record is shown


def _bare(value) -> str:
    return str(value or "").rstrip("/").rsplit("/", 1)[-1].lower()


def _same(a: dict, b: dict) -> bool:
    """Two records of one name: the same ORCID or YOK address, or largely the same publications. Without such proof they
    stay two people, because namesakes exist."""
    if a.get("orcid") and b.get("orcid"):
        return _bare(a["orcid"]) == _bare(b["orcid"])
    if a.get("yok") and b.get("yok") and _bare(a["yok"]) == _bare(b["yok"]):
        return True
    x, y = ({fold(w["title"]) for w in r.get("works") or [] if w.get("title")} for r in (a, b))
    return min(len(x), len(y)) >= 2 and len(x & y) * 2 >= min(len(x), len(y))


def unique(rows: list[dict]) -> list[dict]:
    """One row for a person collected several times: the one with most publications, the newest among equals."""
    out, names = [], {}
    for r in sorted(rows, key=lambda r: (r.get("papers") or 0, str(r.get("created_at") or "")), reverse=True):
        kept = names.setdefault(fold(r.get("name") or ""), [])
        if any(_same(r, k) for k in kept):
            _OLDER.add(r["id"])
            continue
        _OLDER.discard(r["id"])
        kept.append(r)
        out.append(r)
    return out


_LOCK = threading.Lock()
_INDEX: dict = {"rows": None, "busy": False, "at": 0.0}


def _entry(row: dict, result: dict) -> dict:
    from .suggest import WORK_BASIS, academic_terms, is_social
    by = {k: dict(academic_terms(result, {k}).most_common(80)) for k in WORK_BASIS}
    works = [{"title": x.get("title") or "", "year": x.get("year"), "url": x.get("url") or ""} for x in
             sorted(result.get("publications") or [], key=lambda x: -(x.get("year") or 0))[:60]]
    prof = result.get("profile") or {}
    return {**row, "orcid": prof.get("orcid") or "", "yok": (prof.get("links") or {}).get("yok") or prof.get("source_url") or "", "department": prof.get("department") or "", "patents": len((result.get("patents") or {}).get("items") or []), "by": by,
            "social": is_social(result), "works": works, "partners": [e.get("name") for e in result.get("industry") or [] if e.get("name")][:12]}


def _build() -> None:
    try:
        old = _INDEX["rows"] or {}
        rows = {}
        for i, row in enumerate(_records()):
            have = old.get(row["id"])
            if have and have.get("created_at") == row["created_at"] and "yok" in have:
                rows[row["id"]] = have
                continue
            result = load(row["id"])
            if result:
                rows[row["id"]] = _entry(row, result)
            if i % 20 == 19:
                _INDEX["rows"] = {**old, **rows}
        if rows:
            _INDEX["rows"] = rows
            INDEX.parent.mkdir(parents=True, exist_ok=True)
            tmp = INDEX.with_suffix(".tmp")
            tmp.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
            tmp.replace(INDEX)
        _INDEX["at"] = time.time()
    finally:
        _INDEX["busy"] = False


def index() -> list[dict]:
    """Term weights of the saved people. The list is refreshed behind the answer, so a search never waits for it."""
    with _LOCK:
        if _INDEX["rows"] is None:
            try:
                _INDEX["rows"] = json.loads(INDEX.read_text(encoding="utf-8")) if INDEX.exists() else {}
            except ValueError:
                _INDEX["rows"] = {}
        if not _INDEX["busy"] and time.time() - _INDEX["at"] > 300 and available():
            _INDEX["busy"] = True
            threading.Thread(target=_build, daemon=True, name="iz-index").start()
    return list(_INDEX["rows"].values())


def weights(entry: dict, basis: set[str] | None = None) -> Counter:
    out: Counter = Counter()
    for kind, terms in entry["by"].items():
        if not basis or kind in basis:
            out.update(terms)
    return out
