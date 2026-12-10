# session-cost

Lists the session's model requests, newest first, in a pane beside the chat, with the tokens and cost of each. Every request is recorded the whole time, whether the pane is open or not; the pane draws the newest 300, and the totals count all of them. Each entry shows the model, whether it came from the main conversation, a subagent or a compaction, how long it took, written on a short bar that compares it to the slowest request on the list, the input, output and cache token counts, and two costs: the request's share of the `/cost` total and an estimate from list prices. The header sums the session. A **Models** view breaks the totals down by model. A **History** view shows today, the last 7 days, the last 30 days by default, spend by calendar day (this session beside all sessions, so a session left open for several days is counted on the days it actually spent) and recent sessions. Two more views are off until you switch them on in `/config`: **Stats** profiles the session (cost breakdown, cache lifetimes, idle gaps), and **Compact** predicts what compacting the conversation and switching to another model would cost, and compacts with the model you pick. The header shows the installed version. A short summary such as `$0.544 · 3 req · 130k tok` appears under the prompt and in a chip above it.

![Workflow of session-cost: a model request ends, the mod records its tokens, costs it and adds it to the totals](../images/workflow-session-cost.svg)

## What to type

The cost of the session so far shows under the prompt. For the details:

```
/session-cost
/session-cost history
/session-cost compact
/session-cost reset
```

The first opens the pane with one row per request. `history` opens it on spend by period and by calendar day, `compact` on the cost of compacting and switching models (with *Compact tab* on), and `reset` starts this session's count again.

## How it works

![How session-cost works: when a model request ends the mod records it, costs it from the /cost total and list prices, adds it to the totals, saves them in the plugin store and draws the pane, the status line and the chip](../images/how-session-cost.svg)

The numbers match the picture.

1. **Record it.** When a model request ends, the mod notes the model, where the request came from, how long it took and its token counts.
2. **Cost it.** It gives the request its share of the increase in the `/cost` total, and an estimate from list prices.
3. **Add it up** into totals per session, per model and per calendar day. The totals are saved in the plugin's store and drawn in the pane, the status line and the chip. A session you resume later goes on from its saved totals, so its earlier requests, days and spend stay counted.

## Details

`/session-cost` toggles the pane (`on` and `off` do so explicitly), `/session-cost requests`, `models`, `history`, `stats` or `compact` opens it on that view, and `/session-cost reset` clears this session's requests, totals and day split, and the history entry saved for it. To toggle it from the keyboard, bind a chord to the `app:toggleReplTab` action in `~/.claude/keybindings.json` (for example `ctrl+x c` in the `Global` context). The chord works only while the chip is on and no dialog is open, so keep the chip on. Collapsing the band above the prompt hides the chip but keeps the chord working. The chip's button performs the same toggle. If `app:toggleReplTab` already does something in your setup, choose another action under *Toggle key action* in `/config` and bind that one instead.

Nine settings in `/config` change the mod. *Open pane at start* (off by default) opens the pane when a session starts. *Cost status line* and *Cost chip above the prompt* (both on by default) show the summary under the prompt and the chip; switch either off to hide it. *Toggle key action* picks the action the keyboard toggle uses. *History days* (30) sets how many days of totals are kept. *Stats tab* and *Cache TTL split* (both off) add the Stats view and tell 1-hour from 5-minute cache writes. *Compact tab* (off) adds the Compact view, and *Compact models* lists the models it offers beside the session's own. Like plan-progress, this is a *mod*.

## Compacting before a model switch

A switch to another model loses the prompt cache, so the first request afterwards pays to write the whole conversation again. The Compact view shows that cost for each model, now and after a compaction, and what the compaction itself costs with each model. Pick a model (`1`–`9`) and press **Compact with …** (`x`), or type:

```
/session-cost compact haiku keep the plan
```

With the session's own model this is the usual `/compact`. With another model, the mod sends the conversation to that model and puts its summary in the conversation's place. The mod does not switch models for you: run `/model` afterwards. The figures are estimates from list prices.

## What it reads and writes

It reads the session's `/cost` total and each request's token counts and model name, never file contents. Totals per session and per day are kept in the plugin's store. It makes no network request of its own. With *Compact tab* on, and only when you compact with a model other than the session's, it sends the conversation to that model through Claude Code's own connection and keeps none of it. [Trust and privacy](../trust.md) has the full account.

## Install

```
/plugin install session-cost@km-plugin-registry
```

The marketplace has to be added first; see the [Quick start](../quick-start.md).
