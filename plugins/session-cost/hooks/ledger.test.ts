import { expect, test } from 'claude-code/testing'

function near(a: number | null | undefined, b: number, eps = 1e-9): boolean {
  return typeof a === 'number' && Math.abs(a - b) < eps
}

import type { RequestRow } from '../types'
import { MAX_ROWS, addRow, appendRow, applyLedger, carriedLedger, emptyTotals, sessionSpend, shownUsd, splitDelta, totalsFromSummary } from './ledger'

function row(seq: number, over: Partial<RequestRow> = {}): RequestRow {
  return {
    seq,
    at: seq,
    durationMs: 1,
    turnId: 't',
    index: seq,
    kind: 'main',
    model: 'claude-opus-5-5',
    input: 100,
    output: 10,
    cacheRead: 0,
    cacheWrite: 0,
    estUsd: 0.001,
    ledgerUsd: null,
    isApprox: false,
    stopReason: 'end_turn',
    ...over,
  }
}

test('one finished request takes the whole ledger delta, exactly', async () => {
  const shares = splitDelta([row(1)], [1], 0.05)
  expect(shares).toEqual([{ seq: 1, usd: 0.05, isApprox: false }])
})

test('overlapping requests share the delta by estimate, marked approximate, summing exactly', async () => {
  const rows = [row(1, { estUsd: 0.003 }), row(2, { estUsd: 0.001 })]
  const shares = splitDelta(rows, [1, 2], 0.08)
  expect(shares.map(s => s.isApprox)).toEqual([true, true])
  expect(near(shares[0]?.usd, 0.06)).toBe(true)
  expect(near(shares[1]?.usd, 0.02)).toBe(true)
  expect(near(shares.reduce((a, s) => a + s.usd, 0), 0.08, 1e-15)).toBe(true)
})

test('without a price for every row the split falls back to tokens', async () => {
  const rows = [row(1, { estUsd: null, input: 300, output: 0 }), row(2, { input: 100, output: 0 })]
  const shares = splitDelta(rows, [1, 2], 0.04)
  expect(near(shares[0]?.usd, 0.03)).toBe(true)
  expect(near(shares[1]?.usd, 0.01)).toBe(true)
})

test('applying a reading updates rows, totals and the ledger; a lower total means a restart', async () => {
  let totals = addRow(emptyTotals(), row(1))
  const first = applyLedger([row(1)], totals, { lastUsd: 0.5, sessionUsd: 0.5, pending: [1] }, 0.52)
  expect(near(first.rows[0]?.ledgerUsd, 0.02)).toBe(true)
  expect(near(first.totals.ledgerUsd, 0.02)).toBe(true)
  expect(near(first.totals.byModel['claude-opus-5-5']?.ledgerUsd, 0.02)).toBe(true)
  expect(first.ledger).toEqual({ lastUsd: 0.52, sessionUsd: 0.52, pending: [] })
  expect(first.shares.map(s => s.seq)).toEqual([1])
  expect(first.unattributedUsd).toBe(0)
  const idle = applyLedger(first.rows, first.totals, first.ledger, 0.53)
  expect(idle.shares).toEqual([])
  expect(near(idle.unattributedUsd, 0.01)).toBe(true)

  totals = addRow(first.totals, row(2))
  const restarted = applyLedger([...first.rows, row(2)], totals, { ...first.ledger, pending: [2] }, 0.01)
  expect(near(restarted.rows[1]?.ledgerUsd, 0.01)).toBe(true)
})

test('totals keep counting past the row cap', async () => {
  let rows: RequestRow[] = []
  let totals = emptyTotals()
  for (let i = 1; i <= MAX_ROWS + 5; i++) {
    rows = appendRow(rows, row(i))
    totals = addRow(totals, row(i))
  }
  expect(rows.length).toBe(MAX_ROWS)
  expect(rows[0]?.seq).toBe(6)
  expect(totals.requests).toBe(MAX_ROWS + 5)
  expect(totals.input).toBe((MAX_ROWS + 5) * 100)
})

test('a reset point survives ledger readings, and the session spend counts only what came after it', async () => {
  const ledger = { lastUsd: 0.52, sessionUsd: 0.52, pending: [1], resetUsd: 0.52 }
  const withShare = applyLedger([row(1)], addRow(emptyTotals(), row(1)), ledger, 0.54)
  expect(withShare.ledger.resetUsd).toBe(0.52)
  expect(near(sessionSpend(withShare.ledger), 0.02)).toBe(true)
  const unattributed = applyLedger([], emptyTotals(), { ...ledger, pending: [] }, 0.6)
  expect(unattributed.ledger.resetUsd).toBe(0.52)
  // A ledger saved by an older version has no reset point: all of /cost is the session's.
  expect(sessionSpend({ lastUsd: 0.5, sessionUsd: 0.5, pending: [] })).toBe(0.5)
})

test('a saved summary gives the running sums to go on from: whole when kept, else its flat counts', async () => {
  const day = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, requests: 5, estUsd: 0.4, ledgerUsd: 0.3, otherUsd: 0.1 }
  const flat = { startedAt: 1, lastAt: 2, ledgerUsd: 0.9, estUsd: 0.8, requests: 10, input: 2, output: 4, cacheRead: 6, cacheWrite: 8 }
  const old = totalsFromSummary({ ...flat, days: { '2027-01-13': day, '2027-01-14': day } })
  expect(old.requests).toBe(10)
  expect(old.cacheRead).toBe(6)
  expect(old.estUsd).toBe(0.8)
  // Only the shares its days still hold are attributed; the rest shows as unattributed.
  expect(near(old.ledgerUsd, 0.6)).toBe(true)
  expect(old.byKind).toEqual({ main: 0, subagent: 0, compact: 0 })
  expect(old.byModel).toEqual({})
  expect(totalsFromSummary(flat).ledgerUsd).toBe(0)

  const kept = addRow(addRow(emptyTotals(), row(1)), row(2, { kind: 'subagent' }))
  expect(totalsFromSummary({ ...flat, totals: kept })).toEqual(kept)
})

test('spend carried into a restarted process counts on, whether /cost came back or started over', async () => {
  // /cost came back with the session: the header keeps reading it.
  const back = { ...carriedLedger(5, 5), sessionUsd: 5.02 }
  expect(near(sessionSpend(back), 5.02)).toBe(true)
  expect(near(shownUsd(back), 5.02)).toBe(true)
  // /cost started over: the carried spend is added to what it reads.
  const over = { ...carriedLedger(0, 5), sessionUsd: 0.02 }
  expect(near(sessionSpend(over), 5.02)).toBe(true)
  expect(near(shownUsd(over), 5.02)).toBe(true)
  // After a reset the header still reads /cost, and the session's spend is what came since.
  const reset = { lastUsd: 5.02, sessionUsd: 5.02, pending: [], resetUsd: 5 }
  expect(shownUsd(reset)).toBe(5.02)
  expect(near(sessionSpend(reset), 0.02)).toBe(true)
})
