# Reusable Project Quality System

Flutter Foundry includes a portable quality/build runner for local Termux/Linux/macOS shells and GitHub Actions.

## Local use

From the repository root:

```sh
bash scripts/quality.sh --mode auto
bash scripts/quality.sh --mode check
bash scripts/quality.sh --mode auto --project /path/to/project
```

- `auto` runs allowlisted formatters and language-tool safe fixes before tests/builds.
- `check` performs read-only formatting checks.
- The script does not install compilers or scanners. Install the relevant SDKs and CLIs first.
- Exit 0 means every detected supported check passed; exit 1 means a check failed; exit 2 means verification was incomplete (missing tools or no recognized manifest).

## Detected ecosystems

| Manifest         | Auto mode                                       | Verification                                                   |
| ---------------- | ----------------------------------------------- | -------------------------------------------------------------- |
| `pubspec.yaml`   | `dart format`, `dart fix --apply`               | Flutter/Dart analyze, tests, Android debug APK when applicable |
| Gradle wrapper   | ktlint format when installed                    | Gradle tests and build / Android debug assembly                |
| `Cargo.toml`     | `cargo fmt`                                     | Clippy, tests, build                                           |
| `package.json`   | local Prettier and ESLint fixers when installed | declared lint, test and build scripts                          |
| Python manifests | Ruff fixes and formatter                        | bytecode compile, pytest when available                        |
| `go.mod`         | gofmt                                           | vet, tests, build                                              |
| Shell scripts    | no automatic rewriting                          | ShellCheck when installed                                      |

Unsupported ecosystems and missing tools are reported rather than guessed or silently counted as success.

## GitHub Actions

`.github/workflows/reusable-quality.yml` runs read-only checks for pushes and pull requests. Manually dispatch it with `mode=auto` to apply fixes on the ephemeral runner and then verify the result. Fixes are never pushed to a branch automatically.

Other repositories can call it:

```yaml
jobs:
  quality:
    uses: TomasThrawat/flutter-foundry/.github/workflows/reusable-quality.yml@main
    with:
      mode: check
```

## Safety and limitations

- The runner accepts no user-supplied shell commands; direct tool invocations use fixed arguments.
- Project-declared npm scripts and Gradle wrapper tasks execute the project's own tests/build. Use this on repositories you trust.
- Auto-fix changes stay local or on the temporary GitHub runner; review diffs before committing.
- Passing checks do not prove device behavior, signing, release-store readiness, or hardware compatibility.
- This complements rather than replaces the existing Flutter-specific CI, audit engines, security scans and release workflow.
