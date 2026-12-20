#!/usr/bin/env bash
# Build a device binary for re-signing, not an App Store / Ad Hoc distribution export.
set -euo pipefail
cd "$(dirname "$0")/.."
version=${1:?expected x.y.z}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo 'Expected x.y.z'; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p dist "$work/Payload"
out="$PWD/dist/TabNest.ipa"
rm -f "$out"
xcodebuild -project TabNest.xcodeproj -scheme TabNest -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath "$work/DerivedData" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO \
  MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="${GITHUB_RUN_NUMBER:-1}" build
app="$work/Payload/TabNest.app"
ditto "$work/DerivedData/Build/Products/Release-iphoneos/TabNest.app" "$app"
ext="$app/PlugIns/TabNestExtension.appex"
# Preserve JSON format and embed the original App Group for the signing client to map.
group=$(plutil -extract SharedGroup raw "$app/Info.plist")
[[ $group == group.* && $group == "$(plutil -extract SharedGroup raw "$ext/Info.plist")" ]]
python3 - "$ext/manifest.json" "$version" "$group" "$work/groups.plist" <<'PY'
import json, sys
from pathlib import Path
manifest = Path(sys.argv[1])
metadata = json.loads(manifest.read_bytes())
metadata['version'] = sys.argv[2]
manifest.write_text(json.dumps(metadata, ensure_ascii=False, indent=2))
Path(sys.argv[4]).write_text(Path('Shared/TabNest.entitlements').read_text().replace('$(SHARED_GROUP)', sys.argv[3]))
PY
for bundle in "$ext" "$app"; do
  binary=$(plutil -extract CFBundleExecutable raw "$bundle/Info.plist")
  lipo "$bundle/$binary" -verify_arch arm64
  codesign --force --sign - --timestamp=none --generate-entitlement-der \
    --entitlements "$work/groups.plist" "$bundle"
  codesign --verify --strict "$bundle"
  codesign -d --entitlements - "$bundle" | grep -Fq "$group"
done
(cd "$work" && /usr/bin/zip -qry "$out" Payload)
unzip -tq "$out"
