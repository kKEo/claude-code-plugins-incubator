# release-kit

Five skills for a project that releases through GitHub Actions. One sets the release process up, one runs a release, one checks what was published, one adds Homebrew distribution, and one reviews a process you already have. They share one design and one settings file, `.release.toml`, so what the first skill builds is what the others drive, check and measure against. The design is short: one command starts a release, the workflow builds and tests first and only then commits the version, tags and publishes, and the published result is checked after every release, because a green run can have skipped a step.

![Workflow of release-kit: you ask, release-setup sets the process up once, release-cut runs a release and release-verify checks what was published](../images/workflow-release-kit.svg)

## What to type

Ask in plain words; each skill starts on its own:

```
set up automated releases for this project
release a new patch version
did 0.4.1 make it to brew?
I want people to brew install this
review our release process
```

Each skill can also be called by name, for example `/release-kit:release-cut`.

## How it works

![How release-kit works: release-setup and homebrew-tap write the settings file, the scripts and the workflow into your project, release-audit reads them, release-cut starts the workflow run on GitHub and release-verify reads what was published](../images/how-release-kit.svg)

The numbers match the picture.

1. **release-setup** sets up the process in a project: a `make release` command, a workflow that builds and tests before it commits the version, tags and publishes, the settings file, tests and the documentation. It also covers signing and notarising macOS binaries. It copies three scripts into the project, so the project can release without Claude.
2. **homebrew-tap** adds Homebrew distribution through your own tap: a formula kept in the project, a bottle built and tested in the release workflow, and the formula pushed to the tap. It also repairs such a setup.
3. **release-audit** reviews an existing release process against a checklist and reports the weak spots, each with a fix. It changes nothing.
4. **release-cut** runs a release. It checks that releasing is safe (everything pushed, CI green, version free), proposes the version from what changed, asks you to confirm, starts the workflow, follows the run, and explains a failure.
5. **release-verify** checks a published release: the files and their checksums, the version in the code at the tag, the workflow run including steps that were silently skipped, and the Homebrew tap. It only reads.

## What you decide

A release is public and hard to take back, so the skills leave these to you:

- **The version.** release-cut names a version and the reason, and starts nothing until you confirm. A request with an exact version, such as "release 0.3.0 now", counts as the confirmation.
- **Pushing.** Commits that are not on GitHub yet are yours to push.
- **Secrets and tokens.** A skill names the secret and what it must be able to do; you create and set it. No skill asks for a secret's value.
- **Repositories and branch protection.** Creating the tap repository and changing branch rules stay with you.
- **Re-running a job on GitHub.** The skill proposes it; you say yes.

## What it reads and writes

release-setup and homebrew-tap write files into your project: `.release.toml`, the release workflow, the scripts, Makefile targets and a section of the developer documentation. release-cut starts a workflow run on GitHub, and that run commits the version, tags and publishes; nothing is built on your machine. release-verify and release-audit only read. All of them work through `gh`, the GitHub CLI, with the account you are signed in to. [Trust and privacy](../trust.md) has the full account.

## What it needs

- `gh`, signed in; `git`; `bash` 3.2 or newer; `python3` 3.9 or newer.
- For homebrew-tap: a macOS runner, a public tap repository, and a token for it stored as the secret `HOMEBREW_TAP_TOKEN`.

It works with GitHub only, and with versions of the form `x.y.z` plus an optional pre-release part such as `0.3.0-rc.1`. The check of a published release knows one distribution channel, Homebrew.

## Install

```
/plugin install release-kit@km-plugin-registry
```

The marketplace has to be added first; see the [Quick start](../quick-start.md).
