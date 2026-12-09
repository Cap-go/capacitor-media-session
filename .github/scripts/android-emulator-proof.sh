#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
artifacts_dir="$repo_root/build/android-emulator-proof"
screenshots_dir="$artifacts_dir/pr69-screenshots"

rm -rf "$artifacts_dir"
mkdir -p "$screenshots_dir"

cd "$repo_root"
bun i
bun run build

cd "$repo_root/example-app"
bun install --frozen-lockfile
bun run build
bunx cap sync android

cd android
./gradlew :app:connectedDebugAndroidTest

adb_root="$screenshots_dir"
adb pull "/sdcard/Android/data/app.capgo.media.session/files/pr69-screenshots/." "$adb_root/" || true
adb logcat -d >"$screenshots_dir/logcat-pr69.txt"

if ! compgen -G "$screenshots_dir/*.png" >/dev/null; then
  echo "No PR69 screenshots were captured on the emulator."
  exit 1
fi