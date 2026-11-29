# Skill frontmatter

This page lists the YAML fields at the top of a `skills/<name>/SKILL.md`, with the values the shipped skills use.

```yaml
---
name: document-phase
description: "Use when you want to document a feature development phase before committing. … Triggers when the user says: document this phase, capture what I built, …"
argument-hint: "[optional: phase name to force a specific phase, e.g. 'design']"
allowed-tools: ["Bash", "Read", "Agent"]
---
```

| Field | Required | Meaning | Shipped values |
|---|---|---|---|
| `name` | yes | Skill id; callable as `/<name>` | `document-phase`, `scaffold-frontend`, `gitbook-docs-validator`, `gitbook-docs-creator`, `gitbook-docs-article`, `write-implementation-spec`, `rigorous-review`, `memors-mcp`, `memors-learn-repo`, `install-session-cost`, `release-setup`, `release-cut`, `release-verify`, `homebrew-tap`, `release-audit` |
| `description` | yes | The trigger. Claude sees only this before deciding; list what the skill does and the phrases that should invoke it | The first four list ten or more trigger phrases; `memors-mcp` is a reference skill and describes its use instead. Each of the five release-kit skills ends its description with a "Not for …" sentence that names the sibling skill to use instead, so that five skills on one subject do not answer the same prompt |
| `argument-hint` | no | Placeholder shown after the slash command | `document-phase`: phase name; `scaffold-frontend`: app description; `write-implementation-spec`: the feature request; `rigorous-review`: target and optional `--focus <area>`; `install-session-cost`: the scope; `memors-learn-repo`: an effort level and what to concentrate on. The release-kit skills have none |
| `allowed-tools` | no | Tools the skill may use while running; omit for no restriction | `document-phase`: Bash, Read, Agent; `scaffold-frontend`: Read, Write, Edit, Bash, Agent; `gitbook-docs-validator`, `gitbook-docs-creator` and `gitbook-docs-article`: unrestricted; `write-implementation-spec`: Read, Write, Edit, Bash, Glob, Agent, AskUserQuestion; `rigorous-review`: Read, Bash, Glob, Grep; `memors-mcp`: omitted; `memors-learn-repo`: omitted; `install-session-cost`: omitted; the five release-kit skills: omitted |

## Body conventions used here

- Numbered `### Step N` sections so Claude can report where it is.
- Tables for decision rules (phase classification, agent dispatch).
- Paths to `references/`, `scripts/` and `assets/` are relative to the skill directory; the skill text tells Claude when to open them. The release-kit skills also reach into each other's folders (`../release-cut/scripts/`), which works because a plugin is installed as a whole.
- Questions to the user are explicit ("ask the user which phase"), and the skill says when not to guess.
