#!/usr/bin/env bash
# Tek komut: bash run.sh  → http://127.0.0.1:8765
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then python3 -m venv .venv; fi
if [ ! -f .venv/.installed ] || [ requirements.txt -nt .venv/.installed ]; then
  .venv/bin/python -m pip install -q -r requirements.txt
  .venv/bin/scrapling install                     # Scrapling'in tarayıcıları (Chromium, stealth)
  touch .venv/.installed
fi
if command -v npm >/dev/null && [ ! -x node_modules/.bin/rea ]; then npm install --no-audit --no-fund || echo "REA kurulamadı; Scrapling-only modda devam."; fi
exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "${PORT:-8765}"
