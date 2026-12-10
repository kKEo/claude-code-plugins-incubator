# Inside the plugins

This page shows how each shipped plugin is assembled, so you can change one or model a new plugin on it.

## frontend-scaffold

| Component | File | Role |
|---|---|---|
| Skill `scaffold-frontend` | `skills/scaffold-frontend/SKILL.md` | Asks eight questions (project name, primary entity, fields, status enum, API base path, views, features, target directory), then generates the project in a fixed order |
| References | `skills/scaffold-frontend/references/*.md` | Eight files of code patterns: `project-config`, `app-bootstrap`, `ui-components`, `api-client`, `stores`, `router`, `views`, `app-components` |
| Agent `frontend-validator` | `agents/frontend-validator.md` | Model `sonnet`; checks structure, pattern conformance, TypeScript, security, accessibility and runs the build |

Generation order matters: config first, then bootstrap, all UI components, API layer, stores, router, views, app components. After generation the skill runs `npm install` and `npm run build` and fixes type errors before reporting. The skill's `allowed-tools` are `Read`, `Write`, `Edit`, `Bash`, `Agent`.

## feature-dev-documentalist

| Component | File | Role |
|---|---|---|
| Skill `document-phase` | `skills/document-phase/SKILL.md` | Resolves the feature folder, classifies the phase from changed paths, checks for an existing file, dispatches one agent |
| Agents | `agents/{spec,architect,impl,deploy,testing}-documenter.md` | Model `haiku`; each writes one file: `spec.md`, `design.md`, `implementation.md`, `deployment.md`, `testing.md` |
| Hook | `hooks/hooks.json`, `hooks/check-undocumented`, `hooks/run-hook.cmd` | `Stop` event, async; nudges when on a feature branch with changes and no feature folder |

Phase classification applies these rules in order, first match wins:

| Changed path pattern | Phase | Agent |
|---|---|---|
| `*test*`, `*spec*`, `e2e/`, `*_test.*`, `*.test.*`, `*.spec.*` | Integration Testing | `testing-documenter` |
| `helm/`, `k8s/`, `*docker*`, `Dockerfile*`, `*.env*`, `config/`, `.github/workflows/`, `Jenkinsfile`, `ci/`, `infra/` | Deployment | `deploy-documenter` |
| `src/`, `lib/`, `app/`, `pkg/`, `internal/` | Implementation | `impl-documenter` |
| `docs/` outside the feature folder, `*.drawio`, `*.puml`, `*adr*`, `*design*` | Design | `architect-documenter` |
| No code, requirements files only | Spec | `spec-documenter` |

When paths span several categories the skill asks the user rather than guessing. Agents share state through the feature folder: each agent's prompt tells it to read the phase documents already there, so `impl-documenter` reads `spec.md` and `design.md`, `deploy-documenter` reads `spec.md` and `implementation.md`, and `testing-documenter` reads `spec.md` for acceptance criteria.

The feature folder is `docs/features/YYYY-MM-DD-<branch>/`; an existing folder whose name contains the branch name is reused.

## gitbook-docs

| Component | File | Role |
|---|---|---|
| Skill `gitbook-docs-validator` | `skills/gitbook-docs-validator/SKILL.md` | Find the docs root, run the script, do the qualitative pass, write the report |
| Script | `skills/gitbook-docs-validator/scripts/validate_docs.py` | Deterministic checks; Python 3.8+, standard library only; exit 1 on any ERROR |
| Template | `skills/gitbook-docs-validator/references/template.md`, `assets/template.json` | The rules with their reasons, and the role/alias/required-page data the script reads |
| Evals | `skills/gitbook-docs-validator/evals/evals.json`, `evals/fixtures/` | Cases with assertions; two fixture trees |
| Commands | `commands/{structure,links,content,repo}.md` | Four slash commands, each running a subset of the validators |
| Skill `gitbook-docs-article` | `skills/gitbook-docs-article/SKILL.md` | Create a dated article, write it, rebuild the indexes, run the validator |
| Script | `skills/gitbook-docs-article/scripts/add_article.py` | Writes `articles/<date>-<slug>.md` and regenerates the article lists, including the Articles section of the landing page; Python 3.8+, standard library only |

The script's checks are grouped by name (`landing`, `articles`, `book-files`, `summary`, `page`, `link`, `image`, `readme`, `role`, `repo`); each finding carries a severity, a message and a `file:line`. The skill asks Claude to run the script first, then to read a sample of pages for what the script cannot measure, and to write a report in a fixed shape: verdict, structural failures, deviations, suggestions, not checked. See [Commands and flags](../config/commands.md) for the CLI.

## implementation-spec

| Component | File | Role |
|---|---|---|
| Skill `write-implementation-spec` | `skills/write-implementation-spec/SKILL.md` | Resolves the spec path, dispatches the explorer, asks at most four questions in one batch, writes the spec from its template, runs the reviewer at most twice, reports |
| Agent `spec-context-explorer` | `agents/spec-context-explorer.md` | Model `sonnet`; maps the stack, commands, closest precedent and reusable code; writes nothing |
| Agent `spec-readiness-reviewer` | `agents/spec-readiness-reviewer.md` | Model `sonnet`; audits the spec for placeholders, untestable requirements and invented paths; returns READY or NOT READY; writes nothing |

The output is one flat file per feature, `docs/specs/<YYYY-MM-DD>-<slug>.md`. A second run for the same slug updates that file and keeps its date and any IDs already referenced. Security decisions with no precedent in the repository become `HALT` items, the only point at which the implementing agent may stop and ask.

## rigorous-review

| Component | File | Role |
|---|---|---|
| Skill `rigorous-review` | `skills/rigorous-review/SKILL.md` | Gets the diff for a PR number, a branch, a path or the working tree, reviews it for bugs, security, performance and over-engineering, and reports findings. Read-only: its `allowed-tools` name `Read`, `Glob`, `Grep` and four exact `Bash` commands |

The plugin is one skill and nothing else. An optional `--focus <area>` narrows the review.

## release-kit

| Component | File | Role |
|---|---|---|
| Skill `release-setup` | `skills/release-setup/SKILL.md` | Settles where the version lives, the tag prefix and the branch, then creates the settings file, the scripts, the workflow, Makefile targets, tests and documentation, and runs checks that release nothing |
| Templates | `skills/release-setup/assets/` | `release.toml`, `release.yml`, `Makefile.release`, `releases_test.sh`, `releasing.md`; the project-specific points are marked `ADAPT` |
| References | `skills/release-setup/references/` | `ecosystems.md` (where the version lives per language, and the variant where the tag is the version), `macos-signing.md` |
| Skill `release-cut` | `skills/release-cut/SKILL.md` | Fixed order: look at the state, propose the version, dry run, confirm, start and follow, handle a failed run, verify, report |
| Scripts | `skills/release-cut/scripts/version.sh`, `releases.sh` | Get, set and validate the version; `list`, `last`, `next`, `check`, `start`, `verify` |
| Skill `release-verify` | `skills/release-verify/SKILL.md` | Runs the script, maps each failing check to its likely cause, reports by root cause |
| Script | `skills/release-verify/scripts/verify_release.py` | The read-only check of a published release; Python 3.9+, standard library and `gh` |
| Skill `homebrew-tap` | `skills/homebrew-tap/SKILL.md` | Sets up or repairs Homebrew distribution through the project's own tap |
| Assets | `skills/homebrew-tap/assets/` | `formula.rb`, `homebrew.sh`, `homebrew-job.yml` |
| Skill `release-audit` | `skills/release-audit/SKILL.md` | Maps the process, reads the history of release runs, goes through the checklist, reports findings by severity; changes nothing |
| Checklist | `skills/release-audit/references/checklist.md` | The checks in seven groups, each with why it matters, what a sound setup does and a severity |

Five skills that share one design and one settings file, `.release.toml`. The skills use each other's files by relative path: `release-setup` copies the scripts of `release-cut` and `release-verify` into the project, and `release-audit` names those files as the reference implementation. Each description says what the skill is not for and names the sibling to use, which keeps the five triggers apart. None of the skills has `allowed-tools`, so each `gh`, `git` and `make` command asks for permission. The plugin has no agents, hooks or commands. See [Commands and flags](../config/commands.md#the-release-kit-scripts) for the scripts.

## session-cost-installer

| Component | File | Role |
|---|---|---|
| Skill `install-session-cost` | `skills/install-session-cost/SKILL.md` | Adds or refreshes the marketplace `km-plugin-registry`, installs or updates `session-cost@km-plugin-registry` into the scope given as argument, verifies it and reports. It has no `allowed-tools`, so each `claude plugin` command asks for permission |

The plugin is one skill and nothing else. It stops when `km-plugin-registry` points at another source or when `session-cost@km-plugins` is enabled. It names the incubator on purpose and is not promoted: `scripts/promote` would rewrite those names.

## memors-hooks

| Component | File | Role |
|---|---|---|
| MCP server | `.mcp.json`, `hooks/serve` | Starts the `memors` server (`memors-mcp serve`) for the knowledge base the project's `.memors-kb` marker names, which provides the knowledge-base tools. Only when the `mcp_server` option is on (off by default; `.mcp.json` passes it as `MEMORS_HOOKS_MCP_SERVER`); otherwise `serve` answers MCP with an empty tool list |
| Settings | `.claude-plugin/plugin.json` (`userConfig`) | `mcp_server`, `orient`, `guard_cli`, `check_known_source`, `nudge_remember`, `recall`, `index_bytes`; the hooks read them as `CLAUDE_PLUGIN_OPTION_<KEY>` through `option_on` in `hooks/common.sh` |
| Hooks | `hooks/hooks.json` | `SessionStart`, `UserPromptSubmit`, `PreToolUse` (Bash), `PostToolUse` (WebFetch, WebSearch, memors tools), `Stop` |
| Hook scripts | `hooks/orient`, `recall`, `guard-cli`, `check-known-source`, `track`, `nudge-remember` | One script per job; `guard-cli` is the only one that can block |
| Shared code | `hooks/common.sh`, `hooks/lib.sh`, `hooks/run-hook.cmd` | Locating `memors-mcp` and the project's knowledge base (marker, `MEMORS_KB`, `default`), with the marker looked for above `CLAUDE_PROJECT_DIR` first, in the hooks and in `serve` alike; in the hooks, while the `mcp_server` option is off, the memors server registered for the project comes after the marker (`server_kb`: the registrations in `~/.claude.json` and `.mcp.json`, matched by URL to the records of running servers in `$MEMORS_HOME/run`); the per-session log, one line per entry; the hook output, built with `jq`; the Windows/Unix wrapper |
| Skill `memors-mcp` | `skills/memors-mcp/SKILL.md` | The upstream usage guide, plus a section on what the hooks already do |
| Skill `memors-learn-repo` | `skills/memors-learn-repo/SKILL.md` | Reads the effort level and the user's instructions, checks the memors tools and the knowledge base, dispatches `repo-learner` and relays its report |
| Agent `repo-learner` | `agents/repo-learner.md` | Analyses the repository and writes documents, notes and facts to the knowledge base through the memors tools; may not edit files |

Each hook exits at once when its option is off. Every hook fails open: if `memors-mcp` or `jq` is missing, or the knowledge base is absent or on an old schema, it exits 0. No hook writes to the knowledge base; the `repo-learner` agent does, through the memors tools, at trust `agent`. `track` logs web fetches, empty memors searches, write-backs (`remember`, `ingest`) and questions asked (`inquire`), and skips a tool call whose input carries an `agent_id`, which is one a subagent made. `guard-cli` denies the `memors-mcp` subcommands that write (`ingest`, `remember`, `forget`, `inquire`, `submit`, trust and expert changes, maintenance) and `sqlite3` in a command that names the knowledge-base folder, by matching the command's text.

## plan-progress

| Component | File | Role |
|---|---|---|
| Module | `hooks/hooks.json`, `hooks/register.tsx` | A mod: registers `/plan-progress` and the `mark_step` tool, collects the plan, tasks and todos, draws the pane and the status line |
| Plan model | `hooks/progress.ts` | Parses phases and steps from the plan markdown and works out each step's state |
| State contract | `types/index.d.ts` | `plan`, `tasks`, `todos`, `view`, `marks` |
| Tests | `hooks/*.test.ts(x)` | Run with `claude plugin test plugins/plan-progress` |

## session-cost

| Component | File | Role |
|---|---|---|
| Module | `hooks/hooks.json`, `hooks/register.tsx` | A mod: records each request on `turn.step` and `session.compact`, reads the `/cost` ledger, saves history, registers `/session-cost`, draws the pane, chip and status line |
| Ledger | `hooks/ledger.ts` | Totals, the 1000-row cap, and splitting a `/cost` increase across overlapping requests |
| Days | `hooks/days.ts` | Local calendar-day buckets, backfill for older state, history windows |
| Version | `hooks/version.ts` | Reads the `version` out of a `plugin.json` text, for the pane's header |
| Cache TTL | `hooks/ttl.ts` | Finds a request in the session's transcript file and reads how much of its cache write was a 1-hour write. Used only with the `cacheTtlSplit` option |
| Stats | `hooks/stats.ts` | The usage profile behind the Stats tab: cost breakdown, idle gaps, request durations. Used only with the `stats` option |
| Compact | `hooks/compact.ts` | The predictions behind the Compact tab (compacting with each model, switching now and after), the candidate models and the summarizer's prompt. Used only with the `compact` option |
| Prices | `hooks/pricing.ts`, `hooks/format.ts` | The list-price table and the estimate; number, dollar and time formatting |
| State contract | `types/index.d.ts` | `requests`, `totals`, `ledger`, `view`, `days`, `stats`, `compact` |
| Tests | `hooks/*.test.ts(x)` | Run with `claude plugin test plugins/session-cost` |
| Icon | `.claude-plugin/icon.png` | The 1024×1024 plugin directory listing icon, also drawn on the landing page |

The pane shows two costs per request: its share of the `/cost` total, which always adds up to `/cost`, and an estimate from the price table. Cross-session history lives in the plugin's store under `session:<id>` keys, pruned after `historyDays`. The pane's header shows the installed version, read from the plugin's own `.claude-plugin/plugin.json` through `$.fs.read`. The mod makes no network request of its own: the update check and its Version view were removed in 0.4.4.

With the `compact` option, a compaction started from the tab or the command runs the built-in `/compact` through `$.command.run`, because a mod's own `$.session.compact()` passes its own hooks by. The mod's `session.compact` hook then either lets the engine compact (the session's model) or answers with a summary it asked another model for through `$.model.complete`. A compaction the mod did not start passes through and is only recorded.

## prompt-coach

| Component | File | Role |
|---|---|---|
| Module | `hooks/hooks.json`, `hooks/register.tsx` | A mod: collects each typed prompt on `prompt.submit`, has a model correct its language with `$.model.complete`, registers `/prompt-coach`, draws the pane with its Prompts and Practice tabs, shows a toast on a correction |
| Corpus | `hooks/corpus.ts` | Which prompts are worth keeping, the 1000-character and 400-entry caps, the coach's system prompt, and the weighting that picks the next practice prompt |
| State contract | `types/index.d.ts` | `entries`, `view`, `round` |
| Tests | `hooks/*.test.ts(x)` | Run with `claude plugin test plugins/prompt-coach` |

Entries are kept across sessions in the plugin's store, one key per entry. The check runs after the prompt has gone on, so it never delays a turn; a prompt is tried three times at most. The model that checks is the `model` option, `haiku` by default, and its cost is billed to the session.

## instances-monitor

| Component | File | Role |
|---|---|---|
| Module | `hooks/hooks.json`, `hooks/register.tsx` | A mod: every three seconds reads `~/.claude/sessions/*.json` with `$.fs` and asks `ps` for CPU and memory with `$.process.run`, registers `/instances`, draws the pane |
| State contract | `types/index.d.ts` | `instances` |

The mod hooks only `session.start`, `command.run` and `ui.render`; the work is driven by a `$.clock.every` timer. It is the shortest shipped mod, 123 lines, and a good first one to read after [Example mods](../mods/examples.md). It has no tests and no options.

## The workspace directory

`plugins/gitbook-docs-validator-workspace/` has no `plugin.json` and is not listed in the marketplace. It holds eval iterations (`iteration-1/`, `iteration-2/`) and fixture trees used while tuning the validator. Claude Code ignores it; so should new plugins.
