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
adb wait-for-device
adb shell pm grant app.capgo.media.session android.permission.WRITE_EXTERNAL_STORAGE 2>/dev/null || true
gradle_status=0
./gradlew :app:connectedDebugAndroidTest || gradle_status=$?

pr69_export_screenshots="/sdcard/pr69-screenshots-export"
pr69_external_screenshots="/storage/emulated/0/Android/data/app.capgo.media.session/files/pr69-screenshots"

collect_pr69_device_artifacts() {
  adb shell run-as app.capgo.media.session ls -la files/pr69-screenshots 2>/dev/null || true
  adb pull "/sdcard/Download/pr69-screenshots/." "$screenshots_dir/" || true
  if ! compgen -G "$screenshots_dir/*.png" >/dev/null; then
    adb pull "${pr69_export_screenshots}/." "$screenshots_dir/" || true
  fi
  if ! compgen -G "$screenshots_dir/*.png" >/dev/null; then
    adb exec-out run-as app.capgo.media.session tar -C files -c pr69-screenshots 2>/dev/null \
      | tar -x -C "$screenshots_dir" --strip-components=1 || true
  fi
  if ! compgen -G "$screenshots_dir/*.png" >/dev/null; then
    adb root >/dev/null 2>&1 || true
    adb wait-for-device
    adb pull "${pr69_external_screenshots}/." "$screenshots_dir/" || true
  fi
  adb logcat -d >"$screenshots_dir/logcat-pr69.txt"
  adb shell dumpsys activity activities >"$screenshots_dir/dumpsys-activities.txt" 2>/dev/null || true
}

collect_pr69_device_artifacts

if [ "$gradle_status" -ne 0 ]; then
  echo "connectedDebugAndroidTest failed with exit code ${gradle_status}"
  exit "$gradle_status"
fi

if ! compgen -G "$screenshots_dir/*.png" >/dev/null; then
  echo "No PR69 screenshots were captured on the emulator."
  exit 1
fi