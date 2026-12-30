// The render rig copies this into a temporary copy of the mod as tests/dump.test.ts, with __PARAMS__ filled in, and runs
// it with `claude plugin test`. It drives the real hooks into the asked state, mounts the desktop band above the prompt
// and prints the tree the mod returned (the same JSON the app receives) on one line after DUMP-TREE.
// Not named *.test.ts here, so the mod's own `claude plugin test .` never runs it.
import { describe, mock, test } from 'claude-code/testing'

type Params = {
  percent: number
  cacheMinutes: number | null
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  reason: string
  // The model the app is set to, and the one the judge gives the work to (Auto picking the model too).
  model: string
  tier: string
  // --then EFFORT[:TIER]: one more message, judged so, drawn while the change shows.
  then: string
  // --handoff "...": the Haiku judge's reason that a fresh chat would suit now (lights up Handoff).
  handoff?: string
  judged: boolean
  judging: boolean
  working: boolean
  auto: boolean
  bodyColumns: number
  // The app is set to a light look.
  isLight: boolean
  options: Record<string, string>
  // --state JSON: what the mod reads for these of its state values, whatever it holds itself. An `at` in one is how
  // many ms ago it was.
  state: Record<string, unknown>
  // Buttons pressed on the band, by key, before the dump (e.g. dash-settings opens the settings panel).
  press: string[]
  // An /effortless subcommand run before the dump (e.g. 'cold' or 'swamp' to show a test band).
  command: string
  // --trace MS: press on the drawn band itself and log the tree after every act and every 20 ms of the clock for MS,
  // so the page can replay each redraw in time (the patched copy logs RIG-RENDER on each ui.render of the band).
  trace: number
  // The line under the chat box (the minimal look) in place of the band.
  footer: boolean
}
const P: Params = __PARAMS__

const BAND = {
  component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: P.working, maxRows: 12, bodyColumns: P.bodyColumns, scroll: { offset: 0, bodyRows: 12 }, view: {} },
} as const
const DESK_BAND = { plugin: 'effortless', surface: 'desktop', ...BAND } as never
const IDLE_BAND = { plugin: 'effortless', surface: 'desktop', ...BAND, props: { ...BAND.props, isWorking: false } } as never

describe('render rig', () => {
  // Up to an hour of the mod's clock is run through (--cache 0): on a busy PC that takes longer than the default 5 s.
  test('dump the desktop band', { timeoutMs: 120_000, options: { layout: 'default', ...P.options } } as never, async ($, on) => {
    // --trace: the patched copy reports each ui.render of the band as a store write of '__rigRenders', taken here (the
    // test's hooks are the one channel the mod's module and this one share).
    let rigRenders = 0
    // mock.store's own store, with that one key counted instead of kept.
    const kept = new Map<string, unknown>()
    // One writer: every conditional write lands.
    on('store.get', ((_$: unknown, e: { key: string }) => ({ value: kept.get(e.key), version: 1 })) as never)
    on('store.set', ((_$: unknown, e: { key: string; value: unknown; ifVersion?: number }) => {
      if (e.key === '__rigRenders') rigRenders++
      else kept.set(e.key, e.value)
      return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: 1 } }
    }) as never)
    on('store.delete', ((_$: unknown, e: { key: string }) => (kept.delete(e.key), { value: undefined })) as never)
    on('store.keys', (() => ({ value: [...kept.keys()] })) as never)
    mock.env(on, {})
    on('config.list', () => ({ value: [{ key: 'theme', value: P.isLight ? 'light' : 'dark' }] }) as never)
    on('prompt.submit', (_$, e) => ({ text: e.text }))
    on('ui.status', () => ({ value: undefined }))
    on('session.messages', () => ({ value: [] }) as never)
    on('session.model', () => ({ value: P.model }))
    on('command.list', () => ({ value: [{ name: 'model' }, { name: 'effort' }] as never }))
    on('command.run', () => ({ text: 'ok' }))
    on('agent.list', () => ({ value: [] }) as never)
    on('session.id', () => ({ value: 'rig' }) as never)
    const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    const answer = (effort: string, tier: string) => JSON.stringify({ effort, why: P.reason, ...(tier ? { tier } : {}), ...(P.handoff ? { handoff: P.handoff } : {}) })
    let verdict = answer(P.effort, P.tier)
    let hold = false
    on('model.complete', () =>
      hold
        ? (new Promise(() => undefined) as never)
        : { value: { isAnswered: true as const, text: verdict, usage } },
    )
    on('turn.start', (_$, e) => ({ turnId: e.turnId }) as never)
    on('turn.complete', (_$, e) => ({ text: e.answer }) as never)
    on('turn.step', async function* (_$, e) {
      return {
        turnId: e.turnId,
        index: e.index,
        answer: '',
        toolUses: [],
        stopReason: 'end_turn',
        usage: { ...usage, cache_creation: { ephemeral_1h_input_tokens: 900, ephemeral_5m_input_tokens: 0 } },
      } as never
    })
    const clock = mock.clock(on)
    on('session.usage', () => ({ value: { context: { tokens: P.percent * 10_000, window: 1_000_000, percent: P.percent } } }) as never)
    on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
    on('command.register', () => ({ value: undefined }) as never)
    let posedAt: number | undefined
    on('state.get', { plugin: 'effortless' } as never, (async (_$: unknown, e: { key: string }, next: (e: unknown) => Promise<{ value: object }>) => {
      const held = await next(e)
      if (posedAt === undefined || !(e.key in P.state)) return held
      const value = P.state[e.key] as { at?: number; until?: number | null } | null
      const at = value?.at === undefined ? {} : { at: posedAt - value.at }
      const until = typeof value?.until === 'number' ? { until: posedAt + value.until } : {}
      return { value: { ...held.value, value: value !== null && typeof value === 'object' ? { ...value, ...at, ...until } : value } }
    }) as never)
    await $.session.start({ cwd: '.', surface: 'desktop', isInteractive: true } as never)

    // The first band is the setup guide: close it, as a person does once.
    const guide = await $.ui.mount(IDLE_BAND)
    await guide.press({ key: 'setup-close' })
    await guide.unmount()

    if (P.judged) {
      await $.prompt.submit({ text: 'fix the bug', wait: false, origin: { kind: 'composer' } } as never)
      const stream = $.turn.step({ turnId: 't1', index: 0, model: P.model, effort: P.effort, messageCount: 1 } as never)
      for await (const _ of stream) {
        // drain
      }
      if (!P.working) await $.turn.complete({ turnId: 't1', answer: 'Done.', durationMs: 1, isAborted: false, reason: 'answer' } as never)
      // Haiku is asked about a handoff at every second message.
      if (P.handoff) await $.prompt.submit({ text: 'and the next one', wait: false, origin: { kind: 'composer' } } as never)
    }
    if (!P.auto) await $.command.run({ command: 'effortless', args: 'auto off' } as never)
    // Past what shows for a moment after a change, and down to the cache time asked for (a 1 h cache started at the step).
    const settle = P.cacheMinutes === null ? 16_000 : Math.max(16_000, (60 - P.cacheMinutes) * 60_000)
    await clock.advance(settle)
    if (P.then) {
      const [effort, tier = ''] = P.then.split(':')
      verdict = answer(effort!, tier)
      await $.prompt.submit({ text: 'and now the hard part', wait: false, origin: { kind: 'composer' } } as never)
    }
    if (P.judging) {
      hold = true
      void $.prompt.submit({ text: 'and now the next one', wait: false, origin: { kind: 'composer' } } as never)
      await clock.advance(50)
    }
    if (P.command) await $.command.run({ command: 'effortless', args: P.command } as never)
    if (P.trace) {
      const band = await $.ui.mount(DESK_BAND)
      let t = 0
      let seen = rigRenders
      const log = async (label: string) => {
        const renders = rigRenders - seen
        seen = rigRenders
        console.log('RIG-STEP ' + JSON.stringify({ t, label, renders, tree: await band.drawn() }))
      }
      await log('before')
      for (const key of P.press) {
        await band.press({ key })
        await log('press ' + key)
      }
      for (; t < P.trace; ) {
        await clock.advance(20)
        t += 20
        await log('tick')
      }
      return
    }
    for (const key of P.press) {
      const b = await $.ui.mount(IDLE_BAND)
      await b.press({ key })
      await b.unmount()
    }
    posedAt = clock.now()
    const band = await $.ui.mount(P.footer ? ({ plugin: 'effortless', surface: 'desktop', component: 'SessionMode', props: { modes: [] } } as never) : DESK_BAND)
    console.log('DUMP-TREE ' + JSON.stringify(await band.drawn()))
  })
})
