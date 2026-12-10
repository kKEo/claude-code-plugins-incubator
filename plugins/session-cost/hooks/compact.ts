import type { RequestRow } from '../types'
import { normalizeModel, priceFor } from './pricing'

/** Summary size assumed before the session has compacted once, in tokens. */
export const DEFAULT_SUMMARY_TOKENS = 5000
/** Characters of transcript text sent when the summarizer is given it as text. */
export const MAX_TRANSCRIPT_CHARS = 3_000_000

const M = 1_000_000

/** The aliases `--model` takes, as the current models' ids, for pricing a model named by one. */
const ALIASES: Record<string, string> = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  fable: 'claude-fable-5-2',
}

/** The id a model name is priced by: an alias as its current model, anything else as given. */
export function pricedAs(model: string): string {
  return ALIASES[model.toLowerCase().trim()] ?? model
}

export function isSameModel(a: string, b: string): boolean {
  return normalizeModel(pricedAs(a)) === normalizeModel(pricedAs(b))
}

/**
 * The models offered for compacting and switching: the session's first, then the
 * `compactModels` setting's (split on commas and spaces), each once.
 */
export function parseModels(text: string, sessionModel: string): string[] {
  const names = [sessionModel, ...text.split(/[\s,]+/)].map(n => n.trim()).filter(n => n !== '')
  return names.filter((n, i) => names.findIndex(other => isSameModel(other, n)) === i)
}

export type PredictInput = {
  /** The conversation's size now, in tokens. */
  context: number
  /** What a compaction leaves besides the summary: system prompt, tools and memory. */
  base: number
  /** The summary's expected size. */
  summary: number
  sessionModel: string
  /** Whether the session model's prompt cache still holds the context. */
  isWarm: boolean
  ttl: '5m' | '1h'
  candidates: readonly string[]
}

/** One model's predicted costs in USD; null where the price table does not know it. */
export type Prediction = {
  model: string
  isSession: boolean
  /** Writing the summary with this model. */
  compactUsd: number | null
  /** The prompt of the first request on this model, switching now. */
  switchNowUsd: number | null
  /** The same after a compaction. */
  switchAfterUsd: number | null
  /** The cached prompt each later request reads, now and after a compaction. */
  perRequestNowUsd: number | null
  perRequestAfterUsd: number | null
}

/**
 * What compacting with, and switching to, each candidate would cost. The session's own
 * model reads its cache while it is warm; any other model meets the conversation uncached
 * when it summarizes and writes it to its own cache on its first request.
 */
export function predict(input: PredictInput): Prediction[] {
  const context = Math.max(0, input.context)
  const summary = Math.max(0, input.summary)
  const base = Math.max(0, Math.min(input.base, context))
  const after = base + summary
  return input.candidates.map(model => {
    const isSession = isSameModel(model, input.sessionModel)
    const now = priceFor(pricedAs(model), context)
    const then = priceFor(pricedAs(model), after)
    if (!now || !then) {
      return { model, isSession, compactUsd: null, switchNowUsd: null, switchAfterUsd: null, perRequestNowUsd: null, perRequestAfterUsd: null }
    }
    const write = (p: typeof now) => (input.ttl === '1h' ? p.cacheWrite1h : p.cacheWrite)
    const readOrWrite = input.isWarm ? now.cacheRead : write(now)
    return {
      model,
      isSession,
      compactUsd: (context * (isSession ? readOrWrite : now.input) + summary * now.output) / M,
      switchNowUsd: (context * (isSession ? readOrWrite : write(now))) / M,
      switchAfterUsd: (isSession ? base * (input.isWarm ? then.cacheRead : write(then)) + summary * write(then) : after * write(then)) / M,
      perRequestNowUsd: (context * now.cacheRead) / M,
      perRequestAfterUsd: (after * then.cacheRead) / M,
    }
  })
}

/** The summary size to expect: the mean output of the session's compactions, else the default. */
export function summaryTokens(rows: readonly RequestRow[]): number {
  const outputs = rows.filter(r => r.kind === 'compact' && r.agentId === undefined && r.output > 0).map(r => r.output)
  return outputs.length === 0 ? DEFAULT_SUMMARY_TOKENS : Math.round(outputs.reduce((a, b) => a + b, 0) / outputs.length)
}

/**
 * The conversation's size in tokens: the engine's figure when it has one, else from the
 * newest main-thread row (a request's prompt plus its reply; after a compaction, the size
 * it left or the base plus its summary). 0 before the first request.
 */
export function contextTokens(engine: number | undefined, rows: readonly RequestRow[], base: number, tokensAfter?: number): number {
  if (engine !== undefined && engine > 0) return engine
  const last = [...rows].reverse().find(r => r.agentId === undefined && r.kind !== 'subagent')
  if (!last) return 0
  if (last.kind === 'compact') return tokensAfter ?? base + last.output
  return last.input + last.cacheRead + last.cacheWrite + last.output
}

/** What the summarizer is asked, with the person's own instructions last. */
export function summaryPrompt(instructions?: string): string {
  const extra = instructions !== undefined && instructions.trim() !== '' ? `\n\nAdditional instructions from the user: ${instructions.trim()}` : ''
  return [
    'Write a summary of the conversation so far. It replaces the conversation, and the work continues from it alone, so keep everything needed to go on without asking again.',
    'Cover, in this order: the user\'s requests and intent, with their instructions and constraints in their own words; the key decisions and technical facts; the files read, created or changed, with paths and the code that matters; errors met and how they were fixed; what was being worked on last; the tasks still open and the next step.',
    'Answer with the summary only, as plain text. Call no tool.',
  ].join('\n\n') + extra
}

/** The message that stands in the transcript's place. */
export function summaryMessage(text: string): string {
  return `This session is being continued from an earlier conversation that was compacted. The summary below covers it.\n\n${text.trim()}`
}

type Message = { role: string; text: string; toolUses?: readonly { tool?: string; text?: string }[]; toolResults?: readonly { text?: string }[] }

/**
 * The transcript as text for a summarizer that cannot be handed the conversation itself:
 * each message's role, text, tool calls and results, the oldest dropped past `maxChars`.
 */
export function transcriptText(messages: readonly Message[], maxChars = MAX_TRANSCRIPT_CHARS): string {
  const parts = messages.map(m => {
    const tools = (m.toolUses ?? []).map(u => `[tool ${u.tool ?? '?'}]${u.text ? ` ${u.text}` : ''}`)
    const results = (m.toolResults ?? []).map(r => `[tool result] ${r.text ?? ''}`)
    return [`${m.role}:`, m.text, ...tools, ...results].filter(x => x !== '').join('\n')
  })
  let text = parts.join('\n\n')
  if (text.length > maxChars) text = `[earlier messages left out]\n${text.slice(text.length - maxChars)}`
  return text
}
