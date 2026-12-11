"""İş birliği formunu seçilen ikilinin (firma × akademisyen / üniversite) sistemdeki bilgisiyle doldurur.

- Şablon (UİF-01, data/templates/universite-isbirligi-formu.xlsx): bilinen hücrelere yazılır; biçim, açılır listeler ve
  formüller korunur.
- Kullanıcının yüklediği başka bir Excel formu: etiketler okunur ("Üniversite", "Yürütücü", "E-posta", "ORCID" …) ve
  yanlarındaki boş hücreye (başlık satırıysa altına) yazılır.
Dolu hücreye dokunulmaz; sistemde olmayan bilgi boş kalır.
"""
from __future__ import annotations

import io
import re
import time
from copy import copy

from openpyxl import load_workbook
from openpyxl.cell.cell import MergedCell

from . import config

TEMPLATE = config.PROJECT / "data" / "templates" / "universite-isbirligi-formu.xlsx"
SHEET = "Başvuru Formu"
ORG = "ASELSANNET"  # şablondaki kurum adı; firma adıyla değiştirilir
ORG_CELLS = ("A1", "J21", "A87")
INK = "FF1F2937"  # yazılan hücrenin rengi (şablondaki ipucu metinleri gri)
# UİF-01 alanı → (hücre, bildirimdeki ad)
UIF = {"form_date": ("L4", "tarih"), "unit": ("C7", "birim"), "lead": ("C8", "yürütücü"), "contact": ("I8", "e-posta"),
       "area": ("C9", "uygulama alanı"), "expertise": ("C33", "uzmanlıklar"), "rep_name": ("I78", "temsilci")}
# Başka formda etiket → değer; ilk eşleşen kural geçerli. "@" ile bitenler kişinin: firma bölümünde yazılmaz.
RULES = [(re.compile(p), k) for p, k in (
    (r"orc[iı]d", "orcid"),
    (r"e-?posta|e-?ma[iı]l", "email@"),
    (r"(firma|şirket|kuruluş)\w*\s*(ad[ıi]?\b|unvan|ism)|^(firma|şirket|kuruluş)$", "firm"),
    (r"sektör|faaliyet (alan|konu)", "sectors"),
    (r"üniversite.*(fakülte|bölüm|birim)|(fakülte|bölüm|birim).*üniversite", "unit"),
    (r"üniversite", "university"),
    (r"fakülte|enstitü|yüksekokul", "faculty"),
    (r"bölüm|anabilim", "department"),
    (r"unvan.*ad[ıi]? ?soyad|ad[ıi]? ?soyad.*unvan|yürütücü|araştırmacı|akademisyen|öğretim üyesi|danışman(?!lık)",
     "fullname@"),
    (r"ad[ıi]? ?soyad|^ad[ıi]?$|^isim", "name@"),
    (r"unvan", "title@"),
    (r"uzmanlık|ilgi alan|araştırma alan|çalışma alan", "interests"),
    (r"^(form |başvuru |düzenleme )?tarih", "date"),
)]
SKIP = re.compile(r"adres|telefon|faks|vergi|imza|numara|\bno\b|iban|kimlik|bütçe|tutar|ücret|sayı|süre|oran|bilgi|"
                  r"formu|protokol|sözleşme")
FIRM_W = re.compile(r"firma|şirket|kuruluş|yatırımcı|işletme")
UNI_W = re.compile(r"üniversite|akademisyen|öğretim|araştırmacı|yürütücü|fakülte|danışman")


class FormError(Exception):
    pass


def _sheet(wb):
    return wb[SHEET] if SHEET in wb.sheetnames else wb.worksheets[0]


def _norm(s) -> str:
    return re.sub(r"\s+", " ", str(s).replace("İ", "i").replace("I", "ı").lower()).strip(" :*.-")


def facts(firm=None, person=None, result=None, uni=None) -> dict:
    """Seçilen ikilinin sistemdeki bilgisi; olmayan alan hiç dönmez."""
    from .concepts import turkish_keywords
    from .firm_intake import short_name
    from .industry import match as brand
    from .opportunities import match_university

    p = {k: v for k, v in (person or {}).items() if v}
    prof = (result or {}).get("profile") or {}
    if prof:  # kayıtlı profil: YÖK + açık kaynaklardan çıkarılmış
        inp = result.get("input") or {}
        p = {"name": prof.get("name") or inp.get("name"), "title": prof.get("title"),
             "university": inp.get("university") or prof.get("institution"),
             "department": prof.get("department") or inp.get("department"),
             "email": (prof.get("yok") or {}).get("email") or inp.get("email"), "orcid": prof.get("orcid"),
             "interests": ", ".join((prof.get("interests") or [])[:5])} | p
    uni_name = p.get("university") or (uni or {}).get("name") or ""
    uni_name = (match_university(uni_name) or {}).get("name") or uni_name  # OpenAlex'in İngilizce adı → YÖK adı
    v = {**p, "university": uni_name, "orcid": str(p.get("orcid") or "").rstrip("/").rsplit("/", 1)[-1],
         "date": time.strftime("%d.%m.%Y")}
    if firm:
        b = brand(firm["name"]) or {}
        v |= {"firm": firm["name"], "brand": (b.get("name") or short_name(firm["name"])).replace("i", "İ").upper(),
              "sectors": ", ".join((firm.get("sectors") or [])[:4]),
              "topics": ", ".join(turkish_keywords([firm["name"], *firm.get("texts", [])]))}
    v = {k: re.sub(r"\s+", " ", str(x)).strip(" /,") for k, x in v.items() if x}
    v["fullname"] = f"{v.get('title', '')} {v.get('name', '')}".strip()
    v["unit"] = " / ".join(dict.fromkeys(v[k] for k in ("university", "faculty", "department") if v.get(k)))
    return {k: x for k, x in v.items() if x}


def _fill_uif(ws, v: dict) -> list[str]:
    lead = v.get("fullname", "")
    f = {"form_date": v.get("date"), "unit": v.get("unit"), "contact": v.get("email"),
         "lead": f"{lead} / ORCID: {v['orcid']}" if lead and v.get("orcid") else lead,
         "rep_name": f"{v['name']} / {v['title']}" if v.get("name") and v.get("title") else v.get("name"),
         "area": v.get("interests") or v.get("sectors"), "expertise": v.get("topics")}
    hints, done = _sheet(load_workbook(TEMPLATE)), []
    if v.get("brand") and ORG in str(ws["A1"].value or ""):
        for ref in ORG_CELLS:
            ws[ref].value = str(ws[ref].value or "").replace(ORG, v["brand"])
        done.append("kurum adı")
    for key, (ref, label) in UIF.items():
        cell = ws[ref]
        if not f.get(key) or cell.value not in (None, "", hints[ref].value):  # dolu hücreye dokunma
            continue
        cell.value = f[key]
        font = copy(cell.font)
        font.color = INK
        cell.font = font
        done.append(label)
    return done


def _fill_labels(wb, v: dict) -> list[str]:
    done = []
    for ws in wb.worksheets:
        if ws.sheet_state != "visible":
            continue
        span = {(r.min_row, r.min_col): r for r in ws.merged_cells.ranges}
        owner, used = None, set()  # owner: son görülen bölüm (firma / üniversite)
        for row in ws.iter_rows():
            for cell in row:
                if not isinstance(cell.value, str) or cell.coordinate in used:
                    continue
                t = _norm(cell.value)
                owner = "firm" if FIRM_W.search(t) else "uni" if UNI_W.search(t) else owner
                key = next((k for p, k in RULES if p.search(t)), None) if len(t) <= 60 and "@" not in t else None
                if not key or (SKIP.search(t) and key != "email@") or (key.endswith("@") and owner == "firm"):
                    continue
                value = v.get(key.rstrip("@"))
                rng = span.get((cell.row, cell.column))
                col, last = (rng.max_col, rng.max_row) if rng else (cell.column, cell.row)
                if not value or (rng and col >= ws.max_column):  # tablo genişliğindeki başlık: sağında değer yok
                    continue
                target = ws.cell(cell.row, col + 1)
                if str(target.value or "").strip():  # sağı da etiket: başlık satırı, değer altına
                    target = ws.cell(last + 1, cell.column) if last < ws.max_row else target
                if isinstance(target, MergedCell) or str(target.value or "").strip():
                    continue
                target.value = value
                used.add(target.coordinate)
                done.append(cell.value.strip()[:40])
    return done


def make(data: bytes | None, firm=None, person=None, result=None, uni=None) -> tuple[bytes, dict]:
    """(xlsx, {name, filled}) döner. data yoksa sistemdeki UİF-01 şablonu doldurulur."""
    v = facts(firm, person, result, uni)
    try:
        wb = load_workbook(io.BytesIO(data) if data else TEMPLATE)
    except Exception as exc:  # noqa: BLE001 — bozuk ya da Excel olmayan dosya
        raise FormError("Dosya okunamadı; Excel (.xlsx) olmalı.") from exc
    ws = _sheet(wb)
    uif = "Üniversite / Fakülte / Birim" in str(ws["A7"].value or "") and "İŞBİRLİĞİ" in str(ws["D1"].value or "")
    done = _fill_uif(ws, v) if uif else _fill_labels(wb, v)
    if not done:
        raise FormError("Formda sistemin tanıdığı boş alan bulunamadı (ör. Adı Soyadı, Üniversite, E-posta, ORCID; "
                        "değer hücresi etiketin sağında boş olmalı).")
    out = io.BytesIO()
    wb.save(out)
    who = " - ".join(x for x in (v.get("brand"), v.get("name") or v.get("university")) if x)
    return out.getvalue(), {"name": f"{'UİF-01' if uif else 'Form'} {who or 'İş Birliği Formu'}", "filled": done}
