"""Academic Sector Matcher masaüstü başlatıcısı (Windows exe'nin ve Mac .app'in giriş noktası; PyInstaller ile paketlenir).

Açılınca:
  1. Sunucuyu (FastAPI + uvicorn) arka planda, boş bir yerel portta başlatır.
  2. Uygulamanın kendi penceresini açar (pywebview; Windows'ta Edge WebView2): önce logolu yükleme ekranı, sunucu
     hazır olunca aynı pencerede uygulama. Adres çubuğu, sağ tık menüsü ve geliştirici araçları yoktur; dış
     bağlantılar varsayılan tarayıcıda açılır. Pencerenin boyutu ve yeri hatırlanır.
  3. WebView2 yoksa (eski Windows) eski yol: küçük kontrol penceresi ve varsayılan tarayıcı.
  4. Tarama için gereken Chromium'u (Playwright, Patchright) ilk açılışta bir kez indirir.
Pencere kapanınca sunucu da kapanır.

Uygulama başka bir süreç olarak kendini çağırdığında ("exe -m app.akademik.search_worker") yalnız o modül çalışır.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

FROZEN = getattr(sys, "frozen", False)
BASE = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))


def _worker_mode() -> bool:
    """Uygulamanın alt süreçleri ("python -m app.akademik.search_worker" yerine "exe -m …")."""
    if len(sys.argv) >= 3 and sys.argv[1] == "-m":
        import runpy
        if FROZEN:  # pencereli exe'de standart akışlar boştur; üst sürecin verdiği borular yeniden bağlanır
            try:
                sys.stdin = open(0, "r", encoding="utf-8", closefd=False)
                sys.stdout = open(1, "w", encoding="utf-8", closefd=False)
                sys.stderr = open(2, "w", encoding="utf-8", closefd=False)
            except OSError:
                pass
        module = sys.argv[2]
        sys.argv = [sys.argv[0], *sys.argv[3:]]
        runpy.run_module(module, run_name="__main__", alter_sys=True)
        return True
    return False


if _worker_mode():
    sys.exit(0)

MAC = sys.platform == "darwin"


def _prepare_mac_home(home: Path) -> None:
    """Mac .app'i paketin içine yazamaz (yazarsa paket bozulur): uygulamanın verisi kullanıcının klasöründe tutulur.
    data/ paketten kopyalanır. Yeni sürümde paketteki dosya değiştiyse kopya yenilenir; kullanıcının uygulamada
    değiştirdiği dosya (ör. elle eklenen firmalar) korunur. node_modules (REA) paketten bağlanır."""
    import hashlib
    import json
    import shutil

    def digest(p: Path) -> str:
        return hashlib.sha1(p.read_bytes()).hexdigest()

    (home / ".runtime").mkdir(parents=True, exist_ok=True)
    sums_file = home / ".runtime" / "bundle-data.json"  # son kopyalanan paket dosyalarının özeti
    try:
        sums = json.loads(sums_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        sums = {}
    src_root = BASE / "data"
    for src in (p for p in src_root.rglob("*") if p.is_file()) if src_root.is_dir() else ():
        rel = src.relative_to(src_root).as_posix()
        dst = home / "data" / rel
        new = digest(src)
        if dst.exists():
            cur = digest(dst)
            if cur == new:
                sums[rel] = new
                continue
            if cur != sums.get(rel):
                continue  # kullanıcı uygulamada değiştirmiş: dokunulmaz
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        sums[rel] = new
    try:
        sums_file.write_text(json.dumps(sums), encoding="utf-8")
    except OSError:
        pass
    modules, link = BASE / "node_modules", home / "node_modules"
    if modules.is_dir() and (not link.exists() or link.is_symlink()) and (not link.is_symlink() or link.resolve() != modules.resolve()):
        try:
            if link.is_symlink():
                link.unlink()
            link.symlink_to(modules, target_is_directory=True)
        except OSError:
            pass


if FROZEN and MAC:
    HOME = Path.home() / "Library" / "Application Support" / "AcademicSectorMatcher"
    _prepare_mac_home(HOME)
    os.environ["ASM_HOME"] = str(HOME)  # app/akademik/config.py PROJECT
else:
    HOME = BASE

os.chdir(BASE)
# PyInstaller'ın Playwright kancası tarayıcıları paketin içinde arar (PLAYWRIGHT_BROWSERS_PATH=0); paket Chromium
# taşımadığı için bilgisayarın ortak klasörü kullanılır. İlk açılıştaki indirme de buraya yapılır.
os.environ["PLAYWRIGHT_BROWSERS_PATH"] = (str(Path.home() / "Library" / "Caches" / "ms-playwright") if MAC
                                          else str(Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "ms-playwright"))
if str(BASE) not in sys.path:
    sys.path.insert(0, str(BASE))
LOGS = HOME / ".runtime"
LOGS.mkdir(parents=True, exist_ok=True)
if FROZEN or sys.stdout is None:
    # Pencereli exe'nin konsolu yok: sunucu kayıtları dosyaya yazılır.
    _log = open(LOGS / "app.log", "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stderr = _log

import json  # noqa: E402
import socket  # noqa: E402
import subprocess  # noqa: E402
import threading  # noqa: E402
import time  # noqa: E402
import urllib.request  # noqa: E402
import webbrowser  # noqa: E402

TITLE = "Academic Sector Matcher"
DEFAULT_PORT = 8765
WINDOW_FILE = HOME / ".runtime" / "window.json"  # pencerenin son boyutu ve yeri
# Uygulama penceresinin kalıcı verisi (yerel depolama, çerezler): her açılışta silinmesin diye diskte tutulur.
WEBVIEW_DATA = HOME / "webview" if MAC else Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "AcademicSectorMatcher" / "webview"

SPLASH = """<!doctype html><html lang="tr"><head><meta charset="utf-8"><style>
:root{--bg:#fff;--text:#0a0a0b;--muted:#6b6b73;--line:#e9e9ec;--accent:#2446d8;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#000;--text:#f4f4f5;--muted:#8e8e96;--line:#232326;--accent:#7a9bff}}
*{box-sizing:border-box;margin:0}
html,body{height:100%;background:var(--bg);color:var(--text);font:15px/1.5 "Segoe UI Variable","Segoe UI",system-ui,-apple-system,sans-serif;
  overflow:hidden;user-select:none;cursor:default}
body{display:grid;place-items:center}
.wrap{display:flex;flex-direction:column;align-items:center;gap:18px;animation:in .5s cubic-bezier(.2,.7,.2,1) both}
.logo{width:84px;height:84px;border-radius:22px;box-shadow:0 18px 40px -16px rgba(0,0,0,.35);animation:float 3.2s ease-in-out infinite}
h1{font-size:26px;font-weight:650;letter-spacing:-.02em}
p.sub{color:var(--muted);margin-top:-12px}
.bar{width:220px;height:3px;border-radius:3px;background:var(--line);overflow:hidden;position:relative}
.bar::after{content:"";position:absolute;inset:0;width:40%;border-radius:3px;background:var(--accent);animation:run 1.4s cubic-bezier(.4,0,.2,1) infinite}
#status{color:var(--muted);font-size:13px;min-height:20px;text-align:center;max-width:420px;transition:opacity .2s}
#status.err{color:#dc2626}
@keyframes in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes float{50%{transform:translateY(-4px)}}
@keyframes run{from{transform:translateX(-100%)}to{transform:translateX(250%)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style></head><body><div class="wrap">
<img class="logo" src="__LOGO__" alt="">
<h1>Academic Sector Matcher</h1><p class="sub">Üniversite · Sanayi Eşleştirme</p>
<div class="bar" id="bar"></div><div id="status">Başlatılıyor…</div></div>
<script>function setStatus(t,err){const s=document.getElementById("status");s.textContent=t;s.classList.toggle("err",!!err);
if(err)document.getElementById("bar").style.visibility="hidden";}</script></body></html>"""


def _splash() -> str:
    import base64
    logo = BASE / "packaging" / "asm-128.png"
    data = "data:image/png;base64," + base64.b64encode(logo.read_bytes()).decode() if logo.exists() else ""
    return SPLASH.replace("__LOGO__", data)


def _geometry() -> dict:
    try:
        g = json.loads(WINDOW_FILE.read_text(encoding="utf-8"))
        return {k: int(g[k]) for k in ("width", "height", "x", "y") if isinstance(g.get(k), (int, float))}
    except (OSError, ValueError):
        return {}


def _running_instance(port: int) -> bool:
    """Bu portta zaten çalışan bir Academic Sector Matcher var mı."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/session", timeout=3) as response:
            return response.status == 200 and "session_token" in json.loads(response.read().decode("utf-8"))
    except Exception:  # noqa: BLE001
        return False


def _free_port(start: int) -> int:
    for port in range(start, start + 30):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            try:
                sock.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    return 0


def _browsers_missing() -> list[str]:
    """Tarama için gereken Chromium'lardan diskte olmayanlar (Playwright ve Patchright ayrı sürüm kullanır)."""
    missing = []
    for name in ("playwright", "patchright"):
        try:
            module = __import__(f"{name}._impl._driver", fromlist=["compute_driver_executable", "get_driver_env"])
            node, cli = module.compute_driver_executable()
            result = subprocess.run([node, cli, "install", "--dry-run", "chromium"], capture_output=True, text=True,
                                    env=module.get_driver_env(), timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            paths = [line.split(":", 1)[1].strip() for line in result.stdout.splitlines() if "Install location:" in line]
            if not paths or not all(Path(p).exists() for p in paths):
                missing.append(name)
        except Exception:  # noqa: BLE001 — denetlenemezse indirilmesi denenir
            missing.append(name)
    return missing


def _install_browsers(names: list[str], report) -> bool:
    ok = True
    for name in names:
        report(f"Tarama bileşenleri indiriliyor ({name}, bir kez)…")
        try:
            module = __import__(f"{name}._impl._driver", fromlist=["compute_driver_executable", "get_driver_env"])
            node, cli = module.compute_driver_executable()
            result = subprocess.run([node, cli, "install", "chromium"], capture_output=True, text=True,
                                    env=module.get_driver_env(), timeout=1800, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            print(f"[{name} install] {result.returncode}\n{result.stdout[-2000:]}\n{result.stderr[-2000:]}", flush=True)
            ok = ok and result.returncode == 0
        except Exception as exc:  # noqa: BLE001
            print(f"[{name} install] {type(exc).__name__}: {exc}", flush=True)
            ok = False
    return ok


class Server:
    def __init__(self, port: int):
        import uvicorn
        from app.main import app
        self.port = port
        self.url = f"http://127.0.0.1:{port}"
        self.server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="info", access_log=False))
        self.thread = threading.Thread(target=self.server.run, name="uvicorn", daemon=True)

    def start(self):
        self.thread.start()

    @property
    def ready(self) -> bool:
        return bool(self.server.started)

    def stop(self):
        self.server.should_exit = True


def main() -> None:
    if "--check" in sys.argv:  # paket denetimi: uygulama içe aktarılabiliyor mu
        from app.main import app
        from app.akademik.config import rea_command
        print(f"ok {len(app.routes)} utf8={sys.flags.utf8_mode} rea={bool(rea_command())}", flush=True)
        return
    if _running_instance(DEFAULT_PORT):  # zaten açık: yalnız pencere açılır, ikinci sunucu başlatılmaz
        url = f"http://127.0.0.1:{DEFAULT_PORT}/"
        try:
            _app_window(None, url, {})
        except Exception:  # noqa: BLE001
            webbrowser.open(url)
        return
    port = _free_port(DEFAULT_PORT)
    try:
        server = Server(port)
    except Exception as exc:  # noqa: BLE001
        print(f"[başlatma] {type(exc).__name__}: {exc}", flush=True)
        _tk_window(None, f"Uygulama başlatılamadı: {type(exc).__name__}. Ayrıntı: {LOGS / 'app.log'}")
        return
    server.start()
    state = {"browsers": "checking", "say": None}

    def browsers():
        missing = _browsers_missing()
        if missing:
            state["browsers"] = "installing"
            ok = _install_browsers(missing, lambda t: state["say"] and state["say"](t))
            state["browsers"] = "ready" if ok else "failed"
        else:
            state["browsers"] = "ready"

    threading.Thread(target=browsers, name="browsers", daemon=True).start()
    try:
        import webview  # noqa: F401
        _app_window(server, server.url + "/", state)
    except Exception as exc:  # noqa: BLE001 — WebView2 yok ya da açılamadı: tarayıcıyla devam
        print(f"[pencere] {type(exc).__name__}: {exc}; tarayıcıya geçiliyor", flush=True)
        _tk_window(server, "", state)
    server.stop()
    time.sleep(0.5)
    os._exit(0)


def _app_window(server, url: str, state: dict) -> None:
    """Uygulamanın kendi penceresi: yükleme ekranı → sunucu hazır olunca uygulama."""
    import webview
    webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True  # DOI, YÖK, LinkedIn bağlantıları tarayıcıda
    webview.settings["ALLOW_DOWNLOADS"] = True                  # PDF / CSV indirme
    webview.settings["SHOW_DEFAULT_MENUS"] = False
    geo = _geometry()
    window = webview.create_window(TITLE, html=_splash() if server else None, url=None if server else url,
                                   width=geo.get("width", 1360), height=geo.get("height", 880), x=geo.get("x"), y=geo.get("y"),
                                   min_size=(980, 640), background_color="#FFFFFF", text_select=True, zoomable=True)
    done = {"loaded": not server}

    def say(text: str, err: bool = False):
        if not done["loaded"]:
            try:
                window.evaluate_js(f"setStatus({json.dumps(text)}, {json.dumps(err)})")
            except Exception:  # noqa: BLE001 — pencere kapanıyor olabilir
                pass

    state["say"] = say

    def save_geometry():
        try:
            WINDOW_FILE.parent.mkdir(parents=True, exist_ok=True)
            WINDOW_FILE.write_text(json.dumps({"width": window.width, "height": window.height, "x": window.x, "y": window.y}),
                                   encoding="utf-8")
        except Exception:  # noqa: BLE001
            pass

    window.events.closing += save_geometry

    def boot():
        if server is None:
            return
        while not server.ready:
            if not server.thread.is_alive():
                say(f"Sunucu başlatılamadı. Ayrıntı: {LOGS / 'app.log'}", True)
                return
            time.sleep(0.2)
        if state.get("browsers") == "installing":
            say("Tarama bileşenleri indiriliyor (bir kez)… Uygulama açılıyor.")
            time.sleep(1.2)
        done["loaded"] = True
        window.load_url(url)

    WEBVIEW_DATA.mkdir(parents=True, exist_ok=True)
    icon = BASE / "packaging" / "asm.ico"  # Windows (WinForms) yalnız .ico kabul eder; PNG uygulamayı çökertir
    webview.start(boot, debug=False, private_mode=False, storage_path=str(WEBVIEW_DATA),
                  icon=str(icon) if icon.exists() and not MAC else None)  # Mac: simge .app paketinden (.icns)


def _tk_window(server, error: str = "", state: dict | None = None) -> None:
    """Yedek yol (WebView2 yok): küçük kontrol penceresi, uygulama varsayılan tarayıcıda açılır."""
    import tkinter as tk
    from tkinter import ttk
    state = state if state is not None else {"browsers": "ready"}

    root = tk.Tk()
    root.title(TITLE)
    root.resizable(False, False)
    icon = BASE / "packaging" / "asm.ico"
    if icon.exists():
        try:
            root.iconbitmap(default=str(icon))
        except tk.TclError:
            pass
    frame = ttk.Frame(root, padding=22)
    frame.grid()
    logo_file = BASE / "packaging" / "asm-128.png"
    if logo_file.exists():
        logo = tk.PhotoImage(file=str(logo_file))
        ttk.Label(frame, image=logo).grid(row=0, column=0, rowspan=3, padx=(0, 18))
        root._logo = logo  # çöp toplayıcı resmi silmesin
    ttk.Label(frame, text=TITLE, font=("Segoe UI", 18, "bold")).grid(row=0, column=1, sticky="w")
    ttk.Label(frame, text="Üniversite · Sanayi Eşleştirme", foreground="#6b6b73").grid(row=1, column=1, sticky="w")
    status = tk.StringVar(value=error or "Başlatılıyor…")
    ttk.Label(frame, textvariable=status, wraplength=320).grid(row=2, column=1, sticky="w", pady=(10, 0))
    buttons = ttk.Frame(frame)
    buttons.grid(row=3, column=0, columnspan=2, sticky="e", pady=(18, 0))
    open_btn = ttk.Button(buttons, text="Uygulamayı aç", state="disabled")
    open_btn.grid(row=0, column=0, padx=(0, 8))
    close_btn = ttk.Button(buttons, text="Kapat", command=root.destroy)
    close_btn.grid(row=0, column=1)
    if server is None:
        root.mainloop()
        return
    state["say"] = lambda text: root.after(0, status.set, text)
    open_btn.configure(command=lambda: webbrowser.open(server.url + "/"))

    def shutdown():
        status.set("Kapatılıyor…")
        server.stop()
        root.after(400, root.destroy)

    close_btn.configure(command=shutdown)
    root.protocol("WM_DELETE_WINDOW", shutdown)
    opened = {"done": False}

    def wait_ready():
        if server.ready:
            open_btn.configure(state="normal")
            note = {"installing": " · tarama bileşenleri indiriliyor",
                    "failed": " · tarama bileşenleri indirilemedi (internet bağlantısını kontrol edip yeniden açın)"}.get(state["browsers"], "")
            status.set(f"Çalışıyor: {server.url}{note}")
            if not opened["done"]:
                opened["done"] = True
                webbrowser.open(server.url + "/")
            root.after(2000, wait_ready)
            return
        if not server.thread.is_alive():
            status.set(f"Sunucu başlatılamadı. Ayrıntı: {LOGS / 'app.log'}")
            return
        root.after(250, wait_ready)

    root.after(250, wait_ready)
    root.mainloop()


if __name__ == "__main__":
    main()
