"""Profil çıkarıcının ayarları ve araç keşfi (REA, Chromium). Yapay zekâ kullanılmaz."""
from __future__ import annotations

import glob
import os
import platform
import shutil
from pathlib import Path

# academic-sector-matcher kökü. Mac uygulaması (.app) paketin içine yazamaz: başlatıcı ASM_HOME ile kullanıcının
# ~/Library/Application Support/AcademicSectorMatcher klasörünü verir (data, .runtime, .env orada).
PROJECT = Path(os.environ.get("ASM_HOME") or Path(__file__).resolve().parents[2])
ROOT = PROJECT / ".runtime" / "akademik"  # profil çıkarıcının yazdığı her şey (tarifler, önbellek, profiller)
RUNS_DIR = ROOT / "runs"
CACHE_DIR = ROOT / "cache"


def _load_env(path: Path) -> None:
    """Proje kökündeki .env (KEY=değer satırları); ortamda zaten tanımlı olanlar ezilmez."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        key, sep, value = line.strip().partition("=")
        if sep and key and not key.startswith("#"):
            os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


_load_env(PROJECT / ".env")


USER_AGENT = "AcademicSectorMatcher/1.0 (academic research PoC; mailto:academic-sector-matcher@example.org)"
CONTACT_MAIL = os.getenv("OPENALEX_MAILTO", "academic-sector-matcher@example.org")
# OpenAlex ücretsiz anahtarı (.env: OPENALEX_API_KEY=…). Anahtarsız istekler IP başına günlük ortak bütçeyi
# (~1000 istek) paylaşır; anahtarla kişisel bütçe kullanılır. Yalnızca OpenAlex isteklerine eklenir.
OPENALEX_API_KEY = os.getenv("OPENALEX_API_KEY", "")
OPENALEX_PARAMS = {"mailto": CONTACT_MAIL} | ({"api_key": OPENALEX_API_KEY} if OPENALEX_API_KEY else {})


def redact(text: str) -> str:
    """Kullanıcıya gösterilen hata metinlerinden (istek URL'leri) anahtarları siler."""
    try:
        from .settings import load
        extra = (load().get("gemini_key") or "",)
    except Exception:  # noqa: BLE001
        extra = ()
    for secret in (OPENALEX_API_KEY, EPO_KEY, EPO_SECRET, GEMINI_API_KEY, SERPER_API_KEY, *extra):
        if secret:
            text = text.replace(secret, "***")
    return text

# Crawler sınırları: kibar ve sınırlı.
# EPO Open Patent Services (patentler) ve Gemini (benzerlik ölçümü): .env
EPO_KEY = os.getenv("EPO_KEY", "")
EPO_SECRET = os.getenv("EPO_SECRET", "")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash")
# Serper.dev (Google sonuçları, JSON): Brave arama sayfasının 10 sn penceresi doluyken kullanılır. .env: SERPER_API_KEY
SERPER_API_KEY = os.getenv("SERPER_API_KEY", "")

CRAWL_MAX_PAGES = int(os.getenv("CRAWL_MAX_PAGES", "90"))
CRAWL_CONCURRENCY = int(os.getenv("CRAWL_CONCURRENCY", "8"))
CRAWL_MAX_DEPTH = int(os.getenv("CRAWL_MAX_DEPTH", "3"))


def rea_command() -> list[str] | None:
    """REA CLI: önce REA_BIN, sonra proje içi node_modules, sonra PATH."""
    explicit = os.getenv("REA_BIN")
    if explicit and Path(explicit).exists():
        return [explicit]
    script = PROJECT / "node_modules" / "rea-agents" / "scripts" / "rea.mjs"
    if script.exists() and (os.name == "nt" or not shutil.which("node")):
        # Windows: .bin/rea bir kabuk betiğidir; betik Node ile çağrılır. Node yoksa (masaüstü paketi, Windows ya da
        # Mac) Playwright'ın Node'u.
        node = shutil.which("node")
        if not node:
            try:
                from playwright._impl._driver import compute_driver_executable
                node = compute_driver_executable()[0]
            except Exception:  # noqa: BLE001
                node = None
        if node and Path(node).exists():
            return [node, str(script)]
    local = PROJECT / "node_modules" / ".bin" / "rea"
    if local.exists() and os.name != "nt":
        return [str(local)]
    found = shutil.which("rea")
    return [found] if found else None


def hidden_process() -> dict:
    """Windows'ta (pencereli exe) her alt süreç için cmd penceresi açılmasın."""
    if os.name == "nt":
        import subprocess
        return {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)}
    return {}


def chromium_executable() -> str | None:
    """REA'nın 'launch' modu için Playwright'ın indirdiği Chromium'u bulur."""
    explicit = os.getenv("REA_CHROME")
    if explicit and Path(explicit).exists():
        return explicit
    base = os.getenv("PLAYWRIGHT_BROWSERS_PATH") or (
        str(Path.home() / "Library/Caches/ms-playwright")
        if platform.system() == "Darwin"
        else str(Path.home() / ".cache/ms-playwright")
    )
    patterns = [
        "chromium-*/chrome-mac*/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        "chromium-*/chrome-mac*/Chromium.app/Contents/MacOS/Chromium",
        "chromium-*/chrome-linux*/chrome",
        "chromium-*/chrome-win*/chrome.exe",
    ]
    hits: list[str] = []
    for pattern in patterns:
        hits.extend(glob.glob(os.path.join(base, pattern)))
    if hits:
        return sorted(hits)[-1]
    for name in ("chromium", "chromium-browser", "google-chrome"):
        found = shutil.which(name)
        if found:
            return found
    return None
