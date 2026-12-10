import { expect, test } from 'claude-code/testing'

import type { RequestRow } from '../types'
import { contextTokens, parseModels, predict, summaryMessage, summaryPrompt, summaryTokens, transcriptText } from './compact'

function near(a: number | null | undefined, b: number, eps = 1e-9): boolean {
  return typeof a === 'number' && Math.abs(a - b) < eps
}

function row(over: Partial<RequestRow>): RequestRow {
  return { seq: 1, at: 0, durationMs: 0, turnId: 't', index: 0, kind: 'main', model: 'claude-opus-5-5', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estUsd: 0, ledgerUsd: null, isApprox: false, stopReason: null, ...over }
}

test('the candidates start with the session model and name each model once', async () => {
  expect(parseModels('claude-haiku-5-5, claude-opus-5-5 sonnet', 'claude-opus-5-5[1m]')).toEqual(['claude-opus-5-5[1m]', 'claude-haiku-5-5', 'sonnet'])
  expect(parseModels('opus,haiku', 'claude-opus-5-5')).toEqual(['claude-opus-5-5', 'haiku'])
  expect(parseModels('', 'claude-fable-5-2')).toEqual(['claude-fable-5-2'])
})

const INPUT = { context: 300_000, base: 30_000, summary: 5000, sessionModel: 'claude-opus-5-5', isWarm: true, ttl: '5m' as const, candidates: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'mystery'] }

test('with a warm cache the session model compacts from its cache and other models read uncached', async () => {
  const [opus, sonnet, haiku, unknown] = predict(INPUT)
  // Opus 5.5: 300k × $0.20 cache read + 5k × $20 output.
  expect(near(opus?.compactUsd, 0.16)).toBe(true)
  expect(opus?.isSession).toBe(true)
  // Sonnet 5.5: 300k × $2 input + 5k × $10 output.
  expect(near(sonnet?.compactUsd, 0.65)).toBe(true)
  // Haiku 5.5 past 100K: 300k × $0.50 + 5k × $2.50.
  expect(near(haiku?.compactUsd, 0.1625)).toBe(true)
  expect(unknown?.compactUsd).toBe(null)
  expect(unknown?.switchNowUsd).toBe(null)
})

test('switching writes the whole context on the target now and only base plus summary after a compaction', async () => {
  const [opus, sonnet, haiku] = predict(INPUT)
  // Staying: the context is read from the cache; after, the base is read and the summary written.
  expect(near(opus?.switchNowUsd, 0.06)).toBe(true)
  expect(near(opus?.switchAfterUsd, (30_000 * 0.2 + 5000 * 5) / 1e6)).toBe(true)
  // Sonnet 5.5 at the 5-minute write rate, $2.50.
  expect(near(sonnet?.switchNowUsd, 0.75)).toBe(true)
  expect(near(sonnet?.switchAfterUsd, 0.0875)).toBe(true)
  // Haiku 5.5: the long-prompt rate now ($0.625 write), the base rate after ($0.125).
  expect(near(haiku?.switchNowUsd, 0.1875)).toBe(true)
  expect(near(haiku?.switchAfterUsd, 0.004375)).toBe(true)
  expect(near(sonnet?.perRequestNowUsd, 0.03)).toBe(true)
  expect(near(sonnet?.perRequestAfterUsd, 0.0035)).toBe(true)
})

test('a cold cache makes the session model re-write the context, at the 1-hour rate when that is its TTL', async () => {
  const [cold] = predict({ ...INPUT, isWarm: false })
  // 300k × $5 (5-minute write) + 5k × $20.
  expect(near(cold?.compactUsd, 1.6)).toBe(true)
  const [hour, sonnet] = predict({ ...INPUT, isWarm: false, ttl: '1h' })
  expect(near(hour?.switchNowUsd, 2.4)).toBe(true)
  expect(near(sonnet?.switchNowUsd, 1.2)).toBe(true)
})

test('the summary size follows the session’s own compactions', async () => {
  expect(summaryTokens([])).toBe(5000)
  expect(summaryTokens([row({ kind: 'compact', output: 4000 }), row({ kind: 'compact', output: 8000 }), row({ kind: 'main', output: 900 })])).toBe(6000)
})

test('the context size is the engine’s, else the newest main row’s prompt and reply', async () => {
  const rows = [row({ input: 1000, cacheRead: 90_000, cacheWrite: 2000, output: 500 }), row({ kind: 'subagent', agentId: 'a', input: 10 })]
  expect(contextTokens(120_000, rows, 30_000)).toBe(120_000)
  expect(contextTokens(undefined, rows, 30_000)).toBe(93_500)
  expect(contextTokens(undefined, [], 30_000)).toBe(0)
  const compacted = [...rows, row({ kind: 'compact', output: 6000 })]
  expect(contextTokens(undefined, compacted, 30_000)).toBe(36_000)
  expect(contextTokens(undefined, compacted, 30_000, 41_000)).toBe(41_000)
})

test('the summarizer prompt carries the person’s instructions and the transcript text keeps the newest part', async () => {
  expect(summaryPrompt()).not.toMatch(/Additional instructions/)
  expect(summaryPrompt(' keep the plan ')).toMatch(/Additional instructions from the user: keep the plan$/)
  expect(summaryMessage(' done \n')).toMatch(/compacted\. The summary below covers it\.\n\ndone$/)
  const text = transcriptText([
    { role: 'user', text: 'fix the bug' },
    { role: 'assistant', text: 'reading', toolUses: [{ tool: 'Read', text: 'file body' }] },
    { role: 'user', text: '', toolResults: [{ text: 'ok' }] },
  ])
  expect(text).toBe('user:\nfix the bug\n\nassistant:\nreading\n[tool Read] file body\n\nuser:\n[tool result] ok')
  expect(transcriptText([{ role: 'user', text: 'x'.repeat(50) }], 10)).toBe(`[earlier messages left out]\n${'x'.repeat(10)}`)
})
