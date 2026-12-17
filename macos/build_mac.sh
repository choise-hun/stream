#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MACOS_DIR="$ROOT_DIR/macos"
BUILD_DIR="$ROOT_DIR/build/macos"
APP_NAME="DAW Deck.app"
APP_BUNDLE="$BUILD_DIR/$APP_NAME"
INSTALL_PATH="/Applications/$APP_NAME"
SIGN_IDENTITY="${SDS_CODESIGN_IDENTITY:--}"

rm -rf "$BUILD_DIR"
mkdir -p "$APP_BUNDLE/Contents/MacOS"
mkdir -p "$APP_BUNDLE/Contents/Resources/server/app"

echo "==> Swift 앱 컴파일..."
swiftc -O \
  -target "$(uname -m)-apple-macos13.0" \
  -framework Cocoa \
  -framework ApplicationServices \
  -framework ServiceManagement \
  -framework WebKit \
  "$MACOS_DIR/RepoStore.swift" "$MACOS_DIR/DAWDeckMac.swift" \
  -o "$APP_BUNDLE/Contents/MacOS/DAW Deck"

cp "$MACOS_DIR/Info.plist" "$APP_BUNDLE/Contents/Info.plist"

echo "==> 앱 아이콘 생성..."
ICONSET="$BUILD_DIR/AppIcon.iconset"
mkdir -p "$ICONSET"
BASE_PNG="$BUILD_DIR/icon_1024.png"

swift - "$BASE_PNG" <<'SWIFT'
import AppKit

let outPath = CommandLine.arguments[1]
let size: CGFloat = 1024
let image = NSImage(size: NSSize(width: size, height: size))
image.lockFocus()

let scale = size / 180.0
let bgRect = NSRect(x: 0, y: 0, width: size, height: size)
let bgPath = NSBezierPath(roundedRect: bgRect, xRadius: 40 * scale, yRadius: 40 * scale)
NSColor(srgbRed: 0x0e/255.0, green: 0x0f/255.0, blue: 0x12/255.0, alpha: 1).setFill()
bgPath.fill()

func drawTile(x: CGFloat, yTop: CGFloat, color: NSColor) {
    let y = 180.0 - yTop - 56.0
    let rect = NSRect(x: x * scale, y: y * scale, width: 56 * scale, height: 56 * scale)
    let path = NSBezierPath(roundedRect: rect, xRadius: 12 * scale, yRadius: 12 * scale)
    color.setFill()
    path.fill()
}

let darkTile = NSColor(srgbRed: 0x1f/255.0, green: 0x22/255.0, blue: 0x29/255.0, alpha: 1)
let orangeTile = NSColor(srgbRed: 0xf2/255.0, green: 0xa5/255.0, blue: 0x41/255.0, alpha: 1)
let blueTile = NSColor(srgbRed: 0x4f/255.0, green: 0xb3/255.0, blue: 0xff/255.0, alpha: 1)

drawTile(x: 28, yTop: 28, color: darkTile)
drawTile(x: 96, yTop: 28, color: orangeTile)
drawTile(x: 28, yTop: 96, color: blueTile)
drawTile(x: 96, yTop: 96, color: darkTile)

image.unlockFocus()
if let tiff = image.tiffRepresentation,
   let rep = NSBitmapImageRep(data: tiff),
   let png = rep.representation(using: .png, properties: [:]) {
    try png.write(to: URL(fileURLWithPath: outPath))
}
SWIFT

for px in 16 32 128 256 512; do
  sips -z $px $px "$BASE_PNG" --out "$ICONSET/icon_${px}x${px}.png" >/dev/null
  px2=$((px * 2))
  sips -z $px2 $px2 "$BASE_PNG" --out "$ICONSET/icon_${px}x${px}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP_BUNDLE/Contents/Resources/AppIcon.icns"

echo "==> 서버 리소스 복사..."
cp "$ROOT_DIR/app/server.js" "$APP_BUNDLE/Contents/Resources/server/app/"
cp -R "$ROOT_DIR/app/agent" "$APP_BUNDLE/Contents/Resources/server/app/"
cp -R "$ROOT_DIR/app/presets" "$APP_BUNDLE/Contents/Resources/server/app/"
cp -R "$ROOT_DIR/app/public" "$APP_BUNDLE/Contents/Resources/server/app/"

MAPPING_SRC=""
for cand in \
  "${MAPPING:-}" \
  "$ROOT_DIR/out/mapping.json" \
  "$HOME/Documents/DAW Deck/out/mapping.json"; do
  if [ -n "$cand" ] && [ -f "$cand" ]; then
    MAPPING_SRC="$cand"
    break
  fi
done

if [ -n "$MAPPING_SRC" ]; then
  mkdir -p "$APP_BUNDLE/Contents/Resources/server/out"
  cp "$MAPPING_SRC" "$APP_BUNDLE/Contents/Resources/server/out/mapping.json"
  echo "==> mapping.json 번들 포함: $MAPPING_SRC"
else
  echo "[경고] mapping.json을 찾지 못했습니다. 실행 시 외부 경로에서 탐색합니다."
fi

echo "==> 앱 서명..."
codesign --force --deep --sign "$SIGN_IDENTITY" "$APP_BUNDLE"
codesign --verify --deep --strict "$APP_BUNDLE"

echo "==> /Applications 설치..."
rm -rf "$INSTALL_PATH"
cp -R "$APP_BUNDLE" "$INSTALL_PATH"

echo "완료: $INSTALL_PATH"
