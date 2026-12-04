#!/usr/bin/env bash
# Flutter Foundry — reusable multi-language quality/build runner.
set -uo pipefail
MODE="auto"; ROOT="."
while (($#)); do
  case "$1" in
    --mode) MODE="${2:-}"; shift 2 ;;
    --project) ROOT="${2:-}"; shift 2 ;;
    -h|--help) echo "Usage: bash scripts/quality.sh [--mode auto|check] [--project PATH]"; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ "$MODE" == auto || "$MODE" == check ]] || { echo "Mode must be auto or check." >&2; exit 2; }
cd "$ROOT" || exit 2
ROOT="$(pwd)"
FAILURES=0; SKIPS=0; RAN=0
run() {
  local label="$1"; shift
  printf '\n==> %s\n' "$label"; RAN=$((RAN + 1))
  "$@"; local code=$?
  if ((code)); then echo "FAIL: $label (exit $code)"; FAILURES=$((FAILURES + 1))
  else echo "PASS: $label"; fi
}
skip() { echo "SKIP: $1"; SKIPS=$((SKIPS + 1)); }
has() { command -v "$1" >/dev/null 2>&1; }
file() { [[ -f "$1" ]]; }
dir() { [[ -d "$1" ]]; }
echo "Flutter Foundry Quality System"; echo "Project: $ROOT"; echo "Mode: $MODE"
DETECTED=0
if file pubspec.yaml; then
  DETECTED=1
  if has flutter; then
    if [[ ! -f .dart_tool/package_config.json ]]; then run "Resolve Flutter dependencies" flutter pub get; fi
    if [[ "$MODE" == auto ]]; then
      run "Dart format" dart format .
      run "Dart analyzer safe fixes" dart fix --apply
    else run "Dart format check" dart format --output=none --set-exit-if-changed .; fi
    run "Flutter analyze" flutter analyze --no-pub
    if dir test; then run "Flutter tests" flutter test --no-pub; else skip "No Flutter test/ directory"; fi
    if dir android; then run "Android debug APK build" flutter build apk --debug --no-pub; fi
  elif has dart; then
    if [[ "$MODE" == auto ]]; then run "Dart format" dart format .; run "Dart analyzer safe fixes" dart fix --apply
    else run "Dart format check" dart format --output=none --set-exit-if-changed .; fi
    run "Dart analyze" dart analyze
    skip "Flutter tests/build require the Flutter SDK"
  else skip "Dart/Flutter project detected but SDK is not installed"; fi
fi
if file gradlew || file build.gradle || file build.gradle.kts || file settings.gradle || file settings.gradle.kts; then
  DETECTED=1
  if ! has java; then skip "Gradle project detected but Java is unavailable"
  elif file gradlew; then
    if has ktlint; then
      if [[ "$MODE" == auto ]]; then run "Kotlin formatting" ktlint --format .
      else run "Kotlin lint/format check" ktlint .; fi
    else skip "ktlint unavailable; Kotlin formatting/lint not run"; fi
    if find . -path '*/src/test/*' -type f \( -name '*.kt' -o -name '*.java' \) -print -quit | grep -q .; then run "Gradle tests" bash ./gradlew --no-daemon test
    else skip "No JVM test sources detected"; fi
    if find . -name AndroidManifest.xml -not -path '*/build/*' -print -quit | grep -q .; then run "Android debug build" bash ./gradlew --no-daemon assembleDebug
    else run "Gradle build" bash ./gradlew --no-daemon build; fi
  else skip "Gradle wrapper missing; refusing to use an unpinned system Gradle"; fi
fi
if file Cargo.toml; then
  DETECTED=1
  if has cargo; then
    CARGO_LOCK=()
    if file Cargo.lock; then CARGO_LOCK=(--locked); fi
    if [[ "$MODE" == auto ]]; then run "Rust format" cargo fmt --all
    else run "Rust format check" cargo fmt --all -- --check; fi
    run "Rust Clippy" cargo clippy --all-targets --all-features -- -D warnings
    run "Rust tests" cargo test "${CARGO_LOCK[@]}"
    run "Rust build" cargo build "${CARGO_LOCK[@]}"
  else skip "Rust project detected but Cargo is unavailable"; fi
fi
if file package.json; then
  DETECTED=1
  if has npm; then
    if [[ ! -d node_modules ]] && file package-lock.json; then run "Install locked npm dependencies" npm ci --legacy-peer-deps
    elif [[ ! -d node_modules ]]; then skip "node_modules absent and no package-lock.json; install dependencies first"; fi
    if dir node_modules; then
      if [[ "$MODE" == auto ]] && [[ -x node_modules/.bin/prettier ]]; then run "Prettier auto-format" node_modules/.bin/prettier --write .
      elif [[ "$MODE" == check ]] && [[ -x node_modules/.bin/prettier ]]; then run "Prettier format check" node_modules/.bin/prettier --check .; fi
      if [[ "$MODE" == auto ]] && [[ -x node_modules/.bin/eslint ]]; then run "ESLint safe fixes" node_modules/.bin/eslint . --fix; fi
      run "Node lint script" npm run lint --if-present
      run "Node tests" npm test --if-present
      run "Node production build" npm run build --if-present
      if [[ "$MODE" == check ]] && [[ -x node_modules/.bin/eslint ]]; then run "ESLint" node_modules/.bin/eslint .; fi
    fi
  else skip "Node project detected but npm is unavailable"; fi
fi
if file pyproject.toml || file requirements.txt || file setup.py; then
  DETECTED=1
  if has python3; then
    if has ruff; then
      if [[ "$MODE" == auto ]]; then run "Ruff safe fixes" ruff check --fix .; run "Ruff format" ruff format .
      else run "Ruff lint" ruff check .; run "Ruff format check" ruff format --check .; fi
    else skip "Ruff unavailable; Python lint/format not run"; fi
    run "Python bytecode compile check" python3 -m compileall -q .
    if dir tests && has pytest; then run "Python tests" pytest -q
    elif dir tests; then skip "pytest unavailable"; fi
  else skip "Python project detected but Python 3 is unavailable"; fi
fi
if file go.mod; then
  DETECTED=1
  if has go; then
    mapfile -d '' -t go_files < <(find . -type f -name '*.go' -not -path './vendor/*' -not -path '*/vendor/*' -print0)
    if [[ "$MODE" == auto ]]; then
      (("${#go_files[@]}")) && run "Go formatting" gofmt -w "${go_files[@]}"
    elif (("${#go_files[@]}")); then
      unformatted="$(gofmt -l "${go_files[@]}")"
      if [[ -n "$unformatted" ]]; then echo "$unformatted"; FAILURES=$((FAILURES + 1)); else echo "PASS: Go format check"; RAN=$((RAN + 1)); fi
    fi
    run "Go vet" go vet ./...
    run "Go tests" go test ./...
    run "Go build" go build ./...
  else skip "Go project detected but Go is unavailable"; fi
fi
if find . -type f -name '*.sh' -not -path './.git/*' -not -path '*/node_modules/*' -print -quit | grep -q .; then
  if has shellcheck; then
    mapfile -d '' -t shell_files < <(find . -type f -name '*.sh' -not -path './.git/*' -not -path '*/node_modules/*' -print0)
    run "ShellCheck" shellcheck "${shell_files[@]}"
  else skip "Shell scripts found but ShellCheck is unavailable"; fi
fi
if ((DETECTED == 0)); then echo "ERROR: No supported project manifest found."; exit 2; fi
echo; echo "Summary: $RAN checks run, $FAILURES failed, $SKIPS skipped."
if ((FAILURES)); then exit 1; fi
if ((SKIPS)); then echo "RESULT: PASS WITH SKIPS (verification incomplete)."; exit 2; fi
echo "RESULT: PASS"
