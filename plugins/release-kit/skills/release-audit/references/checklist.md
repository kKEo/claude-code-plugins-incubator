# Release process checklist

Each item says what to look for, why it matters, and what a sound setup does. Severity: **high** = can publish something wrong or leave a mess that needs manual repair; **medium** = wastes a release or hides a failure; **low** = hygiene.

## A. Ordering and atomicity

| # | Check | Why | Sound | Severity |
|---|---|---|---|---|
| A1 | Is the tag (or version commit) pushed before the build and tests ran? | A failed run leaves a tag without a release; the version is burned or must be deleted by hand | Build and test first; commit, tag and push only after they pass | high |
| A2 | Which commit is released: the one the run was started on, or the branch head at run time? | Commits pushed after the confirmation ship without anyone having decided so | Check out the triggering SHA; refuse the push if the branch moved | high |
| A3 | Are the version commit and the tag pushed together? | A commit without its tag (or the reverse) leaves the branch and the tags disagreeing | `git push --atomic` | medium |
| A4 | Can two releases run at once? | They race for the tag and for the uploads | A `concurrency` group without cancel-in-progress | medium |
| A5 | Are files published before the pointers to them (bottle before formula, archive before registry metadata)? | Users hit 404s or checksum errors in the gap | Upload first, point last | medium |
| A6 | Can a failed run be re-run? | If the first step fails on "tag exists", a publishing failure cannot be finished | A re-run recognises its own tag and continues; publish steps are idempotent (`--clobber`, "release exists" handled) | medium |

## B. Gates before a release

| # | Check | Why | Sound | Severity |
|---|---|---|---|---|
| B1 | Is anything checked before the workflow starts: everything pushed, version free, CI green for the commit? | Minutes of build time lost to a mistake a one-second check finds; or an untested commit ships | A preflight in the start command, with a dry-run mode | medium |
| B2 | Do the tests run in the release workflow itself? | CI for the commit may be stale or skipped | Tests are part of the release build | high |
| B3 | Is there a human confirmation showing version and commit? | A release is hard to take back | A prompt, skippable by an explicit flag | low |
| B4 | Is the version format validated, in one place? | A typo becomes a permanent tag | One regex, shared by the script and the workflow | low |

## C. Version handling

| # | Check | Why | Sound | Severity |
|---|---|---|---|---|
| C1 | How many places know where the version lives and how to edit it? | They drift; one gets the macOS `sed -i` form, another the Linux one | One script that gets and sets it; everything else calls it | medium |
| C2 | Is the built artefact's own version compared with the tag? | A build that ignored the version file ships under the wrong number | Run the binary with `--version` (or read the package metadata) and compare before publishing | high |
| C3 | Does the local checkout get the version commit after a release? | The next local build claims the old version; the next push conflicts | The start command pulls it at the end | low |
| C4 | Are pre-releases handled (sorting, "next version", prerelease flag, channels skipped)? | An rc sorts after its release or reaches stable channels | Semver-aware sort; `--prerelease`; channels skip `-` versions | medium |
| C5 | Does the version commit include only the version file(s)? | `commit -a` after a build can sweep in lock files or generated changes | Commit named paths only | medium |

## D. Silent failure

| # | Check | Why | Sound | Severity |
|---|---|---|---|---|
| D1 | Can a publishing step be skipped while the run stays green (a missing secret behind an `if:`)? | Nobody notices the channel is stale | A warning annotation and job summary at least; a post-release check that fails on the skipped step | high |
| D2 | Is build or test output cut down (`| tail -1`, `> /dev/null`) in CI? | The failure reason is not in the log | Full output on failure | medium |
| D3 | Do pipelines hide exit codes (no `pipefail`, `|| true` on steps that matter)? | A failed step passes | `set -euo pipefail`; `|| true` only on cleanup | high |
| D4 | Are tool verdicts read, not only exit codes, where the tool is known to exit 0 on failure (`notarytool`)? | A rejected notarisation ships | Parse the status | medium |
| D5 | Is the published result verified after the run: files, checksums, version, each channel? | The run's colour is not the evidence | A read-only check, run automatically at the end | high |

## E. Secrets and permissions

| # | Check | Why | Sound | Severity |
|---|---|---|---|---|
| E1 | Does the workflow declare `permissions`, and no more than it needs? | The default may be broader than intended | Explicit `contents: write` for release jobs only | medium |
| E2 | Are cross-repository tokens fine-grained and limited to one repository? | A classic token with `repo` scope reaches everything the user owns | Fine-grained, one repository, Contents: read and write | high |
| E3 | Do tokens end up in a persisted git config, logs or artefacts? | Later steps or uploaded folders can leak them | Pass by environment; avoid `set -x` near secrets; do not upload the checkout | medium |
| E4 | Are signing keychains and decoded certificates removed, also on failure? | Self-hosted runners keep them | A cleanup step with `if: always()` | low |
| E5 | Are third-party actions pinned (by SHA for anything that sees secrets)? | A moved tag runs new code with the release token | SHA pins, or first-party actions only | medium |
| E6 | Do user-controlled values (`inputs.*`, branch names) reach `run:` through `env:`, not `${{ }}` inside the script? | Script injection | Always through `env:` | high |

## F. Recovery and documentation

| # | Check | Why | Sound | Severity |
|---|---|---|---|---|
| F1 | Is there a written answer to "the run failed, now what?" for each stage? | Recovery gets improvised under pressure: deleted tags, force pushes | A table: what failed, what state it left, what to do | medium |
| F2 | Is there a stated rule for a broken published release? | Moving a published tag breaks package managers and caches | Never move or delete; release a fixed patch version | medium |
| F3 | Are the release steps and the needed secrets documented where developers look? | Only one person can release | A "Releasing" section with the command, the secrets table and what each secret must be able to do | low |
| F4 | Are the release scripts tested or at least linted in CI? | They run rarely and break unnoticed | shellcheck plus tests of the version arithmetic | low |

## G. Distribution channels (when present)

| # | Check | Why | Sound | Severity |
|---|---|---|---|---|
| G1 | Is each channel a job of its own after the GitHub release? | A channel failure should not undo the release, and should be re-runnable alone | Separate jobs with `needs:` | medium |
| G2 | Homebrew: is the formula's source in the project, and the tap generated? | Hand edits in the tap are lost or drift | Source in the project; tap overwritten per release | medium |
| G3 | Homebrew: is there a bottle, tested by a real install from the bottle? | Without one, users need current Command Line Tools | Bottle built, relabelled for the oldest supported system, "Pouring" asserted | medium |
| G4 | Registries: is the publish idempotent or guarded, given a version cannot be published twice? | A re-run fails or half-publishes | Check whether the version exists first | medium |
| G5 | Are checksums published and do pointers (formula, manifest) use the checksum of the file actually uploaded? | A re-upload makes them disagree | Computed from the uploaded file; verified afterwards | high |
