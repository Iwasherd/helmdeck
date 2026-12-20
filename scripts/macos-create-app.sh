#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This installer is for macOS only." >&2
  exit 1
fi

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
app_dir="${DECK_APP_DIR:-$HOME/Applications/Helmdeck.app}"
contents="$app_dir/Contents"
icon_source="$repo/assets/icon.png"
icon_file="$contents/Resources/Helmdeck.icns"

mkdir -p "$contents/MacOS" "$contents/Resources"

if [[ ! -f "$icon_source" ]]; then
  echo "Missing app icon: $icon_source" >&2
  exit 1
fi

iconset="$(mktemp -d)/Helmdeck.iconset"
mkdir -p "$iconset"
trap 'rm -rf "$(dirname "$iconset")"' EXIT

while read -r filename size; do
  sips -z "$size" "$size" "$icon_source" --out "$iconset/$filename" >/dev/null
done <<'EOF'
icon_16x16.png 16
icon_16x16@2x.png 32
icon_32x32.png 32
icon_32x32@2x.png 64
icon_128x128.png 128
icon_128x128@2x.png 256
icon_256x256.png 256
icon_256x256@2x.png 512
icon_512x512.png 512
icon_512x512@2x.png 1024
EOF

iconutil -c icns "$iconset" -o "$icon_file"

cat > "$contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleDisplayName</key><string>Helmdeck</string>
  <key>CFBundleExecutable</key><string>Helmdeck</string>
  <key>CFBundleIdentifier</key><string>dev.helmdeck.app</string>
  <key>CFBundleIconFile</key><string>Helmdeck.icns</string>
  <key>CFBundleName</key><string>Helmdeck</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>Helmdeck uses the microphone for dictation.</string>
</dict>
</plist>
EOF

cat > "$contents/MacOS/Helmdeck" <<EOF
#!/bin/bash
exec $(printf '%q' "$repo/bin/helmdeck") "\$@"
EOF
chmod 755 "$contents/MacOS/Helmdeck" "$repo/bin/helmdeck"

touch "$app_dir"
echo "$app_dir"
