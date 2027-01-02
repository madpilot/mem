#!/usr/bin/env bash
# Archives the iOS and Mac apps from a commit and uploads them to TestFlight.
#
#   scripts/testflight.sh [ios|macos|all] [ref]
#
# Builds `ref` (default origin/main) in a temporary worktree, so the build matches a pushed commit
# whatever is checked out or uncommitted here. Signs with the team in apple/Config/Signing.xcconfig
# and uploads with the Apple ID signed in to Xcode.
set -euo pipefail

platforms="${1:-all}"
ref="${2:-origin/main}"
case "$platforms" in
  ios) schemes=(mem) ;;
  macos) schemes=(mem-macOS) ;;
  all) schemes=(mem mem-macOS) ;;
  *)
    echo "usage: $0 [ios|macos|all] [ref]" >&2
    exit 64
    ;;
esac

root="$(cd "$(dirname "$0")/.." && pwd)"
signing="$root/apple/Config/Signing.xcconfig"
team="$(sed -n 's/^DEVELOPMENT_TEAM *= *//p' "$signing" 2>/dev/null || true)"
if [[ -z "$team" ]]; then
  echo "No DEVELOPMENT_TEAM in $signing. See apple/README.md#signing." >&2
  exit 1
fi

# The project keeps CURRENT_PROJECT_VERSION at 1. App Store Connect needs each upload's build
# number to be higher than the last, and a UTC timestamp always is, without a commit per release.
build="$(date -u +%Y%m%d%H%M)"

git -C "$root" fetch --quiet origin
commit="$(git -C "$root" rev-parse --verify "$ref^{commit}")"

work="$(mktemp -d "${TMPDIR:-/tmp}/mem-testflight.XXXXXX")"
cleanup() {
  git -C "$root" worktree remove --force "$work/src" 2>/dev/null || true
}
trap cleanup EXIT

git -C "$root" worktree add --quiet --detach "$work/src" "$commit"
cp "$signing" "$work/src/apple/Config/Signing.xcconfig"

cat > "$work/ExportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>$team</string>
  <key>signingStyle</key><string>automatic</string>
</dict>
</plist>
EOF

echo "Building $(git -C "$root" log -1 --format='%h %s' "$commit") as build $build"
echo "Logs and archives: $work"

for scheme in "${schemes[@]}"; do
  if [[ "$scheme" == mem ]]; then
    destination='generic/platform=iOS'
  else
    destination='generic/platform=macOS'
  fi

  echo "Archiving ${scheme}…"
  if ! xcodebuild archive -project "$work/src/apple/mem.xcodeproj" -scheme "$scheme" \
    -configuration Release -destination "$destination" \
    -archivePath "$work/$scheme.xcarchive" -derivedDataPath "$work/DerivedData-$scheme" \
    -allowProvisioningUpdates CURRENT_PROJECT_VERSION="$build" \
    > "$work/archive-$scheme.log" 2>&1; then
    grep -E 'error:' "$work/archive-$scheme.log" >&2 || tail -20 "$work/archive-$scheme.log" >&2
    exit 1
  fi

  echo "Uploading ${scheme}…"
  if ! xcodebuild -exportArchive -archivePath "$work/$scheme.xcarchive" \
    -exportOptionsPlist "$work/ExportOptions.plist" -exportPath "$work/export-$scheme" \
    -allowProvisioningUpdates > "$work/upload-$scheme.log" 2>&1; then
    grep -iE 'error' "$work/upload-$scheme.log" >&2 || tail -20 "$work/upload-$scheme.log" >&2
    exit 1
  fi
done

echo "Uploaded build $build. App Store Connect takes a few minutes to process it."
