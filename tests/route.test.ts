// Auto picking the model too (the setting autoPicks): the rules, then the mod as a whole over a mocked app.
import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import type { Effort, Lane } from '../types'
import { asSpent, HANDOFF_END, HANDOFF_PROMPT, heldToModel, judgeSystem, parseVerdict, readConfig, savedText, unlessRefused } from '../hooks/register'
import { type Ask, dollars, LANES, LONG_CHAT, routeTo } from '../hooks/route'

const OPUS = 'claude-opus-5-6'
const SONNET = 'claude-sonnet-5-6'
const MYTHOS = 'claude-mythos-5-2'
const NAMES: Record<string, string> = { [OPUS]: 'opus', [SONNET]: 'sonnet', [MYTHOS]: 'mythos' }

describe('the rules', () => {
  const ask = (over: Partial<Ask>): Ask => ({ need: 'medium', warm: undefined, tokens: 0, saving: false, mythos: false, ...over })
  const at = (over: Partial<Ask>) => {
    const { lane, effort, why } = routeTo(ask(over))
    return `${lane} ${effort} ${why}`
  }

  test('at a break the work alone decides, and the level is the judged one on either model', () => {
    expect(at({ need: 'low', tier: 'sonnet' })).toBe('sonnet low easy')
    expect(at({ need: 'medium', tier: 'sonnet' })).toBe('sonnet medium easy')
    // Long but settled work stays on Sonnet; from Extra high up Opus costs less than Sonnet and does better.
    expect(at({ need: 'high', tier: 'sonnet' })).toBe('sonnet high easy')
    expect(at({ need: 'xhigh', tier: 'sonnet' })).toBe('opus xhigh hard')
    expect(at({ need: 'max', tier: 'sonnet' })).toBe('opus max hard')
    expect(at({ need: 'low', tier: 'opus' })).toBe('opus low hard')
    expect(at({ need: 'high', tier: 'opus' })).toBe('opus high hard')
  })

  test('where the judge does not say which model, the level does: from High up Opus', () => {
    expect(at({ need: 'medium' })).toBe('sonnet medium easy')
    expect(at({ need: 'high' })).toBe('opus high hard')
  })

  test('in a warm chat: up at once, down never', () => {
    expect(at({ warm: 'opus', need: 'low', tier: 'sonnet' })).toBe('opus low stays')
    expect(at({ warm: 'opus', need: 'high', tier: 'opus' })).toBe('opus high hard')
    expect(at({ warm: 'sonnet', need: 'low', tier: 'sonnet' })).toBe('sonnet low easy')
    expect(at({ warm: 'sonnet', need: 'high', tier: 'opus' })).toBe('opus high hard')
  })

  test('a long chat stays on Sonnet but for the hardest work and for work that failed', () => {
    const long = { warm: 'sonnet', tokens: LONG_CHAT + 1 } as const
    expect(at({ ...long, need: 'high', tier: 'opus' })).toBe('sonnet high long')
    expect(at({ ...long, tokens: LONG_CHAT, need: 'high', tier: 'opus' })).toBe('opus high hard')
    expect(at({ ...long, need: 'xhigh', tier: 'opus' })).toBe('opus xhigh hard')
    expect(at({ ...long, need: 'medium', tier: 'sonnet', failed: { lane: 'sonnet', effort: 'medium' } })).toBe('opus high failed')
    // At a break it is read afresh in any case.
    expect(at({ tokens: LONG_CHAT + 1, need: 'high', tier: 'opus' })).toBe('opus high hard')
  })

  test('work that failed goes on a step above the level it ran at, and from High up on Opus', () => {
    const failed = (lane: Lane, effort: Effort, over: Partial<Ask> = {}) => at({ warm: lane, need: 'low', tier: 'sonnet', failed: { lane, effort }, ...over })
    expect(failed('sonnet', 'low')).toBe('sonnet medium easy')
    expect(failed('sonnet', 'medium')).toBe('opus high failed')
    expect(failed('opus', 'medium')).toBe('opus high failed')
    expect(failed('opus', 'xhigh')).toBe('opus max failed')
    expect(failed('opus', 'max')).toBe('opus max failed')
    // What the judge asks now, where that is higher.
    expect(failed('sonnet', 'low', { need: 'xhigh' })).toBe('opus xhigh failed')
  })

  test('Mythos: only where it is allowed, for work Opus failed at Extra high or above, and at the level Opus had', () => {
    const failed = (effort: Effort, over: Partial<Ask> = {}) => at({ warm: 'opus', need: 'medium', tier: 'opus', mythos: true, failed: { lane: 'opus', effort }, ...over })
    expect(failed('high')).toBe('opus xhigh failed')
    expect(failed('xhigh')).toBe('mythos xhigh failed')
    expect(failed('max')).toBe('mythos max failed')
    expect(failed('xhigh', { mythos: false })).toBe('opus max failed')
    // Its next message picks again, as at a break.
    expect(at({ warm: 'mythos', need: 'low', tier: 'sonnet', mythos: true })).toBe('sonnet low easy')
    expect(at({ warm: 'mythos', need: 'high', tier: 'opus', mythos: true })).toBe('opus high hard')
  })

  test('a model asked for by name is used, Mythos only where it is allowed', () => {
    expect(at({ use: 'sonnet', warm: 'opus', need: 'max', tier: 'opus' })).toBe('sonnet max named')
    expect(at({ use: 'opus', warm: 'sonnet', need: 'low', tier: 'sonnet', tokens: 900_000 })).toBe('opus low named')
    expect(at({ use: 'mythos', need: 'low', tier: 'sonnet', mythos: true })).toBe('mythos low named')
    expect(at({ use: 'mythos', need: 'low', tier: 'sonnet' })).toBe('sonnet low easy')
  })

  test('save mode moves nothing up: Opus only where the chat is on it, or by name', () => {
    expect(at({ saving: true, need: 'max', tier: 'opus' })).toBe('sonnet max saving')
    expect(at({ saving: true, warm: 'sonnet', need: 'max', tier: 'opus' })).toBe('sonnet max saving')
    expect(at({ saving: true, warm: 'opus', need: 'low', tier: 'sonnet' })).toBe('opus low stays')
    expect(at({ saving: true, warm: 'mythos', need: 'low', tier: 'sonnet' })).toBe('sonnet low saving')
    expect(at({ saving: true, use: 'opus', need: 'low', tier: 'sonnet' })).toBe('opus low named')
  })

  test('whatever comes in, the answer is a lane and a level', () => {
    const efforts: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
    let seen = 0
    for (const need of efforts)
      for (const tier of [undefined, 'sonnet', 'opus'] as const)
        for (const warm of [undefined, ...LANES])
          for (const tokens of [0, LONG_CHAT + 1])
            for (const use of [undefined, ...LANES])
              for (const failed of [undefined, { lane: 'sonnet', effort: 'low' }, { lane: 'opus', effort: 'max' }, { lane: 'mythos', effort: 'xhigh' }] as Ask['failed'][])
                for (const saving of [false, true])
                  for (const mythos of [false, true]) {
                    const got = routeTo({ need, tier, warm, tokens, use, failed, saving, mythos })
                    seen++
                    if (!LANES.includes(got.lane) || efforts.indexOf(got.effort) < efforts.indexOf(need)) throw new Error(JSON.stringify({ need, tier, warm, tokens, use, failed, saving, mythos, got }))
                    // Not allowed, Mythos never comes out; and a chat on Opus is left for Sonnet by name alone.
                    if (!mythos && got.lane === 'mythos') throw new Error('mythos')
                    if (warm === 'opus' && got.lane === 'sonnet' && use !== 'sonnet') throw new Error('down')
                  }
    expect(seen).toBe(5 * 3 * 4 * 2 * 4 * 4 * 2 * 2)
  })

  test('dollars: each kind of token at its price, the 5-minute writes apart from the 1-hour ones', () => {
    const usage = { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_input_tokens: 2_000_000, cache_creation_input_tokens: 1_000_000, ephemeral_5m_input_tokens: 250_000 }
    expect(dollars('opus', usage).toFixed(6)).toBe((4 + 2 + 0.4 + 0.25 * 5 + 0.75 * 8).toFixed(6))
    expect(dollars('sonnet', { input_tokens: 0, output_tokens: 0 })).toBe(0)
    expect(dollars('sonnet', { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: 1_000_000 }).toFixed(6)).toBe('4.000000')
  })
})

describe('what the judge is asked and answers', () => {
  test('the effort alone: nothing about a model to pick is asked', () => {
    const plain = judgeSystem('これは Opus でやって', false)
    expect(plain).not.toContain('"tier"')
    expect(plain).not.toContain('"redo"')
    expect(plain).not.toContain('"use"')
    expect(plain).toContain("in the user's language")
  })

  test('the model too: which model, whether the last work failed, and by name only where one is named', () => {
    const asked = judgeSystem('fix the typo', true)
    expect(asked).toContain('"tier":"sonnet|opus"')
    expect(asked).toContain('"redo":true|false')
    expect(asked).not.toContain('"use"')
    for (const text of ['これはオーパスでやって', 'do it with Sonnet', 'ミュトスに聞いて']) expect(judgeSystem(text, true)).toContain('"use":"sonnet|opus|mythos"|null')
    // It ends as the plain one does, on the one line of JSON asked for.
    expect(asked.trim().split('\n').at(-1)).toContain('"why":"at most 6 words, in the language of the next message (Japanese for a Japanese one)"')
  })

  test('parseVerdict: what does not read as asked is left out, and the effort still stands', () => {
    expect(parseVerdict('{"model":"sonnet","effort":"high","sure":0.9,"tier":"opus","redo":true,"use":"mythos","why":"x"}')).toEqual({ effort: 'high', sure: 0.9, tier: 'opus', redo: true, use: 'mythos', why: 'x' })
    expect(parseVerdict('{"effort":"high","tier":"haiku","redo":"yes","use":"fable","why":"x"}')).toEqual({ effort: 'high', why: 'x' })
    expect(parseVerdict('{"effort":"low","tier":"sonnet","redo":false,"use":null,"why":"x"}')).toEqual({ effort: 'low', tier: 'sonnet', why: 'x' })
  })
})

test('the settings: the effort alone and no Mythos, unless they say otherwise', () => {
  expect(readConfig({})).toMatchObject({ autoPicks: 'effort', mythos: 'off' })
  expect(readConfig({ autoPicks: ' model ', mythos: 'on' })).toMatchObject({ autoPicks: 'model', mythos: 'on' })
  expect(readConfig({ autoPicks: 'both', mythos: true })).toMatchObject({ autoPicks: 'effort', mythos: 'off' })
})

test('a change of model alone is shown as one, a change of neither is not', () => {
  const pick = { model: 'opus', effort: 'medium', why: 'x', by: 'haiku' } as const
  const cfg = { floor: 'low', ceiling: 'max', fableCeiling: 'same' } as const
  expect(heldToModel(pick, { from: 'medium', to: 'medium', fromLane: 'sonnet', toLane: 'opus' }, 'opus', cfg).switchedNow).toEqual({ from: 'medium', to: 'medium', fromLane: 'sonnet', toLane: 'opus' })
  expect(heldToModel(pick, { from: 'medium', to: 'medium' }, 'opus', cfg).switchedNow).toBeNull()
})

test('the stats tell the models apart only where Auto picked one', () => {
  const spent = { ...asSpent(null), prompts: 3, requests: 5, input: 10, byEffort: { low: { prompts: 3, cost: 10 } }, judge: { jev: 0, haiku: 3, ms: 900, tokens: 30 } }
  expect(savedText(spent)).not.toContain('モデルごと')
  const both = savedText({ ...spent, byLane: { sonnet: { prompts: 2, failed: 1, requests: 4, cost: 0.123 }, opus: { prompts: 1, failed: 0, requests: 1, cost: 1.5 } }, moves: { count: 1, cost: 0.4 } })
  expect(both).toContain('Sonnet 2 件（うち 1 件はやり直し）、リクエスト 4 件、$0.12')
  expect(both).toContain('Opus 1 件、リクエスト 1 件、$1.50')
  expect(both).toContain('1 回、会話の読み直しに $0.40')
  // Kept by a version that had none, or spoilt: read as none.
  expect(asSpent({ byLane: 3, moves: { count: 'x' } })).toMatchObject({ moves: { count: 0, cost: 0 } })
})

// ---------------------------------------------------------------------------------------------------------------------

const USAGE = { input_tokens: 100, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 1000, ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 }
const MODEL = { options: { autoPicks: 'model' } } as never
const withOptions = (options: Record<string, string>) => ({ options: { autoPicks: 'model', ...options } }) as never

type Says = { effort?: string; tier?: string; redo?: boolean; use?: string; why?: string } | null

/** What a /clear does before it returns: the chat ends, the next one's state starts over, its start is told (seen on 2.1.358). */
async function cleared($: Engine, w: { chatId: string; written: Set<string> }) {
  await $.session.end({ reason: 'clear', sessionId: w.chatId } as never)
  w.chatId = `${w.chatId}-cleared`
  w.written.clear()
  await $.classic.SessionStart({ hook_event_name: 'SessionStart', source: 'clear', session_id: w.chatId } as never)
}

/** The app under the mod: a chat it runs on `app`, the judge's reply (`says`, none where null) and what each request gets. */
function chat(on: On, over: { app?: string; stored?: Record<string, unknown>; env?: Record<string, string>; route?: unknown; picks?: 'effort' | 'model'; shared?: Record<string, unknown>; full?: boolean } = {}) {
  const w = {
    app: over.app ?? OPUS,
    says: { effort: 'low', tier: 'sonnet' } as Says,
    /** What the chat's last answer read; none told where undefined (a chat opened again), and then the app's estimate. */
    tokens: 50_000 as number | undefined,
    estimate: 50_000,
    asked: [] as { system: string; prompt: string; maxTokens?: number }[],
    /** Each request as it left the mod: "opus high", a subagent's with its id before it. */
    sent: [] as string[],
    /** The models that give no answer. (The engine's own pieces of such a stream: see unlessRefused.) */
    refused: new Set<string>(),
    toasts: [] as string[],
    /** What went to Claude beside the messages. */
    told: [] as string[],
    ran: [] as string[],
    agents: [] as { id: string; type: string }[],
    forked: [] as string[],
    /** What the chat's model was asked over the chat as it stands. */
    over: [] as { model?: string; prompt: string }[],
    seen: 60_000,
    /** The judge answers once this resolves. */
    hold: undefined as Promise<void> | undefined,
    chatId: 'chat-a',
    /** The mod's state written in this chat: the rest reads as never written. */
    written: new Set<string>(),
    /** The test's own engine: a mock's cannot raise the end of a chat, as the app does under /clear. */
    engine: undefined as Engine | undefined,
    clock: mock.clock(on, { now: 1_000_000 }),
  }
  const { shared } = over
  if (shared) {
    // The store every chat shares, as an object the test looks at and writes as another chat would. `full`: it takes nothing.
    let version = 1
    on('store.get', ((_$: unknown, e: { key: string }) => ({ value: shared[e.key] ?? null, version })) as never)
    on('store.set', ((_$: unknown, e: { key: string; value: unknown }) => {
      if (over.full) throw new Error('store unwritable')
      shared[e.key] = e.value
      return { value: { isSet: true, version: ++version } }
    }) as never)
  } else mock.store(on, { toldRouted: true, ...over.stored })
  mock.env(on, over.env ?? {})
  // A chat opened again starts from what its own record kept of the route, one reloaded from what it was set to pick as
  // well; one after a /clear from nothing at all.
  on('state.get', { plugin: 'effortless' } as never, (async (_$: unknown, e: { key: string }, next: (e: unknown) => Promise<{ value: object }>) => {
    const got = await next(e)
    if (w.written.has(e.key)) return got
    const seeded: Record<string, unknown> = w.chatId === 'chat-a' ? { route: over.route, autoPicks: over.picks } : {}
    return { value: { ...got.value, value: seeded[e.key] } }
  }) as never)
  on('state.set', { plugin: 'effortless' } as never, ((_$: unknown, e: { key: string }, next: (e: unknown) => unknown) => {
    w.written.add(e.key)
    return next(e)
  }) as never)
  on('agent.list', () => ({ value: w.agents.map(a => ({ ...a, description: a.id, status: 'running' })) }) as never)
  on('session.id', () => ({ value: w.chatId }) as never)
  on('session.model', () => ({ value: w.app }) as never)
  on('session.messages', () => ({ value: [{ role: 'user', text: 'build the parser' }, { role: 'assistant', text: 'Built it.' }] }) as never)
  on('session.usage', (_$, e) => {
    const context = { tokens: w.tokens, window: 1_000_000, percent: w.tokens === undefined ? undefined : w.tokens / 10_000 }
    return { value: { context: (e as { breakdown?: string }).breakdown ? { ...context, breakdown: { totalTokens: w.estimate } } : context } } as never
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }) as never)
  on('session.compact', (_$, e) => ({ messages: e.messages }) as never)
  on('command.list', () => ({ value: [{ name: 'model' }, { name: 'effort' }] }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('classic.SessionStart', () => ({}) as never)
  on('command.run', async (_$, e) => {
    w.ran.push(e.command)
    if (e.command === 'clear') await cleared(w.engine!, w)
    return { text: 'ok' }
  })
  on('ui.status', () => ({ value: undefined }) as never)
  on('ui.toast', (_$, e) => {
    w.toasts.push(String((e as { text?: string }).text ?? e))
    return { value: undefined } as never
  })
  on('prompt.submit', (_$, e) => {
    w.told.push(...((e as { context?: string[] }).context ?? []))
    return { text: e.text } as never
  })
  on('turn.start', (_$, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', (_$, e) => ({ text: e.answer }) as never)
  on('classic.PostModelSwitch', () => ({}) as never)
  on('model.fork', (_$, e) => {
    w.forked.push(e.prompt)
    return { value: { isAnswered: true as const, text: `Goal: by the app's model.\n${'x'.repeat(120)}\n${HANDOFF_END}`, usage: USAGE } } as never
  })
  on('model.complete', async (_$, e) => {
    const asked = e as unknown as { system?: string; prompt: string; maxTokens?: number; model?: string; from?: object }
    if (asked.from) {
      w.over.push({ model: asked.model, prompt: asked.prompt })
      return { value: { isAnswered: true as const, text: `Goal: by the chat's model.\n${'x'.repeat(120)}\n${HANDOFF_END}`, usage: { ...USAGE, cache_read_input_tokens: w.seen } } } as never
    }
    if (!asked.system?.includes('"effort"')) return { value: { isAnswered: true as const, text: '{"advise":false}', usage: USAGE } } as never
    w.asked.push({ system: asked.system, prompt: asked.prompt, maxTokens: asked.maxTokens })
    if (w.hold) await w.hold
    if (!w.says) return { value: { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: USAGE } } as never
    return { value: { isAnswered: true as const, text: JSON.stringify({ model: 'opus', effort: 'low', sure: 0.9, why: 'x', ...w.says }), usage: USAGE } } as never
  })
  on('turn.step', async function* (_$, e) {
    w.sent.push(`${e.agentId ? `${e.agentId} ` : ''}${NAMES[e.model] ?? e.model} ${e.effort}`)
    const result = { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [] }
    if (w.refused.has(e.model)) return { ...result, answer: '', stopReason: null, usage: null } as never
    yield { kind: 'thinking', index: 0, text: 'hm' } as never
    yield { kind: 'text', index: 1, text: `by ${NAMES[e.model]}` } as never
    return { ...result, stopReason: 'end_turn', usage: { ...USAGE, model: e.model } } as never
  })
  return w
}
type World = ReturnType<typeof chat>

/** `/effortless <args>`: what it answers. */
const say = async ($: Engine, args: string) => String(((await $.command.run({ command: 'effortless', args } as never)) as { text?: string }).text)
const typed = { wait: false, origin: { kind: 'composer' } } as const
const start = ($: Engine) => $.session.start({ cwd: '.', surface: 'desktop', isInteractive: true } as never)

/** One request, as the app sends it: the pieces the mod passed on. */
async function step($: Engine, w: World, over: Record<string, unknown> = {}) {
  const pieces: { kind: string; text?: string }[] = []
  for await (const piece of $.turn.step({ turnId: 't1', index: 0, model: w.app, effort: 'medium', messageCount: 1, ...over } as never)) pieces.push(piece as never)
  return pieces
}

/** A message, judged as `says`, and the request it starts: the model and level that went out. */
async function ask($: Engine, w: World, text: string, says: Says) {
  w.says = says
  await $.prompt.submit({ text, ...typed })
  await step($, w)
  return w.sent.at(-1)
}
const EASY = { effort: 'low', tier: 'sonnet' }
const HARD = { effort: 'high', tier: 'opus' }

const BAND = { plugin: 'effortless', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 100, scroll: { offset: 0, bodyRows: 12 }, view: {} } } as never
async function drawn(ui: { drawn: () => Promise<unknown> }): Promise<string> {
  return JSON.stringify(await ui.drawn())
}

describe('Auto picks the model too', () => {
  test('off, as it is at first: the judge is asked for the effort alone and every request stays on the app’s model', async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
    expect(await ask($, w, 'find why the parser hangs', { ...HARD, redo: true, use: 'sonnet' })).toBe('opus high')
    expect(w.asked.map(a => a.maxTokens)).toEqual([160, 160])
    expect(w.asked.some(a => a.system.includes('"tier"'))).toBe(false)
    expect(w.toasts).toEqual([])
  })

  test('easy work goes to Sonnet, hard work to Opus at once, and a warm chat stays there', MODEL, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    expect(await ask($, w, 'now rename the other one too', EASY)).toBe('opus low')
    // The app's own setting is never touched.
    expect(w.ran).toEqual([])
    expect(w.asked.every(a => a.maxTokens === 500 && a.system.includes('"tier"'))).toBe(true)
  })

  test('the same with the app on Sonnet', MODEL, async ($, on) => {
    const w = chat(on, { app: SONNET })
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
  })

  test('the judge is told the model and level the chat runs at, not the ones the app is set to', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    await ask($, w, 'find why the parser hangs', HARD)
    expect(w.asked[1]!.prompt).toMatch(/sonnet/i)
    expect(w.asked[1]!.prompt).not.toMatch(/Current[^\n]*opus/i)
  })

  test('[1m] and a dated id are the same model; the one the app names goes out as it is', MODEL, async ($, on) => {
    const w = chat(on, { app: `${OPUS}[1m]` })
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe(`${OPUS}[1m] high`)
    w.app = `${OPUS}-20261201`
    expect(await ask($, w, 'and find the other hang', HARD)).toBe(`${OPUS}-20261201 high`)
  })

  test('another model picked in the app than the two: it answers, and Auto picks the effort alone', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    for (const app of ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5']) {
      w.app = app
      expect(await ask($, w, 'rename that one variable too', EASY)).toBe(`${app} low`)
      expect(w.asked.at(-1)!.system).not.toContain('"tier"')
    }
    // Back on one of the two, Auto picks again.
    w.app = OPUS
    expect(await ask($, w, 'rename the last variable as well', EASY)).toBe('sonnet low')
  })

  test('a chat goes down to Sonnet where it is read afresh in any case: an hour idle, cleared, compacted', MODEL, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    await w.clock.advance(59 * 60_000)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
    await w.clock.advance(61 * 60_000)
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('sonnet low')

    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    await cleared($, w)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')

    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'The chat.', toolUses: [] }] } as never)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
  })

  test('a compaction of a subagent’s own, or one written ahead of time, is no break of the chat', withOptions({ compactWith: 'session' }), async ($, on) => {
    const w = chat(on)
    await ask($, w, 'find why the parser hangs', HARD)
    await $.session.compact({ trigger: 'auto', agentId: 'a1', messages: [{ role: 'user', text: 'The task.', toolUses: [] }] } as never)
    await $.session.compact({ trigger: 'precompute', messages: [{ role: 'user', text: 'The chat.', toolUses: [] }] } as never)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
  })

  test('a follow-up goes on with the work: same model, same level, no judge, though the chat went cold', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'find why the parser hangs', HARD)
    await w.clock.advance(2 * 60 * 60_000)
    expect(await ask($, w, '続けて', EASY)).toBe('opus high')
    expect(w.asked).toHaveLength(1)
  })

  test('what no person typed runs where the chat is', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    w.says = HARD
    await $.prompt.submit({ text: 'The background command finished.', wait: false, origin: { kind: 'task-notification' } } as never)
    await step($, w)
    expect(w.sent.at(-1)).toBe('sonnet low')
    expect(w.asked).toHaveLength(1)
  })

  test('no verdict: the model and level in force stay', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    expect(await ask($, w, 'and rename that other one', null)).toBe('sonnet low')
    // As the first message, on the app's model.
    await cleared($, w)
  })

  test('a long chat is not moved up for work at High, only for the hardest', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    // Grown past the line since the band last read it.
    w.tokens = 300_000
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('sonnet high')
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'xhigh', tier: 'opus' })).toBe('opus xhigh')
  })

  test('a long chat opened again: its length is the app’s estimate until something is answered', MODEL, async ($, on) => {
    const w = chat(on, { route: { lane: 'sonnet', why: 'easy' } })
    w.tokens = undefined
    w.estimate = 300_000
    await start($)
    await $.classic.SessionStart({ hook_event_name: 'SessionStart', source: 'resume', session_id: 'chat-a', seconds_since_last_response: 600, prompt_cache_likely_expired: false } as never)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('sonnet high')
  })

  test('a level named in the message is used, and the judge still says which model', MODEL, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'medium effort: find why the parser hangs', { effort: 'xhigh', tier: 'opus' })).toBe('opus medium')
    expect(w.asked).toHaveLength(1)
    // The judge down: the level alone, on the model the chat is on.
    expect(await ask($, w, 'high effort: now the other hang', null)).toBe('opus high')
  })

  test('a model named in the message is used', MODEL, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'これは Opus でやって: 変数名を直す', { ...EASY, use: 'opus' })).toBe('opus low')
    expect(await ask($, w, 'Sonnet で十分なので直して', { ...HARD, use: 'sonnet' })).toBe('sonnet high')
    // Mythos is off: said so, and picked as any other message.
    expect(await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })).toBe('opus high')
    expect(w.toasts.filter(t => t.includes('Mythos も使う'))).toHaveLength(1)
  })

  test('asked for a model its environment does not name, Claude is told that it is the one that answers', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'これは Opus でやって: 変数名を直す', { ...EASY, use: 'opus' })
    await ask($, w, 'Opus の料金を表にして', EASY)
    expect(w.told).toEqual([])
    expect(await ask($, w, 'Sonnet で十分なので直して', { ...HARD, use: 'sonnet' })).toBe('sonnet high')
    expect(w.told).toHaveLength(1)
    expect(w.told[0]).toContain('answered by Claude Sonnet 5.6')
    // Typed while Opus works, it waits for the end of that turn: Opus reads it.
    await ask($, w, 'Opus に戻して続けて', { ...HARD, use: 'opus' })
    await $.turn.start({ turnId: 't2', prompt: 'x' } as never)
    w.says = { ...EASY, use: 'sonnet' }
    await $.prompt.submit({ text: 'Sonnet で表も直して', ...typed, turnId: 't2' } as never)
    expect(w.told).toHaveLength(1)
  })

  test('Mythos where it is allowed: by name, and for its own message alone', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })).toBe('mythos high')
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    expect(w.toasts).toEqual([])
  })

  test('Mythos keeps to its own Max', withOptions({ mythos: 'on', fableEffortCeiling: 'medium' }), async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })).toBe('mythos medium')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
  })

  test('work the person says failed goes a step up, past small asks in between; a small correction moves nothing', MODEL, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })).toBe('sonnet medium')
    expect(await ask($, w, 'what is the button called now?', EASY)).toBe('sonnet low')
    // Low is what the correction itself takes: no reason to leave Sonnet.
    expect(await ask($, w, 'no, call it Save please', { effort: 'low', tier: 'sonnet', redo: true })).toBe('sonnet low')
    expect(await ask($, w, 'the button still does nothing', { effort: 'medium', tier: 'sonnet', redo: true })).toBe('opus high')
    expect(await ask($, w, 'still nothing when I press it', { effort: 'medium', tier: 'sonnet', redo: true })).toBe('opus xhigh')
  })

  test('Max and Min hold the raised level too', withOptions({ effortCeiling: 'high' }), async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    expect(await ask($, w, 'it still hangs as before', { ...HARD, redo: true })).toBe('opus high')
  })

  test('save mode: no chat is moved up to Opus, and one on Opus stays', MODEL, async ($, on) => {
    const w = chat(on)
    await say($, 'save')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('sonnet medium')
  })
})

describe('what changed while the judge was asked', () => {
  /** A message held at the judge: `meanwhile` runs, then the judge answers. What the request goes out as. */
  const during = async ($: Engine, on: On, w: World, says: Says, meanwhile: () => Promise<unknown>) => {
    let answer: () => void = () => undefined
    w.hold = new Promise<void>(resolve => (answer = resolve))
    w.says = says
    const sending = $.prompt.submit({ text: 'find why the parser hangs', ...typed })
    await w.clock.settle()
    await meanwhile()
    w.hold = undefined
    answer()
    await sending
    await step($, w)
    return w.sent.at(-1)
  }

  test('Auto switched off: the app’s model and level', MODEL, async ($, on) => {
    const w = chat(on, { app: SONNET })
    expect(await during($, on, w, HARD, () => say($, 'auto off'))).toBe('sonnet medium')
  })

  test('the setting changed to the effort alone: the app’s model at the judged level', MODEL, async ($, on) => {
    const w = chat(on, { app: SONNET })
    expect(await during($, on, w, HARD, () => say($, 'auto effort'))).toBe('sonnet high')
  })

  test('another message, judged first: the verdict that came last is in force, its model and level together', MODEL, async ($, on) => {
    const w = chat(on)
    const other = async () => {
      w.hold = undefined
      expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
      w.says = HARD
    }
    expect(await during($, on, w, HARD, other)).toBe('opus high')
  })

  test('a model picked in the app: that one', MODEL, async ($, on) => {
    const w = chat(on, { app: SONNET })
    await ask($, w, 'rename this one variable for me', EASY)
    expect(await during($, on, w, HARD, async () => {
      w.app = OPUS
      await $.classic.PostModelSwitch({ from_model: SONNET, to_model: OPUS, requested_model: null, source: 'picker', context_tokens: 0 } as never)
    })).toBe('opus high')
    // Held there: easy work does not take it down at a break either.
    await w.clock.advance(2 * 60 * 60_000)
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('opus low')
  })
})

describe('a model that gives no answer', () => {
  test('the app’s own answers in its place, nothing of the try shows, and that model is left alone for ten minutes', MODEL, async ($, on) => {
    const w = chat(on)
    w.refused.add(SONNET)
    w.says = EASY
    await $.prompt.submit({ text: 'rename this one variable for me', ...typed })
    const pieces = await step($, w)
    expect(w.sent).toEqual(['sonnet low', 'opus low'])
    expect(pieces.map(p => p.text)).toEqual(['hm', 'by opus'])
    expect(w.toasts.join()).toContain('Sonnet 5.6 を使えなかったため、Opus 5.6 で続けます')
    // The rest of the turn, and the next message, do not try it again.
    await step($, w, { index: 1 })
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('opus low')
    // Nor at a break, where nothing holds the chat on Opus.
    await cleared($, w)
    expect(await ask($, w, 'and rename the third one', EASY)).toBe('opus low')
    expect(w.sent.filter(s => s.startsWith('sonnet'))).toHaveLength(1)
    await w.clock.advance(11 * 60_000)
    await cleared($, w)
    w.refused.clear()
    expect(await ask($, w, 'and rename the fourth one', EASY)).toBe('sonnet low')
  })

  // What the engine sends of its own is told by its number (`ref`): 1 to 9 around an answer, 100 the error a try ends on.
  const played = async (pieces: (number | string)[], end: { usage?: object | null; stopReason?: string | null }, stopped = false) => {
    async function* stream() {
      for (const p of pieces) yield typeof p === 'number' ? { kind: 'engine', ref: p } : { kind: 'text', index: 0, text: p }
      return { usage: null, stopReason: null, ...end }
    }
    const got: (number | string)[] = []
    const told = unlessRefused(stream() as never, { aborted: stopped } as never)
    for (;;) {
      const piece = await told.next()
      if (piece.done) return { got, isAnswered: piece.value !== undefined }
      const { ref, text } = piece.value as { ref?: number; text?: string }
      got.push(ref ?? text ?? '?')
    }
  }

  test('unlessRefused: an answer passes whole and in order, an error alone is left out', async () => {
    const answered = { usage: { input_tokens: 1 }, stopReason: 'end_turn' }
    expect(await played([1, 2, 'a', 'b', 3], answered)).toEqual({ got: [1, 2, 'a', 'b', 3], isAnswered: true })
    expect(await played(['a'], answered)).toEqual({ got: ['a'], isAnswered: true })
    // An answer of the engine's own pieces alone (a server tool's), and one with nothing in it.
    expect(await played([1, 2], answered)).toEqual({ got: [1, 2], isAnswered: true })
    expect(await played([], answered)).toEqual({ got: [], isAnswered: true })
    // No answer: the error it ends on is left out, what came before (a retry's mark) has passed on.
    expect(await played([100], {})).toEqual({ got: [], isAnswered: false })
    expect(await played([], {})).toEqual({ got: [], isAnswered: false })
    expect(await played([4, 5, 100], {})).toEqual({ got: [4, 5], isAnswered: false })
    // Cut off after it began to answer: no other model may say it again.
    expect(await played([1, 'half', 100], {})).toEqual({ got: [1, 'half', 100], isAnswered: true })
    // Stopped by the person: theirs, no refusal.
    expect(await played([100], {}, true)).toEqual({ got: [100], isAnswered: true })
  })

  test('an answer passes whole and in order', MODEL, async ($, on) => {
    const w = chat(on)
    w.says = EASY
    await $.prompt.submit({ text: 'rename this one variable for me', ...typed })
    expect((await step($, w)).map(p => p.text)).toEqual(['hm', 'by sonnet'])
  })

  test('neither answers: the app’s own error stands, and the model is not taken for one that is missing', MODEL, async ($, on) => {
    const w = chat(on)
    w.refused.add(SONNET).add(OPUS)
    w.says = EASY
    await $.prompt.submit({ text: 'rename this one variable for me', ...typed })
    expect(await step($, w)).toEqual([])
    expect(w.toasts).toEqual([])
    w.refused.clear()
    expect(await ask($, w, 'rename this one variable, again', EASY)).toBe('sonnet low')
  })

  test('the app has another model stand in for its own: that is left to it', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    await step($, w, { model: 'claude-opus-5-5' })
    expect(w.sent.at(-1)).toBe('claude-opus-5-5 low')
    await ask($, w, 'find why the parser hangs', HARD)
    await step($, w, { model: SONNET })
    expect(w.sent.at(-1)).toBe('sonnet high')
  })
})

describe('the person’s own choice', () => {
  const pickInApp = ($: Engine, w: World, to: string, source = 'picker') => {
    const from = w.app
    w.app = to
    return $.classic.PostModelSwitch({ from_model: from, to_model: to, requested_model: null, source, context_tokens: 0 } as never)
  }

  test('a model picked in the app answers this chat from there on, with the effort still picked; "auto model" gives it back', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    await pickInApp($, w, SONNET)
    expect(w.toasts.join()).toContain('アプリで選んだ Sonnet 5.6 で動かします')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('sonnet high')
    // The effort alone is asked for.
    expect(w.asked.at(-1)!.system).not.toContain('"tier"')
    const said = await say($, 'auto model')
    expect(said).toContain('モデルとエフォート')
    expect(await ask($, w, 'find why the other parser hangs', HARD)).toBe('opus high')
  })

  test('the app setting its model up, its own fallback and a resumed chat are no choice', MODEL, async ($, on) => {
    const w = chat(on)
    await pickInApp($, w, SONNET, 'sdk')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    for (const source of ['auto', 'resume']) await pickInApp($, w, w.app === OPUS ? SONNET : OPUS, source)
    // Nor is the same model by another name.
    await pickInApp($, w, `${w.app}[1m]`)
    expect(w.toasts).toEqual([])
    expect(await ask($, w, 'find why the other parser hangs', HARD)).toMatch(/opus|claude-opus-5-6/)
    expect(w.asked.at(-1)!.system).toContain('"tier"')
  })

  test('a chat held to a model that goes on to another than the two is held no more once it is back', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    await pickInApp($, w, SONNET)
    await pickInApp($, w, 'claude-fable-5-2')
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('claude-fable-5-2 low')
    await pickInApp($, w, OPUS)
    expect(await ask($, w, 'and the third one as well', EASY)).toBe('sonnet low')
    expect(w.toasts.filter(t => t.includes('アプリで選んだ'))).toHaveLength(1)
  })

  test('Auto off: the next message runs on the app’s model; on again, Auto picks again', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    const off = await say($, 'auto')
    expect(off).toContain('次のメッセージから、アプリで選んだ Opus')
    await $.prompt.submit({ text: 'rename that one variable too', ...typed })
    await step($, w)
    expect(w.sent.at(-1)).toBe('opus medium')
    await say($, 'auto on')
    expect(await ask($, w, 'and the third one as well', EASY)).toBe('opus low')
  })

  test('/effortless auto: what each word does, and an unknown one says the known', async ($, on) => {
    const w = chat(on)
    const run = (args: string) => say($, args)
    expect(await run('auto model')).toBe('自動をオンにしました。メッセージごとにモデルとエフォートを選びます。')
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    expect(await run('auto effort')).toBe('自動をオンにしました。メッセージごとにエフォートを選びます。')
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('opus low')
    expect(await run('auto off')).toBe('自動をオフにしました。エフォートは手動で選びます。')
    expect(await run('auto off')).toBe('自動をオフにしました。エフォートは手動で選びます。')
    expect(await run('auto')).toBe('自動をオンにしました。メッセージごとにエフォートを選びます。')
    expect(await run('auto modle')).toContain('auto model')
    w.app = 'claude-fable-5-2'
    expect(await run('auto model')).toContain('Fable を選んでいる間は、エフォートだけ')
  })

  test('what Auto picks is this chat’s own: another chat’s choice stays out, and is where the next chat starts', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true, savedSettings: { autoPicks: 'model' } }
    const w = chat(on, { shared })
    await start($)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    shared.savedSettings = { autoPicks: 'effort', effortCeiling: 'medium' }
    // The rest of what the other chat saved holds here too.
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus medium')
    expect(w.asked.at(-1)!.system).toContain('"tier"')
    await say($, 'auto effort')
    expect(shared.savedSettings).toEqual({ autoPicks: 'effort', effortCeiling: 'medium' })
    await ask($, w, 'and the other parser as well', EASY)
    expect(w.asked.at(-1)!.system).not.toContain('"tier"')
  })

  test('a reload and a /clear keep what this chat was set to pick', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true, savedSettings: { autoPicks: 'effort' } }
    const w = chat(on, { shared, picks: 'model' })
    await start($)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    await cleared($, w)
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('sonnet low')
    expect(shared.savedSettings).toEqual({ autoPicks: 'effort' })
  })

  test('a choice the store does not take holds in this chat, and says that it does so only here', async ($, on) => {
    const w = chat(on, { shared: { toldRouted: true, setupDone: true }, full: true })
    await start($)
    expect(await say($, 'auto model')).toContain('モデルとエフォート')
    expect(w.toasts.filter(t => t.includes('この会話だけに効きます')).length).toBeGreaterThan(0)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
  })

  test('the setting changed back to the effort alone: the chat is on the app’s model from the next message', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    await say($, 'auto effort')
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('opus low')
    expect(w.asked.at(-1)!.system).not.toContain('"tier"')
  })
})

describe('around the chat', () => {
  test('a fork runs on the model the chat was on as it began, any other subagent on its own', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    w.agents.push({ id: 'f1', type: 'fork' }, { id: 'g1', type: 'general-purpose' })
    await step($, w, { agentId: 'f1' })
    await step($, w, { agentId: 'g1' })
    expect(w.sent.slice(-2)).toEqual(['f1 sonnet medium', 'g1 opus medium'])
    // The chat goes up meanwhile: the fork stays with its cache.
    await ask($, w, 'find why the parser hangs', HARD)
    await step($, w, { agentId: 'f1', index: 1 })
    expect(w.sent.at(-1)).toBe('f1 sonnet high')
  })

  test('a fork whose model gives no answer runs on the app’s from there on, and is not tried again at each request', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    w.agents.push({ id: 'f1', type: 'fork' })
    w.refused.add(SONNET)
    w.sent.length = 0
    await step($, w, { agentId: 'f1' })
    await step($, w, { agentId: 'f1', index: 1 })
    expect(w.sent).toEqual(['f1 sonnet medium', 'f1 opus medium', 'f1 opus medium'])
  })

  test('a subagent’s answers do not move the chat’s cache', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    w.agents.push({ id: 'g1', type: 'general-purpose' })
    await step($, w, { agentId: 'g1' })
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('sonnet low')
  })

  /** A message, the turn it starts, and its end. */
  const wholeTurn = async ($: Engine, w: World, text: string, says: Says) => {
    w.engine = $
    w.says = says
    await $.prompt.submit({ text, ...typed })
    await $.turn.start({ text, turnId: 't1' } as never)
    await step($, w)
    await turn($, 't1')
    await w.clock.advance(5000)
  }
  const turn = ($: Engine, turnId: string) => $.turn.complete({ turnId, answer: 'Done.', durationMs: 1, isAborted: false, reason: 'answer' } as never)

  test('typed while a turn runs: up at once, down when it ends', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', { effort: 'medium', tier: 'sonnet' })
    w.says = HARD
    await $.prompt.submit({ text: 'and find why the parser hangs', turnId: 't1', ...typed } as never)
    await step($, w, { index: 1 })
    expect(w.sent.at(-1)).toBe('opus high')
    // Down in level: the running turn keeps both till it ends.
    w.says = { effort: 'low', tier: 'sonnet', use: 'sonnet' }
    await $.prompt.submit({ text: 'then with Sonnet rename the file', turnId: 't1', ...typed } as never)
    await step($, w, { index: 2 })
    expect(w.sent.at(-1)).toBe('opus high')
    await turn($, 't1')
    await step($, w, { turnId: 't2' })
    expect(w.sent.at(-1)).toBe('sonnet low')
  })

  test('typed while a turn runs: a lower model waits for its end though the level is the same', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'find why the parser hangs', HARD)
    w.says = { ...HARD, use: 'sonnet' }
    await $.prompt.submit({ text: 'then with Sonnet rename the file', turnId: 't1', ...typed } as never)
    await step($, w, { index: 1 })
    expect(w.sent.at(-1)).toBe('opus high')
    await turn($, 't1')
    await step($, w, { turnId: 't2' })
    expect(w.sent.at(-1)).toBe('sonnet high')
  })

  test('each write of the route is kept with the conversation', MODEL, async ($, on) => {
    const w = chat(on)
    const kept: unknown[] = []
    on('state.set', { plugin: 'effortless', key: 'route' } as never, ((_$: unknown, e: { lasts?: unknown }, next: (e: unknown) => unknown) => {
      kept.push(e.lasts)
      return next(e)
    }) as never)
    await ask($, w, 'rename this one variable for me', EASY)
    await ask($, w, 'find why the parser hangs', HARD)
    await say($, 'auto off')
    await ask($, w, 'rename that one variable too', EASY)
    expect(kept.length).toBeGreaterThan(2)
    expect(kept.every(lasts => lasts === 'transcript')).toBe(true)
  })

  test('a chat opened again goes on where it was left', MODEL, async ($, on) => {
    const w = chat(on, { route: { lane: 'sonnet', why: 'easy' } })
    expect(await ask($, w, 'and rename that other one', null)).toBe('sonnet medium')
  })
  for (const [name, route] of [['a lane that is none', { lane: 'claude-evil', why: 'easy' }], ['a word', 'sonnet'], ['a list', [1]]] as const)
    test(`a kept route spoilt (${name}) is none`, MODEL, async ($, on) => {
      const w = chat(on, { route })
      expect(await ask($, w, 'and rename that other one', null)).toBe('opus medium')
      expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    })

  test('Jev is not asked where the model is picked too', withOptions({ judge: 'jev', typesafeKey: 'k' }), async ($, on) => {
    const w = chat(on)
    let fetched = 0
    on('http.fetch', () => {
      fetched++
      return { value: { status: 500, ok: false, headers: {}, text: '' } } as never
    })
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    expect(fetched).toBe(0)
  })

  test('the first time another model answers it is said, once and for good', MODEL, async ($, on) => {
    const w = chat(on, { stored: { toldRouted: false } })
    await ask($, w, 'rename this one variable for me', EASY)
    await ask($, w, 'rename that one variable too', EASY)
    expect(w.toasts.filter(t => t.includes('ここからは Sonnet 5.6 が答えます'))).toHaveLength(1)
  })

  test('the stats count each model’s messages, requests and cost, the moves and what failed', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await step($, w, { index: 1 })
    await ask($, w, 'the button still does nothing', { effort: 'medium', tier: 'sonnet', redo: true })
    const text = await say($, 'stats')
    expect(text).toContain('Sonnet 1 件（うち 1 件はやり直し）、リクエスト 2 件')
    expect(text).toContain('Opus 1 件、リクエスト 1 件')
    expect(text).toContain('会話の途中でのモデルの切り替え: 1 回')
  })

  test('a handoff is written by the model whose cache holds the chat, and the work goes on on it', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.forked).toEqual([])
    expect(w.over.map(o => o.model)).toEqual([SONNET])
    expect(w.over[0]!.prompt).toContain(HANDOFF_PROMPT.slice(0, 40))
  })

  /** A handoff through its /clear: what the first request of the fresh chat went out as. */
  const handedOff = async ($: Engine, w: World) => {
    w.ran.length = 0
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    await step($, w, { turnId: 't9' })
    return w.sent.at(-1)
  }

  test('the fresh chat of a handoff goes on with the work on the model a break gives it, whatever small talk came last', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    // Up on Opus for the hang; then work for Sonnet, done on Opus since the chat was warm there.
    await wholeTurn($, w, 'find why the parser hangs', HARD)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await wholeTurn($, w, 'thanks, that works', EASY)
    expect(w.sent.at(-1)).toBe('opus low')
    // At the level of that work, which the small talk is not.
    expect(await handedOff($, w)).toBe('sonnet medium')
    // Still the same work: that it failed is told of the level it ran at.
    await wholeTurn($, w, 'the button still does nothing', { effort: 'medium', tier: 'sonnet', redo: true })
    expect(w.sent.at(-1)).toBe('opus high')
    await wholeTurn($, w, 'thanks, that works', EASY)
    expect(await handedOff($, w)).toBe('opus high')
  })

  test('after a model picked in the app, the fresh chat of a handoff starts on that one', MODEL, async ($, on) => {
    const w = chat(on, { app: SONNET })
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    w.app = OPUS
    await $.classic.PostModelSwitch({ from_model: SONNET, to_model: OPUS, requested_model: null, source: 'picker', context_tokens: 0 } as never)
    await wholeTurn($, w, 'and one to import', { effort: 'medium', tier: 'sonnet' })
    expect(await handedOff($, w)).toBe('opus medium')
  })

  test('Auto off, and Save mode, outlast a /clear and a handoff', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'high', tier: 'sonnet' })
    expect(w.sent.at(-1)).toBe('sonnet high')
    await say($, 'auto off')
    expect(await handedOff($, w)).toBe('opus medium')
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus medium')
    await cleared($, w)
    expect(await ask($, w, 'and rename that one too', EASY)).toBe('opus medium')
    expect(await say($, 'auto')).toContain('自動をオンにしました')
    await say($, 'save')
    await cleared($, w)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('sonnet medium')
    expect(await say($, 'save')).toContain('節約モードを終了しました')
  })

  test('work of a chat left behind is not what failed in the next one', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'redesign the whole pipeline', { effort: 'max', tier: 'opus' })
    await cleared($, w)
    expect(await ask($, w, 'this button does nothing', { effort: 'medium', tier: 'sonnet', redo: true })).toBe('sonnet medium')
  })

  test('where the chat does not come with that question (an older Claude Code), the app’s model writes it', MODEL, async ($, on) => {
    const w = chat(on)
    w.seen = 0
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.over).toHaveLength(1)
    expect(w.forked).toHaveLength(1)
  })
})

describe('what is shown', () => {
  test('the band names the model that answers, not the one the app is set to', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    const band = await $.ui.mount(BAND)
    expect(await drawn(band)).toContain('Sonnet')
    expect(await drawn(band)).not.toContain('Opus')
    await ask($, w, 'find why the parser hangs', HARD)
    expect(await drawn(band)).toContain('Opus')
    await band.unmount()
  })

  test('the reason, where it is shown, says why the chat is on its model', withOptions({ hide: '' }), async ($, on) => {
    const w = chat(on)
    const band = await $.ui.mount(BAND)
    await ask($, w, 'find why the parser hangs', { ...HARD, why: '原因不明の不具合' })
    expect(await drawn(band)).toContain('Haiku: 原因不明の不具合')
    await ask($, w, 'rename this one variable for me', { ...EASY, why: '小さな変更' })
    expect(await drawn(band)).toContain('Haiku: 小さな変更。会話の読み直しを避けるため Opus のまま')
    await ask($, w, 'it still hangs as before', { ...HARD, redo: true, why: 'まだ直らない' })
    expect(await drawn(band)).toContain('Opus でやり直します')
    await band.unmount()
  })

  test('/effortless bench: the messages near the line as well, where Auto picks the model', MODEL, async ($, on) => {
    const w = chat(on)
    w.says = { effort: 'high', tier: 'opus' }
    const written: Record<string, string> = {}
    on('fs.read', (_$, e) => ({
      value: JSON.stringify(String(e.path).endsWith('judge-cases.json')
        ? { cases: [{ id: 'a', kind: 'k', current: { model: 'sonnet', effort: 'medium' }, message: 'do a thing please', ok: ['high'] }] }
        : { cases: [{ id: 'x1', message: 'why does it hang?', tier: 'opus', why: '' }, { id: 'x2', message: 'add an index', context: 'user: hi', tier: 'sonnet', why: '' }] }),
    }) as never)
    on('fs.write', (_$, e) => {
      written[String(e.path).endsWith('.json') ? 'json' : 'md'] = String((e as { text?: string }).text)
      return { value: undefined } as never
    })
    const said = await say($, 'bench')
    expect(said).toContain('モデルの見分け: 2 件中 1 件正解（Sonnet が 1 件中 0 件、Opus が 1 件中 1 件）')
    expect(said).toContain('- x2: 答え opus、正解 sonnet: "add an index"')
    expect(JSON.parse(written.json ?? '{}').tiers).toEqual([{ id: 'x1', tier: 'opus' }, { id: 'x2', tier: 'opus' }])
  })

  test('the settings: what Auto picks and Mythos are kept, and apply', async ($, on) => {
    const w = chat(on)
    await say($, 'settings')
    const band = await $.ui.mount(BAND)
    await band.press({ key: 'settings-card-effort' })
    expect(await band.find({ key: 'settings-mythos' })).toBeUndefined()
    await band.select({ key: 'settings-auto-picks', value: 'model' })
    await band.press({ key: 'settings-mythos' })
    await band.press({ key: 'settings-save' })
    await band.unmount()
    expect(await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })).toBe('mythos high')
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
  })
})
