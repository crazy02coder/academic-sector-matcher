#!/usr/bin/env python3
"""CORDIS açık verisinden en az bir Türk katılımcısı olan H2020 ve Horizon Europe projelerini data/cordis_tr.json'a yazar.

Kaynak (Avrupa Komisyonu, CORDIS; data.europa.eu üzerinden yayımlanır):
  https://data.europa.eu/data/datasets/cordish2020projects
  https://data.europa.eu/data/datasets/cordis-eu-research-projects-under-horizon-europe-2021-2027
Lisans: European Commission reuse notice — Komisyon Kararı 2011/833/AB (http://data.europa.eu/eli/dec/2011/833/oj);
kaynak gösterilerek yeniden kullanılabilir.

Kullanım: .venv/bin/python scripts/cordis_cache.py
Sunucu bu dosyayı yalnız okur; istek anında CORDIS'e gidilmez. Zip dosyaları geçici klasöre iner ve silinir.
"""
import csv
import io
import json
import sys
import tempfile
import time
import zipfile
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "cordis_tr.json"
DATASETS = {
    "H2020": ("https://cordis.europa.eu/data/cordis-h2020projects-csv.zip",
              "https://data.europa.eu/data/datasets/cordish2020projects"),
    "HORIZON": ("https://cordis.europa.eu/data/cordis-HORIZONprojects-csv.zip",
                "https://data.europa.eu/data/datasets/cordis-eu-research-projects-under-horizon-europe-2021-2027"),
}
LICENSE = {"name": "European Commission reuse notice (Komisyon Kararı 2011/833/AB)",
           "url": "http://data.europa.eu/eli/dec/2011/833/oj"}
MAX_PARTNERS = 30  # proje başına Türk olmayan ortak sayısı (koordinatör önce)
OBJECTIVE_CHARS = 500


def _download(url: str, folder: Path) -> Path:
    path = folder / url.rsplit("/", 1)[-1]
    with httpx.stream("GET", url, timeout=300, follow_redirects=True,
                      headers={"User-Agent": "AcademicSectorMatcher/1.0 (open data cache)"}) as r:
        r.raise_for_status()
        with path.open("wb") as f:
            for chunk in r.iter_bytes(1 << 16):
                f.write(chunk)
    print(f"  indirildi: {path.name} ({path.stat().st_size // 1024} KB)", flush=True)
    return path


def _rows(zf: zipfile.ZipFile, basename: str):
    member = next((n for n in zf.namelist() if n.rsplit("/", 1)[-1].lower() == basename.lower()), None)
    if not member:
        return
    with zf.open(member) as raw:
        text = io.TextIOWrapper(raw, encoding="utf-8-sig", newline="")
        yield from csv.DictReader(text, delimiter=";", quotechar='"')


def _programme(path: Path, programme: str) -> list[dict]:
    with zipfile.ZipFile(path) as zf:
        orgs: dict[str, list[dict]] = {}
        for o in _rows(zf, "organization.csv"):
            orgs.setdefault(o.get("projectID") or "", []).append(o)
        tr_ids = {pid for pid, items in orgs.items() if any((x.get("country") or "").upper() == "TR" for x in items)}
        scivoc: dict[str, list[str]] = {}
        for s in _rows(zf, "euroSciVoc.csv"):
            pid = s.get("projectID") or ""
            if pid in tr_ids and s.get("euroSciVocTitle"):
                scivoc.setdefault(pid, []).append(s["euroSciVocTitle"])
        out = []
        for p in _rows(zf, "project.csv"):
            pid = p.get("id") or ""
            if pid not in tr_ids:
                continue
            members = sorted(orgs[pid], key=lambda x: (x.get("role") != "coordinator", int(x.get("order") or 999)))
            tr = [x for x in members if (x.get("country") or "").upper() == "TR"]
            other = [x for x in members if (x.get("country") or "").upper() != "TR"][:MAX_PARTNERS]
            out.append({
                "id": pid, "acronym": p.get("acronym") or "", "title": p.get("title") or "", "programme": programme,
                "start": p.get("startDate") or "", "end": p.get("endDate") or "", "status": p.get("status") or "",
                "updated": (p.get("contentUpdateDate") or "")[:10],
                "objective": " ".join((p.get("objective") or "").split())[:OBJECTIVE_CHARS],
                "scivoc": list(dict.fromkeys(scivoc.get(pid, [])))[:8],
                "orgs": [{"name": x.get("name") or "", "country": (x.get("country") or "").upper(), "city": x.get("city") or "",
                          "type": x.get("activityType") or "", "role": x.get("role") or "", "sme": x.get("SME") == "true"}
                         for x in tr + other],
            })
        return out


def main() -> None:
    csv.field_size_limit(sys.maxsize)
    projects, sources = [], []
    with tempfile.TemporaryDirectory() as tmp:
        for programme, (url, page) in DATASETS.items():
            print(f"{programme}: {url}", flush=True)
            items = _programme(_download(url, Path(tmp)), programme)
            print(f"  Türk katılımcılı proje: {len(items)}", flush=True)
            projects += items
            sources.append({"programme": programme, "download": url, "dataset": page})
    OUT.write_text(json.dumps({"fetched": time.strftime("%Y-%m-%d"), "license": LICENSE, "sources": sources,
                               "projects": projects}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Yazıldı: {OUT} — {len(projects)} proje, {OUT.stat().st_size // 1024} KB", flush=True)


if __name__ == "__main__":
    main()
