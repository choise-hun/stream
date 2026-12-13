#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
IOS_DIR="$ROOT_DIR/ios"
DERIVED_DIR="$ROOT_DIR/build/ios"
DIST_DIR="$ROOT_DIR/dist"
IPA_PATH="$DIST_DIR/DAWDeck-unsigned.ipa"

mkdir -p "$DIST_DIR"
rm -rf "$DERIVED_DIR"

echo "==> iOS 앱 아이콘 생성 (1024x1024)..."
ICON_PNG="$IOS_DIR/DAWDeck/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png"
swift - "$ICON_PNG" <<'SWIFT'
import AppKit

let outPath = CommandLine.arguments[1]
let size: CGFloat = 1024
let image = NSImage(size: NSSize(width: size, height: size))
image.lockFocus()

let scale = size / 180.0
NSColor(srgbRed: 0x0e/255.0, green: 0x0f/255.0, blue: 0x12/255.0, alpha: 1).setFill()
NSRect(x: 0, y: 0, width: size, height: size).fill()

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
sips -z 1024 1024 "$ICON_PNG" --out "$ICON_PNG" >/dev/null

echo "==> xcodebuild (iphoneos Release, 서명 없음 — libproject 방식)..."
xcodebuild \
  -project "$IOS_DIR/DAWDeck.xcodeproj" \
  -scheme DAWDeck \
  -configuration Release \
  -sdk iphoneos \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$DERIVED_DIR" \
  OBJROOT="$DERIVED_DIR/Intermediates" \
  SYMROOT="$DERIVED_DIR/Products" \
  SHARED_PRECOMPS_DIR="$DERIVED_DIR/Precompiled" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  build

APP_PATH=$(find "$DERIVED_DIR" -name "DAWDeck.app" -type d | head -n 1)
test -n "$APP_PATH" || { echo "오류: .app 번들이 생성되지 않았습니다"; exit 1; }

echo "==> Payload 압축 (.ipa 생성)..."
PAYLOAD_WORK="$DERIVED_DIR/ipa-work"
rm -rf "$PAYLOAD_WORK"
mkdir -p "$PAYLOAD_WORK/Payload"
cp -R "$APP_PATH" "$PAYLOAD_WORK/Payload/"
rm -f "$IPA_PATH"
(cd "$PAYLOAD_WORK" && zip -qr -y "$IPA_PATH" Payload)

ls -lh "$IPA_PATH"
echo "완료: $IPA_PATH"
