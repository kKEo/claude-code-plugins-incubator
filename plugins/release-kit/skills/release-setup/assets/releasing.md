## Releasing

Releases are made by `.github/workflows/release.yml`; nothing needs to run on your machine. The settings are in `.release.toml`: the release branch, where the version sits in the code, the workflows, and what a release must contain.

1. Run `make release` to release the next patch version, `make release BUMP=minor` (or `major`) for a bigger step, or `make release VERSION=0.2.0` for an exact one (`0.2.0-rc.1` makes a pre-release). It checks that the branch is pushed, that the version is not tagged or released yet and that CI passed for the commit, asks for confirmation, starts the workflow and follows the run to the end; then it pulls the version commit into your local branch and verifies the published release. `WATCH=0` returns at once, `DRY_RUN=1` only runs the checks, `YES=1` skips the question, `CI=0` releases a commit without a green CI run. The same can be started in GitHub: **Actions › Release › Run workflow**.
2. The workflow takes the commit it was started on, sets the version, builds and runs the tests.
3. Only then does it commit `Release v0.2.0` to the branch, tag `v0.2.0`, and publish a GitHub release with the archive, its SHA-256 and notes generated from the merged changes.
4. `make verify-release` (run by `make release` at the end) checks what was published rather than the colour of the run: the release files and checksums, the version in the code at the tag, and that no publishing step was skipped.

| Target | What it does |
|---|---|
| `make releases` | Every version tagged on GitHub, newest first, with its release date, or a note when the tag has no release |
| `make last-release` | The latest release, and a newer pre-release if there is one |
| `make next-version [BUMP=minor]` | The version `make release` would pick |
| `make check VERSION=0.2.0` | Whether that version is free: not tagged on GitHub, not released, no stale local tag |
| `make verify-release [VERSION=0.2.0]` | Checks a published release end to end (the latest by default); reads only |

### When a release fails

| What happened | State | What to do |
|---|---|---|
| The run failed while building or testing | No commit, no tag: the version is still free | Fix the cause, push, `make release` again |
| The version commit could not be pushed (the branch moved during the run) | Nothing released | `make release` again |
| The run failed after tagging (publishing) | `make releases` shows "tag only, no release" | Fix the cause (usually a secret) and re-run the failed jobs: `gh run rerun <run-id> --failed`. A re-run recognises its own tag and finishes the release |
| A release is published but broken | Users can install it | Release a fixed patch version; do not move or delete a published tag |

### Secrets

| Secret | What it is | Needed for |
|---|---|---|
| ADAPT | | |
