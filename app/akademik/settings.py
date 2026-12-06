"""Kullanıcı ayarları (Ayarlar sayfası): Gemini, OpenAlex, EPO, Serper.dev anahtarları; WhatsApp otomatik bağlanma.

Dosya: .runtime/settings.json (git'e girmez). Anahtar hiçbir yanıtta, kayıtta ya da hata metninde gösterilmez;
dosyada anahtar yoksa .env'deki GEMINI_API_KEY kullanılır.
"""
from __future__ import annotations

import json
import os

from . import config

PATH = config.PROJECT / ".runtime" / "settings.json"
# Ayarlar'dan girilen servis anahtarları → config değişkeni. Dosyada yoksa .env değeri geçerli kalır.
KEYS = {"openalex_key": "OPENALEX_API_KEY", "epo_key": "EPO_KEY", "epo_secret": "EPO_SECRET", "serper_key": "SERPER_API_KEY"}
ENV = {name: getattr(config, name) for name in KEYS.values()}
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
    apply()
    return data


def apply() -> None:
    """Kayıtlı anahtarları çalışan uygulamaya uygular (yeniden başlatma gerekmez)."""
    data = load()
    for field, name in KEYS.items():
        setattr(config, name, data.get(field) or ENV[name])
    # OPENALEX_PARAMS diğer modüllerde aynı sözlük olarak içe aktarıldı: yerinde güncellenir
    config.OPENALEX_PARAMS.pop("api_key", None)
    if config.OPENALEX_API_KEY:
        config.OPENALEX_PARAMS["api_key"] = config.OPENALEX_API_KEY


def gemini_key() -> str:
    return load().get("gemini_key") or config.GEMINI_API_KEY


def gemini_model() -> str:
    return load().get("gemini_model") or config.GEMINI_MODEL


def public() -> dict:
    """Arayüze giden durum: anahtarın kendisi değil, yalnız var/yok ve nereden geldiği."""
    data = load()
    source = "file" if data.get("gemini_key") else "env" if config.GEMINI_API_KEY else ""
    return {"gemini_key": bool(source), "gemini_source": source, "gemini_model": gemini_model(),
            "models": MODELS, "wa_auto": bool(data.get("wa_auto")),
            "keys": {field: "file" if data.get(field) else "env" if ENV[name] else "" for field, name in KEYS.items()}}


apply()
