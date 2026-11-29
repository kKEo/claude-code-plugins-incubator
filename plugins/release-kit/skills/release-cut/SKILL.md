---
name: release-cut
description: Cut a release of a project whose releases are made by a GitHub Actions workflow - check that it is safe to release (everything pushed, CI green, version free), pick the next version from what changed, start the workflow, follow the run, diagnose a failure, and verify what was published. Use this whenever the user asks to release, cut, ship, publish or tag a version, to "do a release", "bump the version and release", "make a patch/minor/major release", "release an rc", asks what the next version would be or which versions exist, or a release run failed and they want it finished - even if they only say "ship it". Not for setting up the release process in a project that has none (release-setup) and not for checking an already published release only (release-verify).
---

# Cut a release

A release is outward-facing and hard to take back: a published tag is seen by package managers and update checks within minutes. So the order is fixed - check, propose, confirm, start, follow, verify - and the user confirms the version before anything starts.

## How the release is driven

Use the project's own entry point when it has one. Look for, in this order:

1. Makefile targets `release`, `next-version`, `releases`, `check` (run `make` or `make help`);
2. a `releases.sh` in the project's scripts folder;
3. neither: the bundled `<skill-dir>/scripts/releases.sh`, run from the project's root. It reads `.release.toml` there (branch, version file, workflows; the header of the script and of `version.sh` lists the keys). Without the file it assumes branch `main`, tag prefix `v`, `ci.yml`, `release.yml` and a `VERSION` file, which rarely all fit: write the file first, from the project's workflow, and show it to the user. If the project has no release workflow at all, stop and offer the `release-setup` skill.

The Makefile targets and the script are the same thing; the examples below use `make`. The script's commands are named differently, and it takes the version as an argument, not from `VERSION`:

| make | script |
|---|---|
| `make releases` | `releases.sh list` |
| `make last-release` | `releases.sh last` |
| `make next-version BUMP=minor` | `releases.sh next minor` |
| `make check VERSION=0.3.0` | `releases.sh check 0.3.0` |
| `make release VERSION=0.3.0` | `releases.sh start 0.3.0` |
| `make verify-release VERSION=0.3.0` | `releases.sh verify 0.3.0` |

The other settings go in the environment either way: `BUMP=patch|minor|major`, `DRY_RUN=1`, `YES=1`, `WATCH=0`, `CI=0`.

**`DRY_RUN=1` is the only thing that stops a release from starting.** The script asks "Release x.y.z?" only on a terminal; in your shell there is none, so it refuses without `YES=1` and starts at once with it. The confirmation in step 4 is therefore yours to get, before you ever pass `YES=1`.

The script expects a workflow that takes a `version` input, builds and tests first, and only then commits the version, tags and publishes. If the project's workflow tags first, a failed run burns the version; say so once and suggest `release-audit`.

## Steps

1. **Look at the state.** `make releases` and `make next-version`, plus `git log --oneline <last tag>..origin/<branch>` to see what would ship. If nothing changed since the last tag, say so and stop, unless the last tag is a pre-release and the user wants its final version: that release rightly has no new commits.

2. **Propose the version.** Unless the user named one, choose the step from the commits: `major` for a change that breaks users (removed or renamed commands, flags, config keys, file formats), `minor` for new abilities, `patch` for fixes and internal changes. Below 1.0.0, treat a breaking change as `minor`. State the version and the reason in one sentence. A pre-release is an exact version such as `0.3.0-rc.1`.

3. **Dry run.** `make release DRY_RUN=1` (with `BUMP=` or `VERSION=`). It checks that the branch is pushed, the version is not tagged or released, and that CI passed for the commit. Deal with what it reports:
   - *commits not on GitHub*: pushing is the user's call; ask.
   - *CI still running*: wait for it (`gh run list --workflow <ci workflow> --commit <sha>` gives the run id for `gh run watch <id>`), then repeat.
   - *CI failed or missing*: show the failing job. `CI=0` overrides the check; use it only when the user says so.
   - *version taken*: read which message it is. *Already released*: pick the next version. *Tagged on GitHub but no release*: an earlier run failed while publishing; finish that run as in step 6 rather than starting a new version. *Exists as a local tag* only: it is stale, and `git tag -d` removes it (ask first). Never delete or move a tag that has a release.

4. **Confirm.** Show the version, the commit, and the list of changes, and ask the user to confirm. A release they asked for in the same message with an explicit version ("release 0.3.0 now") needs no second question; a vague "ship it" does.

5. **Start and follow.** `make release YES=1` with the same `BUMP=` or `VERSION=`. It starts the workflow, follows the run to the end, pulls the version commit into the local branch and runs the verification. A run takes minutes: run the command in the background and wait for it rather than polling. If the output ends with "started, NOT followed and NOT verified" (with `WATCH=0`, or when the run could not be found), exit status 0 means only that the run was started: follow it with `gh run watch <id>`, then pull and verify yourself.

6. **If the run fails**, read the log before proposing anything: `gh run view <run-id> --log-failed`. The script says whether the version was tagged; the log says the rest:
   - *not tagged*: nothing was released and the version is still free. Fix the cause, push, start again.
   - *tagged*: the build passed and it failed while publishing. Fix the cause (usually a secret or a token) and re-run the failed jobs: `gh run rerun <run-id> --failed`. Do not start a new version for it.
   - *not tagged, and the log says the version commit could not be pushed*: the branch moved during the run; start again.

7. **Verify.** The script ends with the checks of the `release-verify` skill. If the project has no verify step, run that skill. Report failures with their cause; a green run is not the evidence, the published files are.

8. **Report.** The version, the release URL, what the verification said, and anything the user must do by hand. If the local branch could not be fast-forwarded, say that a `git pull` is needed to get the version commit.

## Rules

- Never push tags or commits by hand to "fix" a release; the workflow owns the version commit and the tag.
- Never delete a published release or move its tag. A broken release is followed by a fixed patch version.
- Secrets are the user's to create. Name the secret and what it must be able to do; do not ask for its value.
