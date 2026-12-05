"""Gemini istemcisi (yalnız benzerlik analizinde kullanılır). Anahtar .env'deki GEMINI_API_KEY."""
from __future__ import annotations

import asyncio
import json

import httpx

from . import settings
from .config import redact

BASE = "https://generativelanguage.googleapis.com/v1beta"
FALLBACK = "gemini-3-flash-preview"  # birincil model kota/yoğunluk (429/503) verirse


def enabled() -> bool:
    return bool(settings.gemini_key())


async def generate_json(system: str, prompt: str, schema: dict, timeout: float = 90) -> dict:
    key, primary = settings.gemini_key(), settings.gemini_model()
    if not key:
        raise RuntimeError("Gemini anahtarı tanımlı değil (Ayarlar → Gemini).")
    body = {"systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json", "responseSchema": schema}}
    async with httpx.AsyncClient(timeout=timeout) as client:
        for attempt, model in enumerate((primary, primary, FALLBACK)):
            r = await client.post(f"{BASE}/models/{model}:generateContent", json=body,
                                  headers={"x-goog-api-key": key})
            if r.status_code not in (429, 500, 503):
                break
            await asyncio.sleep(4 if attempt == 0 else 1)
    if r.status_code != 200:
        raise RuntimeError(f"Gemini HTTP {r.status_code}: {redact(r.text).replace(key, '***')[:200]}")
    parts = ((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
    return json.loads(text)
