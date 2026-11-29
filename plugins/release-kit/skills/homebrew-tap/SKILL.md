---
name: homebrew-tap
description: Set up or repair Homebrew distribution of a project's GitHub releases through its own tap - a formula kept in the project, a release-workflow job that fills in the url and sha256, builds and tests a bottle, attaches it to the release and pushes the formula to the tap. Use this whenever the user wants people to `brew install` their tool, asks to add a Homebrew formula, tap or bottle, to publish releases to Homebrew automatically, or hits Homebrew trouble with their own formula - "brew install builds from source", "demands Command Line Tools", bottle 404, sha256 mismatch, "the formula was not updated", bottle not poured on an older macOS - even if they never say "tap". For prebuilt binaries shipped in a release archive (any language); notes cover formulas that compile. Not for submitting to homebrew-core and not for checking a finished release (release-verify).
---

# Homebrew distribution through your own tap

The design, which every piece below serves:

- **The formula's source lives in the project**, not in the tap. The tap's copy is generated at each release, so the formula changes with the code, in the same reviews.
- **The release workflow publishes to the tap** in a job of its own, after the GitHub release exists. A failure there never blocks the release itself and can be re-run alone.
- **The formula installs the release archive's prebuilt binaries**, and the release also carries a **bottle** of them.

Why a bottle for files that are already built: Homebrew refuses to install any formula without a bottle unless the machine has current Command Line Tools, even when the formula compiles nothing. With a bottle, `brew install` just unpacks. This is the single most common reason a home-made formula "works for me" and fails for users.

## What to create

Read the project's release workflow first: you need the archive's name, where its SHA-256 comes from, the job that publishes the release, and how that job exposes the tag. If the project has no release workflow, set that up first (`release-setup`).

1. **The tap repository**, `OWNER/homebrew-tap`, public, with a `Formula/` folder. The name must start with `homebrew-`; users then write `brew install owner/tap/NAME`. Creating a repository is the user's call: give them `gh repo create OWNER/homebrew-tap --public --add-readme` rather than running it unasked.

2. **The formula source** in the project, from `assets/formula.rb`: for example `packaging/NAME.rb`. Replace `TOOL` and `OWNER/REPO` throughout and fill in every `ADAPT` line. The `url` and `sha256` lines stay as placeholders; they must each be on one line and indented by two spaces, because the script replaces them by that shape. The `test do` block must check the version: it is what catches a formula pointing at the wrong archive.

3. **The script**, `assets/homebrew.sh`, copied next to the project's other release scripts, unchanged. It writes the formula into the tap with the release's url and sha256, builds the bottle, relabels it, adds the bottle block, then reinstalls from the bottle and requires the line "Pouring …bottle.tar.gz".

4. **The workflow job**, from `assets/homebrew-job.yml`, added to the release workflow. Replace `OWNER`, `owner/tap`, `NAME`, the paths, the name of the publishing job and its `tag` output, the runner with its `BOTTLE_TAG`, and the tag prefix in `${TAG#v}` if it is not `v`. The release must publish the archive's checksum as a file (`NAME-<version>.tar.gz.sha256`); add that upload if it is missing.

5. **The secret** `HOMEBREW_TAP_TOKEN`: a fine-grained personal access token restricted to the tap repository, with Contents: read and write. The workflow's own token cannot push to another repository. The user creates it and sets it (`gh secret set HOMEBREW_TAP_TOKEN`); never ask for its value.

6. **The check**: a `[homebrew]` section in `.release.toml` (tap, formula, source, `bottle_tag`, `binaries`, `version_binary`, `job`, `publish_step`), so that `release-verify` covers the tap. `python3 <skill-dir>/../release-verify/scripts/verify_release.py --help-config` lists the keys.

7. **Documentation**: in the project's release notes for developers, say where the formula's source is, that the tap is overwritten at every release, which secret the job needs, and the local test below.

## Decisions to make with the user

- **Oldest supported macOS and architecture.** They set `depends_on` in the formula and `BOTTLE_TAG` in the job (`arm64_sonoma` = Apple Silicon, macOS 14 and newer). `brew bottle` labels a bottle with the build machine's macOS; Homebrew pours a bottle on its own version *and newer ones*, so relabelling to the oldest supported system makes one bottle serve everyone. That is only honest when the binaries really run there: build with that deployment target.
- **Intel Macs or Linux.** Each needs its own bottle built on a matching runner (a job matrix, then `brew bottle --merge` over all the JSON files). Start with one platform unless asked.
- **Pre-releases** stay out of the tap: a tap has one version per formula and `brew upgrade` would move everyone to the release candidate.
- **A formula that compiles from source** (no prebuilt binaries): keep the same structure, but do not set `BOTTLE_TAG`; a compiled bottle fits the system it was built on.

## Pitfalls this setup already handles

Keep these when adapting the assets; each cost a failed release to learn.

| Pitfall | What goes wrong | How the assets avoid it |
|---|---|---|
| Formula pushed before the bottle is uploaded | For a few minutes `brew install` gets a 404 | The bottle is attached to the release first, the formula pushed last |
| Testing the bottle needs it at its final URL, where it is not yet | The install check would download a 404 | The script puts the bottle into Homebrew's download cache under the name the formula expects, then installs: Homebrew verifies the sha256 and pours it as on a user's Mac |
| The cache file name differs between Homebrew versions | A hard-coded name stops matching | The script asks `brew --cache` and reads the bottle tag from the end of the path |
| `brew bottle` names the file `NAME--<version>…` (two dashes) but downloads `NAME-<version>…` | The uploaded file is not found | The script renames by the JSON's `filename` field |
| A bottle block from the previous release left in the formula | The new formula lists an old checksum | The script strips any bottle block before building |
| The job is skipped when the token is missing, and the run is green | Nobody notices the tap is stale | The job writes a warning and a summary; `release-verify` fails on the skipped publish step |
| The push goes to a branch that is not the tap's default | Homebrew never sees it | The job pushes `HEAD` of a fresh clone, which is on the default branch |
| Re-running the release job re-uploads the archive | The formula's sha256 no longer matches | Re-run the Homebrew job afterwards; `release-verify` reports the mismatch |
| `HOMEBREW_NO_INSTALL_FROM_API` set "to be safe" | Homebrew clones all of homebrew/core on the runner | The script does not set it |
| Homebrew auto-updates in the middle of the job | Slow, and changes tools under the script | `HOMEBREW_NO_AUTO_UPDATE=1` in the script |

## Test locally before the first release

Nothing is pushed, but it changes this machine, so say so first: the script **uninstalls any copy of the formula that is already installed** (also one from the real tap), installs the test build, and the cleanup line removes that again. If the user had the tool from Homebrew, reinstall it afterwards (`brew install owner/tap/NAME`). Do not run the test while the tool's own service is running.

```
brew tap-new NAMEtest/tap --no-git
# build the release archive the way the workflow does, into dist/
sha=$(shasum -a 256 dist/NAME-<version>.tar.gz | cut -d' ' -f1)
BOTTLE_TAG=arm64_sonoma scripts/homebrew.sh packaging/NAME.rb <version> "$sha" NAMEtest/tap \
    "file://$PWD/dist/bottles" dist/bottles "file://$PWD/dist/NAME-<version>.tar.gz"
brew uninstall NAME && brew untap NAMEtest/tap        # afterwards
```

It passes when the script ends by printing the formula's bottle block. Then make one real release (a patch version; pre-releases skip the tap) and run `release-verify`.

## Repairing an existing setup

When the formula, the bottle or the job already exists and something is wrong, find out what before changing anything:

1. Run the release check (`release-verify`; `make verify-release` in a project that has it). It compares the release, the formula in the tap and the bottle, and looks at the job.
2. Match its failures with the pitfalls table above and with the table in `release-verify`. Most are fixed by re-running the Homebrew job, not by editing: the job regenerates formula and bottle together. Never hand-edit the tap; the next release overwrites it.
3. A symptom on a user's machine that the check does not explain: "builds from source" or "demands Command Line Tools" means no bottle fits that system (missing bottle block, or a label newer than the user's macOS: see `BOTTLE_TAG`); a sha256 mismatch means the archive or bottle was re-uploaded after the formula was written.
4. If the cause is in the job or the script, compare them with `assets/homebrew-job.yml` and `assets/homebrew.sh` and change the project's copies; then the local test, then a release.

## Report

Say what was created and where, what the user must do by hand (create the tap, create and set the token), which decisions were taken (oldest macOS, architectures), and whether the local test ran. A setup that was not exercised by a real release is not finished: say that the first release is the test.
