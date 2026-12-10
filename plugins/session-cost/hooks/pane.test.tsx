import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

/** A found element's children, as the bar test walks them (FoundElement types them as unknown). */
type Node = { type: string; props?: Record<string, unknown>; children: (Node | string)[] }

const PANE = {
  plugin: 'session-cost',
  component: 'Pane',
  requestId: 'session-cost',
  props: {
    title: 'Session cost',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const BAND = {
  plugin: 'session-cost',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 6,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 6 },
    view: {},
  },
} as const

/** The engine beneath the plugin: a /cost ledger the test moves, panes, store and clock. */
function engine(on: On, store: Record<string, unknown> = {}) {
  const state = { usd: 0.5, open: false, id: 'sess-1', stepMs: [] as number[], stepTools: [] as string[][], stepCache: [] as { read: number; write: number }[], now: 1_800_000_000_000, usage: {} as Record<string, unknown>, toasts: [] as string[] }
  const clock = mock.clock(on, { now: 1_800_000_000_000 })
  mock.store(on, store)
  on('command.register', () => ({ value: { command: 'session-cost' } }))
  on('ui.open', () => { state.open = true; return { value: { isPlaced: true } } })
  on('ui.close', () => { state.open = false; return { value: undefined } })
  on('ui.panes', () => ({ value: state.open ? [{ id: 'session-cost', title: 'Session cost', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => { state.toasts.push(String((e as { text?: unknown }).text ?? '')); return { value: undefined } })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: state.id }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  // A test adds what the engine reports beside the cost (context, promptCache).
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [], cost: { usd: state.usd }, ...state.usage } as never }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  // The engine's own band beneath the plugin: empty.
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
  on('turn.step', async function* (_, e) {
    // A test queues how long each request takes; the mocked clock moves by that much.
    const ms = state.stepMs.shift()
    if (ms !== undefined) await clock.set((state.now += ms))
    // The engine adds the response's cost to the ledger as it streams.
    state.usd += e.agentId ? 0.004 : 0.02
    // A test queues the tools each response calls; none queued is a plain answer.
    const tools = state.stepTools.shift() ?? []
    // A test queues what each request read from and wrote to the cache; the default is read-heavy.
    const cache = state.stepCache.shift() ?? { read: 40_000, write: 2000 }
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: tools.map(name => ({ name, input: {} })),
      stopReason: tools.length > 0 ? ('tool_use' as const) : ('end_turn' as const),
      usage: { model: e.agentId ? 'claude-haiku-5-5' : 'claude-opus-5-5', input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: cache.read, cache_creation_input_tokens: cache.write },
    }
  })
  return { state, clock }
}

async function step($: Engine, index: number, agentId?: string, effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | number) {
  const stream = $.turn.step({
    turnId: 'turn-1',
    index,
    model: 'claude-opus-5-5',
    messageCount: 3,
    ...(agentId ? { agentId } : {}),
    ...(effort === undefined ? {} : { effort }),
  })
  for await (const _ of stream) {
    // drain
  }
}

test('every request is recorded with its ledger share and estimate, and the pane shows them', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await step($, 1)
  await step($, 2, 'agent-abc123')
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    // Ledger total includes the 0.50 spent before the mod loaded; the rows hold only their own.
    expect(await ui.find({ type: 'Text', text: /\$0\.544/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /3 req/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /#1 / })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /sub:agent-/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /\$0\.020/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /est \$0\.029/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /unattributed \$0\.500/ })).toBeDefined()

    await ui.press({ key: 'view:models' })
    expect(await ui.find({ type: 'Text', text: /haiku-5-5/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /opus-5-5/ })).toBeDefined()

    await ui.press({ key: 'view:history' })
    expect(await ui.find({ type: 'Text', text: /This session/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Today/ })).toBeDefined()
    await ui.press({ key: 'view:requests' })
    await ui.unmount()
  }
})

test('a request row shows the effort it asked for, and none when it asked for none', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0, undefined, 'xhigh')
  await step($, 1, 'agent-abc123', 'low')
  await step($, 2)
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^#1 / }))?.text).toMatch(/opus-5-5 xhigh main/)
    expect((await ui.find({ type: 'Text', text: /^#2 / }))?.text).toMatch(/haiku-5-5 low sub:agent-/)
    expect((await ui.find({ type: 'Text', text: /^#3 / }))?.text).toMatch(/opus-5-5 main/)
    await ui.unmount()
  }
})

test('the chip above the prompt carries the toggle on the configured action', async ($, on) => {
  const { state } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /1 req/ })).toBeDefined()
  const button = await ui.find({ type: 'Button', key: 'session-cost-toggle' })
  expect(button?.props.action).toBe('app:toggleReplTab')
  await ui.press({ key: 'session-cost-toggle' })
  expect(state.open).toBe(true)
  await ui.press({ key: 'session-cost-toggle' })
  expect(state.open).toBe(false)
  await ui.unmount()
})

test('a collapsed band drops the cost text but keeps the toggle mounted', async ($, on) => {
  const { state } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, isCollapsed: true }, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /req/ })).toBeUndefined()
  const button = await ui.find({ type: 'Button', key: 'session-cost-toggle' })
  expect(button?.props.action).toBe('app:toggleReplTab')
  await ui.press({ key: 'session-cost-toggle' })
  expect(state.open).toBe(true)
  await ui.unmount()
})

test('the slash command toggles the pane, switches views and resets', async ($, on) => {
  const { state } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  const run = (args: string) =>
    $.command.run({ command: 'session-cost', args, origin: { kind: 'unclassified' }, presentation: { isFullscreen: true, columns: 160 } })

  expect((await run('')).text).toMatch(/opened/)
  expect(state.open).toBe(true)
  expect((await run('')).text).toMatch(/closed/)
  expect(state.open).toBe(false)
  expect((await run('models')).text).toMatch(/models view/)
  expect(state.open).toBe(true)

  expect((await run('reset')).text).toMatch(/cleared/)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /0 req/ })).toBeDefined()
  await ui.unmount()
})

test('after a reset, the saved history holds only what the session spent since', async ($, on) => {
  const { state } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const run = (args: string) =>
    $.command.run({ command: 'session-cost', args, origin: { kind: 'unclassified' }, presentation: { isFullscreen: true, columns: 160 } })
  const done = () => $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })

  await step($, 0)
  await done()
  await run('reset')
  await step($, 1)
  await done()

  // Seen from a later session, sess-1's saved row holds the one request after the reset.
  state.id = 'sess-2'
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'view:history' })
  const saved = await ui.find({ type: 'Text', text: /sess-1/ })
  expect(saved?.text).toMatch(/\$0\.020\s+1 req/)
  await ui.unmount()
})

test('a reset with no request after it leaves nothing in history', async ($, on) => {
  const { state } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })
  await $.command.run({ command: 'session-cost', args: 'reset', origin: { kind: 'unclassified' }, presentation: { isFullscreen: true, columns: 160 } })

  state.id = 'sess-2'
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'view:history' })
  expect(await ui.find({ type: 'Text', text: /This session/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /sess-1/ })).toBe(undefined)
  await ui.unmount()
})

/** A summary sess-1 saved in an earlier process: ten requests on Wed 13 Jan 2027. */
function savedSummary(ledgerUsd: number) {
  const counts = { input: 1000, output: 500, cacheRead: 90_000, cacheWrite: 3000 }
  return {
    ...counts,
    startedAt: new Date(2027, 0, 13, 9).getTime(),
    lastAt: new Date(2027, 0, 13, 10).getTime(),
    ledgerUsd,
    estUsd: 0.4,
    requests: 10,
    days: { '2027-01-13': { ...counts, requests: 10, estUsd: 0.4, ledgerUsd, otherUsd: 0 } },
  }
}

const turnDone = { turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' } as const

test('a restarted session goes on from its saved summary: earlier requests, days and spend stay', async ($, on) => {
  // /cost came back with the session: it reads the 0.50 the summary holds.
  const { state } = engine(on, { 'session:sess-1': savedSummary(0.5) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await $.turn.complete(turnDone)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /\$0\.520/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /11 req/ })).toBeDefined()
  // The new request numbers on from the ten before it; nothing is left unattributed.
  expect(await ui.find({ type: 'Text', text: /#11 / })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /unattributed/ })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: /Showing the newest 1 of 11/ })).toBeDefined()
  await ui.press({ key: 'view:history' })
  expect((await ui.find({ type: 'Text', text: /^This session/ }))?.text).toMatch(/\$0\.520\s+11 req/)
  expect((await ui.find({ type: 'Text', text: /Wed 13 Jan/ }))?.text).toMatch(/\$0\.500\s+10 req/)
  expect(await ui.find({ type: 'Text', text: /spans 2 days/ })).toBeDefined()
  await ui.unmount()

  // Seen from a later session, the saved entry holds the whole session, not the restart's part.
  state.id = 'sess-2'
  const later = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await later.press({ key: 'view:history' })
  expect((await later.find({ type: 'Text', text: /sess-1/ }))?.text).toMatch(/\$0\.520\s+11 req/)
  await later.unmount()
})

test('a restarted session whose /cost started over still counts the spend it carried', async ($, on) => {
  const { state } = engine(on, { 'session:sess-1': savedSummary(3) })
  state.usd = 0
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await step($, 1, 'agent-abc123')
  await $.turn.complete(turnDone)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // 3.00 carried + 0.02 main + 0.004 subagent.
  expect(await ui.find({ type: 'Text', text: /\$3\.024/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /12 req/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /unattributed/ })).toBe(undefined)
  await ui.unmount()

  state.id = 'sess-2'
  const later = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await later.press({ key: 'view:history' })
  expect((await later.find({ type: 'Text', text: /sess-1/ }))?.text).toMatch(/\$3\.024\s+12 req/)
  await later.unmount()
})

test('a second restart goes on from the sums saved whole, by kind and by model', async ($, on) => {
  const { state } = engine(on, { 'session:sess-1': savedSummary(0.5) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await step($, 1, 'agent-abc123')
  await $.turn.complete(turnDone)
  // The process ends; the next one starts with an empty state and the summary just saved.
  await $.session.end({ reason: 'resume', sessionId: 'sess-1', resume: { id: 'sess-1' } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await $.turn.complete(turnDone)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /13 req/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /main 2 · sub 1/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\$0\.544/ })).toBeDefined()
  await ui.press({ key: 'view:models' })
  expect(await ui.find({ type: 'Text', text: /haiku-5-5/ })).toBeDefined()
  await ui.unmount()
  expect(state.id).toBe('sess-1')
})

test('a subagent that ends after the main turn is saved at its own end', async ($, on) => {
  const { state } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await $.turn.complete(turnDone)
  await step($, 0, 'agent-abc123')
  await $.turn.complete({ ...turnDone, turnId: 'turn-2', agentId: 'agent-abc123' })

  state.id = 'sess-2'
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'view:history' })
  // The 0.50 spent before the mod loaded, the main request and the subagent's.
  expect((await ui.find({ type: 'Text', text: /sess-1/ }))?.text).toMatch(/\$0\.524\s+2 req/)
  await ui.unmount()
})

test('state another session left is dropped before the first request of the next', async ($, on) => {
  const { state } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await step($, 1)
  await $.turn.complete(turnDone)
  // The process goes on under another session id, with no end or start heard; /cost starts over.
  state.id = 'sess-2'
  state.usd = 0
  await step($, 0)
  await $.turn.complete(turnDone)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /1 req/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /#1 / })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /#2 / })).toBe(undefined)
  await ui.press({ key: 'view:history' })
  expect((await ui.find({ type: 'Text', text: /^This session/ }))?.text).toMatch(/\$0\.020\s+1 req/)
  expect((await ui.find({ type: 'Text', text: /sess-1/ }))?.text).toMatch(/\$0\.540\s+2 req/)
  await ui.unmount()
})

/** Local time on a January 2027 day, after the mocked clock's start in any time zone. */
const jan = (d: number, h: number) => new Date(2027, 0, d, h).getTime()

test('a session that crosses midnight is split by day in History, and the old days view lands there', async ($, on) => {
  // An older session saved before days were kept: it counts whole on its last day.
  const old = { startedAt: jan(16, 9), lastAt: jan(16, 10), ledgerUsd: 1, estUsd: 1, requests: 5, input: 1, output: 1, cacheRead: 1, cacheWrite: 1 }
  const { clock } = engine(on, { 'session:old': old })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.set(jan(15, 23))
  await step($, 0)
  await clock.set(jan(16, 1))
  await step($, 1)
  await step($, 2)
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })

  const run = (args: string) =>
    $.command.run({ command: 'session-cost', args, origin: { kind: 'unclassified' }, presentation: { isFullscreen: true, columns: 160 } })
  expect((await run('days')).text).toMatch(/history view/)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const sat = await ui.find({ type: 'Text', text: /Sat 16 Jan/ })
    expect(sat?.text).toMatch(/\$0\.040\s+2 req\s+\$1\.040\s+2 sess/)
    expect(sat?.text).toMatch(/today/)
    expect((await ui.find({ type: 'Text', text: /Fri 15 Jan/ }))?.text).toMatch(/\$0\.020\s+1 req\s+\$0\.020\s+1 sess/)
    expect(await ui.find({ type: 'Text', text: /spans 2 days/ })).toBeDefined()

    expect(await ui.find({ type: 'Text', text: /^By day$/ })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^Today/ }))?.text).toMatch(/\$1\.040\s+7 req/)
    expect((await ui.find({ type: 'Text', text: /^Last 7 days/ }))?.text).toMatch(/\$1\.060\s+8 req/)

    await ui.press({ key: 'view:requests' })
    expect(await ui.find({ type: 'Text', text: /── Fri 15 Jan ──/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /── Sat 16 Jan ──/ })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'view:days' })).toBeUndefined()
    await ui.press({ key: 'view:history' })
    await ui.unmount()
  }
})

test('each request row carries a 7-cell bar scaled to the slowest request, with its duration on it', async ($, on) => {
  const { state } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  state.stepMs.push(1000, 4000, 2000)
  await step($, 0)
  await step($, 1)
  await step($, 2)
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const bar = async (seq: number) => {
      const row = await ui.find({ type: 'Text', text: new RegExp(`^#${seq} `) })
      const kids = (row?.children ?? []) as (Node | string)[]
      const strip = kids.find(c => typeof c !== 'string' && c.type === 'Text' && c.children.some(cc => typeof cc !== 'string' && cc.props?.backgroundColor))
      const [fill, track] = (typeof strip === 'string' ? [] : strip?.children ?? []).filter((c): c is Node => typeof c !== 'string')
      const text = (el: typeof fill) => (typeof el === 'string' || !el ? undefined : el.children.join(''))
      return { fill: text(fill), track: text(track), color: fill?.props?.backgroundColor, trackColor: track?.props?.backgroundColor }
    }
    // #2 is the slowest (4.0s): full and highlighted.
    expect(await bar(2)).toEqual({ fill: '   4.0s', track: '', color: 'warning', trackColor: 'subtle' })
    expect(await bar(3)).toEqual({ fill: '   2', track: '.0s', color: 'suggestion', trackColor: 'subtle' })
    expect(await bar(1)).toEqual({ fill: '  ', track: ' 1.0s', color: 'suggestion', trackColor: 'subtle' })
    await ui.unmount()
  }
})

test('a request with no measured time shows no bar', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(JSON.stringify(await ui.find({ type: 'Text', text: /^#1 / }))).not.toContain('backgroundColor')
  await ui.unmount()
})

test('a request that called tools names them in place of the bare stop reason', async ($, on) => {
  const { state } = engine(on)
  state.stepTools.push(['Read', 'mcp__github__create_issue', 'Read'], [])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await step($, 1)
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const called = (await ui.find({ type: 'Text', text: /^#1 / }))?.text
    expect(called).toMatch(/→ Read ×2, create_issue/)
    expect(called).not.toMatch(/tool_use/)
    expect((await ui.find({ type: 'Text', text: /^#2 / }))?.text).toMatch(/end_turn/)
    await ui.unmount()
  }
})

test('cache reads are green and cache writes red, more vivid the larger their share of the prompt', async ($, on) => {
  const { state } = engine(on)
  // Newest first in the pane: #3 neither read nor wrote, #2 mostly wrote, #1 mostly read.
  state.stepCache.push({ read: 40_000, write: 2000 }, { read: 800, write: 38_000 }, { read: 0, write: 0 })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await step($, 1)
  await step($, 2)
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const reads = await ui.findAll({ type: 'Text', text: /^cr / })
    const writes = await ui.findAll({ type: 'Text', text: /^cw / })
    expect(reads.map(r => r.props.color)).toEqual([undefined, '#9bd3a4', '#0a8a2a'])
    expect(writes.map(w => w.props.color)).toEqual([undefined, '#d01919', '#e3a6a6'])
    // A zero count has no hue: it is dimmed instead.
    expect(reads[0]?.props.dimColor).toBe(true)
    expect(reads[2]?.props.dimColor).toBe(false)
    await ui.unmount()
  }
})

test('every tab shows the installed version in its header', async ($, on) => {
  engine(on)
  on('fs.read', () => ({ value: '{"name":"session-cost","version":"0.4.0"}' }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Button', key: 'view:version' })).toBeUndefined()
    for (const tab of ['requests', 'models', 'history']) {
      await ui.press({ key: `view:${tab}` })
      expect(await ui.find({ type: 'Text', text: /v0\.4\.0/ })).toBeDefined()
    }
    await ui.unmount()
  }
})

/** A transcript holding the default step's usage, written with `oneHour` of its 2000 cache-write tokens at 1 hour. */
function transcriptLine(oneHour: number, model = 'claude-opus-5-5'): string {
  return JSON.stringify({
    type: 'assistant',
    message: {
      model,
      usage: {
        input_tokens: 1200,
        output_tokens: 300,
        cache_read_input_tokens: 40_000,
        cache_creation_input_tokens: 2000,
        cache_creation: { ephemeral_1h_input_tokens: oneHour, ephemeral_5m_input_tokens: 2000 - oneHour },
      },
    },
  })
}

function transcripts(on: On, files: Record<string, string>) {
  const reads: string[] = []
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('session.root', () => ({ value: '/srv/app' }))
  on('fs.read', (_, e) => {
    reads.push(e.path)
    const text = files[e.path]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  return reads
}

test('with the TTL split on, rows say 1h or 5m from the transcript and the estimate prices 1h at 2×', { options: { cacheTtlSplit: true } }, async ($, on) => {
  engine(on)
  transcripts(on, {
    '/home/me/.claude/projects/-srv-app/sess-1.jsonl': transcriptLine(2000),
    '/home/me/.claude/projects/-srv-app/sess-1/subagents/agent-agent-abc123.jsonl': transcriptLine(0, 'claude-haiku-5-5'),
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await step($, 1, 'agent-abc123')
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const labels = await ui.findAll({ type: 'Text', text: /^ (1h|5m)$/ })
    // Newest first: the subagent's 5-minute write, then the main thread's 1-hour one.
    expect(labels.map(l => l.text)).toEqual([' 5m', ' 1h'])
    // Opus 5.5 main row: 1200 × $4 + 300 × $20 + 40k × $0.20 + 2000 × $8 per million = $0.0348.
    expect(await ui.find({ type: 'Text', text: /est \$0\.035/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /\(1h 2k\)/ })).toBeDefined()
    await ui.unmount()
  }
})

test('with the TTL split off, no transcript is read and rows keep the plain cache-write count', async ($, on) => {
  engine(on)
  const reads = transcripts(on, { '/home/me/.claude/projects/-srv-app/sess-1.jsonl': transcriptLine(2000) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })

  expect(reads.filter(p => p.endsWith('.jsonl'))).toEqual([])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^ (1h|5m)$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /est \$0\.029/ })).toBeDefined()
  await ui.unmount()
})

test('a transcript line that lands after the step is picked up a second later', { options: { cacheTtlSplit: true } }, async ($, on) => {
  const { clock } = engine(on)
  const files: Record<string, string> = {}
  transcripts(on, files)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^ 1h$/ })).toBeUndefined()

  files['/home/me/.claude/projects/-srv-app/sess-1.jsonl'] = transcriptLine(2000)
  await clock.set(1_800_000_000_000 + 1500)
  await ui.unmount()
  const again = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await again.find({ type: 'Text', text: /^ 1h$/ })).toBeDefined()
  await again.unmount()
})

const run = ($: Engine, args: string) =>
  $.command.run({ command: 'session-cost', args, origin: { kind: 'unclassified' }, presentation: { isFullscreen: true, columns: 160 } })

test('with stats off there is no Stats tab and the command says how to turn it on', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  expect((await run($, 'stats')).text).toMatch(/stats are off/)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Button', key: 'view:stats' })).toBeUndefined()
    await ui.unmount()
  }
})

test('with stats on, the Stats tab profiles cost, cache TTL, idle gaps and requests', { options: { stats: true, cacheTtlSplit: true } }, async ($, on) => {
  const { state, clock } = engine(on)
  transcripts(on, { '/home/me/.claude/projects/-srv-app/sess-1.jsonl': transcriptLine(2000) })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  state.stepTools.push(['Read', 'Read', 'Bash'])
  await step($, 0)
  // A 10-minute pause, bridged by the first request's 1-hour write.
  await clock.set((state.now += 10 * 60 * 1000))
  await step($, 1)
  await step($, 2, 'agent-abc123')
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })

  expect((await run($, 'stats')).text).toMatch(/stats view/)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^Cost breakdown/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^ +write 1h/ })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /writes 1h/ }))?.text).toMatch(/writes 1h 4k · 5m 0 · \? 2k/)
    expect((await ui.find({ type: 'Text', text: /5–60m/ }))?.text).toMatch(/<5m 0 · 5–60m 1 · >60m 0/)
    expect((await ui.find({ type: 'Text', text: /kept by 1h/ }))?.text).toMatch(/kept by 1h 1/)
    expect(await ui.find({ type: 'Text', text: /1h net/ })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^ +3 · main 2 · sub 1/ }))).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /tools/ }))?.text).toMatch(/Read 2 · Bash 1/)
    await ui.unmount()
  }

  expect((await run($, 'reset')).text).toMatch(/cleared/)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Stats gather from the next request/ })).toBeDefined()
  await ui.unmount()
})

/** A session with a 300k-token conversation on Opus 5.5, its cache warm for another 41 minutes. */
function bigSession($: Engine, on: On, cache: { isWarm: boolean } = { isWarm: true }) {
  const made = engine(on)
  // The built-in /compact, as the mod runs it: the engine's own compaction, heard by every hook.
  on('command.run', { command: 'compact' }, async (_, e) => {
    const messages = [{ role: 'user', text: 'fix the bug', toolUses: [] }, { role: 'assistant', text: 'fixed', toolUses: [] }]
    const ran = await $.session.compact({ trigger: 'manual', messages, ...(e.args === '' ? {} : { instructions: e.args }) } as never)
    return { text: ran.messages === undefined ? ran.skip : 'Compacted.' }
  })
  const calls = { core: 0, asked: [] as Array<{ model?: string; from?: unknown; prompt: unknown }>, reply: 'The summary.' as string | null }
  made.state.usage = {
    context: { tokens: 300_000, window: 1_000_000, percent: 30 },
    promptCache: { isWarm: cache.isWarm, ttl: '1h', ...(cache.isWarm ? { expiresAt: 1_800_000_000_000 + 41 * 60_000 } : {}) },
  }
  on('session.compact', (_, e) => {
    calls.core += 1
    return {
      messages: [{ role: 'user' as const, text: 'core summary', toolUses: [] }, ...(e.messages ?? []).slice(-1)],
      tokensBefore: 300_000,
      tokensAfter: 36_000,
      usage: { input_tokens: 500, output_tokens: 6000, cache_read_input_tokens: 300_000, cache_creation_input_tokens: 0 },
    }
  })
  on('model.complete', (_, e) => {
    const asked = e as unknown as { model?: string; from?: unknown; prompt: unknown }
    calls.asked.push({ model: asked.model, from: asked.from, prompt: asked.prompt })
    made.state.usd += 0.165
    const usage = { input_tokens: 300_000, output_tokens: 6000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    return calls.reply === null
      ? ({ value: { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage } } as never)
      : ({ value: { isAnswered: true, text: calls.reply, usage, model: 'claude-haiku-5-5' } } as never)
  })
  return { ...made, calls }
}

test('with compact off there is no Compact tab and the command says how to turn it on', async ($, on) => {
  bigSession($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  expect((await run($, 'compact')).text).toMatch(/compaction is off/)
  expect((await run($, 'compact haiku')).text).toMatch(/compaction is off/)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', key: 'view:compact' })).toBeUndefined()
  await ui.unmount()
})

test('the Compact tab predicts compacting and switching for each model', { options: { compact: true } }, async ($, on) => {
  bigSession($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await $.turn.complete({ turnId: 'turn-1', answer: 'done', durationMs: 10, isAborted: false, reason: 'answer' })
  expect((await run($, 'compact')).text).toMatch(/compact view/)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    // The one request's prompt (1200 + 40k + 2000) is the base; the summary defaults to 5k.
    expect((await ui.find({ type: 'Text', text: /^Context/ }))?.text).toMatch(/Context 300k of 1M · base ~43\.2k · after ~48\.2k/)
    expect(await ui.find({ type: 'Text', text: /cache warm · 1h · 41m left/ })).toBeDefined()
    // Opus 5.5 from its cache: 300k × $0.20 + 5k × $20; Haiku 5.5 uncached past 100K: 300k × $0.50 + 5k × $2.50.
    expect((await ui.find({ type: 'Text', text: /session model, reads its cache/ }))?.text).toMatch(/\$0\.160/)
    const uncached = await ui.findAll({ type: 'Text', text: /reads the conversation uncached/ })
    expect(uncached.map(x => x.text.trim().split(/\s+/)[0]).filter(x => x?.startsWith('$'))).toEqual(['$0.163', '$0.650'])
    // Sonnet 5.5 at the 1-hour write rate ($4): 300k now, 48.2k after; net of compacting on Opus.
    const sonnet = (await ui.find({ type: 'Text', text: /^sonnet-5-5 +\$/ }))?.text
    expect(sonnet).toMatch(/\$1\.200\s+\$0\.193\s+\+\$0\.847/)
    expect((await ui.find({ type: 'Text', text: /^opus-5-5 +\$/ }))?.text).toMatch(/current/)
    expect((await ui.find({ type: 'Button', key: 'compact:run' }))?.text).toMatch(/Compact with opus-5-5/)

    await ui.press({ key: 'compact:model:claude-haiku-5-5' })
    expect((await ui.find({ type: 'Button', key: 'compact:run' }))?.text).toMatch(/Compact with haiku-5-5/)
    expect(await ui.find({ type: 'Text', text: /sends the conversation to haiku-5-5/ })).toBeDefined()
    await ui.press({ key: 'compact:model:claude-opus-5-5' })
    await ui.unmount()
  }
})

test('compacting with the session model leaves it to the engine and records its usage', { options: { compact: true } }, async ($, on) => {
  const { calls, clock, state } = bigSession($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  expect((await run($, 'compact opus')).text).toMatch(/compacting with opus/)
  await clock.set(1_800_000_000_000 + 100)
  expect(state.toasts.at(-1)).toMatch(/compacted with opus/)
  expect(calls.core).toBe(1)
  expect(calls.asked).toEqual([])

  await run($, 'compact')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^Last:/ }))?.text).toMatch(/with opus-5-5 · est \$0\.182 · 300k → 36k tok/)
  await ui.press({ key: 'view:requests' })
  expect((await ui.find({ type: 'Text', text: /^#2 / }))?.text).toMatch(/opus-5-5 compact/)
  await ui.unmount()
})

test('compacting with another model has the mod write the summary and prices the row on that model', { options: { compact: true } }, async ($, on) => {
  const { calls, clock, state } = bigSession($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await run($, 'compact claude-haiku-5-5 keep the plan')
  await clock.set(1_800_000_000_000 + 100)
  expect(state.toasts.at(-1)).toMatch(/compacted with haiku-5-5/)
  expect(calls.core).toBe(0)
  expect(calls.asked.length).toBe(1)
  expect(calls.asked[0]?.model).toBe('claude-haiku-5-5')
  expect(String(calls.asked[0]?.prompt)).toMatch(/Additional instructions from the user: keep the plan/)

  await run($, 'requests')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const row = await ui.find({ type: 'Text', text: /^#2 / })
  expect(row?.text).toMatch(/haiku-5-5 compact/)
  // 300k × $0.50 + 6k × $2.50 per million, and the same from the ledger.
  expect(await ui.find({ type: 'Text', text: /\$0\.165 \/ est \$0\.165/ })).toBeDefined()
  await ui.unmount()
})

test('a model that does not answer leaves the conversation alone and says what to do', { options: { compact: true } }, async ($, on) => {
  const { calls, clock, state } = bigSession($, on)
  calls.reply = null
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await run($, 'compact claude-haiku-5-5')
  await clock.set(1_800_000_000_000 + 100)
  expect(state.toasts.at(-1)).toMatch(/not compacted\. haiku-5-5 wrote no summary: try again, or compact with the session's model\. \(api-error 529\)/)
  expect(calls.core).toBe(0)

  await run($, 'compact')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /wrote no summary/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Last:/ })).toBeUndefined()
  await ui.unmount()
})

test('the Compact button compacts with the picked model', { options: { compact: true } }, async ($, on) => {
  const { calls } = bigSession($, on, { isWarm: false })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 0)
  await run($, 'compact')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // A cold cache: Opus 5.5 re-writes 300k at the 1-hour rate ($8) and adds 5k of output.
  expect((await ui.find({ type: 'Text', text: /session model, cache cold/ }))?.text).toMatch(/\$2\.500/)
  await ui.press({ key: 'compact:model:claude-haiku-5-5' })
  await ui.press({ key: 'compact:run' })
  expect(calls.asked.map(a => a.model)).toEqual(['claude-haiku-5-5'])
  expect((await ui.find({ type: 'Text', text: /^Last:/ }))?.text).toMatch(/with haiku-5-5/)
  await ui.unmount()
})
