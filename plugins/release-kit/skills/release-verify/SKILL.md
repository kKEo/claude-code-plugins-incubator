---
name: release-verify
description: Verify that a release published on GitHub is complete and consistent - the release and its files, their checksums, the version in the code at the tag, the Release workflow run (including steps that were silently skipped), and the Homebrew tap (formula version, url, sha256, bottle). Use this after every release, whenever the user asks whether a release "went out", "is published", "made it to brew", "is in the tap", "can people install it", wants to check, verify, validate or debug a release or its distribution, or reports that installing or upgrading gives the wrong version or a checksum error - even if they never say "verify". Also use it when a release run is green but something seems missing. Read-only. Not for starting a release or finishing one whose run failed (release-cut), for reviewing how the release process is built (release-audit), or for setting up or changing the formula and the Homebrew job (homebrew-tap).
---

# Verify a published release

A release reaches users through a chain, and each link can break on its own: the workflow builds and uploads files, writes a checksum, tags the code, and pushes to distribution channels such as a Homebrew tap. A broken link usually fails quietly. A job that lacks its token skips publishing and the run still shows green; a formula whose bottle is missing fails only on a user's machine. So check what was published, not the colour of the run.

## Run the checks

If the project has its own entry point (a `verify-release` Makefile target, or a `verify_release.py` in its scripts folder), use it: it is this same script, pinned to the project.

```
make verify-release                    # the latest release
make verify-release VERSION=0.2.3      # a given version
```

Otherwise run the bundled script from the project's root:

```
python3 <skill-dir>/scripts/verify_release.py            # the latest release
python3 <skill-dir>/scripts/verify_release.py 0.2.3      # a given version
```

The script only reads: it downloads release files to a temporary folder, fetches the formula from the tap and inspects the workflow run. It installs nothing and changes nothing on GitHub. One thing it does run: with `version_binary` set under `[homebrew]`, it unpacks the bottle into a temporary folder and runs that binary with `--version`. That is the project's own release; think twice before pointing `--repo` or `--tap` at a fork you do not trust. It needs `gh`, signed in. `--keep DIR` keeps the downloads, `--repo` and `--tap` point it at a fork.

What it checks comes from `.release.toml` at the project's root; `--help-config` describes the file. Without the file it checks only that the release exists and its workflow run succeeded, and says so. If the project has no `.release.toml`, do not guess silently: read the release workflow and draft the file from what the workflow really uploads and publishes (the template is `<skill-dir>/../release-setup/assets/release.toml`). Write the draft outside the project, in your scratch folder, and pass it with `--config`; show it to the user and offer to add it to the project, which is their decision. A check derived from the workflow is worth more than no check, but say that the expectations are yours.

It prints one line per check - `PASS`, `FAIL`, `WARN` or `SKIP` - and exits 1 if any check failed. Run it once and read all of its output before investigating: one root cause typically produces several failures.

If the release was started moments ago, the workflow may still be running: look with `gh run list --workflow <release workflow> --limit 3` and wait for it rather than reporting failures that only mean "not finished yet".

## What a failure means

| Failing check | Likely cause | What to do |
|---|---|---|
| `release exists` | The run failed before publishing, or is still going | `gh run list`; a tag without a release means it failed after tagging: re-run the failed jobs |
| `asset …` missing | An upload step failed or the file name changed | Compare the workflow's upload with `[release]` in `.release.toml`; one of them is out of date |
| `archive matches its checksum file` | A file was replaced by hand, or the archive was re-uploaded without its checksum | Re-run the release job for that tag so both are written together |
| `<file> at <tag> says <version>` | The tag was pushed by hand without the version commit. The workflow accepts such a tag and builds the right version, but the code at the tag still carries the old one | Release through the workflow's manual run, which commits the version before it tags; for this release, say that the mismatch is in the source only |
| `release is published` | The release is still a draft | Publish it, or re-run the publishing job |
| `workflow jobs` | A job of the run failed or was cancelled | `gh run view <run-id> --log-failed` |
| `formula url …`, `formula has a bottle block`, `bottle root_url …` | The formula in the tap was not written by this release's job, or was edited by hand | Re-run the Homebrew job |
| `step '…' ran` | The step was skipped by a condition, usually a missing secret | `gh secret list`; set the secret and re-run the job |
| `homebrew job`: it skipped publishing | The tap token is missing, expired or lacks access | The user creates a fine-grained token for the tap (Contents: read and write), sets the secret, re-runs the job |
| `homebrew job`: no such job | The tag was built by a workflow from before the Homebrew step | Release a newer version; an old tag cannot gain the job |
| `formula is on this release` | The push to the tap did not happen | As for a skipped or failed job; also confirm the push went to the tap's default branch, the only one Homebrew reads |
| `formula sha256 is the archive's` | The archive was re-uploaded after the formula was written | Re-run the Homebrew job so formula and bottle are rebuilt from the current archive |
| `bottle … sha256 matches the formula` | The bottle was rebuilt and re-uploaded but the formula push failed, or the reverse | Re-run the Homebrew job; never hand-edit one side only |
| `bottle … is attached to the release` | The formula lists a bottle file the release lacks (label mismatch) | Compare the name in the formula with the release's files; check the bottle label the workflow sets |
| WARN `bottle label` | The bottle is not labelled for the oldest supported system | Users on older systems fall back to a source build; relabel the bottle (see the `homebrew-tap` skill) |
| WARN `tap formula matches …` | The tap was edited by hand | Move the change into the formula's source in the project; the next release overwrites the tap |
| SKIP `homebrew`: the tap follows the latest release | An older version was checked | Nothing: a tap carries one version |

To re-run part of a finished run: `gh run rerun <run-id> --failed` for jobs that failed. A job that skipped its publish step ended as a success, so `--failed` leaves it out: re-run it by its own id, `gh run rerun --job <job-id>` (ids: `gh run view <run-id> --json jobs --jq '.jobs[] | "\(.databaseId) \(.name)"'`). Re-running or changing anything on GitHub is the user's call: propose it, do not do it unasked.

Pre-releases (`0.3.0-rc.1`) are normally not published to distribution channels; with `prereleases = false` the script expects the formula to stay on the previous version.

## Optional: a real install

The script proves the published files are consistent; it does not prove a package manager accepts them. Only when the user asks for an end-to-end check, or the script passes while users still report failures, try the real thing. Say first what it changes, because it touches the user's machine:

```
brew tap <owner>/<tap> && brew update
brew fetch --force <owner>/<tap>/<formula>      # should say it fetched a bottle
brew install <owner>/<tap>/<formula>            # should print "Pouring <formula>--<version>.<tag>.bottle.tar.gz"
brew test <owner>/<tap>/<formula>
```

"Pouring …bottle.tar.gz" is the line that matters: without it Homebrew built from source and the bottle was not used. Do not start services as part of a check, do not set `HOMEBREW_NO_INSTALL_FROM_API` (it clones all of homebrew/core), and if the formula was not installed before, offer to remove it again.

## Report

Lead with the verdict in one sentence: the release is correctly published, or it is not and why. Then:

- the version checked and the run id;
- each failure with its cause and the fix, grouped by root cause rather than listed check by check;
- warnings, briefly;
- what was not checked (a channel without a section in `.release.toml`, the real install).

Do not report a pass on the strength of a green workflow run alone, and do not call a release broken while its run is still in progress.
