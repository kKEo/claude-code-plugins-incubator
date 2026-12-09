# memors-hooks

Runs the memors-mcp knowledge base alongside Claude. The plugin bundles the `memors` server, whose tools search, read and record facts in the knowledge base, and it adds five hooks. The server is off by default, so a memors server you registered yourself is not duplicated. Turn on *Start the memors MCP server* in `/config` to use the bundled one. At the start of a session it adds an index of what the knowledge base holds and says how many questions are waiting for an answer. Before a Bash command it can block one that changes trust or writes to the knowledge base from the command line. After a web fetch it can point at a page already stored. At the end of a turn it can remind Claude, once, to record what it found, or to record a question when a search found nothing. Each of these has its own switch in `/config`, and all are on except *Prompt recall*, the hook that matches addresses to each prompt. *Index size limit* caps the session-start index (8192 bytes). The hooks never write to the knowledge base, and if `memors-mcp` or `jq` is missing they do nothing. The knowledge base is chosen per project: put its name in a `.memors-kb` file at the project root, and the server and the hooks read the same file. Both look for it from the folder the session was started in, so the knowledge base stays the same when Claude moves to another folder. Without a marker `MEMORS_KB` applies, then the shared `default`.

![Workflow of memors-hooks: hooks orient the session, guard the knowledge base, point at stored pages and remind Claude to record findings](../images/workflow-memors-hooks.svg)

## What to type

With a memors server running (the plugin's own, turned on in `/config`, or one you registered), there is nothing to type. To have Claude look up something it may already know:

```
search the knowledge base for our retry policy
```

If you registered a memors server for the project yourself and left the bundled one off, the hooks read the knowledge base that server serves; you do not have to name it. To give a project its own knowledge base, put the name in a `.memors-kb` file at the project root. The file wins over a registered server. The bundled server reads the file once, when it starts: after adding or changing it, reconnect the server in `/mcp` or restart Claude Code.

## When the knowledge base has no answer

When a search finds nothing and Claude cannot look the answer up itself, it can record the question in the knowledge base instead of dropping it. The question stays open until a client that can reach the sources answers it. At the start of a session the plugin says how many questions are open.

You decide who answers. Registering a client as the expert for a part of the knowledge base is done from the command line (`memors-mcp expert add`), and Claude is not allowed to run it. A session of a registered client is told how many of the open questions are for it, and Claude can then add the answers from the sources it can reach. The plugin counts those questions under the client name `claude-code`; set `MEMORS_HOOK_ACTOR` if you registered Claude Code under another name. This needs a `memors-mcp` version that has open questions; with an older one the plugin leaves the note out.

## Filling the knowledge base from a repository

A new knowledge base is empty. To fill it from the project you are in, ask in your own words or use the command:

```
learn this repo into the knowledge base
/memors-learn-repo high
/memors-learn-repo low only the public API and how to run the tests
```

The first word after the command is how thorough the run is: `low`, `medium`, `high`, `xhigh` or `max`. Leave it out for `medium`. A low run reads the README and the layout and takes little time; a high run reads each part of the project in depth and costs more. Anything you write after that tells the run what to concentrate on or what to leave out.

The work is done by a separate agent, so the files it reads do not fill your conversation and you can keep working. When it finishes, Claude tells you what was stored: the project's own documents, notes on how the project is built and used, and single facts such as a command or a default value. Everything is marked as written by an agent, not as verified. Passwords and keys are never stored; a file that seems to hold one is named in the report. Run the command again later and it updates what changed instead of starting over.

## How it works

![How memors-hooks works: four Claude Code events run the orient, guard-cli, check-known-source and nudge-remember hooks, which read the knowledge base and a session log on disk; the optional memors server reads and writes the knowledge base](../images/how-memors-hooks.svg)

The numbers match the picture.

1. **orient** runs when a session starts, and again after `/clear` and `/compact`. It adds an index of the knowledge base: titles and addresses, never passage text. It also gives the number of open questions.
2. **guard-cli** runs before each Bash command, and denies one that writes to the knowledge base, changes trust, registers an expert or does maintenance such as a migration from the command line. Reading commands, such as a search, stay allowed. It is the only hook that can block. It matches the text of the command, so it stops Claude from reaching for the command line by habit; it is not a sandbox.
3. **check-known-source** runs after a web fetch and points at the copy already stored. A companion, `track`, logs the fetch. It does not log what a subagent fetches, because the reminder goes to the main conversation.
4. **nudge-remember** runs when a turn ends, and reminds Claude once when something was fetched, or a search found nothing, and nothing was recorded. A search that found nothing counts as handled once Claude has recorded it as a question.

## What it reads and writes

The hooks read the knowledge base and never write to it. They keep a log of fetches, empty searches, write-backs and questions asked in the system's temporary folder. The `memors` server, when on, writes to the knowledge base only when Claude records or ingests something, or records a question. When you ask it to learn a repository, an agent reads the tracked files of the project and writes documents, notes and facts to the knowledge base; it changes no file in the project. [Trust and privacy](../trust.md) has the full account.

## Install

```
/plugin install memors-hooks@km-plugin-registry
```

The marketplace has to be added first; see the [Quick start](../quick-start.md).
