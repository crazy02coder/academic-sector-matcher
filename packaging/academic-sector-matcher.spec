# PyInstaller paket tanımı: Academic Sector Matcher masaüstü uygulaması (klasör biçiminde; kurulum dosyası bunu paketler).
#
#     .venv\Scripts\python -m PyInstaller packaging\academic-sector-matcher.spec --noconfirm --distpath dist --workpath build
#
# Çıktı: dist\AcademicSectorMatcher\AcademicSectorMatcher.exe ve yanındaki _internal klasörü. Tarama için gereken
# Chromium pakete girmez, ilk açılışta indirilir (bkz. packaging/launcher.py).
from pathlib import Path

from PyInstaller.utils.hooks import collect_all, collect_submodules

ROOT = Path(SPECPATH).parent

datas = [(str(ROOT / "static"), "static"),
         (str(ROOT / "data"), "data"),  # firma, üniversite, düzenleme ve laboratuvar listeleri
         (str(ROOT / "packaging" / "asm.ico"), "packaging"),
         (str(ROOT / "packaging" / "asm-128.png"), "packaging")]
if (ROOT / "node_modules" / "rea-agents").exists():
    # REA (Node betikleri); Node'u Playwright'ın sürücüsünden gelir (bkz. app/akademik/config.py rea_command).
    datas.append((str(ROOT / "node_modules"), "node_modules"))
binaries = []
hiddenimports = collect_submodules("app") + collect_submodules("uvicorn")

# Veri dosyaları, sürücüler ya da dinamik içe aktarmalar taşıyan paketler bütünüyle alınır.
for package in ("scrapling", "curl_cffi", "playwright", "patchright", "langdetect", "browserforge",
                "apify_fingerprint_datapoints", "ddgs", "primp", "certifi", "tld", "rapidfuzz", "websockets",
                "neonize", "segno", "reportlab",
                # Uygulama penceresi: pywebview ve Windows'ta WebView2'ye köprü (pythonnet)
                "webview", "clr_loader", "pythonnet", "proxy_tools", "bottle"):
    try:
        d, b, h = collect_all(package)
    except Exception:  # paket kurulu değilse atlanır
        continue
    datas += d
    binaries += b
    hiddenimports += h

a = Analysis(
    [str(ROOT / "packaging" / "launcher.py")],
    pathex=[str(ROOT)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=["pytest", "IPython", "matplotlib", "notebook"],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    # Python UTF-8 kipi: veri dosyaları UTF-8; Windows'un yerel kod sayfasıyla (cp1254) açılmasın.
    [("X utf8=1", None, "OPTION")],
    exclude_binaries=True,
    name="AcademicSectorMatcher",
    icon=str(ROOT / "packaging" / "asm.ico"),
    console=False,
    upx=False,
    version=None,
)
coll = COLLECT(exe, a.binaries, a.datas, name="AcademicSectorMatcher", upx=False)
