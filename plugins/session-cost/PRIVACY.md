# session-cost privacy policy

session-cost is a Claude Code mod that shows the tokens and cost of a session's model requests. This policy covers what it collects, where that data is kept and what it sends.

## What it collects

For each model request, it collects metadata only: token counts, model, effort, start and end time, stop reason, the names of the tools called, whether a subagent made the request, and the turn and subagent IDs Claude Code assigns. It also reads the session's running cost and its start time. The cross-session history is stored under the session's ID.

By default it does not read prompts, responses, tool inputs, tool results or any of your files. The one exception is its own `plugin.json`, which it reads to show its installed version in the pane. The `compact` setting, described below, is the one case where it handles the conversation.

With the `cacheTtlSplit` setting on (it is off by default), it also reads the session's transcript files that Claude Code keeps under `~/.claude/projects/`. Those files hold the conversation, but the mod takes only the token counts of each response from them (how many cache-write tokens used the 1-hour and the 5-minute lifetime). It keeps only those counts and nothing else from the files.

With the `stats` setting on (off by default), it also builds a usage profile of the session from the same metadata (costs, cache-write split, gaps between requests, durations, tool names). The profile stays in the session's plugin state and is not saved to history.

With the `compact` setting on (off by default), the pane gains a Compact tab that predicts costs from the same metadata and from the context size and prompt-cache state Claude Code reports. When you compact from that tab or with `/session-cost compact <model>`, and the model you picked is not the session's own, the mod sends the conversation to that model with a request for a summary, and puts the summary in the conversation's place. The request goes through Claude Code's own connection, to the same provider and under the same account as the session's other requests. The mod keeps the token counts of that request, the model's name and the time. It keeps no part of the conversation or of the summary. With the session's own model, Claude Code compacts as it always does and the mod handles no content.

## Where it is kept

The data stays on your computer. It lives in the session's plugin state and the plugin's local store inside Claude Code. Per-day history is pruned after `historyDays` days (30 by default). `/session-cost reset` deletes the current session's data.

## What it sends

The mod makes no network requests of its own, and by default it sends nothing.

The one exception is the compaction described above: with `compact` on, and only when you start it with a model other than the session's, the conversation goes to that model through Claude Code's connection to your model provider.

No data is sent to the author or to any other third party. There is no analytics or telemetry.

## Contact

Questions go to the repository's issue tracker: https://github.com/kKEo/claude-code-plugins-incubator/issues
