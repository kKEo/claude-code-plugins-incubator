import type { Tokens } from '../types'

/** USD per million tokens. */
export type Price = {
  input: number
  output: number
  cacheRead: number
  /** 5-minute cache writes. */
  cacheWrite: number
  /** 1-hour cache writes. */
  cacheWrite1h: number
}

/** Input/output list prices; cache prices where they differ from the usual ratios. */
type Seed = {
  input: number
  output: number
  cacheRead?: number
  cacheWrite?: number
  /** A higher rate for requests whose prompt is over `over` tokens; cache prices keep their ratios. */
  long?: { over: number; input: number; output: number }
}

/**
 * Anthropic first-party list prices (claude-api skill table, cached 2026-11-03).
 * Longest prefix wins, so `claude-opus-5-5` is matched before `claude-opus-5`.
 */
const SEEDS: Record<string, Seed> = {
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2 },
  'claude-mythos-5-2': { input: 8, output: 40, cacheRead: 0.2 },
  'claude-fable-5-1': { input: 10, output: 50, cacheRead: 0.25 },
  'claude-mythos-5-1': { input: 10, output: 50, cacheRead: 0.25 },
  'claude-fable-5': { input: 10, output: 50 },
  'claude-mythos-5': { input: 10, output: 50 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
  'claude-opus-4-7': { input: 5, output: 25 },
  'claude-opus-4-6': { input: 5, output: 25 },
  'claude-opus-4-5': { input: 5, output: 25 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-sonnet-4-6': { input: 3, output: 15 },
  'claude-sonnet-4-5': { input: 3, output: 15 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, long: { over: 100_000, input: 0.5, output: 2.5 } },
  'claude-haiku-4-5': { input: 1, output: 5 },
}

const CACHE_READ_RATIO = 0.1
const CACHE_WRITE_RATIO = 1.25
const CACHE_WRITE_1H_RATIO = 2

const PREFIXES = Object.keys(SEEDS).sort((a, b) => b.length - a.length)

/** `us.anthropic.claude-opus-5-5-20260101-v1:0[1m]` → `claude-opus-5-5`-ish base for matching. */
export function normalizeModel(model: string): string {
  let id = model.toLowerCase().trim()
  id = id.replace(/\[[^\]]*\]$/, '')
  const at = id.indexOf('claude-')
  if (at > 0) id = id.slice(at)
  id = id.replace(/@.*$/, '').replace(/-v\d+(:\d+)?$/, '').replace(/-\d{8}$/, '')
  return id
}

function seedOf(model: string): Seed | undefined {
  const id = normalizeModel(model)
  const key = PREFIXES.find(p => id === p || id.startsWith(p + '-'))
  return key ? SEEDS[key] : undefined
}

function priceFrom(s: Seed): Price {
  return {
    input: s.input,
    output: s.output,
    cacheRead: s.cacheRead ?? s.input * CACHE_READ_RATIO,
    cacheWrite: s.cacheWrite ?? s.input * CACHE_WRITE_RATIO,
    cacheWrite1h: s.input * CACHE_WRITE_1H_RATIO,
  }
}

/** The model's base price; null for a model the table does not know. */
export function priceOf(model: string): Price | null {
  const s = seedOf(model)
  return s ? priceFrom(s) : null
}

/**
 * The price of one request whose prompt (input, cache read and cache write together) is
 * `promptTokens`: the base price, or the model's long-prompt rate past its limit.
 */
export function priceFor(model: string, promptTokens: number): Price | null {
  const s = seedOf(model)
  if (!s) return null
  return s.long && promptTokens > s.long.over ? priceFrom({ input: s.long.input, output: s.long.output }) : priceFrom(s)
}

/**
 * Estimated USD for one request; null when the model has no price. Cache writes are
 * priced at the 5-minute rate unless `cacheWrite1h` says how many were 1-hour, and a
 * prompt past the model's long-prompt limit at that rate.
 */
export function estimate(model: string, t: Tokens & { cacheWrite1h?: number }): number | null {
  const p = priceFor(model, t.input + t.cacheRead + t.cacheWrite)
  if (!p) return null
  const oneHour = Math.min(t.cacheWrite1h ?? 0, t.cacheWrite)
  const writes = (t.cacheWrite - oneHour) * p.cacheWrite + oneHour * p.cacheWrite1h
  return (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + writes) / 1_000_000
}
