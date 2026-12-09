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

instrument_log="$artifacts_dir/instrument.log"

validate_instrumentation_log() {
  local log_file="$1"
  if grep -qE 'INSTRUMENTATION_FAILED|Process crashed' "$log_file"; then
    echo "Instrumentation reported failure or crash (see ${log_file})"
    return 1
  fi
  if grep -q 'FAILURES!!!' "$log_file"; then
    echo "Instrumentation reported test failures (see ${log_file})"
    return 1
  fi
  local ok_line
  ok_line="$(grep -E '^OK \([0-9]+ tests?\)$' "$log_file" | tail -1 || true)"
  if [ -z "$ok_line" ]; then
    echo "Instrumentation did not report OK (N tests) (see ${log_file})"
    return 1
  fi
  local n_tests
  n_tests="$(printf '%s' "$ok_line" | sed -nE 's/^OK \(([0-9]+) tests?\)$/\1/p')"
  if [ -z "$n_tests" ] || [ "$n_tests" -lt 1 ]; then
    echo "Instrumentation OK line had no executed tests: ${ok_line}"
    return 1
  fi
  if grep -qE 'INSTRUMENTATION_STATUS_CODE: -[0-9]+' "$log_file"; then
    echo "Instrumentation reported INSTRUMENTATION_STATUS_CODE failure (see ${log_file})"
    return 1
  fi
  echo "Instrumentation passed: ${ok_line}"
  return 0
}

instrument_status=0
if [ "$assemble_status" -eq 0 ]; then
  adb install -r -d app/build/outputs/apk/debug/app-debug.apk
  adb install -r -d app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
  : >"$instrument_log"
  adb shell am instrument -w \
    -e class app.capgo.media.session.MediaSessionPr69ProofTest \
    app.capgo.media.session.test/androidx.test.runner.AndroidJUnitRunner \
    2>&1 | tee -a "$instrument_log" || instrument_status=$?
  if [ "$instrument_status" -eq 0 ] && ! validate_instrumentation_log "$instrument_log"; then
    instrument_status=1
  fi
  cp "$instrument_log" "$screenshots_dir/instrument.log" 2>/dev/null || true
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