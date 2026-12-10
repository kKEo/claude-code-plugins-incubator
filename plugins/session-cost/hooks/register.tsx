import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionCompactInput, SessionCompactResult } from 'claude-code'

import type { CompactState, CostParts, CostView, DayMap, RequestKind, RequestRow, SessionSummary, Tokens } from '../types'
import { contextTokens, isSameModel, parseModels, predict, summaryMessage, summaryPrompt, summaryTokens, transcriptText } from './compact'
import {
  addOtherToDays,
  addRowToDays,
  addSharesToDays,
  backfillDays,
  dayKey,
  dayKeysBack,
  dayLabel,
  dayUsd,
  daysSince,
  summaryDays,
  sumDays,
} from './days'
import { CACHE_READ_RAMP, CACHE_WRITE_RAMP, clockTime, count, duration, durationBar, heatColor, heatLevel, padEnd, padStart, percent, shortModel, stamp, toolList, ttlLabel, usd } from './format'
import { EMPTY_LEDGER, addRow, appendRow, applyLedger, applySplit, cacheHit, carriedLedger, emptyTotals, sessionSpend, shownUsd, tokenSum, totalsFromSummary } from './ledger'
import { estimate, priceOf } from './pricing'
import { addToStats, applySplitToStats, emptyStats, summarize } from './stats'
import { findSplit, transcriptPath } from './ttl'
import { manifestVersion } from './version'

const PLUGIN = 'session-cost'
const PANE = 'session-cost'
const TITLE = 'Session cost'
const COMMAND = 'session-cost'
const STORE_PREFIX = 'session:'
const DAY_MS = 24 * 60 * 60 * 1000
/** A transcript line may land after the step ends: one more look this much later. */
const SPLIT_RETRY_MS = 1000
/** Rows drawn in the Requests view; older ones stay counted in the totals. */
const DRAWN_ROWS = 300
/** The cap on a summary the mod asks another model for, in tokens. */
const SUMMARY_MAX_TOKENS = 16_000
/** How long that request may take. */
const SUMMARY_TIMEOUT_MS = 180_000
/** A command's hook cannot run another command: /compact starts this much after it answered. */
const COMPACT_DELAY_MS = 50
const DEFAULT_COMPACT_MODELS = 'claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5'

const requests = atom({ plugin: 'session-cost', key: 'requests' } as const, [] as RequestRow[])
const totals = atom({ plugin: 'session-cost', key: 'totals' } as const, emptyTotals())
const ledger = atom({ plugin: 'session-cost', key: 'ledger' } as const, EMPTY_LEDGER)
const view = atom({ plugin: 'session-cost', key: 'view' } as const, 'requests' as CostView)
const days = atom({ plugin: 'session-cost', key: 'days' } as const, {} as DayMap)
const stats = atom({ plugin: 'session-cost', key: 'stats' } as const, emptyStats())
const compact = atom({ plugin: 'session-cost', key: 'compact' } as const, {} as CompactState)
const owner = atom({ plugin: 'session-cost', key: 'owner' } as const, '')

type Engine = EngineInterface

/** From the manifest's userConfig; the module reloads with new values on a change. */
let isStatusLineOn = true
let historyDays = 30
/** Read the transcript for each request's 1-hour / 5-minute cache-write split. */
let isTtlSplitOn = false
/** Gather the session's usage profile and show the Stats tab. */
let isStatsOn = false
/** Show the Compact tab and let it compact with a chosen model. */
let isCompactOn = false
/** The `compactModels` setting: the models offered beside the session's own. */
let compactModels = DEFAULT_COMPACT_MODELS
/** The compaction the tab or the command started, while it runs: the model to write the summary. */
let pending: { model: string; instructions?: string } | undefined
/** What the `session.compact` hook made of that compaction; undefined while it has not heard one. */
let outcome: { skip?: string } | undefined
/** The version in this copy's plugin.json: undefined until read, null when it states none. */
let installed: string | null | undefined
/** Model requests whose response has not ended yet; the ledger is read when it drops to 0. */
let inFlight = 0
/** Serialises state writes so rows, totals and ledger move together. */
let queue: Promise<unknown> = Promise.resolve()

function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work)
  queue = run.catch(() => undefined)
  return run
}

async function ledgerUsd($: Engine): Promise<number | undefined> {
  try {
    return (await $.session.usage()).cost?.usd
  } catch {
    return undefined
  }
}

/** Empties the live state; the pane's view and the state's owner stay. */
async function clearState($: Engine): Promise<void> {
  await update($, requests, () => [])
  await update($, totals, () => emptyTotals())
  await update($, days, () => ({}))
  await update($, stats, () => emptyStats())
  // Another conversation has its own base; the picked model stays.
  await update($, compact, old => (old?.model === undefined ? {} : { model: old.model }))
  await update($, ledger, () => EMPTY_LEDGER)
}

/**
 * Ties the live state to the current session; call inside `serial`, before a request is
 * sent, so /cost does not hold that request yet. State another session left is dropped.
 * A state with no request yet goes on from the session's saved summary: a restarted
 * process (a resume) starts empty, and would otherwise save over what the session had
 * already counted, losing its earlier requests, days and spend.
 */
async function adopt($: Engine): Promise<void> {
  try {
    const id = await $.session.id()
    const mine = (await read($, owner)) ?? ''
    // '' is a state kept from before owners were: it is this session's.
    const isOthers = mine !== id && mine !== ''
    if (isOthers) await clearState($)
    if (mine !== id) await update($, owner, () => id)
    if (((await read($, totals)) ?? emptyTotals()).requests > 0) return
    const saved = (await $.store.get(STORE_PREFIX + id)) as SessionSummary | null | undefined
    const isSaved = saved !== null && saved !== undefined && typeof saved.requests === 'number' && saved.requests > 0
    if (!isSaved && !isOthers) return
    const now = (await ledgerUsd($)) ?? 0
    if (!isSaved) {
      // Another session's place taken with nothing saved: what /cost holds now is no request's of ours.
      await update($, ledger, () => ({ lastUsd: now, sessionUsd: now, pending: [] }))
      return
    }
    await update($, totals, () => totalsFromSummary(saved))
    await update($, days, () => summaryDays(saved))
    // The spend carried counts on, whether /cost came back with the session or started over.
    await update($, ledger, () => carriedLedger(now, saved.ledgerUsd))
  } catch {
    // Carrying history over is a convenience; recording goes on from what is there.
  }
}

async function record($: Engine, row: Omit<RequestRow, 'seq' | 'estUsd' | 'ledgerUsd' | 'isApprox'>): Promise<number> {
  return serial(async () => {
    const t = (await read($, totals)) ?? emptyTotals()
    const full: RequestRow = {
      ...row,
      seq: t.requests + 1,
      estUsd: estimate(row.model, row),
      ledgerUsd: null,
      isApprox: false,
    }
    await update($, requests, rows => appendRow(rows ?? [], full))
    await update($, totals, old => addRow(old ?? emptyTotals(), full))
    await update($, days, d => addRowToDays(d ?? {}, full))
    await update($, ledger, old => ({ ...(old ?? EMPTY_LEDGER), pending: [...(old ?? EMPTY_LEDGER).pending, full.seq] }))
    if (isStatsOn) await update($, stats, old => addToStats(old ?? emptyStats(), full, priceOf(full.model)))
    // The smallest main-thread prompt stands for what a compaction cannot shrink.
    const prompt = full.input + full.cacheRead + full.cacheWrite
    if (isCompactOn && full.kind === 'main' && prompt > 0) {
      await update($, compact, old => (old?.baseTokens !== undefined && old.baseTokens <= prompt ? old : { ...(old ?? {}), baseTokens: prompt }))
    }
    return full.seq
  })
}

// ── 1-hour / 5-minute cache-write split ──────────────────────────────────────

/** The 1-hour share of a request's cache write from its transcript; undefined when it cannot be read or matched. */
async function readSplit($: Engine, path: string, tokens: Tokens): Promise<number | undefined> {
  try {
    return findSplit(await $.fs.read(path), tokens)
  } catch {
    // Missing, or over the 4 MiB a read takes: the row keeps a plain cache-write count.
    return undefined
  }
}

/** The transcript a step's request is logged in, read while the hook still runs (for its cwd). */
async function stepTranscript($: Engine, agentId: string | undefined): Promise<string | undefined> {
  try {
    const [config, home, root, id] = await Promise.all([$.env.get('CLAUDE_CONFIG_DIR'), $.env.get('HOME'), $.session.root(), $.session.id()])
    const dir = config ?? (home === undefined ? undefined : `${home}/.claude`)
    return dir === undefined ? undefined : transcriptPath(dir, root, id, agentId)
  } catch {
    return undefined
  }
}

/** Gives a recorded row its split, re-pricing its estimate in the row, totals and its day. */
async function patchSplit($: Engine, seq: number, cacheWrite1h: number): Promise<void> {
  await serial(async () => {
    const [rows, t] = await Promise.all([read($, requests), read($, totals)])
    const before = (rows ?? []).find(r => r.seq === seq)
    const applied = applySplit(rows ?? [], t ?? emptyTotals(), seq, cacheWrite1h, r => estimate(r.model, r))
    const after = applied.rows.find(r => r.seq === seq)
    if (!before || !after || after === before) return
    await update($, requests, () => applied.rows)
    await update($, totals, () => applied.totals)
    if (isStatsOn) await update($, stats, old => applySplitToStats(old ?? emptyStats(), before, cacheWrite1h, priceOf(before.model)))
    const dEst = (after.estUsd ?? 0) - (before.estUsd ?? 0)
    const day = dayKey(after.at)
    if (dEst !== 0) {
      await update($, days, d => {
        const bucket = d?.[day]
        return bucket ? { ...d, [day]: { ...bucket, estUsd: bucket.estUsd + dEst } } : (d ?? {})
      })
    }
  })
}

/** Reads /cost and hands the delta to the requests that finished since the last read. */
async function settleLedger($: Engine): Promise<void> {
  const now = await ledgerUsd($)
  if (now === undefined) return
  await serial(async () => {
    const at = await $.clock.now()
    const [rows, t, l] = await Promise.all([read($, requests), read($, totals), read($, ledger)])
    const applied = applyLedger(rows ?? [], t ?? emptyTotals(), l ?? EMPTY_LEDGER, now)
    await update($, requests, () => applied.rows)
    await update($, totals, () => applied.totals)
    await update($, ledger, () => applied.ledger)
    // Spend no request took counts on the day it was read, once the session has requests of its own.
    const other = applied.unattributedUsd > 0 && applied.totals.requests > 0 ? applied.unattributedUsd : 0
    await update($, days, d => addOtherToDays(addSharesToDays(d ?? {}, applied.rows, applied.shares, at), at, other))
  })
  await refreshStatus($)
}

async function refreshStatus($: Engine): Promise<void> {
  if (!isStatusLineOn) {
    $.ui.status(undefined)
    return
  }
  const [t, l] = await Promise.all([read($, totals), read($, ledger)])
  if (!t || t.requests === 0) {
    $.ui.status(undefined)
    return
  }
  $.ui.status(`${usd(l ? shownUsd(l) : t.ledgerUsd)} · ${t.requests} req · ${count(tokenSum(t))} tok`)
}

// ── compaction with a chosen model ───────────────────────────────────────────

/**
 * Writes the summary with the picked model and hands it up in the transcript's place.
 * A failure leaves the conversation as it is and says what to do.
 */
async function summarizeWith($: Engine, e: SessionCompactInput, job: { model: string; instructions?: string }, startedAt: number): Promise<SessionCompactResult> {
  const name = shortModel(job.model)
  const prompt = summaryPrompt(job.instructions ?? e.instructions)
  const limits = { maxTokens: SUMMARY_MAX_TOKENS, timeoutMs: SUMMARY_TIMEOUT_MS }
  let reply
  try {
    try {
      // After the conversation itself, as the engine holds it.
      reply = await $.model.complete({ model: job.model, from: {}, prompt, ...limits })
    } catch {
      // Refused in that form: the transcript goes as text.
      reply = await $.model.complete({ model: job.model, prompt: `${transcriptText(e.messages ?? [])}\n\n${prompt}`, ...limits })
    }
  } catch (err) {
    return { skip: `Session cost could not send the conversation to ${name}. Check the model name in the compactModels setting, or compact with the session's model. (${err instanceof Error ? err.message : String(err)})` }
  }
  if (!reply.isAnswered) {
    const why = reply.reason === 'api-error' ? `api-error ${reply.status ?? ''}`.trim() : reply.reason
    const advice = reply.reason === 'aborted' ? 'it took too long; try again or pick a faster model' : 'try again, or compact with the session\'s model'
    return { skip: `${name} wrote no summary: ${advice}. (${why})` }
  }
  if (reply.text.trim() === '') return { skip: `${name} wrote an empty summary: try again, or compact with the session's model.` }
  try {
    const ended = await $.clock.now()
    const tokens: Tokens = {
      input: reply.usage.input_tokens,
      output: reply.usage.output_tokens,
      cacheRead: reply.usage.cache_read_input_tokens,
      cacheWrite: reply.usage.cache_creation_input_tokens,
    }
    const model = reply.model ?? job.model
    await record($, { ...tokens, at: ended, durationMs: ended - startedAt, turnId: 'compact', index: 0, agentId: undefined, kind: 'compact', model, stopReason: null })
    await update($, compact, old => {
      const { note: _note, ...kept } = old ?? {}
      return { ...kept, last: { at: ended, model, usd: estimate(model, tokens), tokensBefore: tokens.input + tokens.cacheRead + tokens.cacheWrite } }
    })
    if (inFlight === 0) await settleLedger($)
  } catch {
    // Recording is best effort; the summary stands.
  }
  return { messages: [{ role: 'user', text: summaryMessage(reply.text), toolUses: [] }] }
}

/** The hook's word on the compaction just run, read after it (a call, so the compiler does not take it as still unset). */
function heardOutcome(): { skip?: string } | undefined {
  return outcome
}

/**
 * Compacts the conversation with `model`, from the tab or the command; resolves the line to show.
 *
 * It runs the engine's own `/compact`: a `$.session.compact()` of this mod's would pass its
 * own hooks by, and the `session.compact` hook is where another model's summary is handed up.
 */
async function runCompact($: Engine, model: string, instructions?: string): Promise<string> {
  if (pending) return 'Session cost: a compaction is already running; wait for it to finish.'
  const name = shortModel(model)
  pending = { model, ...(instructions === undefined || instructions === '' ? {} : { instructions }) }
  outcome = undefined
  let line: string
  let note: string | undefined
  try {
    await $.command.run({ command: 'compact', args: pending.instructions ?? '' })
    const heard = heardOutcome()
    if (heard === undefined) {
      note = `/compact ran, but the compaction did not reach this mod, so ${name} may not have written the summary. Look for a compact row in the Requests tab; if there is none, run /compact yourself.`
      line = `Session cost: ${note}`
    } else if (heard.skip !== undefined) {
      note = heard.skip
      line = `Session cost: not compacted. ${heard.skip}`
    } else {
      line = `Session cost: compacted with ${name}. Switch models with /model when you are ready.`
    }
  } catch (err) {
    note = `Could not compact now: wait for the current turn to finish, then try again. (${err instanceof Error ? err.message : String(err)})`
    line = `Session cost: ${note}`
  } finally {
    pending = undefined
  }
  try {
    await update($, compact, old => {
      const { note: _note, ...kept } = old ?? {}
      return note === undefined ? kept : { ...kept, note }
    })
  } catch {
    // The line already says it.
  }
  return line
}

// ── history across sessions ──────────────────────────────────────────────────

/** Saves the session's totals to history. Serialised, so a reset cannot interleave with it and leave a stale entry. */
async function saveSummary($: Engine, sessionId?: string): Promise<void> {
  try {
    await serial(async () => {
      const [t, l, d] = await Promise.all([read($, totals), read($, ledger), read($, days)])
      if (!t || t.requests === 0) return
      const id = sessionId ?? (await $.session.id())
      const usage = await $.session.usage()
      const summary: SessionSummary = {
        days: d ?? {},
        startedAt: usage.startedAt,
        lastAt: await $.clock.now(),
        ledgerUsd: l ? sessionSpend(l) : t.ledgerUsd,
        estUsd: t.estUsd,
        requests: t.requests,
        input: t.input,
        output: t.output,
        cacheRead: t.cacheRead,
        cacheWrite: t.cacheWrite,
        totals: t,
      }
      await $.store.set(STORE_PREFIX + id, summary)
    })
  } catch {
    // History is a convenience; never fail a turn over it.
  }
}

async function loadHistory($: Engine): Promise<Array<SessionSummary & { id: string }>> {
  try {
    const keys = (await $.store.keys()).filter(k => k.startsWith(STORE_PREFIX))
    const values = await Promise.all(keys.map(k => $.store.get(k)))
    return keys
      .map((k, i) => ({ id: k.slice(STORE_PREFIX.length), ...(values[i] as SessionSummary) }))
      .filter(s => typeof s.lastAt === 'number')
  } catch {
    return []
  }
}

/** Drops days older than `historyDays` from each stored session, and a session left with none. */
async function pruneHistory($: Engine): Promise<void> {
  try {
    const now = await $.clock.now()
    const oldest = dayKeysBack(now, historyDays).at(-1) ?? dayKey(now)
    for (const { id, ...s } of await loadHistory($)) {
      if (!s.days || Object.keys(s.days).length === 0) {
        if (now - s.lastAt > historyDays * DAY_MS) await $.store.delete(STORE_PREFIX + id)
        continue
      }
      const kept = daysSince(s.days, oldest)
      if (Object.keys(kept).length === 0) await $.store.delete(STORE_PREFIX + id)
      else if (Object.keys(kept).length < Object.keys(s.days).length) await $.store.set(STORE_PREFIX + id, { ...s, days: kept })
    }
  } catch {
    // History is a convenience.
  }
}

// ── installed version ────────────────────────────────────────────────────────

/** The version this copy of the plugin was loaded at, from its own manifest. */
async function installedVersion($: Engine): Promise<string | null> {
  if (installed !== undefined) return installed
  try {
    installed = manifestVersion(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))
  } catch {
    installed = null
  }
  return installed
}

// ── pane toggle ──────────────────────────────────────────────────────────────

async function isOpen($: Engine): Promise<boolean> {
  return (await $.ui.panes()).some(pane => pane.id === PANE)
}

async function toggle($: Engine): Promise<string> {
  if (await isOpen($)) {
    await $.ui.close({ id: PANE })
    return 'Session cost pane closed.'
  }
  const opened = await $.ui.open({ id: PANE, title: TITLE })
  return opened.isPlaced ? 'Session cost pane opened.' : `Session cost pane waits for a wider terminal (${opened.reason}).`
}

async function reset($: Engine): Promise<void> {
  await serial(async () => {
    const now = (await ledgerUsd($)) ?? 0
    await update($, requests, () => [])
    await update($, totals, () => emptyTotals())
    await update($, days, () => ({}))
    await update($, stats, () => emptyStats())
    await update($, compact, old => ({ ...(old?.model === undefined ? {} : { model: old.model }), ...(old?.baseTokens === undefined ? {} : { baseTokens: old.baseTokens }) }))
    await update($, ledger, () => ({ lastUsd: now, sessionUsd: now, pending: [], resetUsd: now }))
    // Drop the session's saved summary too, or its pre-reset spend would still count in History.
    try {
      await $.store.delete(STORE_PREFIX + (await $.session.id()))
    } catch {
      // History is a convenience; the reset itself has already happened.
    }
  })
  await refreshStatus($)
}

const VIEWS: readonly CostView[] = ['requests', 'models', 'history', 'stats', 'compact']

/** The tab to draw for a stored view: an older version's `days` is History, Stats only while it is on. */
function shownView(v: CostView | undefined): CostView {
  if (v === 'days') return 'history'
  if (v === 'stats' && !isStatsOn) return 'requests'
  if (v === 'compact' && !isCompactOn) return 'requests'
  return v !== undefined && VIEWS.includes(v) ? v : 'requests'
}

export const register: Register = (on, options) => {
  const autoOpen = options.autoOpen === true
  const isBandOn = options.band !== false
  const toggleAction = typeof options.toggleAction === 'string' && options.toggleAction !== '' ? options.toggleAction : 'app:toggleReplTab'
  isStatusLineOn = options.statusLine !== false
  historyDays = typeof options.historyDays === 'number' && options.historyDays > 0 ? options.historyDays : 30
  isTtlSplitOn = options.cacheTtlSplit === true
  isStatsOn = options.stats === true
  isCompactOn = options.compact === true
  compactModels = typeof options.compactModels === 'string' && options.compactModels.trim() !== '' ? options.compactModels : DEFAULT_COMPACT_MODELS
  pending = undefined
  outcome = undefined
  inFlight = 0
  installed = undefined

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Toggle the pane listing every model request with its tokens and cost',
      argumentHint: `[on|off|requests|models|history${isStatsOn ? '|stats' : ''}${isCompactOn ? '|compact [model]' : ''}|reset]`,
    })
    // A session recorded before days were kept: split what its rows still show by day.
    await serial(async () => {
      await adopt($)
      const [d, t, rows] = await Promise.all([read($, days), read($, totals), read($, requests)])
      if ((!d || Object.keys(d).length === 0) && t && t.requests > 0) {
        const filled = backfillDays(rows ?? [], t, await $.clock.now())
        await update($, days, () => filled)
      }
    })
    // A reload keeps the rows; spend before the first new request is not theirs.
    const now = await ledgerUsd($)
    if (now !== undefined) {
      await serial(async () => {
        await update($, ledger, old => ({ ...(old ?? EMPTY_LEDGER), lastUsd: now, sessionUsd: now, pending: [] }))
      })
    }
    void pruneHistory($)
    if (autoOpen && e.surface !== null && e.isInteractive) void $.ui.open({ id: PANE, title: TITLE })
    await refreshStatus($)
    return next(e)
  })

  // Every model request, main loop and subagents alike.
  on('turn.step', async function* ($, e, next) {
    let startedAt = 0
    try {
      await serial(() => adopt($))
      startedAt = await $.clock.now()
    } catch {
      startedAt = 0
    }
    inFlight += 1
    let result
    try {
      result = yield* next(e)
      return result
    } finally {
      inFlight = Math.max(0, inFlight - 1)
      try {
        const ended = await $.clock.now()
        const u = result?.usage ?? null
        const tokens: Tokens = {
          input: u?.input_tokens ?? 0,
          output: u?.output_tokens ?? 0,
          cacheRead: u?.cache_read_input_tokens ?? 0,
          cacheWrite: u?.cache_creation_input_tokens ?? 0,
        }
        const kind: RequestKind = e.agentId === undefined ? 'main' : 'subagent'
        const tools = [...(result?.toolUses ?? []), ...(result?.serverToolUses ?? [])].map(use => use.name)
        // Opt-in: the transcript tells how much of the write was 1-hour; nothing to split without a write.
        const path = isTtlSplitOn && tokens.cacheWrite > 0 ? await stepTranscript($, e.agentId) : undefined
        const cacheWrite1h = path === undefined ? undefined : await readSplit($, path, tokens)
        const seq = await record($, {
          ...tokens,
          ...(cacheWrite1h === undefined ? {} : { cacheWrite1h }),
          at: ended,
          durationMs: startedAt > 0 ? ended - startedAt : 0,
          turnId: e.turnId,
          index: e.index,
          agentId: e.agentId,
          kind,
          model: u?.model ?? e.model,
          ...(e.effort === undefined ? {} : { effort: e.effort }),
          stopReason: result?.stopReason ?? null,
          ...(tools.length === 0 ? {} : { tools }),
        })
        if (path !== undefined && cacheWrite1h === undefined) {
          $.clock.after(SPLIT_RETRY_MS, async () => {
            const late = await readSplit($, path, tokens)
            if (late !== undefined) await patchSplit($, seq, late)
          })
        }
        if (inFlight === 0) await settleLedger($)
        else await refreshStatus($)
      } catch {
        // Recording is best effort; the request itself is untouched.
      }
    }
  })

  on('session.compact', async ($, e, next) => {
    await serial(() => adopt($))
    const startedAt = await $.clock.now()
    // A compaction this mod started with another model than the session's: the mod writes the summary.
    const job = e.agentId === undefined && e.trigger !== 'auto' && e.trigger !== 'precompute' ? pending : undefined
    if (job && isCompactOn && !isSameModel(job.model, await $.session.model())) {
      const made = await summarizeWith($, e, job, startedAt)
      outcome = made.messages === undefined ? { skip: made.skip } : {}
      return made
    }
    const ran = await next(e)
    if (job) outcome = ran.messages === undefined ? { skip: ran.skip } : {}
    try {
      if (job && ran.messages !== undefined) {
        const at = await $.clock.now()
        const model = await $.session.model()
        const u = ran.usage
        const usd = u ? estimate(model, { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens }) : null
        await update($, compact, old => {
          const { note: _note, ...kept } = old ?? {}
          return { ...kept, last: { at, model, usd, ...(ran.tokensBefore === undefined ? {} : { tokensBefore: ran.tokensBefore }), ...(ran.tokensAfter === undefined ? {} : { tokensAfter: ran.tokensAfter }) } }
        })
      }
      if (ran.messages !== undefined && ran.usage) {
        const ended = await $.clock.now()
        await record($, {
          input: ran.usage.input_tokens,
          output: ran.usage.output_tokens,
          cacheRead: ran.usage.cache_read_input_tokens,
          cacheWrite: ran.usage.cache_creation_input_tokens,
          at: ended,
          durationMs: ended - startedAt,
          turnId: 'compact',
          index: 0,
          agentId: e.agentId,
          kind: 'compact',
          model: await $.session.model(),
          stopReason: null,
        })
        if (inFlight === 0) await settleLedger($)
      }
    } catch {
      // best effort
    }
    return ran
   }).catch(($, e, next) => next(e))

  // A turn's end: settle anything the ledger added late, and keep history current.
  on('turn.complete', async ($, e, next) => {
    const ran = await next(e)
    if (inFlight === 0) await settleLedger($)
    // A subagent's end too: one in the background may end after the main turn did.
    await saveSummary($)
    return ran
  })

  on('session.end', async ($, e, next) => {
    await saveSummary($, e.sessionId)
    // The process goes on under another session id: what it holds is not that session's.
    if (e.reason === 'clear' || e.reason === 'resume') {
      await serial(() => clearState($))
      $.ui.status(undefined)
    }
    return next(e)
  })

  on('command.run', { command: 'session-cost' }, async ($, e) => {
    const raw = e.args.trim()
    const [word = '', picked = '', ...rest] = raw.split(/\s+/)
    if (word.toLowerCase() === 'compact') {
      if (!isCompactOn) return { text: 'Session cost: compaction is off; turn on the plugin’s `compact` setting in /config.' }
      if (picked !== '') {
        // A command cannot be run from inside this hook, so /compact follows right after the reply.
        $.clock.after(COMPACT_DELAY_MS, async () => {
          const line = await runCompact($, picked, rest.join(' '))
          try {
            $.ui.toast(line)
          } catch {
            // The Compact tab holds the outcome too.
          }
        })
        return { text: `Session cost: compacting with ${shortModel(picked)}; a notice and the Compact tab say how it went.` }
      }
      await update($, view, () => 'compact')
      const opened = await $.ui.open({ id: PANE, title: TITLE })
      return { text: opened.isPlaced ? 'Session cost pane: compact view.' : `Session cost pane waits for a wider terminal (${opened.reason}).` }
    }
    const arg = raw.toLowerCase()
    if (arg === 'off' || arg === 'close' || arg === 'hide') {
      if (await isOpen($)) await $.ui.close({ id: PANE })
      return { text: 'Session cost pane closed.' }
    }
    if (arg === 'reset') {
      await reset($)
      return { text: 'Session cost: this session’s request list and totals were cleared.' }
    }
    if (arg === 'stats' && !isStatsOn) {
      return { text: 'Session cost: stats are off; turn on the plugin’s `stats` setting in /config.' }
    }
    if ((arg !== 'compact' && (VIEWS as readonly string[]).includes(arg)) || arg === 'days') {
      const target: CostView = arg === 'days' ? 'history' : (arg as CostView)
      await update($, view, () => target)
      const opened = await $.ui.open({ id: PANE, title: TITLE })
      return { text: opened.isPlaced ? `Session cost pane: ${target} view.` : `Session cost pane waits for a wider terminal (${opened.reason}).` }
    }
    if (arg === 'on' || arg === 'open' || arg === 'show') {
      const opened = await $.ui.open({ id: PANE, title: TITLE })
      return { text: opened.isPlaced ? 'Session cost pane opened.' : `Session cost pane waits for a wider terminal (${opened.reason}).` }
    }
    if (arg !== '' && arg !== 'toggle') {
      return { text: `Unknown argument "${arg}". Use: on, off, requests, models, history${isStatsOn ? ', stats' : ''}${isCompactOn ? ', compact' : ''} or reset.` }
    }
    return { text: await toggle($) }
  }).catch(async () => ({ text: 'Session cost: the command failed; see the debug log.' }))

  // The chip above the prompt; its Button carries the keyboard toggle.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!isBandOn || e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const button = <Button key="session-cost-toggle" label="usage" plain action={toggleAction} onPress={() => toggle($)} />
    // Collapsed: nothing is on screen, so skip the reads and the cost text, but keep
    // the Button mounted, since its keyboard chord only works while it is mounted.
    if (e.props.isCollapsed) {
      const below = await next(e)
      return (
        <Box flexDirection="column">
          <Box key="session-cost-chip" flexDirection="row">{button}</Box>
          {below}
        </Box>
      )
    }
    const [t, l] = await Promise.all([read($, totals), read($, ledger)])
    const below = await next(e)
    const spent = usd(l ? shownUsd(l) : (t?.ledgerUsd ?? 0))
    const chip = (
      <Box key="session-cost-chip" flexDirection="row" gap={1}>
        <Text dimColor>
          {spent} · {t?.requests ?? 0} req · {count(t ? tokenSum(t) : 0)} tok
        </Text>
        {button}
      </Box>
    )
    return (
      <Box flexDirection="column">
        {chip}
        {below}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const [rows, t0, l, v, d0, version, st, cs] = await Promise.all([read($, requests), read($, totals), read($, ledger), read($, view), read($, days), installedVersion($), isStatsOn ? read($, stats) : undefined, isCompactOn ? read($, compact) : undefined])
    const sessionDays = d0 ?? {}
    const t = t0 ?? emptyTotals()
    // A view kept by an older version falls back: the removed Version tab to Requests, Days to History.
    const mode = shownView(v)
    const sessionUsd = l ? shownUsd(l) : t.ledgerUsd
    const unattributed = sessionUsd - t.ledgerUsd

    const tabs = (
      <Box flexDirection="row" flexWrap="wrap" gap={1}>
        <Box flexShrink={0}>
          <Button key="view:requests" hotkey="r" variant={mode === 'requests' ? 'primary' : 'secondary'} onPress={() => update($, view, () => 'requests')}>
            Requests
          </Button>
        </Box>
        <Box flexShrink={0}>
          <Button key="view:models" hotkey="m" variant={mode === 'models' ? 'primary' : 'secondary'} onPress={() => update($, view, () => 'models')}>
            Models
          </Button>
        </Box>
        <Box flexShrink={0}>
          <Button key="view:history" hotkey="h" variant={mode === 'history' ? 'primary' : 'secondary'} onPress={() => update($, view, () => 'history')}>
            History
          </Button>
        </Box>
        {isStatsOn ? (
          <Box flexShrink={0}>
            <Button key="view:stats" hotkey="s" variant={mode === 'stats' ? 'primary' : 'secondary'} onPress={() => update($, view, () => 'stats')}>
              Stats
            </Button>
          </Box>
        ) : null}
        {isCompactOn ? (
          <Box flexShrink={0}>
            <Button key="view:compact" hotkey="c" variant={mode === 'compact' ? 'primary' : 'secondary'} onPress={() => update($, view, () => 'compact')}>
              Compact
            </Button>
          </Box>
        ) : null}
      </Box>
    )

    const header = (
      <Box flexDirection="column">
        <Text>
          <Text weight="bold" color="claude">{usd(sessionUsd)}</Text>
          <Text dimColor> /cost</Text>
          <Text>  est {usd(t.estUsd)}{t.hasUnpriced ? '+' : ''}</Text>
          <Text dimColor>  {t.requests} req</Text>
          {version !== null ? <Text dimColor>  · v{version}</Text> : null}
        </Text>
        <Text tabular>
          in {count(t.input)} · out {count(t.output)} · cache r {count(t.cacheRead)} · w {count(t.cacheWrite)}
          {t.cacheWrite1h !== undefined ? ` (1h ${count(t.cacheWrite1h)})` : ''}
        </Text>
        <Text dimColor>
          cache hit {percent(cacheHit(t))} · main {t.byKind.main} · sub {t.byKind.subagent} · compact {t.byKind.compact}
          {Math.abs(unattributed) >= 0.00005 ? ` · unattributed ${usd(unattributed)}` : ''}
        </Text>
      </Box>
    )

    let body
    if (mode === 'requests') {
      const list = (rows ?? []).slice(-DRAWN_ROWS).reverse()
      const isMultiDay = list.some(r => dayKey(r.at) !== dayKey(list[0]?.at ?? r.at))
      // Elapsed-time bars are scaled to the slowest request drawn.
      const maxMs = list.reduce((m, r) => Math.max(m, r.durationMs), 0)
      const barWidth = 7
      body =
        list.length === 0 ? (
          <Text dimColor>No requests yet. Every model request of this session will be listed here.</Text>
        ) : (
          <Box flexDirection="column">
            {list.flatMap((r, i) => {
              const day = dayKey(r.at)
              const newer = list[i - 1]
              // Newest first: a row from another day than the one above it opens that day.
              const opensDay = newer === undefined ? isMultiDay : dayKey(newer.at) !== day
              const separator =
                opensDay ? (
                  <Text key={`day:${day}:${r.seq}`} dimColor>
                    ── {dayLabel(day)} ──
                  </Text>
                ) : null
              const who = r.kind === 'main' ? 'main' : r.kind === 'compact' ? 'compact' : `sub:${(r.agentId ?? '').slice(0, 6)}`
              const bar = durationBar(r.durationMs, maxMs, barWidth)
              // Cache reads in green and writes in red, each more vivid the larger its share of the prompt.
              const prompt = r.input + r.cacheRead + r.cacheWrite
              const readColor = heatColor(CACHE_READ_RAMP, heatLevel(r.cacheRead, prompt))
              const writeColor = heatColor(CACHE_WRITE_RAMP, heatLevel(r.cacheWrite, prompt))
              const ledgerText = r.ledgerUsd === null ? '…' : `${r.isApprox ? '~' : ''}${usd(r.ledgerUsd)}`
              const entry = (
                <Box key={`req:${r.seq}`} flexDirection="column">
                  <Text wrap="truncate-end">
                    <Text dimColor>#{r.seq} {clockTime(r.at)}</Text> {shortModel(r.model)}{r.effort === undefined ? null : <Text dimColor> {String(r.effort)}</Text>} <Text color={r.kind === 'main' ? undefined : 'warning'}>{who}</Text>
                    {r.durationMs > 0 ? (
                      <Text>
                        {' '}
                        <Text color="inverseText" backgroundColor={r.durationMs === maxMs && list.length > 1 ? 'warning' : 'suggestion'}>{bar.label.slice(0, bar.filled)}</Text>
                        <Text color="text" backgroundColor="subtle">{bar.label.slice(bar.filled)}</Text>
                      </Text>
                    ) : (
                      <Text dimColor> {duration(r.durationMs)}</Text>
                    )}
                    {r.tools !== undefined && r.tools.length > 0 ? (
                      // What it called says more than `tool_use`; any other stop reason stays beside it.
                      <Text dimColor>{r.stopReason && r.stopReason !== 'tool_use' ? ` ${r.stopReason}` : ''} → {toolList(r.tools)}</Text>
                    ) : (
                      <Text dimColor>{r.stopReason ? ` ${r.stopReason}` : ''}</Text>
                    )}
                  </Text>
                  <Text wrap="truncate-end" tabular>
                    {'  '}in {padStart(count(r.input), 5)} out {padStart(count(r.output), 5)}{' '}
                    <Text color={readColor} dimColor={readColor === undefined}>cr {padStart(count(r.cacheRead), 5)}</Text>{' '}
                    <Text color={writeColor} dimColor={writeColor === undefined}>cw {padStart(count(r.cacheWrite), 5)}</Text>
                    {r.cacheWrite1h !== undefined && r.cacheWrite > 0 ? <Text dimColor>{ttlLabel(r.cacheWrite, r.cacheWrite1h)}</Text> : null}
                    {'  '}<Text color="success">{ledgerText}</Text>
                    <Text dimColor> / est {usd(r.estUsd)}</Text>
                  </Text>
                </Box>
              )
              return separator ? [separator, entry] : [entry]
            })}
            {(rows ?? []).length > DRAWN_ROWS || t.requests > (rows ?? []).length ? (
              <Text dimColor>
                Showing the newest {Math.min(DRAWN_ROWS, (rows ?? []).length)} of {t.requests}; totals include all.
              </Text>
            ) : null}
          </Box>
        )
    } else if (mode === 'models') {
      const models = Object.entries(t.byModel).sort((a, b) => b[1].ledgerUsd + b[1].estUsd - (a[1].ledgerUsd + a[1].estUsd))
      const nameWidth = Math.min(18, Math.max(8, ...models.map(([m]) => shortModel(m).length)))
      body =
        models.length === 0 ? (
          <Text dimColor>No requests yet.</Text>
        ) : (
          <Box flexDirection="column">
            {models.map(([m, s]) => (
              <Box key={`model:${m}`} flexDirection="column">
                <Text wrap="truncate-end">
                  <Text weight="bold">{padEnd(shortModel(m), nameWidth)}</Text> {padStart(String(s.requests), 4)} req  <Text color="success">{usd(s.ledgerUsd)}</Text>
                  <Text dimColor> / est {usd(s.estUsd)}</Text>
                </Text>
                <Text wrap="truncate-end" dimColor tabular>
                  {'  '}in {count(s.input)} · out {count(s.output)} · cr {count(s.cacheRead)} · cw {count(s.cacheWrite)}
                  {s.cacheWrite1h !== undefined ? ` (1h ${count(s.cacheWrite1h)})` : ''} · hit {percent(cacheHit(s))}
                </Text>
              </Box>
            ))}
          </Box>
        )
    } else if (mode === 'stats') {
      const sum = summarize(st ?? emptyStats())
      const parts: Array<[string, keyof CostParts]> = [
        ['input', 'input'],
        ['output', 'output'],
        ['cache read', 'read'],
        ['write 5m', 'write5m'],
        ['write 1h', 'write1h'],
        ['write ?', 'writeUnknown'],
      ]
      const share = (x: number) => (sum.totalUsd > 0 ? percent(x / sum.totalUsd) : '—')
      const g = sum.gaps
      const kinds = (['main', 'subagent', 'compact'] as const).filter(k => sum.byKind[k] > 0)
      body =
        sum.requests === 0 ? (
          <Text dimColor>No requests yet. Stats gather from the next request on.</Text>
        ) : (
          <Box flexDirection="column" gap={1}>
            <Box key="stats:cost" flexDirection="column">
              <Text weight="bold">Cost breakdown <Text dimColor>(estimate {usd(sum.totalUsd)})</Text></Text>
              {parts
                .filter(([, key]) => sum.usd[key] > 0)
                .map(([label, key]) => (
                  <Text key={`cost:${key}`} tabular>
                    {'  '}{padEnd(label, 11)} <Text color="success">{padStart(usd(sum.usd[key]), 9)}</Text> <Text dimColor>{padStart(share(sum.usd[key]), 5)}</Text>
                  </Text>
                ))}
            </Box>
            <Box key="stats:ttl" flexDirection="column">
              <Text weight="bold">Cache TTL</Text>
              <Text tabular>
                {'  '}writes 1h {count(sum.write1h)} · 5m {count(sum.write5m)}{sum.writeUnknown > 0 ? ` · ? ${count(sum.writeUnknown)}` : ''}
              </Text>
              <Text tabular>
                {'  '}hit {percent(sum.hit)}
                {kinds.map(k => ` · ${k === 'subagent' ? 'sub' : k} ${percent(sum.hitByKind[k] ?? 0)}`).join('')}
              </Text>
              <Text tabular>
                {'  '}1h premium {usd(sum.premium1hUsd)}
              </Text>
              {!isTtlSplitOn ? <Text dimColor>  The 1h/5m split needs the cacheTtlSplit setting; writes count as unknown.</Text> : null}
            </Box>
            <Box key="stats:gaps" flexDirection="column">
              <Text weight="bold">Idle gaps <Text dimColor>(main thread, start to start)</Text></Text>
              <Text tabular>
                {'  '}&lt;5m {g.under5m} · 5–60m {g.to60m} · &gt;60m {g.over60m}
              </Text>
              <Text tabular>
                {'  '}kept by 1h {g.kept1h} <Text dimColor>(saved ~{usd(sum.savedUsd)})</Text> · expired after 5m {g.expired5m} · misses seen {g.missesSeen}
              </Text>
              <Text tabular>
                {'  '}1h net <Text color={sum.net1hUsd >= 0 ? 'success' : 'error'}>{sum.net1hUsd >= 0 ? '+' : '−'}{usd(Math.abs(sum.net1hUsd))}</Text>
                <Text dimColor> saved minus premium</Text>
              </Text>
            </Box>
            <Box key="stats:requests" flexDirection="column">
              <Text weight="bold">Requests</Text>
              <Text tabular>
                {'  '}{sum.requests} · {kinds.map(k => `${k === 'subagent' ? 'sub' : k} ${sum.byKind[k]}`).join(' · ')} · avg {count(sum.avgTokens)} tok
              </Text>
              <Text tabular>
                {'  '}duration p50 {duration(sum.p50Ms)} · p90 {duration(sum.p90Ms)} · max {duration(sum.maxMs)}
              </Text>
              {sum.topModels.map(([m, x]) => (
                <Text key={`smodel:${m}`} wrap="truncate-end" tabular>
                  {'  '}{padEnd(shortModel(m), 14)} {padStart(String(x.requests), 4)} req <Text color="success">{padStart(usd(x.usd), 9)}</Text>
                </Text>
              ))}
              {sum.topTools.length > 0 ? (
                <Text wrap="truncate-end" dimColor>
                  {'  '}tools {sum.topTools.map(([name, n]) => `${toolList([name])} ${n}`).join(' · ')}
                </Text>
              ) : null}
            </Box>
          </Box>
        )
    } else if (mode === 'compact') {
      const state = cs ?? {}
      const now = await $.clock.now()
      const sessionModel = await $.session.model()
      let usage
      try {
        usage = await $.session.usage()
      } catch {
        usage = undefined
      }
      const cache = usage?.promptCache
      const candidates = parseModels(compactModels, sessionModel)
      const chosen = candidates.find(m => state.model !== undefined && isSameModel(m, state.model)) ?? sessionModel
      const summary = summaryTokens(rows ?? [])
      const context = contextTokens(usage?.context?.tokens ?? cache?.recacheTokens, rows ?? [], state.baseTokens ?? 0, state.last?.tokensAfter)
      const base = Math.min(state.baseTokens ?? context, context)
      const ttl = cache?.ttl ?? '5m'
      const isWarm = cache?.isWarm === true
      const predictions = predict({ context, base, summary, sessionModel, isWarm, ttl, candidates })
      const picked = predictions.find(p => p.model === chosen)
      const left = cache?.expiresAt !== undefined && cache.expiresAt > now ? ` · ${Math.ceil((cache.expiresAt - now) / 60_000)}m left` : ''
      const window = usage?.context?.window
      const nameWidth = Math.min(18, Math.max(8, ...candidates.map(m => shortModel(m).length)))
      body =
        context === 0 ? (
          <Text dimColor>No requests yet. The prediction needs the size of the conversation, known after the first request.</Text>
        ) : (
          <Box flexDirection="column" gap={1}>
            <Box key="compact:context" flexDirection="column">
              <Text tabular>
                <Text weight="bold">Context</Text> {count(context)}{window ? ` of ${count(window)}` : ''} · base ~{count(base)} · after ~{count(base + summary)}
              </Text>
              <Text dimColor>
                cache {cache === undefined ? 'state unknown, counted as cold' : isWarm ? `warm · ${ttl}${left}` : `cold · ${ttl}`}
              </Text>
            </Box>
            <Box key="compact:with" flexDirection="column">
              <Text weight="bold">Compact with <Text dimColor>(estimates)</Text></Text>
              {predictions.map((p, i) => (
                <Box key={`compact:with:${p.model}`} flexDirection="row" gap={1}>
                  <Button
                    key={`compact:model:${p.model}`}
                    {...(i < 9 ? { hotkey: String(i + 1) } : {})}
                    variant={p.model === chosen ? 'primary' : 'secondary'}
                    onPress={() => update($, compact, old => ({ ...(old ?? {}), model: p.model }))}
                  >
                    {padEnd(shortModel(p.model), nameWidth)}
                  </Button>
                  <Text tabular>
                    <Text color="success">{padStart(usd(p.compactUsd), 8)}</Text>
                    <Text dimColor>{p.isSession ? (isWarm ? '  session model, reads its cache' : '  session model, cache cold') : '  reads the conversation uncached'}</Text>
                  </Text>
                </Box>
              ))}
            </Box>
            <Box key="compact:switch" flexDirection="column">
              <Text weight="bold">Switch to <Text dimColor>(first request’s prompt; net of compacting with {shortModel(chosen)})</Text></Text>
              <Text dimColor tabular>
                {padEnd('Model', nameWidth)} {padStart('now', 9)} {padStart('after', 9)} {padStart('net', 9)}   per request
              </Text>
              {predictions.map(p => {
                const net = p.switchNowUsd === null || p.switchAfterUsd === null || !picked || picked.compactUsd === null ? null : p.switchNowUsd - p.switchAfterUsd - picked.compactUsd
                return (
                  <Text key={`compact:switch:${p.model}`} wrap="truncate-end" tabular>
                    <Text weight={p.isSession ? 'bold' : undefined}>{padEnd(shortModel(p.model), nameWidth)}</Text> {padStart(usd(p.switchNowUsd), 9)} {padStart(usd(p.switchAfterUsd), 9)}{' '}
                    <Text color={net === null ? undefined : net >= 0 ? 'success' : 'error'}>{padStart(net === null ? '?' : `${net >= 0 ? '+' : '−'}${usd(Math.abs(net))}`, 9)}</Text>
                    <Text dimColor>   {usd(p.perRequestNowUsd)} → {usd(p.perRequestAfterUsd)}{p.isSession ? '  current' : ''}</Text>
                  </Text>
                )
              })}
            </Box>
            <Box key="compact:act" flexDirection="column">
              <Box flexDirection="row">
                <Button key="compact:run" hotkey="x" variant="primary" onPress={() => runCompact($, chosen)}>
                  Compact with {shortModel(chosen)}
                </Button>
              </Box>
              {state.note !== undefined ? <Text color="warning">{state.note}</Text> : null}
              {state.last !== undefined ? (
                <Text dimColor>
                  Last: {clockTime(state.last.at)} with {shortModel(state.last.model)} · est {usd(state.last.usd)}
                  {state.last.tokensBefore !== undefined ? ` · ${count(state.last.tokensBefore)}${state.last.tokensAfter !== undefined ? ` → ${count(state.last.tokensAfter)}` : ''} tok` : ''}
                </Text>
              ) : null}
              <Text dimColor>
                {isSameModel(chosen, sessionModel)
                  ? 'The session’s model compacts as /compact does.'
                  : `The mod sends the conversation to ${shortModel(chosen)} and puts its summary in the conversation’s place.`}{' '}
                Switch afterwards with /model. Token counts are taken as equal on every model.
              </Text>
            </Box>
          </Box>
        )
    } else {
      const now = await $.clock.now()
      const history = await loadHistory($)
      const currentId = await $.session.id()
      // This session from its live days, never from its own saved summary.
      const others = history.filter(s => s.id !== currentId)
      const sessions: DayMap[] = [...others.map(summaryDays), sessionDays]
      const window = (keys: readonly string[]) => {
        const sums = sessions.map(dm => sumDays(dm, keys)).filter(x => x.requests > 0 || dayUsd(x) !== 0)
        return {
          spent: sums.reduce((a, x) => a + dayUsd(x), 0),
          reqs: sums.reduce((a, x) => a + x.requests, 0),
          toks: sums.reduce((a, x) => a + tokenSum(x), 0),
          sessions: sums.length,
        }
      }

      const line = (label: string, w: { spent: number; reqs: number; toks: number; sessions: number }) => (
        <Text key={`hist:${label}`} wrap="truncate-end" tabular>
          {padEnd(label, 14)} <Text color="success">{padStart(usd(w.spent), 9)}</Text>  {padStart(String(w.reqs), 5)} req  {padStart(count(w.toks), 6)} tok
          <Text dimColor>  {w.sessions} session{w.sessions === 1 ? '' : 's'}</Text>
        </Text>
      )
      const recent = others.sort((a, b) => b.lastAt - a.lastAt).slice(0, 10)
      const today = dayKey(now)
      const keys = dayKeysBack(now, historyDays).filter(k => window([k]).sessions > 0)
      const spans = Object.values(sessionDays).filter(x => x.requests > 0).length
      body = (
        <Box flexDirection="column">
          {line('This session', { spent: l ? sessionSpend(l) : t.ledgerUsd, reqs: t.requests, toks: tokenSum(t), sessions: 1 })}
          {line('Today', window(dayKeysBack(now, 1)))}
          {line('Last 7 days', window(dayKeysBack(now, 7)))}
          {line(`Last ${historyDays} days`, window(dayKeysBack(now, historyDays)))}
          <Box key="hist:days" flexDirection="column" marginTop={1}>
            <Text weight="bold">By day</Text>
            {keys.length === 0 ? (
              <Text dimColor>No spend recorded in the last {historyDays} days.</Text>
            ) : (
              <Box flexDirection="column">
                <Text dimColor tabular>
                  {padEnd('Day', 12)} {padStart('this session', 18)}   {padStart('all sessions', 18)}
                </Text>
                {keys.map(k => {
                  const mine = sessionDays[k]
                  const all = window([k])
                  const mineText = mine && (mine.requests > 0 || dayUsd(mine) !== 0) ? `${padStart(usd(dayUsd(mine)), 9)} ${padStart(String(mine.requests), 4)} req` : padStart('—', 18)
                  return (
                    <Text key={`day:${k}`} wrap="truncate-end" tabular>
                      <Text weight={k === today ? 'bold' : undefined}>{padEnd(dayLabel(k), 12)}</Text> <Text color="success">{mineText}</Text>
                      {'   '}{padStart(usd(all.spent), 9)} {padStart(String(all.sessions), 3)} sess
                      {k === today ? <Text dimColor>  today</Text> : null}
                    </Text>
                  )
                })}
                {spans > 1 && <Text dimColor>This session spans {spans} days.</Text>}
              </Box>
            )}
          </Box>
          {recent.length > 0 && (
            <Box flexDirection="column" marginTop={1}>
              <Text weight="bold">Recent sessions</Text>
              {recent.map(s => (
                <Text key={`sess:${s.id}`} wrap="truncate-end" dimColor tabular>
                  {stamp(s.lastAt)} {padStart(usd(s.ledgerUsd), 9)} {padStart(String(s.requests), 5)} req {s.id.slice(0, 8)}
                </Text>
              ))}
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        {tabs}
        {header}
        {body}
      </Box>
    )
  })
}
