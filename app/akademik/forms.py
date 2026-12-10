"""Üniversite İş Birliği Başvuru / Ön Değerlendirme Formu (UİF-01).

Şablon (data/templates/universite-isbirligi-formu.xlsx) olduğu gibi kullanılır: biçim, açılır listeler ve formüller
korunur, yalnız doldurulacak (sarı) hücrelere yazılır. Aynı hücre haritasıyla doldurulup geri gelen form okunur.
Form kayıtları .runtime/forms/<kimlik>.json dosyalarında tutulur.
"""
from __future__ import annotations

import io
import json
import os
import re
import time
import uuid
from copy import copy

from openpyxl import load_workbook

from . import config

TEMPLATE = config.PROJECT / "data" / "templates" / "universite-isbirligi-formu.xlsx"
DIR = config.PROJECT / ".runtime" / "forms"
SHEET = "Başvuru Formu"
ORG = "ASELSANNET"  # şablondaki kurum adı; formun "org" alanıyla değiştirilir
ORG_CELLS = ("A1", "J21", "A87")
INK = "FF1F2937"  # dolu hücrenin yazı rengi (şablondaki ipucu metinleri gri)

# Alan → hücre (birleşik aralıkların sol üst hücresi).
CELLS = {
    "form_date": "L4",
    "unit": "C7", "project": "I7", "lead": "C8", "contact": "I8", "area": "C9", "privacy": "C10", "funding": "I10",
    "aim": "C13", "scope": "C15", "output": "C17",
    "total_months": "C26", "workload": "H26",
    "uni_people": "C31", "firm_people": "F31", "expertise": "C33", "constraint": "C36", "request": "I39",
    "ths_set": "C43", "ths_start": "I43", "ths_target": "L43",
    "ip_owner": "C64", "standard": "I64", "market": "C72",
    "rep_name": "I78", "rep_date": "I79",
    "eval_result": "C88", "evaluator": "I88", "eval_date": "L88", "eval_note": "C89",
}
for _i, _r in enumerate(range(22, 26), 1):  # 4 iş paketi
    CELLS |= {f"wp{_i}_name": f"A{_r}", f"wp{_i}_task": f"B{_r}", f"wp{_i}_months": f"F{_r}",
              f"wp{_i}_uni": f"G{_r}", f"wp{_i}_firm": f"J{_r}"}
# Evet/Hayır ve Var/Yok seçimleri (etiketleri arayüzde)
for _key, _cells in {"support": [f"L{r}" for r in range(31, 39)], "ip": [f"F{r}" for r in range(58, 64)],
                     "quality": [f"L{r}" for r in range(58, 63)],
                     "out": ["C69", "F69", "I69", "L69", "C70", "F70", "I70"],
                     "attach": [f"F{r}" for r in range(78, 86)]}.items():
    CELLS |= {f"{_key}{n}": c for n, c in enumerate(_cells, 1)}
# Excel'de sayı olması gerekenler (THS işaretleri ve toplam kişi formülü sayıyla karşılaştırır)
NUMBERS = {"total_months", "workload", "uni_people", "firm_people", "ths_start", "ths_target",
           *(f"wp{i}_months" for i in range(1, 5))}
KEYS = set(CELLS) | {"org"}
STATUSES = ("Taslak", "Gönderildi", "Yanıt geldi", "Değerlendirildi")


class FormError(Exception):
    pass


def _sheet(wb):
    return wb[SHEET] if SHEET in wb.sheetnames else wb.worksheets[0]


def fill(fields: dict) -> bytes:
    """Şablonu verilen alanlarla doldurur; boş alanlar şablondaki ipucu metniyle kalır."""
    wb = load_workbook(TEMPLATE)
    ws = _sheet(wb)
    org = str(fields.get("org") or "").strip()
    if org:
        for ref in ORG_CELLS:
            ws[ref].value = ws[ref].value.replace(ORG, org)
    for key, ref in CELLS.items():
        value = str(fields.get(key) or "").strip()
        if not value:
            continue
        cell = ws[ref]
        cell.value = int(value) if key in NUMBERS and value.isdigit() else value
        font = copy(cell.font)
        font.color = INK
        cell.font = font
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def read(data: bytes) -> dict:
    """Doldurulmuş UİF-01 formunu okur. Şablondaki ipucu metni duran hücre boş sayılır."""
    try:
        ws = _sheet(load_workbook(io.BytesIO(data), data_only=True))
    except Exception as exc:  # noqa: BLE001 — bozuk ya da Excel olmayan dosya
        raise FormError("Dosya okunamadı; Excel (.xlsx) olmalı.") from exc
    if "Üniversite / Fakülte / Birim" not in str(ws["A7"].value or "") or "İŞBİRLİĞİ" not in str(ws["D1"].value or ""):
        raise FormError("Bu dosya Üniversite İş Birliği Formu (UİF-01) değil.")
    hints = _sheet(load_workbook(TEMPLATE))
    fields = {}
    for key, ref in CELLS.items():
        value = ws[ref].value
        if value is None or value == hints[ref].value:
            continue
        fields[key] = (str(int(value)) if isinstance(value, float) and value.is_integer() else str(value)).strip()
    org = str(ws["A1"].value or "").split("\n")[0].strip()
    if org and org != ORG:
        fields["org"] = org
    return {k: v for k, v in fields.items() if v}


# ------------------------------------------------------------------ sistem verisiyle ön doldurma
def prefill(firm: dict | None = None, person: dict | None = None, result: dict | None = None,
            uni: dict | None = None) -> dict:
    """Yalnız sistemde olan bilgi yazılır; her alanın kaynağı ayrıca döner. Telefon, proje adı, özet ve
    değerlendirme alanları kullanıcıya kalır."""
    from .concepts import turkish_keywords
    from .firm_intake import short_name
    from .industry import match as brand
    from .opportunities import match_university

    fields, sources, notes = {"form_date": time.strftime("%d.%m.%Y")}, {"form_date": "Bugün"}, []

    def put(key, value, source):
        value = re.sub(r"\s+", " ", str(value or "")).strip(" /,")
        if value and key not in fields:
            fields[key], sources[key] = value, source

    p = {k: v for k, v in (person or {}).items() if v}
    prof = (result or {}).get("profile") or {}
    if prof:  # kayıtlı profil: YÖK + açık kaynaklardan çıkarılmış
        inp = result.get("input") or {}
        p = {"name": prof.get("name") or inp.get("name"), "title": prof.get("title"),
             "university": inp.get("university") or prof.get("institution"),
             "department": prof.get("department") or inp.get("department"),
             "email": (prof.get("yok") or {}).get("email") or inp.get("email"), "orcid": prof.get("orcid"),
             "src": "Kayıtlı profil"} | p
    src = p.get("src") or "Seçilen kişi"
    uni_name = p.get("university") or ""
    uni_name = (match_university(uni_name) or {}).get("name") or uni_name  # OpenAlex'in İngilizce adı → YÖK adı
    put("unit", " / ".join(dict.fromkeys(x for x in (uni_name, p.get("faculty"), p.get("department")) if x)), src)
    name, title = p.get("name") or "", p.get("title") or ""
    orcid = str(p.get("orcid") or "").rstrip("/").rsplit("/", 1)[-1]
    lead = f"{title} {name}".strip()
    put("lead", f"{lead} / ORCID: {orcid}" if lead and orcid else lead, src)
    put("contact", p.get("email"), src)
    put("rep_name", f"{name} / {title}" if name and title else name, src)
    put("area", ", ".join((prof.get("interests") or [])[:5]), "Kayıtlı profil")
    if uni:
        put("unit", uni.get("name"), "Üniversite kaydı")
    if firm:
        b = brand(firm["name"]) or {}
        put("org", (b.get("name") or short_name(firm["name"])).replace("i", "İ").upper(), "Firma kaydı")
        put("area", ", ".join((firm.get("sectors") or [])[:4]), "Firma kaydı")
        put("expertise", ", ".join(turkish_keywords([firm["name"], *firm.get("texts", [])])), "Firma konuları")
    pats = ((result or {}).get("patents") or {}).get("items") or []
    if pats:
        notes.append(f"Sistemde bu kişinin {len(pats)} patent ailesi var (ör. {pats[0].get('title', '')[:90]}). "
                     "Fikri mülkiyet bölümünü projeye göre işaretleyin.")
    return {"fields": fields, "sources": sources, "notes": notes,
            "firm": {"id": firm["id"], "name": firm["name"]} if firm else {},
            "person": {"id": (result or {}).get("id") or (uni or {}).get("id") or "",
                       "name": name or (uni or {}).get("name") or ""}}


def filename(rec: dict) -> str:
    f = rec.get("fields") or {}
    who = [x for x in (f.get("org") or (rec.get("firm") or {}).get("name"), (rec.get("person") or {}).get("name")) if x]
    return "UİF-01 " + (" - ".join(who) if who else "İş Birliği Formu")


# ------------------------------------------------------------------ kayıtlar
_ID = re.compile(r"^[0-9a-f]{12}$")


def _path(fid: str):
    if not _ID.match(fid or ""):
        raise KeyError(fid)
    return DIR / f"{fid}.json"


def get(fid: str) -> dict:
    try:
        return json.loads(_path(fid).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise KeyError(fid) from exc


def save(record: dict) -> dict:
    now = time.strftime("%Y-%m-%d %H:%M")
    fid = record.get("id") or uuid.uuid4().hex[:12]
    try:
        created = get(fid).get("created", now)
    except KeyError:
        created = now
    fields = {k: v for k, v in (record.get("fields") or {}).items() if k in KEYS and str(v).strip()}
    record = {**record, "id": fid, "created": created, "updated": now, "fields": fields,
              "sources": {k: v for k, v in (record.get("sources") or {}).items() if k in fields}}
    path = _path(fid)
    DIR.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(record, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, path)
    return record


def delete(fid: str) -> None:
    _path(fid).unlink(missing_ok=True)


def all_forms() -> list[dict]:
    """Liste için özet: firma, karşı taraf, proje, durum, değerlendirme."""
    items = []
    for path in DIR.glob("*.json") if DIR.is_dir() else ():
        try:
            r = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        f = r.get("fields") or {}
        items.append({"id": r.get("id"), "updated": r.get("updated", ""), "status": r.get("status", "Taslak"),
                      "firm": (r.get("firm") or {}).get("name") or f.get("org", ""),
                      "person": (r.get("person") or {}).get("name") or f.get("lead", "").split("/")[0].strip(),
                      "unit": f.get("unit", ""), "project": f.get("project", ""), "result": f.get("eval_result", "")})
    return sorted(items, key=lambda x: x["updated"], reverse=True)
