# compact-capture

Saves the summary that `/compact` (or auto-compact) produces, so you can read, diff or reuse it later.

## What It Does

| Hook | Script | Effect |
|------|--------|--------|
| `SessionStart` (matcher `compact`) | `hooks/capture` | Finds the newest compact summary in the session transcript and writes it to `<project>/.claude/compact-summaries/<session-id>/<timestamp>-<trigger>-<uuid>.md` |

Each file starts with front matter (`session_id`, `trigger`, `pre_tokens`, `post_tokens`, `timestamp`, `uuid`),
followed by the summary text exactly as Claude Code stored it.

## Design Rules

- **Fail open.** Any problem (missing transcript, no `jq`, unwritable directory) exits 0 silently.
- **Read-only toward the conversation.** The hook prints nothing, so it adds no context.
- **No duplicates.** A summary that was already saved (same `uuid`) is skipped.
- **Atomic writes.** Files are written to a temporary name, then moved into place.

## Requirements

- `bash` and `jq`.

## Configuration

| Option | Default | Meaning |
|--------|---------|---------|
| `enabled` | `true` | Turn capturing on or off |
| `dir` | `.claude/compact-summaries` | Output directory, relative to the project (or an absolute path) |

## Privacy

Summaries can contain code, file contents and conversation text. The first time the output directory is
created, the plugin writes a `.gitignore` containing `*` there, so the files are not committed by accident.
Delete the directory to remove all captured summaries.
