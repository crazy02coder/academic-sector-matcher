"""Kullanıcı ayarları (Ayarlar sayfası): Gemini anahtarı/modeli, WhatsApp otomatik bağlanma.

Dosya: .runtime/settings.json (git'e girmez). Anahtar hiçbir yanıtta, kayıtta ya da hata metninde gösterilmez;
dosyada anahtar yoksa .env'deki GEMINI_API_KEY kullanılır.
"""
from __future__ import annotations

import json
import os

from . import config

PATH = config.PROJECT / ".runtime" / "settings.json"
MODELS = ["gemini-3.5-flash", "gemini-3-flash-preview", "gemini-3-pro-preview", "gemini-2.5-flash", "gemini-2.5-pro"]


def load() -> dict:
    try:
        data = json.loads(PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save(**changes) -> dict:
    data = load() | changes
    data = {k: v for k, v in data.items() if v not in (None, "")}
    PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    tmp.replace(PATH)
    return data


def gemini_key() -> str:
    return load().get("gemini_key") or config.GEMINI_API_KEY


def gemini_model() -> str:
    return load().get("gemini_model") or config.GEMINI_MODEL


def public() -> dict:
    """Arayüze giden durum: anahtarın kendisi değil, yalnız var/yok ve nereden geldiği."""
    data = load()
    source = "file" if data.get("gemini_key") else "env" if config.GEMINI_API_KEY else ""
    return {"gemini_key": bool(source), "gemini_source": source, "gemini_model": gemini_model(),
            "models": MODELS, "wa_auto": bool(data.get("wa_auto"))}
