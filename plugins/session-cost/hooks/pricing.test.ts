import { expect, test } from 'claude-code/testing'

function near(a: number | null | undefined, b: number, eps = 1e-9): boolean {
  return typeof a === 'number' && Math.abs(a - b) < eps
}

import { estimate, normalizeModel, priceFor, priceOf } from './pricing'
import { count, shortModel, usd } from './format'

test('model ids are matched after stripping provider prefixes, dates and the context tag', async () => {
  expect(normalizeModel('us.anthropic.claude-opus-5-5-20260101-v1:0')).toBe('claude-opus-5-5')
  expect(normalizeModel('claude-sonnet-5-5[1m]')).toBe('claude-sonnet-5-5')
  expect(normalizeModel('claude-opus-4-5@20251101')).toBe('claude-opus-4-5')
  expect(shortModel('claude-haiku-5-5-20260301')).toBe('haiku-5-5')
})

test('the longest prefix wins and cache prices fall back to the usual ratios', async () => {
  expect(priceOf('claude-opus-5-5')?.input).toBe(4)
  expect(priceOf('claude-opus-5-5')?.cacheRead).toBe(0.2)
  expect(priceOf('claude-opus-5')?.input).toBe(5)
  expect(near(priceOf('claude-opus-5')?.cacheRead, 0.5)).toBe(true)
  expect(near(priceOf('claude-opus-5')?.cacheWrite, 6.25)).toBe(true)
  expect(priceOf('claude-fable-5-2')?.input).toBe(8)
  expect(priceOf('claude-fable-5-2')?.cacheRead).toBe(0.2)
  expect(priceOf('claude-fable-5-1')?.input).toBe(10)
  expect(priceOf('claude-sonnet-5-5')?.cacheRead).toBe(0.1)
  expect(priceOf('gpt-something')).toBe(null)
})

test('an estimate sums the four buckets at their prices', async () => {
  // Opus 5.5: 1M in = $4, 100k out = $2, 1M cache read = $0.20, 100k cache write = $0.50
  const usdEst = estimate('claude-opus-5-5', { input: 1_000_000, output: 100_000, cacheRead: 1_000_000, cacheWrite: 100_000 })
  expect(near(usdEst, 6.7)).toBe(true)
  expect(estimate('mystery-model', { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })).toBe(null)
})

test('1-hour cache writes are priced at twice the input price, the rest at the 5-minute rate', async () => {
  // Opus 5.5: 100k writes, 60k of them 1-hour: 60k × $8 + 40k × $5 per million = $0.68.
  const split = estimate('claude-opus-5-5', { input: 0, output: 0, cacheRead: 0, cacheWrite: 100_000, cacheWrite1h: 60_000 })
  expect(near(split, 0.68)).toBe(true)
  expect(near(priceOf('claude-opus-5-5')?.cacheWrite1h, 8)).toBe(true)
  // Unknown split: every write at the 5-minute rate, as before.
  expect(near(estimate('claude-opus-5-5', { input: 0, output: 0, cacheRead: 0, cacheWrite: 100_000 }), 0.5)).toBe(true)
})

test('numbers and dollars are compact', async () => {
  expect(count(950)).toBe('950')
  expect(count(1234)).toBe('1.2k')
  expect(count(3_400_000)).toBe('3.4M')
  expect(usd(0.00312)).toBe('$0.0031')
  expect(usd(1.2345)).toBe('$1.234')
  expect(usd(null)).toBe('?')
})

test('Haiku 5.5 takes its long-prompt rate once the prompt passes 100K tokens', async () => {
  expect(priceFor('claude-haiku-5-5', 100_000)?.input).toBe(0.1)
  expect(priceFor('claude-haiku-5-5', 100_001)?.input).toBe(0.5)
  expect(priceFor('claude-haiku-5-5', 100_001)?.output).toBe(2.5)
  expect(near(priceFor('claude-haiku-5-5', 100_001)?.cacheRead, 0.05)).toBe(true)
  expect(priceFor('claude-opus-5-5', 900_000)?.input).toBe(4)
  // 300k uncached input and 5k output: 300k × $0.50 + 5k × $2.50 per million.
  expect(near(estimate('claude-haiku-5-5', { input: 300_000, output: 5000, cacheRead: 0, cacheWrite: 0 }), 0.1625)).toBe(true)
})
