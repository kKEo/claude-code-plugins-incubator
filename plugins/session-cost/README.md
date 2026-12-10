# session-cost

A Claude Code mod that records every model request the session sends and shows its tokens and cost in a pane beside the chat. It collects data the whole time, whether the pane is open or closed.

## What it shows

- **Header**: the session's cost as `/cost` reports it, the price-table estimate, the request count, token totals (input, output, cache read, cache write, with `(1h …)` after the write total when the `cacheTtlSplit` setting is on), the cache hit rate, requests by kind (main, subagent, compaction) and the installed version (`v<version>`, dim, from this copy's `plugin.json`). The header is the same on every view.
- **Requests view** (`r`): one entry per request, newest first; the newest 300 are drawn and the totals count all. It shows the time, model, the effort the request asked for (dim, after the model, e.g. `opus-5-5 high`; absent for models without effort and for compactions), `main` / `sub:<agent>` / `compact`, duration written flush right on a 7-cell bar with a background track, filled in proportion to the slowest request drawn (the slowest one is highlighted), stop reason (a request that called tools shows them instead of `tool_use`, e.g. `→ Read ×3, Bash`; MCP tools by their short name), the four token counts (`cr` in green and `cw` in red, each in five steps from light to vivid by its share of the request's prompt tokens; a zero count is dim; with `cacheTtlSplit` on, a dim `1h`, `5m` or `1h 8k+5m 4k` after `cw` says which cache lifetime the write used), and two costs: the request's share of the `/cost` ledger and the estimate (`$0.020 / est $0.029`).
- **Models view** (`m`): requests, tokens, cache hit rate and both costs per model.
- **History view** (`h`): this session, today, the last 7 days and the last `historyDays` days; then **By day**, one row per day with spend in the last `historyDays` days, newest first (this session's cost and requests beside the cost of all sessions and how many had spend that day; a session open across several days says how many it spans); then the 10 most recent sessions. The windows are calendar days and count only the part of each session spent in them. (The separate Days view of earlier versions is now this section.)
- **A resumed session goes on counting.** When a session is resumed in a new process, the mod starts from the summary it saved for that session: the header, the totals by kind and by model and the day split keep the earlier requests and spend, and new requests number on from them (the earlier rows themselves are not listed again). If `/cost` started over after the resume, the header shows the carried spend plus what `/cost` reads now. The summary is saved at the end of every turn, a subagent's included.
- **Stats view** (`s`, only with the `stats` setting on): a usage profile of this session, gathered from the moment the setting is on:
  - **Cost breakdown**: the estimate split into input, output, cache read, 5-minute writes, 1-hour writes and writes of unknown TTL, each with its share.
  - **Cache TTL**: 1-hour, 5-minute and unknown write tokens, the cache hit rate overall and per kind, and the 1-hour premium (1-hour writes × the difference between the 1-hour and 5-minute write prices).
  - **Idle gaps** on the main thread, start to start: under 5 minutes, 5–60 minutes, over 60 minutes; gaps a 1-hour write kept warm (with `saved ~`, the request's cache read priced as a 5-minute re-write minus the read), gaps after a 5-minute write, and misses seen (a gap past the TTL followed by a request that read under 10% of its prompt from the cache); `1h net` is saved minus premium. These are estimates: they assume the previous request's write is what the next one reads.
  - **Requests**: count by kind, average tokens per request, duration p50 / p90 / max (over the newest 2000), the top models by estimate and the top tools.
  Without `cacheTtlSplit`, every write counts as unknown and the TTL figures stay empty.
- **Compact view** (`c`, only with the `compact` setting on): what compacting and switching models would cost, and a button that compacts with the model you pick. All figures are estimates from the price table.
  - **Context**: the conversation's size and the model's window, the base a compaction cannot shrink (the smallest prompt a main-thread request had: system prompt, tools, memory), the size expected afterwards (base plus summary), and whether the prompt cache is warm, with its lifetime and the minutes left.
  - **Compact with**: one button per model (`1`–`9`), the session's own first, then the `compactModels` setting's. Beside each is what writing the summary with it costs: the session's model reads the conversation from its cache while the cache is warm and writes it again when cold; any other model reads it uncached.
  - **Switch to**: per model, the prompt of the first request after switching `now` and `after` a compaction, the `net` saving of compacting first with the picked model (the difference minus that compaction's cost; red when compacting costs more than it saves), and what each later request pays to read the cached prompt, before → after.
  - **Compact with `<model>`** (`x`) compacts. With the session's model it runs `/compact` as you would. With another model the mod asks that model for the summary and puts it in the conversation's place; the built-in compaction does not run, so nothing it re-attaches afterwards (recently read files, for one) comes back. If the model does not answer, the conversation stays as it is and the tab says what to do. The mod never switches the session's model: use `/model` when you are ready.
- In the Requests view, a dim `── Sat 07 Nov ──` row marks where the day changes.
- A status-line entry under the prompt: `$0.544 · 3 req · 130k tok`.
- A one-line chip above the prompt (`$0.544 · 3 req · 130k tok  usage`). Its button toggles the pane and carries the keyboard shortcut. While you collapse the band, the mod skips the cost text and keeps only the button, so the shortcut still works.

### How cost is counted

Claude Code reports dollars only as the running session total (the `/cost` ledger). When a request's response ends and no other request is still running, the mod reads that total. The increase since the last reading becomes that request's cost, so the ledger column always adds up to `/cost`. When requests overlap, as parallel subagents do, the increase is split between them by estimated cost and marked `~`. Spend from before the mod loaded, or spend the engine makes outside model requests (title generation, classifiers), shows in the header as `unattributed`.

The **estimate** prices the token counts with a built-in table of Anthropic first-party list prices (`hooks/pricing.ts`). It cannot see fast mode, partner pricing (Bedrock, Vertex), or prices that changed after the table was written. A Haiku 5.5 request whose prompt is over 100K tokens is priced at that model's higher rate ($0.50 / $2.50 per million instead of $0.10 / $0.50). An unknown model shows `?`. Cache writes are priced at the 5-minute rate (1.25× input) unless `cacheTtlSplit` is on and the request's split was found; then 1-hour writes are priced at 2× input.

The Compact view's predictions rest on three more assumptions: every model counts the conversation as the same number of tokens (older models count the same text differently), a summary is as long as this session's earlier ones (5,000 tokens before the first), and the cache state is what Claude Code reports at that moment.

### What it fetches and runs

- **Network**: none. The mod fetches nothing and sends nothing; it makes no network calls of any kind.
- **Reads from the conversation**: its `turn.step` hook passes every model request through unchanged and, after the response, records only metadata: the token counts, model, effort, start and end time, stop reason, the names of the tools called, and whether a subagent made it. It does not read prompts, responses, tool inputs or tool results. The metadata stays in the session's plugin state and the plugin's local store.
- **Reads from disk**: its own `.claude-plugin/plugin.json` (under the plugin's install folder), to show the installed version in the pane's header. With `cacheTtlSplit` on (off by default), also the session's transcript files under `~/.claude/projects/` (or `$CLAUDE_CONFIG_DIR/projects/`), after each request that wrote to the cache, to take the 1-hour and 5-minute cache-write counts from the usage numbers there. It keeps only those counts.
- **Runs**: nothing by default. The mod starts no processes, runs no shell commands, calls no tools or agents, and hooks no tool calls. With `compact` on (off by default), and only when you press the Compact button or type `/session-cost compact <model>`, it runs Claude Code's own `/compact` command.
- **Calls a model**: only in that same case, and only when the model you picked is not the session's. Its `session.compact` hook then sends the conversation to that model through Claude Code's own connection (`$.model.complete`), with a request for a summary, and hands the summary back in the conversation's place. It keeps the token counts of that request and nothing of the conversation or the summary. A compaction it did not start (`/compact`, the automatic one) passes through unchanged.
- **Its `command.run` hook** answers only its own `/session-cost` slash command. It reads the argument against a fixed list (`on`, `off`, `requests`, `models`, `history`, `stats`, `compact`, `days` (opens History), `reset`, `toggle`), opens, closes or switches the pane or clears the session's data, and returns a one-line reply. After `compact`, the next word is the model to compact with and the rest goes to the summarizer as instructions. Any other argument gets an "Unknown argument" reply and does nothing.

### How days are counted

A request counts on the local calendar day its response ended, so one session can spread over several days. Ledger shares follow their request's day; `/cost` growth read while no request was waiting counts on the day it was read. Spend from before the mod loaded is in no day. A session that was already running when this version loaded has its days rebuilt from its kept rows, with anything past the 1000-row cap on the earliest day. Sessions saved by an older version count whole on the day of their last request.

## Privacy

The mod keeps its data on your computer and sends none of it anywhere; see [What it fetches and runs](#what-it-fetches-and-runs) and the full [privacy policy](PRIVACY.md).

## Command

```
/session-cost                 toggle the pane
/session-cost on|off          open or close it explicitly
/session-cost requests|models|history|stats   open it on that view (stats needs the `stats` setting; `days` opens History)
/session-cost compact         open it on the Compact view (needs the `compact` setting)
/session-cost compact <model> [instructions]   compact with that model, e.g. `/session-cost compact haiku keep the plan`
/session-cost reset           clear this session's requests, totals, day split and saved history entry
```

`compact <model>` answers at once and compacts right after; a notice and the Compact view say how it went.

The pane's own close mark, or ctrl+x x while the pane holds the keyboard, also closes it.

## Keyboard toggle

Mods can't register a global shortcut, and `keybindings.json` can't run a slash command. Instead, the chip's button is tied to an engine keybinding action that has no default key (`toggleAction`, default `app:toggleReplTab`). Bind a chord to that action in `~/.claude/keybindings.json`:

```json
{
  "$schema": "https://www.schemastore.org/claude-code-keybindings.json",
  "$docs": "https://code.claude.com/docs/en/keybindings",
  "bindings": [
    { "context": "Global", "bindings": { "ctrl+x c": "app:toggleReplTab" } }
  ]
}
```

The chord works while the chip is on (`band` on), even with the band collapsed, and no dialog is up. If that action already does something in your setup, pick another in `/config` and bind that one instead.

## Settings

These appear in `/config` under the plugin and are stored in `pluginConfigs["session-cost"].options`:

| Field | Default | Meaning |
|---|---|---|
| `autoOpen` | `false` | Open the pane by itself when a session starts. |
| `statusLine` | `true` | Show the `$… · n req · … tok` summary under the prompt. |
| `band` | `true` | Show the cost chip above the prompt. The keyboard toggle needs it. |
| `toggleAction` | `app:toggleReplTab` | The engine action the chip's button borrows for the keyboard toggle. |
| `historyDays` | `30` | How many days of per-session, per-day totals to keep. |
| `stats` | `false` | Gather the session's usage profile and show the Stats tab. Off, nothing is gathered and the tab is hidden; the profile covers requests from when it was turned on, and `/session-cost reset` clears it. |
| `compact` | `false` | Show the Compact tab: cost predictions for compacting and switching models, and compaction with a model you pick. Off, the tab is hidden and the mod neither starts a compaction nor calls a model. |
| `compactModels` | `claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5` | The models the Compact tab offers beside the session's own: ids or aliases (`haiku`, `sonnet`, `opus`), separated by commas. A model the price table does not know shows `?`. |
| `cacheTtlSplit` | `false` | Tell 1-hour from 5-minute cache writes per request. Claude Code's hooks report only the write total, so this reads the split from the session's transcript. A transcript over 4 MiB cannot be read (the mod API's limit), so long sessions show the plain `cw` count again from that point. |

## Data

- The request list (the newest 1000), the running totals and the day split live in the session's plugin state, so they survive `/reload-plugins` and a change of settings. Totals keep counting past 1000 requests.
- Per-session totals, split by day, are kept across sessions in the plugin's store. Days older than `historyDays` are pruned, and a session is removed once it has none left.
- `/clear` saves the ending session's totals to history and starts the list over.
- `/session-cost reset` deletes the session's saved entry. From then on its history counts only spend since the reset, while the header, chip and status line keep showing the full `/cost` total. The header lists the pre-reset part as `unattributed`.

## Install

At the prompt of a terminal session:

```
/plugin marketplace add kKEo/claude-code-plugins-incubator
/plugin install session-cost@km-plugin-registry
```

The mod does not check for updates itself. To update:

```
/plugin marketplace update km-plugin-registry
/plugin update session-cost@km-plugin-registry
```

For development, start a session with the folder loaded and hot-reloaded:

```
claude --plugin-dir plugins/session-cost
```

## Files

- `hooks/register.tsx`: the hooks module (request collection, ledger reads, history, compaction with a chosen model, command, chip and pane).
- `hooks/ledger.ts`: totals, the row cap and the ledger-delta split.
- `hooks/stats.ts`: the Stats tab's usage profile (cost parts, TTL, idle gaps, percentiles).
- `hooks/compact.ts`: the Compact tab's predictions, the candidate models and the summarizer's prompt.
- `hooks/days.ts`: day keys, the per-day buckets, backfill and history windows.
- `hooks/pricing.ts`: the price table and the estimate.
- `hooks/ttl.ts`: the transcript path and the 1-hour / 5-minute split read from it.
- `hooks/version.ts`: reads the `version` out of a `plugin.json`.
- `hooks/format.ts`: number, dollar, time and model-name formatting.
- `types/index.d.ts`: the state contract (`requests`, `totals`, `ledger`, `view`, `days`, `stats`, `compact`).
- `hooks/*.test.ts(x)`: run with `claude plugin test plugins/session-cost`.
- `PRIVACY.md`: the privacy policy (`privacyPolicyUrl` in `plugin.json`).
