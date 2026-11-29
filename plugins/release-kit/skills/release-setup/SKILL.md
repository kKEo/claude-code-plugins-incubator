---
name: release-setup
description: Set up an automated release process in a project that releases through GitHub - one command (`make release`) that checks, starts a GitHub Actions workflow, follows it and verifies the result; a workflow that builds and tests before it commits the version, tags and publishes; a settings file; tests for the version arithmetic; and the documentation. Use this whenever the user asks to set up, add, automate, bootstrap or scaffold releases, release automation, a release workflow or pipeline, version bumping and tagging, "make release", or to copy the release process from another project into this one, to move a hand-made release routine into CI, or to rework, harden or migrate an existing release workflow (for example to apply the findings of an audit) - for any language. Also covers signing and notarising macOS binaries in the workflow. Not for running a release (release-cut), checking one (release-verify), only judging an existing process without changing it (release-audit) or Homebrew distribution (homebrew-tap, usually the next step).
---

# Set up the release process

What gets built, and why it has this shape:

- **One command starts a release and nothing runs on the developer's machine.** `make release` checks, asks, starts the workflow, follows it, pulls the version commit and verifies. Releases then do not depend on whose laptop has which certificate.
- **The workflow builds and tests first; only then does it commit the version, tag and publish.** A run that fails early leaves nothing behind: no tag to delete, no version burned.
- **It releases the commit the run was started on**, not whatever the branch points at minutes later.
- **One place knows the version**: `version.sh` reads and writes it; the Makefile, the workflow and the checks all ask it.
- **The result is verified, not assumed.** A green run can have skipped a step; `verify_release.py` checks what was published.
- **Everything project-specific is in `.release.toml`**, so the scripts are copied unchanged and can be updated by copying again.

## Before writing anything

Read the project and settle these; ask the user only what the code does not answer:

1. **Is there a release process already?** A release workflow, a release script, tags, a CHANGELOG routine. If so, this is a migration: keep the tag format and the artefact names that users and package managers already depend on, and say what will change. If the process is only to be judged, use `release-audit`.
2. **Where is the version, and how does the build learn it?** See `references/ecosystems.md`. Check that the built artefact can report its version (`--version`); the workflow uses that to catch a build that ignored the version file.
3. **What is a release made of?** The archive's name and layout, other files, where they are published (GitHub release only, a registry, Homebrew).
4. **The release branch, the tag prefix, the CI workflow's file name.** Existing tags decide the prefix. The workflow template assumes the prefix `v` and that the release branch is the repository's default branch; anything else means editing those places in the template (search it for `v$`, `#v` and `DEFAULT_BRANCH`).
5. **Can the workflow push to the release branch?** The workflow commits the version to it. If the branch is protected against direct pushes, the workflow's default token is refused. The ways out: check out and push with a credential that is allowed to (a GitHub App token or a deploy key listed as a bypass actor), or use the tag-is-the-version variant in `references/ecosystems.md`, which makes no commit. Which rules allow which bypass changes over time: check GitHub's documentation rather than assuming. Ask; do not change branch protection yourself.
6. **Where do scripts live?** Use the project's existing folder (`scripts/`, `Support/`, `tools/`); the templates say `scripts/`.

## What to create

| File | From | What to adapt |
|---|---|---|
| `.release.toml` | `assets/release.toml` | Every value; it is the only place with project specifics |
| `<scripts>/version.sh`, `<scripts>/releases.sh` | `../release-cut/scripts/` | Nothing: copy unchanged, keep them executable |
| `<scripts>/verify_release.py` | `../release-verify/scripts/` | Nothing; it must sit next to `releases.sh` |
| `<scripts>/tests/releases_test.sh` | `assets/releases_test.sh` | The path to `releases.sh` if the layout differs |
| `.github/workflows/release.yml` | `assets/release.yml` | `NAME`, the scripts path, runner, toolchain, the build step, the built-version check; the tag prefix and the branch check if they are not `v` and the default branch |
| a build script, e.g. `<scripts>/package.sh` | write it | Tests, release build, an archive in `dist/`; print full output on failure |
| Makefile targets | `assets/Makefile.release` | The scripts path; merge into an existing Makefile, or `include` the file after the default target. Look for targets of the same name first: `check` and `release` are common, and a project whose `make check` runs the tests keeps it; rename ours (`release-check`) |
| the release section of the developer docs | `assets/releasing.md` | Names, steps the project adds, the secrets table |
| CI | the project's CI workflow | Add a job that runs `shellcheck` on the scripts and `releases_test.sh` |

Paths in `<skill-dir>`-relative form: `<skill-dir>/assets/…`, `<skill-dir>/../release-cut/scripts/…`, `<skill-dir>/../release-verify/scripts/…`.

Notes on the pieces:

- **The workflow** has `ADAPT` comments at each project-specific point. Keep the order of its steps: decide the version, build and test, check the built version, commit and tag, publish. Keep the step name `Publish` or change `required_steps` in `.release.toml` with it. Extra channels (registry, Homebrew) go into jobs of their own after `release`, so each can be re-run alone.
- **The build script** should be runnable locally as well, with the same result as in CI. If several files carry the version (lock files), see `references/ecosystems.md`.
- **macOS binaries**: read `references/macos-signing.md`. Signing must be optional, switched on by secrets.
- **Never put a secret's value anywhere.** List the secrets the workflow needs in the docs, with what each must be able to do; the user sets them (`gh secret set NAME`).
- **Pin what the project pins.** If the project pins actions by commit SHA, do the same in the new workflow.

## Check the setup

Do all of these before reporting; none of them releases anything:

```
<scripts>/version.sh get                      # prints the current version
<scripts>/version.sh set 9.9.9 && git diff    # exactly one line changed; then: <scripts>/version.sh set <the version it had>
<scripts>/tests/releases_test.sh              # all ok
make next-version                             # needs the workflow file on GitHub only for `release`
make release DRY_RUN=1                        # passes, or names what is missing (unpushed commits, CI)
ruby -ryaml -e 'YAML.load_file(".github/workflows/release.yml")'   # the workflow is valid YAML
```

In the variant where the tag is the version there is no version file: skip the two `version.sh` lines. Also run the build script locally if the toolchain is there, and `shellcheck` and `actionlint` if they are installed.

The workflow itself can only be proven by a release. Propose a pre-release as the first one (`make release VERSION=<next>-rc.1`): it exercises everything, and channels such as Homebrew skip it. Starting it is the user's decision; the workflow file must be pushed to the default branch first.

## Report

List the files created or changed, the decisions taken (version location, tag prefix, artefact names), what the user must do by hand (secrets, branch protection, pushing), which checks ran with their results, and that the first real release is still the test. If Homebrew distribution is wanted, name `homebrew-tap` as the next step.
