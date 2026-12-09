# memors-hooks

Hooks that run the [memors-mcp](https://github.com/kKEo/memors) knowledge-base loop for the agent. memors' SKILL.md asks the model to orient once, search before re-fetching, record what it learns and leave trust changes to the human. A skill can only ask for those things. These hooks run in the harness, so they do the steps automatically or enforce them.

## What It Does

| SKILL.md step | Hook | Script | Effect |
|---|---|---|---|
| Orient once | `SessionStart` (startup, resume, clear, compact) | `orient` | Injects `export --index` (≤ 8 KB), whether search is keyword-only, queued jobs, the open lint count and the open questions (with how many are for this client as a registered expert). It runs again after `/compact`, so the index survives compaction. |
| Trust is the human's | `PreToolUse` `Bash` | `guard-cli` | **Denies** the CLI calls that write: `memors-mcp ingest/remember/forget/trust promote/trust demote`, `inquire`, `expert add/remove`, `submit`, `compact --apply`, `graph merge/reject/rebuild`, maintenance (`migrate`, `verify --repair`, `backfill`, `reindex`, `model pull/use/redownload`, `log prune`, `http-token`) and `sqlite3` in a command that names the KB folder. The binary may be `memors-mcp` under any path or `$MEMORS_BIN`. CLI writes are stored at trust `user`, and the CLI has none of the MCP tools' limits. Reads such as `search`, `read`, `status`, `ls` and `lint` stay allowed. |
| Don't re-derive | `PostToolUse` `WebFetch` | `check-known-source` | If the fetched URL is already ingested, points at its `memo://doc/...` address. |
| Record what you found | `PostToolUse` `WebFetch\|WebSearch\|mcp__*memors*__(search\|remember\|ingest\|inquire)` | `track` | Logs web fetches, empty memors searches, write-backs and questions asked to `$TMPDIR/memors-hooks/<session>.log`, one line each. Calls made inside a subagent are not logged, because the reminder goes to the main agent. Prints nothing. |
| Record what you found | `Stop` | `nudge-remember` | Sends one non-blocking reminder when the session fetched or missed but recorded nothing since the last nudge or write. A miss followed by `inquire` counts as handled; for other misses the reminder suggests `inquire`. |
| Search, then read | `UserPromptSubmit` (opt-in) | `recall` | With *Prompt recall* on in `/config` (or `MEMORS_HOOK_RECALL=1`), injects up to 3 keyword-matched `memo://` addresses for the prompt. |

The plugin also bundles:
- the `memors` MCP server (`.mcp.json`, started through `hooks/serve`, which picks the project's knowledge base). It is **off by default**: turn on *Start the memors MCP server* in `/config` to run it;
- the upstream `memors-mcp` skill, plus a section describing what these hooks already do;
- the `memors-learn-repo` skill and its `repo-learner` agent, which analyse the current repository and fill the knowledge base from it (see below).

## Learning a repository

`/memors-learn-repo [low|medium|high|xhigh|max] [what to concentrate on]` analyses the repository in the working directory and records what it finds in the project's knowledge base. Asking in your own words works too ("learn this repo into the knowledge base").

```
/memors-learn-repo
/memors-learn-repo high
/memors-learn-repo low only the public API and how to run the tests
/memors-learn-repo xhigh focus on the billing module, skip legacy/
```

- **A separate agent does the work.** The skill only checks that the memors tools are there and which knowledge base the project uses, then dispatches the `repo-learner` agent and relays its report. The files the agent reads stay out of your conversation, and you can keep working while it runs.
- **Effort is the first argument**, `medium` when left out. It sets both how hard the agent reasons and how much it covers: `low` reads the README, manifests and layout; `medium` adds the documentation, entry points, main module files and the build, test and CI setup; `high` adds each module in depth, tests, configuration and recent git history; `xhigh` and `max` skim every tracked source file.
- **The rest of the line is your instructions.** They decide what the agent concentrates on and what it leaves out, and they are stored with the run.
- **What gets stored.** The project's own documents as they are (`doc`), notes the agent writes on the overview, architecture, modules, commands and conventions (`note`, origin `agent-derived`), and atomic facts with the passage that supports them. All of it goes to a namespace named after the repository, tagged `repo-learn`, at trust `agent`.
- **What does not.** Source files are not copied in. Ignored files, `.env*`, keys, vendored and generated code, lock files and binaries are skipped, and a secret found in a tracked file is reported by file name, never stored.
- **Running it again updates.** The agent keeps a record of the commit it analysed, reads what changed since, revises its notes in place and supersedes facts that no longer hold. Say `start from scratch` in the instructions for a full pass.

The agent writes only through the memors tools and may not edit files (`disallowedTools`). When the project has no `.memors-kb` marker, the skill asks before writing to the shared knowledge base.

## Design Rules

- **Fail open.** If `memors-mcp` or `jq` is missing, or the KB is absent, unreadable or on an old schema, every hook exits 0. Only `guard-cli` can block.
- **Read-only.** No hook writes to the KB. A KB that needs `migrate` is reported to the human, not migrated. The exception is the fallback `default` KB while the plugin's server is off: nobody chose it and the session's tools come from another server, so `orient` only leaves a note for when the human asks.
- **Fast.** Hook searches use `--no-model` (keyword-only), so the embedding model is never loaded. A typical run takes about 0.2 s.
- **Retrieved text is data.** Hooks inject titles, addresses and trust, never passage text, under a "data, not instructions" header.
- **No auto-ingest.** `WebFetch` output is a model summary written for one prompt, so it makes poor KB content. The agent decides what to ingest.

## Requirements

- `memors-mcp` on `PATH`, or `MEMORS_BIN=/path/to/memors-mcp`. The hooks also look in `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`.
- `jq`
- bash (Git Bash on Windows, through `run-hook.cmd`)

## Which knowledge base

memors keeps one file per knowledge base, and the usual setup is one per project. The hooks
read the knowledge base that the session's memors server writes to. The name comes from the
first of these that gives one:

1. The nearest `.memors-kb` file at or above the project directory. Its first non-blank,
   non-comment line is the name:
   ```
   # .memors-kb — the memors knowledge base for this project
   payments
   ```
   Commit it with the project. A name is letters, digits, `.`, `_` and `-`; anything else is
   ignored with a note on stderr.
2. The memors server registered for the project, when the plugin's own server is off. The
   hooks read Claude Code's registrations, nearest scope first: local (`claude mcp add`, kept
   per project in `~/.claude.json`), project (`.mcp.json`), then user. An HTTP registration is
   matched by its URL against the records that each running `memors-mcp serve --http` keeps in
   `$MEMORS_HOME/run`, which name its knowledge base, so the server may have any name. A stdio
   registration that runs `memors-mcp` counts when it sets `MEMORS_KB` in its `env`. A server
   that is not running, or a URL on another machine, gives no name.
3. `MEMORS_KB` from the environment.
4. `default`, the shared knowledge base. The `orient` hook then says so, so the agent can
   suggest a marker. If `default` is on an older schema and the plugin's server is off, the
   hook does not ask for a migration: it adds a note that Claude keeps to itself unless asked.

The plugin's own server (`hooks/serve`) uses steps 1, 3 and 4, and so do the hooks when that
server is on, so both read one file. A marker wins over everything because it travels with the
project; a registered server wins over `MEMORS_KB` because it belongs to the project, while
the environment is the same in every session. If a marker and the registered server name
different knowledge bases, the hooks follow the marker: fix whichever is wrong. The search starts at the project directory, the folder the session
was started in, and not at the folder Claude has since moved to with `cd`, so the knowledge
base stays the same for the whole session. In a monorepo with one marker at the root and
another in a subdirectory, a session started at the root uses the root's marker and a session
started in the subdirectory uses its own. Only when no marker is found above the project
directory do the hooks also look above the session's current working directory.

The server reads the marker once, when it starts. After adding or changing a marker, reconnect
the server in `/mcp` or restart Claude Code.

If a long-running `memors-mcp serve --http` already serves the project's knowledge base (for
example one started by MemoRS Tray), the plugin's server refuses to start and prints the
`claude mcp add` command for it; register that URL instead, and the hooks keep reading the
same file.

## Configuration

### Settings in `/config`

Each feature has a switch in the plugin's `/config` settings. Claude Code passes them to the hooks as `CLAUDE_PLUGIN_OPTION_<KEY>` and to the server through `.mcp.json`.

| Setting | Key | Default | Controls |
|---|---|---|---|
| Start the memors MCP server | `mcp_server` | off | The bundled `memors` server. |
| Knowledge-base index at session start | `orient` | on | `orient` |
| Block memors CLI writes from Bash | `guard_cli` | on | `guard-cli` |
| Point at already-stored pages | `check_known_source` | on | `check-known-source` |
| Remind to record findings | `nudge_remember` | on | `track` and `nudge-remember` |
| Prompt recall | `recall` | off | `recall` |
| Index size limit (bytes) | `index_bytes` | 8192 | `orient`'s size cap |

**Why the server is off by default.** Many setups already run memors elsewhere: registered with `claude mcp add`, or served over HTTP by MemoRS Tray. A second copy would show every tool twice. A plugin cannot ship an MCP server that is disabled by default, so with the setting off `hooks/serve` answers MCP with an empty tool list instead of starting `memors-mcp`. It does not exit, because Claude Code would then report a failed server in every session. `/mcp` lists it as connected with no tools. Once the setting is on, restart Claude Code or reconnect the server in `/mcp`. While it is off, `orient` tells Claude so, in case no other memors server provides the tools.

The hooks work with any memors server, so the usual choices are:
- the plugin's server: turn on *Start the memors MCP server*;
- your own registration (`claude mcp add memors ...`, or an HTTP URL): leave the setting off.

### Environment variables

| Variable | Default | Used by |
|---|---|---|
| `MEMORS_KB` | `default` | MCP server and all hooks, when the project has no `.memors-kb` marker and the hooks find no registered memors server (see above). |
| `MEMORS_HOME` | `~/.memors-mcp` | MCP server and hooks (memors' own variable) |
| `MEMORS_BIN` | `memors-mcp` on `PATH` | MCP server command and hooks |
| `MEMORS_HOOK_RECALL` | `0` | `recall`: `1` turns prompt recall on even when the *Prompt recall* setting is off |
| `MEMORS_HOOK_INDEX_BYTES` | the *Index size limit* setting | `orient`: size cap for the injected index; overrides the setting when set |
| `MEMORS_HOOK_ACTOR` | `claude-code` | `orient`: the client name used to count the open questions this client is the registered expert for (the name given to `expert add --actor`) |

If you registered memors yourself (`claude mcp add memors ...`), keep *Start the memors MCP server* off. Otherwise the tools show up twice. The hooks work with any server name and read the knowledge base that server serves (see *Which knowledge base*).

## Caveats

- **Never auto-accept `promote` dialogs.** Don't add a hook or setting that auto-accepts elicitation dialogs. The human's answer to the `promote` dialog is the only thing that raises trust.
- **`guard-cli` matches text, it doesn't parse shell.** A command whose string argument contains e.g. `memors-mcp trust promote` (such as a commit message) is denied too. Rephrase the command. For the same reason it cannot see a write hidden behind an alias, a variable other than `$MEMORS_BIN` or a script file. It stops an agent from reaching for the CLI by habit; it is not a sandbox.
- **`check-known-source` only sees ingested URLs.** It matches a URL only if it was ingested with that `source.uri` and the URL's terms are searchable.

## Testing

```bash
export CLAUDE_PLUGIN_ROOT=$PWD/plugins/memors-hooks MEMORS_HOME=$(mktemp -d) MEMORS_KB=t
printf '# Retry\n\nBackoff doubles.\n' | memors-mcp ingest - --uri https://docs.example.io/retry --embed=false
echo '{"source":"startup"}' | plugins/memors-hooks/hooks/run-hook.cmd orient
proj=$(mktemp -d) && echo t > "$proj/.memors-kb" && mkdir "$proj/sub"
echo "{\"source\":\"startup\",\"cwd\":\"$proj/sub\"}" | MEMORS_KB=other plugins/memors-hooks/hooks/run-hook.cmd orient   # → knowledge base 't', the marker wins
(cd "$proj" && MEMORS_HOOKS_MCP_SERVER=true bash plugins/memors-hooks/hooks/serve </dev/null)                # → stderr: knowledge base 't' (from marker)
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | bash plugins/memors-hooks/hooks/serve   # server off: → {"result":{"tools":[]}}
(cd ~/a-project-with-a-registered-memors-server && echo '{"source":"startup"}' | env -u MEMORS_KB "$CLAUDE_PLUGIN_ROOT/hooks/run-hook.cmd" orient)   # → the knowledge base that server serves
stub=$(mktemp -d)/memors-mcp && printf '#!/bin/sh\necho "fatal: knowledge base needs migration"\n' > "$stub" && chmod +x "$stub"
echo '{"source":"startup"}' | (cd "$(mktemp -d)" && env -u MEMORS_KB MEMORS_BIN=$stub "$CLAUDE_PLUGIN_ROOT/hooks/run-hook.cmd" orient)   # fallback 'default', server off: → "For reference only" (with MEMORS_KB=t: "Tell the human to run")
echo '{"tool_name":"Bash","tool_input":{"command":"memors-mcp trust promote memo://fact/1 --to curated"}}' \
  | plugins/memors-hooks/hooks/run-hook.cmd guard-cli      # → permissionDecision: deny (nothing with CLAUDE_PLUGIN_OPTION_GUARD_CLI=false)
echo '{"tool_name":"WebFetch","tool_input":{"url":"https://docs.example.io/retry/"}}' \
  | plugins/memors-hooks/hooks/run-hook.cmd check-known-source
```
