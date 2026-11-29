---
name: release-audit
description: Review how a project's release process is built and report its weak spots - whether a failed run burns a version, releases an unintended commit, skips publishing while staying green, hides failures, leaks or over-scopes tokens, or cannot be recovered - with a concrete fix for each. Use this whenever the user asks to review, audit, evaluate, assess or improve a release process, release workflow, release pipeline or release script, asks "is our release process safe", "what can go wrong when we release", "why do our releases keep failing", wants a release setup compared with good practice, or before copying a release process to other projects. Reads the workflow, scripts, Makefile, docs and the history of release runs. Not for checking one published release (release-verify) and not for building the process from nothing (release-setup).
---

# Audit a release process

You are reviewing machinery that runs rarely, under attention, and whose failures are public. The useful findings are about *what state a failure leaves behind* and *what can go wrong without anyone noticing*; style remarks about the YAML are not.

## 1. Map the process

Find and read every piece, start to finish, before judging any of it:

- the entry point: Makefile targets, a release script, or "click Run workflow";
- the release workflow(s) in `.github/workflows/`, including jobs for other channels;
- every script the workflow calls;
- where the version lives and everything that reads or writes it (`grep` for the current version string);
- the developer documentation on releasing;
- distribution channels: Homebrew tap, registries, download pages.

Write the chain down as a numbered sequence of what happens, in order, with file and line for each step. Most findings come from this list: look at each step and ask what the world looks like if it is the one that fails.

## 2. Read the history

The record of past releases shows which weaknesses are real here:

```
gh run list --workflow <release workflow> --limit 30 --json conclusion,event,createdAt,displayTitle
git log --oneline -- .github/workflows/<release workflow> <release scripts>
git ls-remote --tags --refs origin # compare with: gh release list
```

Failed runs, commits titled "fix release", and tags that have no release each point at a step worth a closer look. For a failed run, `gh run view <id> --log-failed` gives the reason.

## 3. Go through the checklist

`references/checklist.md` holds the checks in seven groups: ordering and atomicity, gates, version handling, silent failure, secrets and permissions, recovery and documentation, distribution channels. Read it once in full, then go through it against the map from step 1. For each item decide: sound, weak, or not applicable. Confirm a weakness in the code before reporting it, and quote the line.

Things a checklist does not catch, so think about them directly:

- **Trace one failure per step.** For each step of the chain: if it fails, what exists afterwards (commit, tag, release, uploaded files, channel state), and is the next attempt possible without manual repair?
- **Trace a re-run.** If someone clicks "Re-run failed jobs", does it finish the release or trip over its own leftovers?
- **Look for what is assumed and never checked**: that the tag matches the code, that the secret exists, that the upload is the file that was tested.

Judge the process for the project it serves. A solo project releasing a command-line tool does not need a staged rollout; do not report the absence of things that would only be ceremony here.

## 4. Report

Use this shape, so audits of different projects compare:

```
# Release process audit: <project>

**Verdict:** <one sentence: sound / works but fragile / unsafe, and the main reason>

## How a release happens today
<the numbered chain from step 1, 5-10 lines>

## What works well
<3-6 bullets; real strengths, each tied to a file>

## Findings
| # | Severity | Finding | Where | Fix |
<ordered by severity; one line each; "Where" is file:line>

## Details
<for each high or medium finding: what happens, the failure it leads to (with the past run or commit that shows it, if any), and the fix as a concrete change>

## Suggested order of work
<phases: what to fix first and why>
```

Severity follows the checklist: **high** can publish something wrong or leave a mess needing manual repair, **medium** wastes a release or hides a failure, **low** is hygiene. Keep low findings to the table.

Do not change anything during an audit. If the user then wants the fixes, this plugin holds the reference implementation: the workflow in `../release-setup/assets/release.yml`, `version.sh` and `releases.sh` in `../release-cut/scripts/`, and `verify_release.py` in `../release-verify/scripts/`. They cover most of the fixes; apply them as a migration that keeps existing tag and artefact names.
