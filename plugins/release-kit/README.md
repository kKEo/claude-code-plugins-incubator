# release-kit

Five skills for projects that release through GitHub Actions. They share one design and one settings file, so what `release-setup` builds is what `release-cut` drives, `release-verify` checks and `release-audit` measures against.

| Skill | What it does |
|---|---|
| **`release-setup`** | Sets up the process in a project: `make release`, a workflow that builds and tests before it commits the version, tags and publishes, the settings file, tests and docs. Includes a reference for signing and notarising macOS binaries. |
| **`release-cut`** | Runs a release: checks that it is safe (pushed, CI green, version free), proposes the version from what changed, asks, starts the workflow, follows it, diagnoses a failure and verifies the result. |
| **`release-verify`** | Checks a published release, read-only: the release files and checksums, the version in the code at the tag, the workflow run including steps that were silently skipped, and the Homebrew tap. |
| **`homebrew-tap`** | Sets up Homebrew distribution through your own tap: a formula kept in the project, a bottle built and tested in the release workflow, the formula pushed to the tap. |
| **`release-audit`** | Reviews an existing release process against a checklist and reports weak spots with fixes. |

## The design

- One command starts a release; nothing runs on the developer's machine.
- The workflow builds and tests first, and only then commits the version, tags and publishes. A run that fails early leaves no tag and no burned version.
- It releases the commit the run was started on, not a newer branch head.
- One script knows where the version lives (`version.sh`); everything else asks it.
- The published result is verified after every release, because a green run can have skipped a step.
- Everything project-specific is in `.release.toml`; the scripts are copied unchanged.

## Install

```
/plugin install release-kit@km-plugin-registry
```

## Usage

Ask in plain words; each skill triggers on its own:

- "Set up automated releases for this project" → `release-setup`
- "Release a new patch version" / "ship it" → `release-cut`
- "Did 0.4.1 make it to brew?" → `release-verify`
- "I want people to brew install this" → `homebrew-tap`
- "Review our release process" → `release-audit`

## The settings file

`.release.toml` at the project's root. The scripts read the top-level keys; the verifier reads all of it.

```toml
name = "tool"
branch = "main"
tag_prefix = "v"
version_file = "Cargo.toml"
version_pattern = 'version = "{version}"'
ci_workflow = "ci.yml"
release_workflow = "release.yml"

[release]
archive = "tool-{version}.tar.gz"
checksum = "tool-{version}.tar.gz.sha256"
archive_contains = ["tool-{version}/bin/tool"]
required_steps = ["Publish"]

[homebrew]
tap = "owner/homebrew-tap"
source = "packaging/tool.rb"
bottle_tag = "arm64_sonoma"
binaries = ["tool"]
version_binary = "tool"
```

`python3 skills/release-verify/scripts/verify_release.py --help-config` lists every key.

## The scripts

| Script | Where | What it is |
|---|---|---|
| `version.sh` | `skills/release-cut/scripts/` | Gets, sets and validates the version; reads `.release.toml` |
| `releases.sh` | `skills/release-cut/scripts/` | `list`, `last`, `next`, `check`, `start`, `verify`; the body of the Makefile targets |
| `verify_release.py` | `skills/release-verify/scripts/` | The read-only check of a published release |
| `homebrew.sh` | `skills/homebrew-tap/assets/` | Writes the formula into a tap, builds, relabels and tests the bottle |

`release-setup` copies the first three into a project, so the project can release without Claude. Updating a project is copying them again.

## Requirements

- `gh` (the GitHub CLI), signed in, preferably a current version: one that prints the run's link after `gh workflow run` lets `releases.sh` follow the run directly, older ones make it look the run up. `git`; `bash` 3.2 or newer; `python3` 3.9 or newer.
- For `homebrew-tap`: a macOS runner, a public tap repository, and a fine-grained token for it stored as `HOMEBREW_TAP_TOKEN`.

## Limits

- GitHub only: GitHub Actions, GitHub releases, `gh`.
- Versions are `x.y.z` with an optional pre-release part (`0.3.0-rc.1`).
- The verifier knows one distribution channel, Homebrew. Registries (crates.io, npm, PyPI) are described in `release-setup` but not verified yet.
- The Homebrew assets are for prebuilt binaries on one platform; more platforms need a job matrix.

## Origin

Extracted from the release process of [pmon](https://github.com/kKEo/macos-proc-monitor), which uses these scripts unchanged.
