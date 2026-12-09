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

assemble_status=0
./gradlew :app:assembleDebug :app:assembleDebugAndroidTest || assemble_status=$?

instrument_status=0
if [ "$assemble_status" -eq 0 ]; then
  adb install -r -d app/build/outputs/apk/debug/app-debug.apk
  adb install -r -d app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
  adb shell am instrument -w \
    -e class app.capgo.media.session.MediaSessionPr69ProofTest \
    app.capgo.media.session.test/androidx.test.runner.AndroidJUnitRunner || instrument_status=$?
fi

collect_pr69_device_artifacts() {
  if ! compgen -G "$screenshots_dir/*.png" >/dev/null; then
    adb exec-out run-as app.capgo.media.session tar -C files -c pr69-screenshots 2>/dev/null \
      | tar -x -C "$screenshots_dir" --strip-components=1 || true
  fi
  adb logcat -d >"$screenshots_dir/logcat-pr69.txt"
  adb shell dumpsys activity activities >"$screenshots_dir/dumpsys-activities.txt" 2>/dev/null || true
}

collect_pr69_device_artifacts

if [ "$assemble_status" -ne 0 ]; then
  echo "assembleDebug/assembleDebugAndroidTest failed with exit code ${assemble_status}"
  exit "$assemble_status"
fi

if [ "$instrument_status" -ne 0 ]; then
  echo "MediaSessionPr69ProofTest instrumentation failed with exit code ${instrument_status}"
  exit "$instrument_status"
fi

if ! compgen -G "$screenshots_dir/*.png" >/dev/null; then
  echo "No PR69 screenshots were captured on the emulator."
  exit 1
fi