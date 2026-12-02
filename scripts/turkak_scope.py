#!/usr/bin/env python3
"""data/akredite.json'daki laboratuvarların kapsamını TÜRKAK e-imzalı sertifika PDF'lerinden doldurur.

Önce Chrome konsolunda scripts/turkak_console.js çalıştırılır (liste + ayrıntı + e-imza kodu → akredite.json).
Bu betik her laboratuvarın sertifika PDF'ini indirir (TÜRKAK ASİST'in "PDF İndir" düğmesinin çağırdığı adres),
metnini çıkarır, kapsam kısmını "scope" alanına yazar. PDF diske kaydedilmez. Kapsamı dolu olanlar atlanır;
yarıda kesilirse yeniden çalıştırınca kaldığı yerden devam eder.

Kullanım: .venv/bin/python scripts/turkak_scope.py
"""
import json
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import pymupdf

ROOT = Path(__file__).resolve().parent.parent
FILE = ROOT / "data" / "akredite.json"
PDF_URL = "https://api.turkak.org.tr/Utility/api/v1/PDF/DownloadSignedFile/{}/true"
HEADERS = {"User-Agent": "Mozilla/5.0 (AcademicSectorMatcher; open data cache)",
           "Origin": "https://asist.turkak.org.tr", "Referer": "https://asist.turkak.org.tr/"}
PARALLEL, WAIT, SCOPE_CHARS = 4, 0.3, 6000
SKIP = re.compile(r"^(Laboratuvarda|Açıklamalar|Ölçüm Büyüklüğü|Genişletilmiş|Sayfa \d|Revizyon|Akreditasyon No|Adresi|Telefon|Fax|"
                  r"E-Posta|Web Sitesi|:|Bu belge \d+ sayılı)", re.I)
MAX_PAGES = 15  # kapsam zaten SCOPE_CHARS ile sınırlı; büyük sertifikada ilk sayfalar yeter


def pdf_bytes(client: httpx.Client, esign: str) -> bytes:
    for i in range(3):
        r = client.post(PDF_URL.format(esign), headers=HEADERS)
        if r.status_code == 200:
            body = r.content
            if body[:4] == b"%PDF":
                return body
            try:  # bazı uç noktalar PDF'i JSON içinde base64 döndürür
                import base64
                data = r.json()
                b64 = next((v for v in (data.values() if isinstance(data, dict) else [data])
                            if isinstance(v, str) and len(v) > 1000), "")
                return base64.b64decode(b64) if b64 else b""
            except ValueError:
                return b""
        if r.status_code in (401, 403):
            raise SystemExit(f"HTTP {r.status_code}: TÜRKAK PDF isteği izin istemiyor/engelledi. Durduruldu.")
        time.sleep(2 * (i + 1))
    return b""


def scope_text(pdf: bytes, code: str) -> str:
    with pymupdf.open(stream=pdf, filetype="pdf") as doc:  # pypdf Türkçe 'i' harflerini düşürüyor; PyMuPDF düzgün
        text = "\n".join(doc[i].get_text() for i in range(min(len(doc), MAX_PAGES)))
    parts = text.split(code)
    ek = " \n".join(parts[2:]) if len(parts) > 2 else text  # kod ikinci kez geçtiği yerden sonrası = Ek (kapsam)
    lines = []
    for raw in ek.splitlines():
        s = re.sub(r"\s+", " ", raw).strip()
        if re.search(r"[A-Za-zÇĞİÖŞÜçğıöşü]{3,}", s) and not SKIP.match(s) and s not in lines:
            lines.append(s)
    return " | ".join(lines)[:SCOPE_CHARS]


def main() -> None:
    if not FILE.exists():
        sys.exit("data/akredite.json yok: önce scripts/turkak_console.js çalıştırın.")
    data = json.loads(FILE.read_text(encoding="utf-8"))
    todo = [lab for lab in data["labs"] if lab.get("esign") and not lab.get("scope")]
    print(f"{len(data['labs'])} laboratuvar, kapsamı alınacak {len(todo)}.", flush=True)
    lock, done = threading.Lock(), [0]

    def save():
        FILE.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

    def work(lab, client):
        try:
            pdf = pdf_bytes(client, lab["esign"])
            lab["scope"] = scope_text(pdf, lab["code"]) if pdf else ""
        except SystemExit:
            raise
        except Exception as exc:  # noqa: BLE001 — bozuk PDF tek laboratuvarı etkiler
            print(f"  {lab['code']}: {type(exc).__name__}", flush=True)
        time.sleep(WAIT)
        with lock:
            done[0] += 1
            if done[0] % 50 == 0:
                save()
                print(f"  {done[0]}/{len(todo)}", flush=True)

    with httpx.Client(timeout=60) as client, ThreadPoolExecutor(PARALLEL) as pool:
        list(pool.map(lambda lab: work(lab, client), todo))
    data["scope_source"] = "TÜRKAK e-imzalı akreditasyon sertifikaları (PDF)"
    data["scope_fetched"] = time.strftime("%Y-%m-%d")
    save()
    print(f"Bitti: {sum(1 for x in data['labs'] if x.get('scope'))}/{len(data['labs'])} laboratuvarda kapsam var.")


if __name__ == "__main__":
    main()
