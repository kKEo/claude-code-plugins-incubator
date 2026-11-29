# Where the version lives, and what "build, test and package" means, by ecosystem

Use this to fill `.release.toml` and the workflow's `ADAPT` steps. Check each line against the project: read its build files rather than trusting the table.

| Ecosystem | `version_file` | `version_pattern` | Build and test | Notes |
|---|---|---|---|---|
| Swift package | a source file with a version constant | `'static let string = "{version}"'` (the project's own line) | `swift test`, `swift build -c release` | SwiftPM has no version field; the binary must print the constant for `--version`. macOS runner; see `macos-signing.md` |
| Rust | `Cargo.toml` | `'version = "{version}"'` | `cargo test`, `cargo build --release` | The first `version =` line must be the package's. `Cargo.lock` changes too: run `cargo update -p <crate> --offline` after setting the version and commit both files, or the locked build fails |
| Go | a source file, e.g. `internal/version/version.go` | `'const Version = "{version}"'` | `go test ./...`, `go build` | Or no file at all: inject with `-ldflags "-X main.version=$VERSION"`; then the workflow makes no version commit and only tags |
| Node | `package.json` | `'"version": "{version}"'` | `npm ci`, `npm test`, `npm pack` | `package-lock.json` holds the version twice: prefer `npm version --no-git-tag-version "$VERSION"` in the workflow and commit both files |
| Python | `pyproject.toml` | `'version = "{version}"'` | `python -m build`, the test runner | With a dynamic version (setuptools-scm, hatch-vcs) the tag is the version: no version file, no commit |
| Anything else | `VERSION` | leave out | the project's own | A file holding only the version; the build reads it |

## When more than one file carries the version

`version.sh` writes one file. If a lock file or a second manifest must change with it, add the extra command to the workflow's "Decide the version" step right after `version.sh set`, and name the extra files in the "Commit the version and tag" step (`git commit ... -- "$file" Cargo.lock`). Keep `version.sh` as the single reader: everything else asks it.

## When the tag is the version

If nothing in the code holds the version, drop `version_file` from `.release.toml`. In the workflow's "Decide the version" step remove the `version.sh get` and `version.sh set` lines and the warning that compares them (keep `version.sh valid`); in "Commit the version and tag" remove the commit and push only the tag (`git push origin "$TAG"`). Pass the version to the build. `releases.sh next` then works from tags alone.

## Publishing to a registry (crates.io, npm, PyPI)

Publish to the registry as its own job after the GitHub release, like the Homebrew job: it can then be re-run alone, and a registry failure does not undo the release. Registries do not allow a version to be published twice, so build and test before tagging matters even more there. Prefer trusted publishing (OIDC) over long-lived tokens where the registry offers it.
