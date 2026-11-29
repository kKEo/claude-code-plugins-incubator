# Marketplace overview

This page explains how a prompt in Claude Code ends up running code from this repository.

## The pieces

```
claude-code-plugins-incubator/
├── .claude-plugin/marketplace.json   # the registry: name, owner, plugin list
├── plugins/
│   ├── frontend-scaffold/            # one directory per plugin
│   ├── feature-dev-documentalist/
│   ├── gitbook-docs/
│   ├── implementation-spec/
│   ├── rigorous-review/
│   ├── release-kit/                  # five skills that share scripts
│   ├── memors-hooks/                 # command hooks and an MCP server
│   ├── plan-progress/                # a mod
│   ├── session-cost/                 # a mod
│   ├── session-cost-installer/       # a skill that installs session-cost
│   ├── prompt-coach/                 # a mod
│   ├── instances-monitor/            # a mod
│   └── gitbook-docs-validator-workspace/   # eval workspace, not a plugin
├── docs/guide/                        # this documentation
├── scripts/docs-check                 # the documentation gate
├── .github/workflows/validate.yml     # CI for the manifest
├── CONTRIBUTING.md
└── README.md
```

The marketplace manifest names the registry (`km-plugin-registry`) and lists each plugin with a `source` path relative to the repository root. Everything a plugin needs lives under its own directory. See [marketplace.json](../config/marketplace-json.md) for every field.

## How Claude Code finds a plugin

1. `/plugin marketplace add kKEo/claude-code-plugins-incubator` clones the repository into Claude Code's plugin cache and reads `.claude-plugin/marketplace.json`.
2. `/plugin install <name>@km-plugin-registry` copies the plugin's `source` directory into the installed set and records it in the user's settings.
3. On the next session or `/reload-plugins`, Claude Code scans each installed plugin for `skills/*/SKILL.md`, `agents/*.md`, `commands/*.md`, `hooks/hooks.json` and `.mcp.json`.
4. Skill descriptions are placed in Claude's context so it can match a prompt to a skill. Agents become available to the `Agent` tool. Hooks are registered for their events, and a mod's module is loaded. An `.mcp.json` (memors-hooks ships one) starts its MCP server; memors-hooks' server stays idle until its `mcp_server` option is on.

Nothing runs at install time. A plugin has no install script and cannot execute code until a skill is invoked or a hook event fires. A mod is the exception to keep in mind: once installed, its module is loaded in every session and its `session.start` hook runs before the first prompt.

## How a skill runs

A skill is a Markdown file whose frontmatter carries the trigger description and whose body is the instruction set. When a prompt matches, Claude reads the body and follows it, using only the tools the frontmatter allows. The `document-phase` skill, for example, runs `git status --short` and `git diff HEAD`, classifies the result and dispatches an agent. Skills can be called by name: `/document-phase design`.

## How an agent runs

An agent is a Markdown file with a frontmatter (model, colour, tools) and a system prompt. Claude dispatches it with a task description; the agent works in its own context and returns a result. The documentalist's five agents each write one file; the scaffold's validator agent reads a generated project and reports.

## How a hook runs

A hook is a shell command registered for an event in `hooks/hooks.json`. Claude Code runs it with the event's JSON on stdin and reads JSON from stdout. The documentalist registers one `Stop` hook that may add a line of context to the conversation, and memors-hooks registers hooks on five events.

## How a mod runs

A mod's `hooks/hooks.json` names a TypeScript module instead of commands. Claude Code compiles the module and loads it into the session, where it adds hooks to engine events and draws panes, status lines and rows above the prompt. plan-progress, session-cost, prompt-coach and instances-monitor are mods. [Part II](../mods/README.md) explains how they work and how to write one; [Hooks](../config/hooks.md) documents both forms of `hooks.json`.

## Where things are on disk

| What | Where |
|---|---|
| Marketplace clone | Claude Code's plugin cache under `~/.claude/` |
| Installed plugin | A copy of the plugin directory in the same cache; `${CLAUDE_PLUGIN_ROOT}` points at it while a hook runs |
| A plugin under development | Read from your checkout, with `claude --plugin-dir` or a folder marketplace (see [Local development](../install/local-dev.md)) |
| A mod's saved values | Claude Code's own store for the plugin, reached through `$.store`; not a file in the project |
