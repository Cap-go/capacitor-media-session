#!/bin/bash
# Run from the repository root with Java 21 and the locked dependencies installed.
set -eu
base=${1:-origin/main}
scratch=$(mktemp -d "${TMPDIR:-/tmp}/media-session-replay.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
git archive "$base" src android/src/main | tar -xf - -C "$scratch"
ln -s "$PWD/node_modules" "$scratch/node_modules"
cp -R android/{build.gradle,settings.gradle,gradle.properties,gradle,gradlew,proguard-rules.pro} "$scratch/android/"
tests="$scratch/android/src/test"
mkdir -p "$tests/java" "$tests/resources"
cp scripts/legacy/LegacyReplayTest.java "$tests/java/"
MAIN_ENTRY="$scratch/src/index.ts" bun src/test-support/legacy.ts > "$tests/resources/replay.json"
cmp "$scratch/android/src/main/java/com/capgo/mediasession/MediaSessionPlugin.java" \
  <(git show "$base:android/src/main/java/com/capgo/mediasession/MediaSessionPlugin.java")
cd "$scratch/android"
./gradlew --offline testDebugUnitTest --tests '*LegacyReplayTest'
cat "$tests/resources/replay.json"
