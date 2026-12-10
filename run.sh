#!/usr/bin/env bash
# Tek komut: bash run.sh  → http://127.0.0.1:8765   (Windows: run.bat)
set -euo pipefail
cd "$(dirname "$0")"
export PYTHONUTF8=1   # exe ile aynı: dosyalar UTF-8 okunur (Türkçe Windows varsayılanı cp1254)
if [ ! -d .venv ]; then
  if command -v py >/dev/null; then py -3.12 -m venv .venv || py -3 -m venv .venv; else python3 -m venv .venv; fi
fi
BIN=.venv/bin; [ -d .venv/Scripts ] && BIN=.venv/Scripts   # Windows'ta sanal ortamın programları Scripts altında
if [ ! -f .venv/.installed ] || [ requirements.txt -nt .venv/.installed ]; then
  "$BIN/python" -m pip install -q -r requirements.txt
  "$BIN/scrapling" install                     # Scrapling'in tarayıcıları (Chromium, stealth)
  touch .venv/.installed
fi
if command -v npm >/dev/null && [ ! -f node_modules/rea-agents/scripts/rea.mjs ]; then npm install --no-audit --no-fund || echo "REA kurulamadı; Scrapling-only modda devam."; fi
exec "$BIN/python" -m uvicorn app.main:app --host 127.0.0.1 --port "${PORT:-8765}"
