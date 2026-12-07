# PyInstaller paket tanımı: Academic Sector Matcher Mac uygulaması (.app). DMG'yi packaging/build_mac.sh üretir.
#
#     .venv/bin/python -m PyInstaller packaging/academic-sector-matcher-mac.spec --noconfirm --distpath dist --workpath build
#
# Çıktı: dist/Academic Sector Matcher.app. Sertifikayla İMZALANMAZ (codesign_identity=None). PyInstaller yalnız
# Apple Silicon'un çalıştırmak için zorunlu tuttuğu "ad-hoc" imzayı koyar; bu bir sertifika ya da kimlik değildir.
# Uygulamanın verisi paketin içine değil ~/Library/Application Support/AcademicSectorMatcher'a yazılır
# (bkz. packaging/launcher.py _prepare_mac_home). Chromium pakete girmez, ilk açılışta indirilir.
from pathlib import Path

from PyInstaller.utils.hooks import collect_all, collect_submodules

ROOT = Path(SPECPATH).parent
VERSION = "1.0.0"

datas = [(str(ROOT / "static"), "static"),
         (str(ROOT / "data"), "data"),
         (str(ROOT / "packaging" / "asm-128.png"), "packaging")]
if (ROOT / "node_modules" / "rea-agents").exists():
    datas.append((str(ROOT / "node_modules"), "node_modules"))
binaries = []
hiddenimports = collect_submodules("app") + collect_submodules("uvicorn")

for package in ("scrapling", "curl_cffi", "playwright", "patchright", "langdetect", "browserforge",
                "apify_fingerprint_datapoints", "ddgs", "primp", "certifi", "tld", "rapidfuzz", "websockets",
                "neonize", "segno", "reportlab",
                # Uygulama penceresi: pywebview, Mac'te WKWebView (pyobjc)
                "webview", "proxy_tools", "bottle"):
    try:
        d, b, h = collect_all(package)
    except Exception:  # paket kurulu değilse atlanır
        continue
    datas += d
    binaries += b
    hiddenimports += h
hiddenimports += ["objc", "Foundation", "AppKit", "WebKit", "Security", "UniformTypeIdentifiers"]

a = Analysis(
    [str(ROOT / "packaging" / "launcher.py")],
    pathex=[str(ROOT)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=["pytest", "IPython", "matplotlib", "notebook", "clr_loader", "pythonnet"],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [("X utf8=1", None, "OPTION")],
    exclude_binaries=True,
    name="AcademicSectorMatcher",
    console=False,
    upx=False,
    argv_emulation=False,
    codesign_identity=None,   # sertifikayla imza YOK
    entitlements_file=None,
)
coll = COLLECT(exe, a.binaries, a.datas, name="AcademicSectorMatcher", upx=False)
app = BUNDLE(
    coll,
    name="Academic Sector Matcher.app",
    icon=str(ROOT / "packaging" / "asm.icns"),
    bundle_identifier="local.academic-sector-matcher",
    version=VERSION,
    info_plist={
        "CFBundleDisplayName": "Academic Sector Matcher",
        "CFBundleShortVersionString": VERSION,
        "CFBundleVersion": VERSION,
        "LSMinimumSystemVersion": "12.0",
        "NSHighResolutionCapable": True,
        "LSApplicationCategoryType": "public.app-category.productivity",
        "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},  # pencere 127.0.0.1'deki sunucuyu açar
    },
)
