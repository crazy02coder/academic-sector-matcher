#!/usr/bin/env bash
# Mac kurulum dosyası (DMG): .app'i üretir, Uygulamalar kısayoluyla birlikte DMG'ye koyar.
# Sertifikayla imza ve notarization YAPILMAZ. İlk açılışta: sağ tık → Aç (bkz. README).
#
#     bash packaging/build_mac.sh
#
# Çıktı: dist/AcademicSectorMatcher-<sürüm>-<mimari>.dmg
set -euo pipefail
cd "$(dirname "$0")/.."
PY=.venv/bin/python
ARCH=$(uname -m)
VERSION=$(grep -E '^VERSION = ' packaging/academic-sector-matcher-mac.spec | cut -d'"' -f2)
APP="dist/Academic Sector Matcher.app"
DMG="dist/AcademicSectorMatcher-${VERSION}-${ARCH}.dmg"

[ -f packaging/asm.icns ] || "$PY" packaging/make_icns.py
"$PY" -m PyInstaller packaging/academic-sector-matcher-mac.spec --noconfirm --distpath dist --workpath build

# Paket denetimi: uygulama içe aktarılabiliyor mu
"$APP/Contents/MacOS/AcademicSectorMatcher" --check

# İmza denetimi: sertifika kullanılmadığını göster (yalnız "adhoc" olmalı)
codesign -dv "$APP" 2>&1 | grep -E "Signature|Authority|TeamIdentifier" || true
if codesign -dv "$APP" 2>&1 | grep -q "^Authority="; then
  echo "HATA: paket bir sertifikayla imzalanmış görünüyor; DMG üretilmedi." >&2
  exit 1
fi

STAGE=$(mktemp -d)
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
rm -f "$DMG"
hdiutil create -volname "Academic Sector Matcher" -srcfolder "$STAGE" -ov -format UDZO "$DMG"
rm -rf "$STAGE"
echo "Hazır: $DMG"
