# Flutter Foundry MCP quality tools

The existing Flutter Foundry MCP server exposes two tools for the reusable quality system:

- `flutter_foundry_run_quality`: dispatches the GitHub Actions quality workflow for a public repository and branch, tag, or commit. Inputs: `targetRepository`, `targetRef`, and `mode` (`check` or `auto`; defaults to `check`).
- `flutter_foundry_quality_run_status`: reads the status and conclusion for a run returned by the dispatch tool. Input: `runId`.

The workflow supports Flutter/Dart, Gradle/Kotlin, Rust, Node.js/TypeScript, Python, Go, and shell projects. Missing toolchains and unsupported manifests are reported as skips/incomplete verification rather than counted as passing checks.

`check` does not apply formatters or source fixes. `auto` runs the script's allowlisted formatters and safe fixes on a temporary GitHub Actions checkout, then verifies the project. **Auto-fix changes are never committed or pushed.** Review the workflow log and diff before applying changes to a branch.

Only active public GitHub repositories are accepted. The server requires `GITHUB_AUDIT_TOKEN` with Actions read/write and Contents read access to `TomasThrawat/flutter-foundry`. The token stays server-side and is not returned by either MCP tool. MCP-triggered runs are limited to six per hour.

Other repositories can still call the workflow with `workflow_call`; `target_repository` and `target_ref` are optional overrides. Without overrides, the calling repository and commit are checked.
