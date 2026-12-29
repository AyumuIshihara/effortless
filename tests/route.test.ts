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
    // Long but settled work stays on Sonnet; from Extra high up it goes to Opus as well, for what it does better there.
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
    const failed = (lane: 'sonnet' | 'opus', effort: Effort, over: Partial<Ask> = {}) => at({ warm: lane, need: 'low', tier: 'sonnet', failed: { lane, effort }, ...over })
    expect(failed('sonnet', 'low')).toBe('sonnet medium easy')
    expect(failed('sonnet', 'medium')).toBe('opus high failed')
    expect(failed('opus', 'medium')).toBe('opus high failed')
    expect(failed('opus', 'xhigh')).toBe('opus max failed')
    expect(failed('opus', 'max')).toBe('opus max failed')
    // What the judge asks now, where that is higher.
    expect(failed('sonnet', 'low', { need: 'xhigh' })).toBe('opus xhigh failed')
  })

  test('Mythos: only where it is allowed, for work Opus failed at its last level, and at that level', () => {
    const failed = (effort: Effort, over: Partial<Ask> = {}) => at({ warm: 'opus', need: 'medium', tier: 'opus', mythos: true, failed: { lane: 'opus', effort }, ...over })
    expect(failed('high')).toBe('opus xhigh failed')
    // The next level up on Opus does better in the benchmarks than Mythos at this one, and for less.
    expect(failed('xhigh')).toBe('opus max failed')
    expect(failed('max')).toBe('mythos max failed')
    expect(failed('max', { mythos: false })).toBe('opus max failed')
    // It reads the whole chat afresh, at twice what Opus takes for it: past the line, or where the length is not known, the
    // work stays on Opus.
    expect(failed('max', { tokens: LONG_CHAT })).toBe('mythos max failed')
    expect(failed('max', { tokens: LONG_CHAT + 1 })).toBe('opus max failed')
    expect(failed('max', { tokens: Infinity })).toBe('opus max failed')
    // Asked for by name after that failure, it starts from the level Opus had too; any other model goes a step up.
    expect(failed('xhigh', { use: 'mythos' })).toBe('mythos xhigh named')
    expect(failed('xhigh', { use: 'mythos', need: 'max' })).toBe('mythos max named')
    expect(failed('high', { use: 'opus' })).toBe('opus xhigh named')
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
    expect(at({ saving: true, use: 'opus', need: 'low', tier: 'sonnet' })).toBe('opus low named')
  })

  test('whatever comes in, the answer is a lane and a level', () => {
    const efforts: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
    let seen = 0
    for (const need of efforts)
      for (const tier of [undefined, 'sonnet', 'opus'] as const)
        for (const warm of [undefined, 'sonnet', 'opus'] as const)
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
                    // Nor by itself into a long chat.
                    if (tokens > LONG_CHAT && got.lane === 'mythos' && use !== 'mythos') throw new Error('long')
                    if (warm === 'opus' && got.lane === 'sonnet' && use !== 'sonnet') throw new Error('down')
                  }
    expect(seen).toBe(5 * 3 * 3 * 2 * 4 * 4 * 2 * 2)
  })

  test('dollars: each kind of token at its price, and a write at the 1-hour one only where the answer says it was', () => {
    const wrote = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: 1_000_000 }
    const cost = (usage: object) => dollars('sonnet', usage as never).toFixed(6)
    const split = { ephemeral_1h_input_tokens: 750_000, ephemeral_5m_input_tokens: 250_000 }
    expect(dollars('opus', { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_input_tokens: 2_000_000, cache_creation_input_tokens: 1_000_000, ...split } as never).toFixed(6)).toBe((4 + 2 + 0.4 + 0.25 * 5 + 0.75 * 8).toFixed(6))
    expect(dollars('sonnet', { input_tokens: 0, output_tokens: 0 })).toBe(0)
    // The two counts nested, as the API has them, read the same.
    expect(cost({ ...wrote, cache_creation: split })).toBe((0.25 * 2.5 + 0.75 * 4).toFixed(6))
    expect(cost({ ...wrote, cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 1_000_000 } })).toBe('2.500000')
    // A lifetime not told is five minutes, as Claude Code's own /cost has it; in part told, so is the rest.
    expect(cost(wrote)).toBe('2.500000')
    expect(cost({ ...wrote, cache_creation: null })).toBe('2.500000')
    expect(cost({ ...wrote, ephemeral_1h_input_tokens: 400_000 })).toBe((0.6 * 2.5 + 0.4 * 4).toFixed(6))
    // Never more of them than was written.
    expect(cost({ ...wrote, ephemeral_1h_input_tokens: 9_000_000 })).toBe('4.000000')
  })
})

describe('what the judge is asked and answers', () => {
  test('the effort alone: nothing about a model to pick is asked', () => {
    const plain = judgeSystem('これは Opus でやって', false)
    expect(plain).not.toContain('"tier"')
    expect(plain).not.toContain('"redo"')
    expect(plain).not.toContain('"use"')
    expect(plain).toContain("in the user's language")
    expect(plain).toContain('Effort is relative to the model in use ("Current" names it)')
    expect(plain).not.toContain('Effort is for the work itself')
  })

  test('the model too: which model, whether the last work failed, and by name only where one is named', () => {
    const asked = judgeSystem('fix the typo', true)
    expect(asked).toContain('"tier":"sonnet|opus"')
    expect(asked).toContain('"redo":true|false')
    expect(asked).not.toContain('"use"')
    for (const text of ['これはオーパスでやって', 'do it with Sonnet', 'ミュトスに聞いて', 'ミトスに聞いて', 'Ｏｐｕｓで直して', 'ｿﾈｯﾄで直して', 'claude-opus-5-6で直して']) expect(judgeSystem(text, true)).toContain('"use":"sonnet|opus|mythos"|null')
    // A word that only holds one of the names is none.
    for (const text of ['draw an octopus', 'コーパスを集めて']) expect(judgeSystem(text, true)).not.toContain('"use"')
    // The level is that of the work: it runs as it is on whichever model is picked.
    expect(asked).toContain('Effort is for the work itself, whichever model does it: for one and the same task name the same level, whatever model "Current" names.')
    expect(asked).not.toContain('Effort is relative to the model in use')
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

test('a change of model shows each level as it went out: the one before under the Max of the model before', () => {
  const pick = { model: 'mythos', effort: 'high', why: 'x', by: 'haiku' } as const
  const cfg = { floor: 'low', ceiling: 'max', fableCeiling: 'medium' } as const
  expect(heldToModel(pick, { from: 'high', to: 'high', fromLane: 'opus', toLane: 'mythos' }, 'mythos', cfg).switchedNow).toEqual({ from: 'high', to: 'medium', fromLane: 'opus', toLane: 'mythos' })
  expect(heldToModel({ ...pick, model: 'opus' }, { from: 'high', to: 'high', fromLane: 'mythos', toLane: 'opus' }, 'opus', cfg).switchedNow).toEqual({ from: 'medium', to: 'high', fromLane: 'mythos', toLane: 'opus' })
})

test('the stats tell the models apart only where Auto picked one', () => {
  const spent = { ...asSpent(null), prompts: 3, requests: 5, input: 10, byEffort: { low: { prompts: 3, cost: 10 } }, judge: { jev: 0, haiku: 3, ms: 900, tokens: 30 } }
  expect(savedText(spent)).not.toContain('モデルごと')
  const both = savedText({ ...spent, byLane: { sonnet: { prompts: 2, failed: 1, requests: 4, cost: 0.123 }, opus: { prompts: 1, failed: 0, requests: 1, cost: 1.5 } }, moves: { count: 1, cost: 0.4 } })
  expect(both).toContain('Sonnet 応答 2 件、リクエスト 4 件、$0.12、やり直しの指摘 1 件 / Opus 応答 1 件、リクエスト 1 件、$1.50\n')
  expect(both).toContain('モデルの切り替え: 1 回、そのときの読み込み（新しい入力も含む）に $0.40')
  // Kept by a version that had none, or spoilt: read as none.
  expect(asSpent({ byLane: 3, moves: { count: 'x' } })).toMatchObject({ moves: { count: 0, cost: 0 } })
  expect(asSpent({ byLane: 3 }).byLane).toBeUndefined()
  const spoilt = savedText({ ...spent, byLane: { sonnet: { prompts: 2, cost: 'much' }, opus: 7, haiku: { prompts: 9 } }, moves: { count: 0, cost: 0 } } as never)
  expect(spoilt).toContain('Sonnet 応答 2 件、リクエスト 0 件、$0.00')
  expect(spoilt).not.toContain('Opus')
  expect(spoilt).not.toContain('Haiku 9')
  // No move, nothing said of any.
  expect(spoilt).not.toContain('モデルの切り替え')
  // Work carried on by a handoff alone: no message judged yet, and still counted.
  expect(savedText({ ...asSpent(null), requests: 1, byLane: { opus: { prompts: 1, failed: 0, requests: 1, cost: 0.2 } } })).toContain('Opus 応答 1 件、リクエスト 1 件、$0.20')
})

// ---------------------------------------------------------------------------------------------------------------------

const USAGE = { input_tokens: 100, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 1000, ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 }
const MODEL = { options: { autoPicks: 'model' } } as never
const withOptions = (options: Record<string, string>) => ({ options: { autoPicks: 'model', ...options } }) as never

type Says = { effort?: string; tier?: string; redo?: boolean; use?: string; why?: string } | null

/** What a /clear does before it returns: the chat ends, the next one's state starts over, its start is told (seen on 2.1.358). */
async function cleared($: Engine, w: { chatId: string; written: Set<string>; startsLate: boolean; clearsUnheard: boolean }) {
  if (!w.clearsUnheard) await $.session.end({ reason: 'clear', sessionId: w.chatId } as never)
  w.chatId = `${w.chatId}-cleared`
  w.written.clear()
  if (!w.startsLate && !w.clearsUnheard) await $.classic.SessionStart({ hook_event_name: 'SessionStart', source: 'clear', session_id: w.chatId } as never)
}

/** Another chat opened in the same window (/resume). `first`: which is told first, its start or the end of the one before.
 * `told`: what the app says of its last answer. */
async function reopened($: Engine, w: { chatId: string; written: Set<string> }, first: 'start' | 'end', told: { seconds_since_last_response?: number; prompt_cache_likely_expired?: boolean } = {}) {
  const from = w.chatId
  w.chatId = 'chat-b'
  const starts = () => $.classic.SessionStart({ hook_event_name: 'SessionStart', source: 'resume', session_id: w.chatId, ...told } as never)
  if (first === 'start') await starts()
  await $.session.end({ reason: 'resume', sessionId: from } as never)
  w.written.clear()
  if (first === 'end') await starts()
}

/** The app under the mod: a chat it runs on `app`, the judge's reply (`says`, none where null) and what each request gets. */
function chat(on: On, over: { app?: string; stored?: Record<string, unknown>; env?: Record<string, string>; route?: unknown; picks?: 'effort' | 'model'; shared?: Record<string, unknown>; full?: boolean } = {}) {
  const w = {
    app: over.app ?? OPUS,
    says: { effort: 'low', tier: 'sonnet' } as Says,
    /** What the chat's last answer read; none told where undefined (a chat opened again), and then the app's estimate, if any. */
    tokens: 50_000 as number | undefined,
    estimate: 50_000 as number | undefined,
    asked: [] as { system: string; prompt: string; maxTokens?: number }[],
    /** Each request as it left the mod: "opus high", a subagent's with its id before it. */
    sent: [] as string[],
    /** The models that give no answer. (The engine's own pieces of such a stream: see unlessRefused.) */
    refused: new Set<string>(),
    /** What happens as one of those gives none. */
    whenRefused: undefined as (() => Promise<unknown>) | undefined,
    toasts: [] as string[],
    /** What went to Claude beside the messages. */
    told: [] as string[],
    ran: [] as string[],
    agents: [] as { id: string; type: string; parentId?: string }[],
    /** What happens as the subagents are listed. That fails where this does. */
    whenListed: undefined as (() => Promise<unknown>) | undefined,
    commands: [{ name: 'model' }, { name: 'effort' }] as { name: string; source?: string; description?: string }[],
    forked: [] as string[],
    /** What the chat's model was asked over the chat as it stands. */
    over: [] as { model?: string; prompt: string }[],
    seen: 60_000,
    /** What happens as the length of the chat is read. */
    whenMeasured: undefined as (() => Promise<unknown>) | undefined,
    /** What happens as the app's model is read. The read fails where this does. */
    whenNamed: undefined as (() => Promise<unknown>) | undefined,
    /** What happens as a part of the mod's own state is read, and what is answered instead where it says so. */
    whenRead: undefined as ((key: string) => Promise<{ deny: string } | undefined>) | undefined,
    /** What happens as a value of the store every chat shares is read. */
    whenStored: undefined as ((key: string) => Promise<unknown>) | undefined,
    /** The messages that went in. */
    entered: [] as string[],
    /** The app lets none in. */
    isShut: false,
    /** It lets one in once this resolves. */
    lets: undefined as Promise<void> | undefined,
    /** What the terminal is waiting for, if anything: a dialog open there. */
    dialog: undefined as string | undefined,
    /** The judge answers once this resolves. */
    hold: undefined as Promise<void> | undefined,
    chatId: 'chat-a',
    /** The start of a cleared chat is not told by the time the /clear is back. */
    startsLate: false,
    /** Neither the end of a cleared chat nor the start of the next is told. */
    clearsUnheard: false,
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
    on('store.get', (async (_$: unknown, e: { key: string }) => {
      await w.whenStored?.(e.key)
      return { value: shared[e.key] ?? null, version }
    }) as never)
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
    const instead = await w.whenRead?.(e.key)
    if (instead) return instead
    const got = await next(e)
    if (w.written.has(e.key)) return got
    const seeded: Record<string, unknown> = w.chatId === 'chat-a' ? { route: over.route, autoPicks: over.picks } : {}
    return { value: { ...got.value, value: seeded[e.key] } }
  }) as never)
  on('state.set', { plugin: 'effortless' } as never, ((_$: unknown, e: { key: string }, next: (e: unknown) => unknown) => {
    w.written.add(e.key)
    return next(e)
  }) as never)
  on('agent.list', async () => {
    await w.whenListed?.()
    return { value: w.agents.map(a => ({ ...a, description: a.id, status: 'running' })) } as never
  })
  on('session.id', () => ({ value: w.chatId }) as never)
  // A terminal another machine holds the conversation of: a handoff clears it with /clear there too.
  on('session.info', () => ({ value: { state: w.dialog ? { status: 'waiting', waitingFor: w.dialog } : { status: 'idle' }, isWorkspaceRemote: true } }) as never)
  on('session.load', () => {
    throw new Error('another machine holds the conversation')
  })
  on('session.model', async () => {
    await w.whenNamed?.()
    return { value: w.app } as never
  })
  on('session.messages', () => ({ value: [{ role: 'user', text: 'build the parser' }, { role: 'assistant', text: 'Built it.' }] }) as never)
  on('session.usage', async (_$, e) => {
    await w.whenMeasured?.()
    const context = { tokens: w.tokens, window: 1_000_000, percent: w.tokens === undefined ? undefined : w.tokens / 10_000 }
    return { value: { context: (e as { breakdown?: string }).breakdown ? { ...context, breakdown: w.estimate === undefined ? undefined : { totalTokens: w.estimate } } : context } } as never
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }) as never)
  on('session.compact', (_$, e) => ({ messages: e.messages }) as never)
  on('command.list', () => ({ value: w.commands }) as never)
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
  on('prompt.submit', async (_$, e) => {
    await w.lets
    if (w.isShut) return { drop: 'not now' } as never
    w.told.push(...((e as { context?: string[] }).context ?? []))
    w.entered.push(e.text)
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
    if (w.refused.has(e.model)) {
      await w.whenRefused?.()
      return { ...result, answer: '', stopReason: null, usage: null } as never
    }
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
const start = ($: Engine, surface = 'desktop') => $.session.start({ cwd: '.', surface, isInteractive: true } as never)
/** The end of a turn. */
const turn = ($: Engine, turnId: string) => $.turn.complete({ turnId, answer: 'Done.', durationMs: 1, isAborted: false, reason: 'answer' } as never)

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

/** The app put on another model: by its picker, or by what `source` names. */
const pickInApp = ($: Engine, w: World, to: string, source = 'picker') => {
  const from = w.app
  w.app = to
  return $.classic.PostModelSwitch({ from_model: from, to_model: to, requested_model: null, source, context_tokens: 0 } as never)
}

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
    // Sonnet by its plain id: it has the 1M window without [1m].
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
    expect(await ask($, w, 'and rename the third one', null)).toBe('opus medium')
  })

  test('no verdict after Mythos: it was called in for its message alone, so the level in force says which of the two goes on', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    expect(await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })).toBe('mythos high')
    // Going on with that work is Mythos's still.
    expect(await ask($, w, '続けて', null)).toBe('mythos high')
    expect(await ask($, w, 'and rename that other one', null)).toBe('opus high')
    expect(await ask($, w, 'Mythos にもう一度頼みたい', { ...HARD, use: 'mythos' })).toBe('mythos high')
    expect(await ask($, w, 'max effort: check every row', null)).toBe('opus max')
  })

  test('the same where the chat Mythos answered last is opened again, with no level in force yet', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on, { route: { lane: 'mythos', why: 'named' } })
    expect(await ask($, w, 'and rename that other one', null)).toBe('sonnet medium')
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

  test('a chat whose length cannot be read counts as long', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    w.whenMeasured = () => Promise.reject(new Error('gone'))
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('sonnet high')
    w.whenMeasured = undefined
    // Read, but with neither the last answer's tokens nor an estimate in it.
    w.tokens = w.estimate = undefined
    expect(await ask($, w, 'and why it does so on Mondays', HARD)).toBe('sonnet high')
    w.tokens = 50_000
    expect(await ask($, w, 'find why the other parser hangs', HARD)).toBe('opus high')
  })

  test('a level named in the message is used, and the judge still says which model', MODEL, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'medium effort: find why the parser hangs', { effort: 'xhigh', tier: 'opus' })).toBe('opus medium')
    expect(w.asked).toHaveLength(1)
    // The judge down: the level alone, on the model the chat is on.
    await cleared($, w)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    expect(await ask($, w, 'high effort: now the other hang', null)).toBe('sonnet high')
  })

  test('a model named in the message is used', MODEL, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'これは Opus でやって: 変数名を直す', { ...EASY, use: 'opus' })).toBe('opus low')
    expect(await ask($, w, 'Sonnet で十分なので直して', { ...HARD, use: 'sonnet' })).toBe('sonnet high')
    // Mythos is off: said so, and picked as any other message.
    expect(await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })).toBe('opus high')
    expect(w.toasts.filter(t => t.includes('Mythos も使う'))).toHaveLength(1)
  })

  test('a model counts as asked for only where the message itself names it, in any width of letter', MODEL, async ($, on) => {
    const w = chat(on)
    w.commands.push({ name: 'deploy', source: 'user', description: 'Deploys the site with Opus.' })
    for (const text of ['/deploy the new page', 'draw an octopus for the page', 'do it the way you said above'])
      expect(await ask($, w, text, { ...EASY, use: 'opus' })).toBe('sonnet low')
    expect(await ask($, w, 'ﾐﾄｽで変数名を直して', { ...EASY, use: 'mythos' })).toBe('sonnet low')
    expect(w.toasts.filter(t => t.includes('Mythos も使う'))).toHaveLength(1)
    expect(await ask($, w, 'Ｏｐｕｓで変数名を直して', { ...EASY, use: 'opus' })).toBe('opus low')
  })

  test('asked for a model its environment does not name, Claude is told that it is the one that answers', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'これは Opus でやって: 変数名を直す', { ...EASY, use: 'opus' })
    await ask($, w, 'Opus の料金を表にして', EASY)
    expect(w.told).toEqual([])
    expect(await ask($, w, 'Sonnet で十分なので直して', { ...HARD, use: 'sonnet' })).toBe('sonnet high')
    expect(w.told).toHaveLength(1)
    expect(w.told[0]).toContain('answered by Claude Sonnet 5.6, as')
    // Typed while Opus works, it waits for the end of that turn: Opus may read it yet, or Sonnet in a turn of its own.
    await ask($, w, 'Opus に戻して続けて', { ...HARD, use: 'opus' })
    await $.turn.start({ turnId: 't2', prompt: 'x' } as never)
    w.says = { ...EASY, use: 'sonnet' }
    await $.prompt.submit({ text: 'Sonnet で表も直して', ...typed, turnId: 't2' } as never)
    expect(w.told).toHaveLength(2)
    expect(w.told[1]).toContain('asks for Claude Sonnet 5.6')
    expect(w.told[1]).toContain('If this message gets a turn of its own after that, it is answered by Claude Sonnet 5.6, unless a later message changes the model')
    expect(w.told[1]).not.toContain('This message is answered by')
    // One that gave no answer before may give none then either.
    await turn($, 't2')
    w.refused.add(SONNET)
    await step($, w, { turnId: 't3' })
    await $.turn.start({ turnId: 't3', prompt: 'x' } as never)
    await $.prompt.submit({ text: 'この表も Sonnet で', ...typed, turnId: 't3' } as never)
    expect(w.told).toHaveLength(3)
    expect(w.told[2]).toContain('it is answered by Claude Sonnet 5.6 (or by another model, where this account cannot use that one), unless')
    // Asked for once more before it was tried.
    await $.prompt.submit({ text: 'あの表も Sonnet で', ...typed, turnId: 't3' } as never)
    expect(w.told[3]).toBe(w.told[2])
    // The turn that runs may be moved up by a message typed after this one: nothing is said of where it ends.
    expect(w.told[3]).toContain('The turn running now stays on its model for now.')
  })

  test('Mythos where it is allowed: by name, and for its own message alone', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })).toBe('mythos high')
    // Whether it answers is not known yet, and is not said.
    expect(w.told[0]).toContain('answered by Claude Mythos 5.2 (or by another model')
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    expect(w.toasts).toEqual([])
  })

  test('Mythos keeps to its own Max', withOptions({ mythos: 'on', fableEffortCeiling: 'medium' }), async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })).toBe('mythos medium')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
  })

  test('Mythos under a lower Max is no step up from Opus at Max: asked for by name alone, and the work goes back to Opus where it was', withOptions({ mythos: 'on', fableEffortCeiling: 'medium' }), async ($, on) => {
    const w = chat(on)
    const still = { effort: 'medium', tier: 'opus', redo: true }
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'max', tier: 'opus' })).toBe('opus max')
    expect(await ask($, w, 'the pipeline still drops rows', still)).toBe('opus max')
    expect(await ask($, w, 'Mythos にも見てもらいたい', { ...still, use: 'mythos' })).toBe('mythos medium')
    expect(await ask($, w, 'and it drops them even now', still)).toBe('opus max')
  })

  test('nor is it where a message named a level past the Max of both', withOptions({ mythos: 'on', effortCeiling: 'high' }), async ($, on) => {
    const w = chat(on)
    const still = { effort: 'medium', tier: 'opus', redo: true }
    expect(await ask($, w, 'max effort: redesign the whole pipeline', HARD)).toBe('opus max')
    expect(await ask($, w, 'the pipeline still drops rows', still)).toBe('opus high')
    expect(await ask($, w, 'and it drops them even now', still)).toBe('opus high')
  })

  test('nor at a level below that the message names; at Max it is', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    const still = { effort: 'medium', tier: 'opus', redo: true }
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'max', tier: 'opus' })).toBe('opus max')
    expect(await ask($, w, 'high effort: the pipeline still drops rows', still)).toBe('opus high')
    expect(await ask($, w, 'max effort: and it drops them even now', still)).toBe('opus max')
    expect(await ask($, w, 'max effort: it drops them all the same', still)).toBe('mythos max')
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

  test('work that failed goes on from the level it went out at, not from one above its model’s Max', withOptions({ mythos: 'on', effortCeiling: 'high', fableEffortCeiling: 'max' }), async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'max', tier: 'opus' })).toBe('opus high')
    // Mythos is for what Opus failed at Max: this ran at High.
    expect(await ask($, w, 'the pipeline still drops rows', { ...HARD, redo: true })).toBe('opus high')
  })

  test('work that keeps failing goes up on Opus to its last level, and only then to Mythos', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    const still = { effort: 'medium', tier: 'opus', redo: true }
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'xhigh', tier: 'opus' })).toBe('opus xhigh')
    expect(await ask($, w, 'the pipeline still drops rows', still)).toBe('opus max')
    expect(await ask($, w, 'and it drops them even now', still)).toBe('mythos max')
  })

  test('what failed is the work done last: not one from before Auto was off, or picked the effort alone, or the app was on another model', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    const still = { effort: 'medium', tier: 'sonnet', redo: true }
    for (const [away, back, then] of [
      [() => say($, 'auto off'), () => say($, 'auto on'), 'opus medium'],
      [() => say($, 'auto effort'), () => say($, 'auto model'), 'opus medium'],
      // Neither model has the chat cached then.
      [() => pickInApp($, w, 'claude-fable-5-2', 'auto'), () => pickInApp($, w, OPUS, 'auto'), 'sonnet medium'],
    ] as const) {
      expect(await ask($, w, 'redesign the whole pipeline', { effort: 'xhigh', tier: 'opus' })).toBe('opus xhigh')
      await away()
      await ask($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
      await back()
      expect(await ask($, w, 'the button still does nothing', still)).toBe(then)
    }
    // Off and on again with no work in between, it is that work still: the command is heard as a message too.
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'xhigh', tier: 'opus' })).toBe('opus xhigh')
    await say($, 'auto off')
    await $.prompt.submit({ text: '/effortless auto on', ...typed } as never)
    await say($, 'auto on')
    expect(await ask($, w, 'the pipeline still drops rows', still)).toBe('opus max')
  })

  test('Max and Min hold the raised level too', withOptions({ effortCeiling: 'high' }), async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    expect(await ask($, w, 'it still hangs as before', { ...HARD, redo: true })).toBe('opus high')
  })

  test('save mode: no chat is moved up to Opus, and one on Opus stays', MODEL, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    await say($, 'save')
    expect(await ask($, w, 'find why the other parser hangs', HARD)).toBe('opus medium')
    await cleared($, w)
    expect(await ask($, w, 'and why the third one does', HARD)).toBe('sonnet medium')
    expect(await ask($, w, 'and why the fourth one does', HARD)).toBe('sonnet medium')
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
    expect(await ask($, w, 'redesign the whole pipeline', HARD)).toBe('opus high')
    expect(await during($, on, w, HARD, () => say($, 'auto off'))).toBe('sonnet medium')
  })

  test('the setting changed to the effort alone: the app’s model at the judged level', MODEL, async ($, on) => {
    const w = chat(on, { app: SONNET })
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'medium', tier: 'opus' })).toBe('opus medium')
    expect(await during($, on, w, HARD, () => say($, 'auto effort'))).toBe('sonnet high')
  })

  test('by any of these the app’s model answers it: what failed after that is not the work before it', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    for (const [away, back, then] of [
      [() => say($, 'auto off'), () => say($, 'auto on'), 'opus medium'],
      [() => say($, 'auto effort'), () => say($, 'auto model'), 'opus medium'],
      // Neither model has the chat cached then.
      [() => pickInApp($, w, 'claude-fable-5-2', 'auto'), () => pickInApp($, w, OPUS, 'auto'), 'sonnet medium'],
    ] as const) {
      expect(await ask($, w, 'redesign the whole pipeline', { effort: 'xhigh', tier: 'opus' })).toBe('opus xhigh')
      await during($, on, w, HARD, away)
      await back()
      expect(await ask($, w, 'it still hangs as before', { effort: 'medium', tier: 'sonnet', redo: true })).toBe(then)
    }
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

  test('a model picked in the app after that, as the verdict is turned into a route: that one', MODEL, async ($, on) => {
    const w = chat(on)
    w.whenMeasured = async () => {
      if (!w.asked.length) return
      w.whenMeasured = undefined
      await pickInApp($, w, SONNET)
    }
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('sonnet high')
    await ask($, w, 'find why the other parser hangs', HARD)
    expect(w.asked.at(-1)!.system).not.toContain('"tier"')
  })
})

describe('a model that gives no answer', () => {
  test('the app’s own answers in its place, nothing of the try shows, and that model is left alone for an hour', MODEL, async ($, on) => {
    const w = chat(on)
    w.refused.add(SONNET)
    w.says = EASY
    await $.prompt.submit({ text: 'rename this one variable for me', ...typed })
    const pieces = await step($, w)
    expect(w.sent).toEqual(['sonnet low', 'opus low'])
    expect(pieces.map(p => p.text)).toEqual(['hm', 'by opus'])
    expect(w.toasts).toEqual(['effortless: Sonnet 5.6 を使えなかったため、Opus 5.6 で続けます。1 時間は、メッセージで指定しない限り Sonnet 5.6 を選びません。'])
    expect(await say($, 'debug')).toContain('休み中のモデル Sonnet 5.6（あと 60 分）')
    // The rest of the turn, and the next message, do not try it again.
    await step($, w, { index: 1 })
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('opus low')
    // Nor at a break, where nothing holds the chat on Opus.
    await cleared($, w)
    expect(await ask($, w, 'and rename the third one', EASY)).toBe('opus low')
    await w.clock.advance(59 * 60_000)
    await cleared($, w)
    expect(await ask($, w, 'rename the one after that', EASY)).toBe('opus low')
    expect(w.sent.filter(s => s.startsWith('sonnet'))).toHaveLength(1)
    await w.clock.advance(2 * 60_000)
    await cleared($, w)
    w.refused.clear()
    expect(await ask($, w, 'and rename the fourth one', EASY)).toBe('sonnet low')
    expect(await say($, 'debug')).toContain('休み中のモデル なし')
  })

  test('Mythos gives none: Opus takes its place, and only where that gives none either the app’s own', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on, { app: SONNET })
    w.refused.add(MYTHOS)
    await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })
    await step($, w, { index: 1 })
    expect(w.sent).toEqual(['mythos high', 'opus high', 'opus high'])
    expect(w.toasts).toEqual(['effortless: Mythos 5.2 を使えなかったため、Opus 5.6 で続けます。1 時間は、メッセージで指定しない限り Mythos 5.2 を選びません。'])
    await w.clock.advance(61 * 60_000)
    w.refused.add(OPUS)
    w.sent.length = 0
    await ask($, w, 'Mythos にもう一度頼みたい', { ...HARD, use: 'mythos' })
    await step($, w, { index: 1 })
    expect(w.sent).toEqual(['mythos high', 'opus high', 'sonnet high', 'sonnet high'])
    expect(w.toasts.at(-1)).toBe('effortless: Mythos 5.2 と Opus 5.6 を使えなかったため、Sonnet 5.6 で続けます。1 時間は、メッセージで指定しない限り Mythos 5.2 と Opus 5.6 を選びません。')
  })

  test('left alone, it is tried once more where a message asks for it by name, and Claude is told that it may give no answer', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on, { app: SONNET })
    w.refused.add(MYTHOS)
    w.refused.add(OPUS)
    await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })
    // The rules leave both alone,
    await ask($, w, 'find why the parser hangs', HARD)
    expect(w.sent).toEqual(['mythos high', 'opus high', 'sonnet high', 'sonnet high'])
    // a message that names one does not; and where it gives none again, that is said again.
    await ask($, w, 'これは Opus でやって', { ...HARD, use: 'opus' })
    expect(w.sent.slice(4)).toEqual(['opus high', 'sonnet high'])
    expect(w.told.at(-1)).toContain('answered by Claude Opus 5.6 (or by another model')
    expect(w.toasts).toHaveLength(2)
    w.refused.clear()
    expect(await ask($, w, 'もう一度 Mythos で', { ...HARD, use: 'mythos' })).toBe('mythos high')
    expect(await ask($, w, 'これは Opus でやって', { ...HARD, use: 'opus' })).toBe('opus high')
    // It answers: the rules pick it again, and Claude is told so without a doubt.
    await cleared($, w)
    expect(await ask($, w, 'find why the other parser hangs', HARD)).toBe('opus high')
    await cleared($, w)
    expect(await ask($, w, 'これも Opus でやって', { ...EASY, use: 'opus' })).toBe('opus low')
    expect(w.told.at(-1)).toContain('answered by Claude Opus 5.6, as')
    expect(w.toasts).toHaveLength(2)
  })

  test('what a later "still broken" is about is what did the work: the one that answered it, but not small talk after it', MODEL, async ($, on) => {
    const w = chat(on, { app: SONNET })
    const still = { effort: 'medium', tier: 'sonnet', redo: true }
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'xhigh', tier: 'opus' })).toBe('opus xhigh')
    w.refused.add(OPUS)
    expect(await ask($, w, 'thanks, that works', EASY)).toBe('sonnet low')
    w.refused.clear()
    await w.clock.advance(61 * 60_000)
    expect(await ask($, w, 'the pipeline still drops rows', still)).toBe('opus max')
    expect(await say($, 'stats')).toMatch(/Opus [^/]*、やり直しの指摘 1 件/)
    await cleared($, w)
    w.refused.add(OPUS)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('sonnet high')
    expect(await ask($, w, 'it still hangs as before', still)).toBe('sonnet xhigh')
    expect(await say($, 'stats')).toContain('Sonnet 応答 2 件、リクエスト 2 件、$0.01、やり直しの指摘 1 件')
  })

  test('so it is where the model gives out in the turn, whatever was typed into that meanwhile', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on, { app: SONNET })
    const still = { effort: 'medium', tier: 'sonnet', redo: true }
    /** Typed into the running turn, whose next request Opus gives no answer to. */
    const midTurn = async (text: string, says: Says) => {
      w.says = says
      await $.prompt.submit({ text, turnId: 't1', ...typed } as never)
      w.refused.add(OPUS)
      await step($, w, { index: 1 })
      await turn($, 't1')
      return w.sent.at(-1)
    }
    // Thanks is no work of its own: Sonnet ends the pipeline's, and no failure of Opus calls for Mythos.
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'max', tier: 'opus' })).toBe('opus max')
    expect(await midTurn('thanks, that looks right', EASY)).toBe('sonnet max')
    expect(await ask($, w, 'the pipeline still drops rows', still)).toBe('sonnet max')
    // The next piece of work waits for its turn, and goes up from its own level, not from that of the turn it waited for.
    await cleared($, w)
    w.refused.clear()
    await w.clock.advance(61 * 60_000)
    expect(await ask($, w, 'redesign the other pipeline', { effort: 'xhigh', tier: 'opus' })).toBe('opus xhigh')
    expect(await midTurn('then add the export button', { effort: 'medium', tier: 'opus' })).toBe('sonnet xhigh')
    await step($, w, { turnId: 't2' })
    expect(w.sent.at(-1)).toBe('sonnet medium')
    expect(await ask($, w, 'the button does nothing', still)).toBe('sonnet high')
  })

  test('so it is for work held under the level that failed: the one that answered did it, and it goes up from that level still', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on, { app: SONNET })
    const still = { effort: 'medium', tier: 'opus', redo: true }
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'max', tier: 'opus' })).toBe('opus max')
    await say($, 'save')
    w.refused.add(OPUS)
    expect(await ask($, w, 'the pipeline still drops rows', still)).toBe('sonnet medium')
    expect(w.sent.slice(-2)).toEqual(['opus medium', 'sonnet medium'])
    w.refused.clear()
    await say($, 'save')
    await w.clock.advance(61 * 60_000)
    // No failure of Opus since: Mythos is not called for.
    expect(await ask($, w, 'and it drops them even now', still)).toBe('opus max')
    expect(await say($, 'stats')).toMatch(/Sonnet [^/]*、やり直しの指摘 1 件/)
  })

  test('nor does Mythos have the work it was asked for by name under its lower Max, and gave no answer to', withOptions({ mythos: 'on', fableEffortCeiling: 'medium' }), async ($, on) => {
    const w = chat(on)
    const still = { effort: 'medium', tier: 'opus', redo: true }
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'max', tier: 'opus' })).toBe('opus max')
    w.refused.add(MYTHOS)
    await ask($, w, 'Mythos にも見てもらいたい', { ...still, use: 'mythos' })
    expect(w.sent.slice(-2)).toEqual(['mythos medium', 'opus max'])
    expect(await ask($, w, 'and it drops them even now', still)).toBe('opus max')
    expect(await say($, 'stats')).toMatch(/Opus [^/]*、やり直しの指摘 2 件/)
  })

  test('each model asked in turn gets the level under its own Max, for a subagent’s request too', withOptions({ mythos: 'on', effortCeiling: 'high', fableEffortCeiling: 'max' }), async ($, on) => {
    const w = chat(on)
    await ask($, w, 'Mythos に設計を頼みたい', { effort: 'max', tier: 'opus', use: 'mythos' })
    w.agents.push({ id: 'f1', type: 'fork' })
    w.refused.add(MYTHOS)
    await step($, w, { agentId: 'f1' })
    await step($, w, { index: 1 })
    expect(w.sent).toEqual(['mythos max', 'f1 mythos max', 'f1 opus high', 'mythos max', 'opus high'])
  })

  test('a model picked in the app while another was tried stands', MODEL, async ($, on) => {
    const w = chat(on, { app: SONNET })
    w.refused.add(OPUS)
    w.whenRefused = () => {
      w.refused.clear()
      return pickInApp($, w, OPUS)
    }
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('sonnet high')
    expect(w.toasts.join()).not.toContain('使えなかった')
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
    expect(w.asked.at(-1)!.system).not.toContain('"tier"')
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

  test('one picked before the first message holds the chat as well; there the app’s own set-up cannot be told from a pick in the desktop app', MODEL, async ($, on) => {
    const w = chat(on)
    await pickInApp($, w, SONNET, 'command')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('sonnet high')
    expect(w.toasts.filter(t => t.includes('アプリで選んだ Sonnet 5.6 で動かします'))).toHaveLength(1)
    await cleared($, w)
    await pickInApp($, w, OPUS)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
    // Both come as "sdk": taken for the app's own till a request of this chat has gone out, and for a pick from there on.
    await cleared($, w)
    await pickInApp($, w, SONNET, 'sdk')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    await pickInApp($, w, OPUS, 'sdk')
    await ask($, w, 'rename that one variable too', EASY)
    expect(w.asked.at(-1)!.system).not.toContain('"tier"')
  })

  test('held to the app’s model means the one it is on: also where the chat is opened again on another', MODEL, async ($, on) => {
    const w = chat(on, { route: { lane: 'sonnet', why: 'pinned' } })
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    expect(w.asked.at(-1)!.system).not.toContain('"tier"')
  })

  test('an effort picked in the app, or with the terminal’s buttons: the app’s model answers from that very request on, and it is said', withOptions({ layout: 'minimal' }), async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    await step($, w, { index: 1, effort: 'high' })
    expect(w.sent.at(-1)).toBe('opus high')
    expect(w.toasts.at(-1)).toBe('effortless: High を手動で選んだため、自動をオフにしました。ここからは、アプリで選んだ Opus 5.6 が答えます。自動に戻すには、自動をオンにしてください。')
    await say($, 'auto on')
    await cleared($, w)
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('sonnet low')
    const rows = await $.ui.mount({ ...(BAND as object), surface: 'terminal' } as never)
    await rows.press({ key: 'e-max' })
    await rows.unmount()
    await step($, w, { index: 1 })
    expect(w.sent.at(-1)).toBe('opus max')
    expect(w.toasts.at(-1)).toBe('effortless: 自動をオフにしました。ここからは、アプリで選んだ Opus 5.6 が答えます。')
  })

  test('an effort picked while the app’s own model answers: nothing about a model is said', MODEL, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    await step($, w, { index: 1, effort: 'low' })
    expect(w.sent.at(-1)).toBe('opus low')
    expect(w.toasts.at(-1)).toBe('effortless: Low を手動で選んだため、自動をオフにしました。自動に戻すには、自動をオンにしてください。')
  })

  test('Mythos switched off in the settings answers no further request', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true, savedSettings: { autoPicks: 'model', mythos: 'on' } }
    const w = chat(on, { shared })
    await start($)
    expect(await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })).toBe('mythos high')
    shared.savedSettings = { autoPicks: 'model', mythos: 'off' }
    // Read again with the next message, which goes on with that work.
    expect(await ask($, w, '続けて', EASY)).toBe('opus high')
  })

  test('another model than the two picked, and the app back by itself: the route of before does not come back', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    await pickInApp($, w, 'claude-fable-5-2')
    await step($, w, { index: 1 })
    await pickInApp($, w, OPUS, 'auto')
    await step($, w, { index: 2 })
    expect(w.sent).toEqual(['sonnet low', 'claude-fable-5-2 low', 'opus low'])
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

  test('a chat held to the app’s model stays held where the app goes on to another than the two, and comes back by itself', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    await pickInApp($, w, SONNET)
    await pickInApp($, w, 'claude-fable-5-2', 'auto')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('claude-fable-5-2 high')
    await pickInApp($, w, SONNET, 'auto')
    expect(await ask($, w, 'and why the other one does', HARD)).toBe('sonnet high')
    expect(w.toasts.filter(t => t.includes('アプリで選んだ'))).toHaveLength(1)
    // Given back to Auto there, it is picked for again.
    await pickInApp($, w, 'claude-fable-5-2', 'auto')
    await say($, 'auto model')
    await pickInApp($, w, SONNET, 'auto')
    expect(await ask($, w, 'and why the third one does', HARD)).toBe('opus high')
    // One the person comes back with is a pick as any other.
    await pickInApp($, w, 'claude-fable-5-2')
    await pickInApp($, w, OPUS)
    await w.clock.advance(2 * 60 * 60_000)
    expect(await ask($, w, 'and rename the variable', EASY)).toBe('opus low')
    expect(w.toasts.filter(t => t.includes('アプリで選んだ'))).toHaveLength(2)
  })

  test('work done on the model picked in the app is known as well: given back to Auto, it goes up from there', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'redesign the whole pipeline', { effort: 'xhigh', tier: 'opus' })
    await pickInApp($, w, SONNET)
    const still = { effort: 'medium', tier: 'sonnet', redo: true }
    expect(await ask($, w, 'add the export button to the page', { effort: 'medium' })).toBe('sonnet medium')
    await say($, 'auto model')
    expect(await ask($, w, 'the button still does nothing', still)).toBe('opus high')
    // But its failure is none of Auto's, whose answers alone the stats count.
    expect(await say($, 'stats')).not.toContain('やり直し')
    // At a level the message named, too.
    await pickInApp($, w, OPUS)
    await pickInApp($, w, SONNET)
    expect(await ask($, w, 'max effort: draw the button anew', EASY)).toBe('sonnet max')
    expect(await ask($, w, 'low effort: what is it called now?', EASY)).toBe('sonnet low')
    await say($, 'auto model')
    expect(await ask($, w, 'the button still does nothing', still)).toBe('opus max')
  })

  test('Auto off: the app’s model answers from the next request on; on again, Auto picks again', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    const off = await say($, 'auto')
    expect(off).toBe('自動をオフにしました。ここからは、アプリで選んだ Opus 5.6 が答えます。エフォートは手動で選びます。')
    // The turn that runs as well.
    await step($, w, { index: 1 })
    expect(w.sent.at(-1)).toBe('opus medium')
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
    const unknown = await run('auto modle')
    for (const word of ['on', 'off', 'model', 'effort']) expect(unknown).toContain(`auto ${word}`)
  })

  for (const [app, says] of [
    ['claude-opus-5-5', 'Opus 5.5 を選んでいる間は、エフォートだけを選びます。'],
    ['claude-fable-5-2', 'Fable 5.2 を選んでいる間は、エフォートだけを選びます。'],
    ['claude-haiku-5-5', 'Haiku 5.5 を選んでいる間は、モデルもエフォートも変えません。'],
    ['claude-fable-5-1', 'Fable 5.1 を選んでいる間は、自動を一時停止します。'],
  ] as const)
    test(`/effortless auto model with the app on another model: what Auto does there (${app})`, async ($, on) => {
      const w = chat(on, { app })
      const said = await say($, 'auto model')
      expect(said).toContain(`アプリで ${says}`)
      expect(said).toContain('モデルも選ぶのは、Opus 5.6 か Sonnet 5.6 を選んでいるときです。')
      // And that is what it does.
      const isJudged = says.includes('だけを選びます')
      expect(await ask($, w, 'rename this one variable for me', EASY)).toBe(`${NAMES[app] ?? app} ${isJudged ? 'low' : 'medium'}`)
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

  for (const [picks, more] of [['effort', ''], ['model', '。自動では Opus に切り替えません']] as const)
    test(`what Save mode says it does, where Auto picks ${picks === 'model' ? 'the model too' : 'the effort alone'}`, { options: { autoPicks: picks } } as never, async ($, on) => {
      chat(on)
      expect(await say($, 'save')).toBe(`節約モードを開始しました。上限がリセットされるまで、自動で選ぶ水準を medium 以下にします${more}`)
    })

  test('settings read late are kept with the chat all the same: a reload does not take what another chat has set since', async ($, on) => {
    const w = chat(on, { shared: { toldRouted: true, setupDone: true, savedSettings: { autoPicks: 'model' } } })
    const kept: unknown[] = []
    on('state.set', { plugin: 'effortless', key: 'autoPicks' } as never, ((_$: unknown, e: { value?: unknown }, next: (e: unknown) => unknown) => {
      kept.push(e.value)
      return next(e)
    }) as never)
    let arrive = () => {}
    const late = new Promise<void>(resolve => { arrive = resolve })
    w.whenStored = async key => key === 'savedSettings' && (await late)
    const started = start($)
    await w.clock.advance(1000)
    await started
    expect(kept).toEqual([])
    arrive()
    w.whenStored = undefined
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    expect(kept).toEqual(['model'])
  })

  test('the setting changed back to the effort alone: the chat is on the app’s model from the next request', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    await say($, 'auto effort')
    await step($, w, { index: 1 })
    expect(w.sent.at(-1)).toBe('opus low')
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

  test('a fork begun on the app’s model stays there when the chat moves on, and one a subagent made is not the chat’s', MODEL, async ($, on) => {
    const w = chat(on)
    w.agents.push({ id: 'f1', type: 'fork' }, { id: 'f2', type: 'fork', parentId: 'g1' })
    // Before the chat's first verdict: no route yet.
    await step($, w, { agentId: 'f1' })
    await ask($, w, 'rename this one variable for me', EASY)
    await step($, w, { agentId: 'f1', index: 1 })
    await step($, w, { agentId: 'f2' })
    expect(w.sent.map(s => s.split(' ').slice(0, -1).join(' '))).toEqual(['f1 opus', 'sonnet', 'f1 opus', 'f2 opus'])
  })

  test('a fork begun while Auto picked the effort alone, or before the app lists it, stays on the app’s model', async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    w.agents.push({ id: 'f1', type: 'fork' })
    await step($, w, { agentId: 'f1' })
    await say($, 'auto model')
    expect(await ask($, w, 'Sonnet でやって', { ...EASY, use: 'sonnet' })).toBe('sonnet low')
    await step($, w, { agentId: 'f1', index: 1 })
    expect(w.sent.at(-1)).toMatch(/^f1 opus/)
    await step($, w, { agentId: 'f2' })
    w.agents.push({ id: 'f2', type: 'fork' }, { id: 'f3', type: 'fork' })
    await step($, w, { agentId: 'f2', index: 1 })
    expect(w.sent.slice(-2).map(s => s.split(' ').slice(0, 2).join(' '))).toEqual(['f2 opus', 'f2 opus'])
    await step($, w, { agentId: 'f3' })
    expect(w.sent.at(-1)).toMatch(/^f3 sonnet/)
    // Nor where they could not be listed then.
    w.agents.push({ id: 'f4', type: 'fork' })
    w.whenListed = () => Promise.reject(new Error('not now'))
    await step($, w, { agentId: 'f4' })
    w.whenListed = undefined
    await step($, w, { agentId: 'f4', index: 1 })
    expect(w.sent.slice(-2).map(s => s.split(' ').slice(0, 2).join(' '))).toEqual(['f4 opus', 'f4 opus'])
  })

  test('a fork keeps to its model when another is picked in the app meanwhile, but not over a fallback of the app’s own', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    w.agents.push({ id: 'f1', type: 'fork' })
    await step($, w, { agentId: 'f1' })
    await pickInApp($, w, 'claude-haiku-5-5')
    // Its requests go on naming the model it was started on.
    await step($, w, { agentId: 'f1', index: 1, model: OPUS })
    expect(w.sent.at(-1)).toBe('f1 sonnet medium')
    await step($, w, { agentId: 'f1', index: 2, model: MYTHOS })
    expect(w.sent.at(-1)).toBe('f1 mythos medium')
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

  test('typed while a turn runs: the model and the level wait each for itself', MODEL, async ($, on) => {
    const w = chat(on)
    const midTurn = async (turnId: string, text: string, says: Says) => {
      w.says = says
      await $.prompt.submit({ text, turnId, ...typed } as never)
      await step($, w, { turnId, index: 1 })
      return w.sent.at(-1)
    }
    const after = async (turnId: string, next: string) => {
      await turn($, turnId)
      await step($, w, { turnId: next })
      return w.sent.at(-1)
    }
    // A better model at a lower level: the model at once, the running turn at its own level.
    expect(await ask($, w, 'write the whole report up', { effort: 'high', tier: 'sonnet' })).toBe('sonnet high')
    expect(await midTurn('t1', 'and find why the parser hangs', { effort: 'medium', tier: 'opus' })).toBe('opus high')
    expect(await after('t1', 't2')).toBe('opus medium')
    // A smaller model at a higher level: the other way round.
    expect(await midTurn('t2', 'then with Sonnet check every row', { effort: 'high', tier: 'sonnet', use: 'sonnet' })).toBe('opus high')
    expect(await after('t2', 't3')).toBe('sonnet high')
  })

  test('a model that waits for the end of the turn is not lost to a message that brings none', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'find why the parser hangs', HARD)
    w.says = { ...EASY, use: 'sonnet' }
    await $.prompt.submit({ text: 'then with Sonnet rename the file', turnId: 't1', ...typed } as never)
    w.says = null
    await $.prompt.submit({ text: 'max effort: and check every row', turnId: 't1', ...typed } as never)
    await step($, w, { index: 1 })
    expect(w.sent.at(-1)).toBe('opus max')
    await turn($, 't1')
    await step($, w, { turnId: 't2' })
    expect(w.sent.at(-1)).toBe('sonnet max')
  })

  test('typed while a turn runs that no judge picked for: a lower model waits for its end all the same, and is named as it takes over', withOptions({ layout: 'minimal' }), async ($, on) => {
    const w = chat(on)
    // No verdict for the first message: the app's own model answers it.
    expect(await ask($, w, 'find why the parser hangs', null)).toBe('opus medium')
    w.says = { effort: 'low', use: 'sonnet' }
    await $.prompt.submit({ text: 'then with Sonnet rename the file', turnId: 't1', ...typed } as never)
    await step($, w, { index: 1 })
    expect(w.sent.at(-1)).toBe('opus low')
    const footer = await $.ui.mount({ plugin: 'effortless', surface: 'desktop', component: 'SessionMode', props: { modes: [] } } as never)
    await turn($, 't1')
    expect(await drawn(footer)).toContain('Opus Low → Sonnet Low')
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
  for (const [name, route] of [['a lane that is none', { lane: 'claude-evil', why: 'easy' }], ['a reason that is none', { lane: 'sonnet', why: 'constructor' }], ['a word', 'sonnet'], ['a list', [1]]] as const)
    test(`a kept route spoilt (${name}) is none`, MODEL, async ($, on) => {
      const w = chat(on, { route })
      expect(await ask($, w, 'and rename that other one', null)).toBe('opus medium')
      expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    })

  test('Jev is not asked where the model is picked too, whatever is judged there', withOptions({ judge: 'jev', typesafeKey: 'k', helpers: 'on' }), async ($, on) => {
    const w = chat(on)
    on('agent.spawn', () => ({ agentId: 'h1', model: OPUS }) as never)
    let fetched = 0
    on('http.fetch', () => {
      fetched++
      return { value: { status: 500, ok: false, headers: {}, text: '' } } as never
    })
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    // Nor where the effort alone is judged: a subagent's task, a chat held to a model, one on another model than the two.
    await $.agent.spawn({ prompt: 'list the files under hooks', description: 'find files', subagentType: 'Explore' } as never)
    await pickInApp($, w, SONNET)
    await ask($, w, 'rename that one variable too', EASY)
    await pickInApp($, w, 'claude-fable-5-2')
    await ask($, w, 'and the third one as well', EASY)
    expect(w.asked).toHaveLength(4)
    expect(fetched).toBe(0)
    await say($, 'auto effort')
    await ask($, w, 'and the fourth one as well', EASY)
    expect(fetched).toBe(1)
  })

  test('Jev picked without a key: nothing is said of it while the model is picked too, and what was said goes', withOptions({ judge: 'jev' }), async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    const band = await $.ui.mount(BAND)
    await say($, 'auto effort')
    await ask($, w, 'rename this one variable for me', EASY)
    await ask($, w, 'rename that one variable too', EASY)
    expect(await drawn(band)).toContain('Jev で判定できません')
    w.toasts.length = 0
    await say($, 'auto model')
    expect(await drawn(band)).not.toContain('Jev')
    await ask($, w, 'and the third one as well', EASY)
    await ask($, w, 'and the fourth one as well', EASY)
    expect(await drawn(band)).not.toContain('Jev')
    expect(w.toasts).toEqual([])
    await band.unmount()
  })

  test('the first time another model answers it is said, once and for good', MODEL, async ($, on) => {
    const w = chat(on, { stored: { toldRouted: false } })
    w.says = EASY
    await $.prompt.submit({ text: 'rename this one variable for me', ...typed })
    // Only once it has: it may give no answer.
    expect(w.toasts).toEqual([])
    await step($, w)
    await ask($, w, 'rename that one variable too', EASY)
    expect(w.toasts).toEqual(['effortless: この会話は Sonnet 5.6 が答えています。アプリの選択欄の表示は Opus 5.6 のまま変わりません。'])
  })

  test('the stats count each model’s messages, requests and cost, the moves and what failed', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await step($, w, { index: 1 })
    await ask($, w, 'the button still does nothing', { effort: 'medium', tier: 'sonnet', redo: true })
    const text = await say($, 'stats')
    expect(text).toContain('Sonnet 応答 1 件、リクエスト 2 件、$0.01、やり直しの指摘 1 件')
    expect(text).toContain('Opus 応答 1 件、リクエスト 1 件')
    expect(text).toContain('会話の途中でのモデルの切り替え: 1 回')
    // A follow-up no judge is asked about is answered all the same.
    await ask($, w, '続けて', EASY)
    expect(await say($, 'stats')).toContain('Opus 応答 2 件、リクエスト 2 件')
    // More of them than of answers, where they are typed into a turn that runs.
    for (const text of ['no, it still does nothing', 'and it still has the old name']) {
      w.says = { effort: 'medium', tier: 'sonnet', redo: true }
      await $.prompt.submit({ text, turnId: 't1', ...typed } as never)
    }
    await step($, w, { index: 1 })
    expect(await say($, 'stats')).toMatch(/Opus 応答 2 件、リクエスト 3 件、\$[\d.]+、やり直しの指摘 2 件/)
  })

  test('the stats count as failed what is taken for failed, not a small correction', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await ask($, w, 'no, call it Save please', { ...EASY, redo: true })
    expect(await say($, 'stats')).toContain('Sonnet 応答 2 件、リクエスト 2 件')
  })

  test('the stats count a message under the model that answered it, not under one that gave no answer', MODEL, async ($, on) => {
    const w = chat(on)
    w.refused.add(SONNET)
    await ask($, w, 'rename this one variable for me', EASY)
    const text = await say($, 'stats')
    expect(text).toContain('Opus 応答 1 件、リクエスト 1 件')
    expect(text).not.toContain('Sonnet')
  })

  test('Mythos is called in for a message: the way back to the model whose cache holds the chat is no move', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    expect(await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })).toBe('mythos high')
    await step($, w, { index: 1 })
    // Opus still has the chat: easy work stays there, as if Mythos had not answered in between.
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
    const text = await say($, 'stats')
    expect(text).toContain('会話の途中でのモデルの切り替え: 1 回')
    expect(text).toContain('Mythos 応答 1 件、リクエスト 2 件')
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
    await step($, w, { turnId: 't9' })
    expect(w.sent.at(-1)).toBe('sonnet medium')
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

  test('a small ask is no work to go on with: with no other known, the fresh chat of a handoff starts as the app is set', MODEL, async ($, on) => {
    const w = chat(on, { route: { lane: 'opus', why: 'hard' } })
    await start($)
    // Opened again: what was done there before is not known.
    await wholeTurn($, w, 'how far did we get?', EASY)
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    await step($, w, { turnId: 't9' })
    expect(w.sent.at(-1)).toBe('opus medium')
  })

  test('a message no verdict came for leaves the work before it as it was, or its model where the message names a level, in a handoff', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    for (const [says, then] of [
      [{ effort: 'medium', tier: 'opus' }, 'opus medium'],
      [{ effort: 'high', tier: 'sonnet' }, 'sonnet high'],
    ] as const)
      for (const text of ['and put it on the right', `${says.effort} effort: and put it on the right`]) {
        await wholeTurn($, w, 'add the export button to the page', says)
        await wholeTurn($, w, 'thanks, that works', EASY)
        await wholeTurn($, w, text, null)
        expect(await handedOff($, w)).toBe(then)
        await turn($, 't9')
      }
  })

  test('work that failed under Save mode, or that Mythos was then asked for, is for Opus in a handoff as well', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    const still = { effort: 'medium', tier: 'opus', redo: true }
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'opus' })
    await say($, 'save')
    await wholeTurn($, w, 'the button still does nothing', still)
    expect(w.sent.at(-1)).toBe('opus medium')
    await say($, 'save')
    expect(await handedOff($, w)).toBe('opus medium')
    await turn($, 't9')
    await wholeTurn($, w, 'and add the import button too', { effort: 'medium', tier: 'sonnet' })
    await wholeTurn($, w, 'Mythos に直してもらいたい', { ...still, use: 'mythos' })
    expect(w.sent.at(-1)).toBe('mythos medium')
    expect(await handedOff($, w)).toBe('opus medium')
  })

  test('a level named for work that failed is the person’s say: a handoff goes on at it, and the next step up is from it', MODEL, async ($, on) => {
    const w = chat(on)
    const still = { effort: 'medium', tier: 'opus', redo: true }
    await start($)
    await wholeTurn($, w, 'redesign the whole pipeline', { effort: 'xhigh', tier: 'opus' })
    await wholeTurn($, w, 'medium effort: the pipeline still drops rows', still)
    expect(w.sent.at(-1)).toBe('opus medium')
    expect(await handedOff($, w)).toBe('opus medium')
    await turn($, 't9')
    await wholeTurn($, w, 'and it drops them even now', still)
    expect(w.sent.at(-1)).toBe('opus high')
  })

  test('work held under the level that failed is handed on at the level it had, and still goes up from the one that failed', MODEL, async ($, on) => {
    const w = chat(on)
    const still = { effort: 'medium', tier: 'opus', redo: true }
    await start($)
    await wholeTurn($, w, 'redesign the whole pipeline', { effort: 'xhigh', tier: 'opus' })
    await say($, 'save')
    await wholeTurn($, w, 'the pipeline still drops rows', still)
    expect(w.sent.at(-1)).toBe('opus medium')
    await say($, 'save')
    expect(await handedOff($, w)).toBe('opus medium')
    await turn($, 't9')
    await wholeTurn($, w, 'and it drops them even now', still)
    expect(w.sent.at(-1)).toBe('opus max')
  })

  test('a chat held to the model picked in the app hands that on: the fresh chat is held to it as well', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'find why the parser hangs', HARD)
    await pickInApp($, w, SONNET)
    await wholeTurn($, w, 'and why the other one does', { effort: 'xhigh' })
    // At the level of the work there too.
    expect(await handedOff($, w)).toBe('sonnet xhigh')
    await turn($, 't9')
    await wholeTurn($, w, 'and why the third one does', HARD)
    expect(w.sent.at(-1)).toBe('sonnet high')
    // Also from under another model than the two, which the app went on to by itself and comes back from.
    await pickInApp($, w, 'claude-fable-5-2', 'auto')
    expect(await handedOff($, w)).toMatch(/^claude-fable-5-2/)
    await turn($, 't9')
    await pickInApp($, w, SONNET, 'auto')
    expect(await ask($, w, 'and why the last one does', HARD)).toBe('sonnet high')
  })

  test('what such a chat hands on is known as the work of the app’s model there too: its failure is none of Auto’s', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await pickInApp($, w, SONNET)
    await wholeTurn($, w, 'find why the parser hangs', { effort: 'xhigh' })
    expect(await handedOff($, w)).toBe('sonnet xhigh')
    await turn($, 't9')
    await say($, 'auto model')
    await wholeTurn($, w, 'it still hangs as before', { ...HARD, redo: true })
    expect(w.sent.at(-1)).toBe('opus max')
    expect(await say($, 'stats')).not.toContain('やり直し')
  })

  test('work that went up to Opus for having failed stays there in a handoff, at Medium as well', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'rename the button on the page', EASY)
    await wholeTurn($, w, 'it still has the old name', { effort: 'medium', tier: 'opus', redo: true })
    expect(w.sent.at(-1)).toBe('opus medium')
    expect(await handedOff($, w)).toBe('opus medium')
  })

  const ELSEWHERE = 'another chat is opened unheard'
  /** What keeps a handoff from being sent after its /clear, right as the fresh chat is there. */
  const KEPT_BACK: Record<string, ($: Engine, w: World) => Promise<unknown>> = {
    'an answer is begun there by anything else': $ => $.turn.start({ turnId: 't7', text: 'x' } as never),
    'it is called off': $ => say($, 'handoff off'),
    [ELSEWHERE]: async (_$, w) => { w.chatId = 'chat-c' },
    'the app does not let it in': async (_$, w) => { w.isShut = true },
    'a dialog is opened there (a terminal)': async (_$, w) => { w.dialog = 'dialog open' },
  }
  const surfaceOf = (why: string) => (why.includes('terminal') ? 'terminal' : 'desktop')
  const notSent = async ($: Engine, w: World, why: string) => {
    w.whenRead = async key => {
      if (key !== 'handoffCard' || !w.ran.includes('clear')) return undefined
      w.whenRead = undefined
      await KEPT_BACK[why]!($, w)
      return undefined
    }
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    expect(w.whenRead).toBeUndefined()
    expect(w.entered.filter(text => text.includes('Goal:'))).toEqual([])
    w.isShut = false
    w.dialog = undefined
  }

  for (const why of Object.keys(KEPT_BACK)) {
    test(`a handoff that is not sent after all leaves nothing of its work in the fresh chat: ${why}`, MODEL, async ($, on) => {
      const w = chat(on, { app: SONNET })
      await start($, surfaceOf(why))
      await wholeTurn($, w, 'find why the parser hangs', HARD)
      expect(w.sent.at(-1)).toBe('opus high')
      await notSent($, w, why)
      await step($, w, { turnId: 't7' })
      expect(w.sent.at(-1)).toBe('sonnet medium')
      expect(await ask($, w, 'it still does nothing', { effort: 'medium', tier: 'sonnet', redo: true })).toBe('sonnet medium')
    })

    // (The state of that other chat is its own, which the test's engine does not tell apart.)
    if (why !== ELSEWHERE) test(`but a chat held to the model picked in the app leaves its fresh one held all the same: ${why}`, MODEL, async ($, on) => {
      const w = chat(on)
      await start($, surfaceOf(why))
      await wholeTurn($, w, 'find why the parser hangs', HARD)
      await pickInApp($, w, SONNET)
      await wholeTurn($, w, 'and why the other one does', HARD)
      await notSent($, w, why)
      expect(await ask($, w, 'go on from there: why does the third one', HARD)).toBe('sonnet high')
    })
  }

  test('a chat that may be another than the fresh one is not held to anything', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await pickInApp($, w, SONNET)
    await wholeTurn($, w, 'find why the parser hangs', HARD)
    w.clearsUnheard = true
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    expect(w.entered.filter(text => text.includes('Goal:'))).toEqual([])
    expect(await ask($, w, 'find why the other parser hangs', HARD)).toBe('opus high')
  })

  test('the work goes on from the first request on, and a message judged before that one comes first', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    // Looked up once the handoff is in, not between the last look at the fresh chat and its sending.
    let wasIn: boolean | undefined
    w.whenNamed = async () => {
      if (w.ran.includes('clear')) wasIn ??= w.entered.some(text => text.includes('Goal:'))
    }
    expect(await handedOff($, w)).toBe('sonnet medium')
    expect(wasIn).toBe(true)
    // And once: Auto off and on again, the app's model has the chat till a message is judged.
    await say($, 'auto off')
    await say($, 'auto on')
    await step($, w, { turnId: 't9', index: 1 })
    expect(w.sent.at(-1)).toBe('opus medium')
    await turn($, 't9')
    await wholeTurn($, w, 'add the import button too', { effort: 'medium', tier: 'sonnet' })
    w.ran.length = 0
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    expect(await ask($, w, 'no, find first why the parser hangs', HARD)).toBe('opus high')
    await turn($, 't1')
    await w.clock.advance(5000)
    w.ran.length = 0
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    // Cleared by the person before its first request went out.
    w.app = SONNET
    await cleared($, w)
    await step($, w, { turnId: 't9' })
    expect(w.sent.at(-1)).toBe('sonnet medium')
  })

  test('the first request there is a subagent’s: the work is the chat’s all the same', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    await step($, w, { turnId: 't8', agentId: 'h1' })
    await step($, w, { turnId: 't9' })
    expect(w.sent.slice(-2)).toEqual(['h1 opus medium', 'sonnet medium'])
  })

  test('where that cannot be put in force the fresh chat goes on as the app is set', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    w.whenNamed = async () => { throw new Error('no model') }
    await step($, w, { turnId: 't9' })
    w.whenNamed = undefined
    await step($, w, { turnId: 't9', index: 1 })
    expect(w.sent.slice(-2)).toEqual(['opus medium', 'opus medium'])
  })

  test('a handoff that goes in long after it was sent brings its work all the same, unless a message judged came before it', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    for (const isFirst of [true, false]) {
      await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
      let enter: () => void = () => undefined
      w.lets = new Promise<void>(resolve => (enter = resolve))
      w.ran.length = 0
      await say($, 'handoff')
      await w.clock.advance(5000)
      expect(w.ran).toContain('clear')
      await w.clock.advance(60_000)
      expect(w.entered.at(-1)).not.toContain('Goal:')
      if (!isFirst) {
        const asks = ask($, w, 'no, find first why the parser hangs', HARD)
        await w.clock.settle()
        enter()
        expect(await asks).toBe('opus high')
      }
      enter()
      w.lets = undefined
      await w.clock.settle()
      await step($, w, { turnId: 't9' })
      expect(w.sent.at(-1)).toBe(isFirst ? 'sonnet medium' : 'opus high')
      await turn($, 't9')
      await w.clock.advance(5000)
    }
  })

  test('the end of the chat handed off, told late, takes nothing from the fresh one', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await say($, 'handoff')
    let isLate = false
    w.whenNamed = async () => {
      if (isLate || !w.entered.some(text => text.includes('Goal:'))) return
      isLate = true
    }
    await w.clock.advance(5000)
    expect(w.entered.at(-1)).toContain('Goal:')
    await $.session.end({ reason: 'clear', sessionId: 'chat-a' } as never)
    await step($, w, { turnId: 't9' })
    expect(w.sent.at(-1)).toBe('sonnet medium')
  })

  test('a fresh chat whose start is told late goes by Auto and Save mode of the one before all the same', MODEL, async ($, on) => {
    const w = chat(on, { app: SONNET })
    await start($)
    await wholeTurn($, w, 'find why the parser hangs', HARD)
    await say($, 'save')
    w.startsLate = true
    expect(await handedOff($, w)).toBe('sonnet medium')
    await turn($, 't9')
    await $.classic.SessionStart({ hook_event_name: 'SessionStart', source: 'clear', session_id: w.chatId } as never)
    expect(await say($, 'save')).toContain('節約モードを終了しました')
    await wholeTurn($, w, 'find why the other parser hangs', HARD)
    expect(w.sent.at(-1)).toBe('opus high')
    await say($, 'auto off')
    expect(await handedOff($, w)).toBe('sonnet medium')
  })

  test('a handoff goes on by the settings of then: Save mode begun since holds its model and level', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'find why the parser hangs', HARD)
    await say($, 'save')
    expect(await handedOff($, w)).toBe('sonnet medium')
  })

  test('work Mythos was asked for by name goes on in a handoff on what the judge gives it', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })
    expect(w.sent.at(-1)).toBe('mythos high')
    expect(await handedOff($, w)).toBe('opus high')
  })

  test('a handoff does not go on on a model that is left alone', MODEL, async ($, on) => {
    const w = chat(on, { app: SONNET })
    w.refused.add(OPUS)
    await start($)
    await wholeTurn($, w, 'find why the parser hangs', HARD)
    expect(await handedOff($, w)).toBe('sonnet high')
    expect(w.sent.filter(s => s.startsWith('opus'))).toHaveLength(1)
  })

  test('a handoff called off just as it goes on does not hold up the next one', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    let isOff = false
    w.whenRead = async key => {
      if (key !== 'isAuto' || isOff || !w.over.length) return undefined
      isOff = true
      await say($, 'handoff off')
      return undefined
    }
    await say($, 'handoff')
    await w.clock.advance(5000)
    w.whenRead = undefined
    expect(isOff).toBe(true)
    expect(await handedOff($, w)).toMatch(/medium$/)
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

  test('what waited for the end of a turn is not carried into the next chat', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'find why the parser hangs', HARD)
    w.says = { ...EASY, use: 'sonnet' }
    await $.prompt.submit({ text: 'then with Sonnet rename the file', turnId: 't1', ...typed } as never)
    await cleared($, w)
    // Its first turn is begun by no message of the person's: nothing is judged there.
    await step($, w, { turnId: 't2' })
    await turn($, 't2')
    await step($, w, { turnId: 't3' })
    expect(w.sent.slice(-2)).toEqual(['opus medium', 'opus medium'])
  })

  test('the app’s effort for another model in the next chat is no pick of the person’s', async ($, on) => {
    const w = chat(on)
    await $.prompt.submit({ text: 'find why the parser hangs', ...typed })
    await step($, w, { effort: 'high' })
    await cleared($, w)
    w.app = SONNET
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    expect(w.toasts).toEqual([])
  })

  for (const first of ['start', 'end'] as const) {
    test(`Auto switched off stays with its chat where another is opened in its window (its ${first} told first)`, MODEL, async ($, on) => {
      const w = chat(on)
      await ask($, w, 'find why the parser hangs', HARD)
      await say($, 'auto off')
      // Long enough for no cache to say where the next one goes.
      await w.clock.advance(2 * 3600_000)
      await reopened($, w, first)
      expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
      await $.classic.SessionStart({ hook_event_name: 'SessionStart', source: 'compact', session_id: w.chatId } as never)
      expect(await ask($, w, 'rename that one variable too', EASY)).toBe('sonnet low')
    })
  }

  test('a chat whose settings cannot be read as it ends is left behind all the same', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'redesign the whole pipeline', { effort: 'max', tier: 'opus' })
    w.whenRead = async key => (key === 'saveUntil' ? { deny: 'state unreadable' } : undefined)
    await $.session.end({ reason: 'clear', sessionId: w.chatId } as never)
    w.whenRead = undefined
    w.written.clear()
    expect(await ask($, w, 'this button does nothing', { effort: 'medium', tier: 'sonnet', redo: true })).toBe('sonnet medium')
  })

  test('a cleared chat has no cache yet: nothing counts down there', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    await ask($, w, 'find why the parser hangs', HARD)
    expect(await say($, 'debug')).toContain('キャッシュ: 残り 60 分、表示 60、')
    await cleared($, w)
    await w.clock.advance(16_000)
    expect(await say($, 'debug')).toMatch(/キャッシュ: 未開始、表示 (null|undefined)、有効期間 1h、最後の応答 なし、/)
  })

  for (const first of ['start', 'end'] as const) {
    test(`a chat opened again in the same window goes by its own cache, not by that of the chat before it (its ${first} told first)`, MODEL, async ($, on) => {
      const w = chat(on)
      // Warm before, and long cold here: read afresh in any case.
      await ask($, w, 'find why the parser hangs', HARD)
      await reopened($, w, first, { seconds_since_last_response: 3 * 3600, prompt_cache_likely_expired: true })
      expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    })

    test(`the same the other way round: nothing left of the one before, and the one opened is warm (its ${first} told first)`, MODEL, async ($, on) => {
      const w = chat(on)
      await ask($, w, 'find why the parser hangs', HARD)
      await w.clock.advance(2 * 3600_000)
      await cleared($, w)
      await reopened($, w, first, { seconds_since_last_response: 600, prompt_cache_likely_expired: false })
      expect(await say($, 'debug')).toContain('キャッシュ: 残り 50 分')
      // On the app's Opus, as nothing says it was on another.
      expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
    })
  }

  test('where the app does not say how long ago a chat opened again was answered, nothing is taken from the one before', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'find why the parser hangs', HARD)
    await reopened($, w, 'start')
    expect(await say($, 'debug')).toContain('キャッシュ: 未開始')
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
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

  for (const [where, tokens, reads] of [
    ['the chat is too short to show that it came with the question', 9_000, true],
    ['nothing tells how long the chat is', undefined, true],
    ['the app’s model cannot be read', 50_000, false],
  ] as const) {
    test(`so it does where ${where}`, withOptions({ handoffAfter: 'copy' }), async ($, on) => {
      const w = chat(on)
      await start($)
      await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
      w.tokens = tokens
      w.estimate = undefined
      if (!reads) w.whenNamed = async () => { throw new Error('no model') }
      await say($, 'handoff')
      await w.clock.advance(5000)
      expect([w.over.length, w.forked.length]).toEqual([0, 1])
    })
  }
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

  test('a chat opened again with the app on another model than the two: the band names that one', MODEL, async ($, on) => {
    const w = chat(on, { app: 'claude-opus-5-5', route: { lane: 'sonnet', why: 'easy' }, stored: { setupDone: true } })
    await start($)
    await w.clock.advance(1000)
    const band = await $.ui.mount(BAND)
    expect(await drawn(band)).toContain('Opus')
    expect(await drawn(band)).not.toContain('Sonnet')
    await band.unmount()
    expect(await say($, 'debug')).toContain('行き先 アプリのモデル')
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

  test('the settings: while the model is picked too, Haiku is the judge, and it says when Jev is', withOptions({ judge: 'jev', typesafeKey: 'k' }), async ($, on) => {
    chat(on)
    await say($, 'settings')
    const band = await $.ui.mount(BAND)
    expect(await drawn(band)).not.toContain('Haiku + Jev')
    await band.press({ key: 'settings-card-judge' })
    expect(await drawn(band)).toContain('Haiku + Jev（エフォートだけのとき）')
    await band.press({ key: 'settings-back' })
    await band.press({ key: 'settings-card-effort' })
    await band.select({ key: 'settings-auto-picks', value: 'effort' })
    await band.press({ key: 'settings-back' })
    expect(await drawn(band)).toContain('Haiku + Jev')
    await band.unmount()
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
