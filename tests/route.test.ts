// Auto picking the model too (the setting autoPicks): the rules, then the mod as a whole over a mocked app.
import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import type { Effort } from '../types'
import { asSpent, cacheColor, HANDOFF_END, HANDOFF_PROMPT, heldToModel, judgeSystem, parseVerdict, readConfig, register, savedText, unlessRefused } from '../hooks/register'
import { accentOf, chartSvg, ink, rainbowAt, setInk, THEMES } from '../hooks/look'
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
function chat(on: On, over: { app?: string; level?: string; stored?: Record<string, unknown>; env?: Record<string, string>; route?: unknown; picks?: 'effort' | 'model'; ultra?: boolean; kept?: Record<string, unknown>; shared?: Record<string, unknown>; full?: boolean } = {}) {
  const w = {
    app: over.app ?? OPUS,
    /** The effort the app sends its requests at. */
    level: over.level ?? 'medium',
    says: { effort: 'low', tier: 'sonnet' } as Says,
    /** What the chat's last answer read; none told where undefined (a chat opened again), and then the app's estimate, if any. */
    tokens: 50_000 as number | undefined,
    estimate: 50_000 as number | undefined,
    /** Until when the app says the cache of the chat holds, if it does. */
    cachedTill: undefined as number | undefined,
    asked: [] as { system: string; prompt: string; maxTokens?: number }[],
    /** Each request as it left the mod: "opus high", a subagent's with its id before it. */
    sent: [] as string[],
    /** The app turns a compaction down. */
    isBusy: false,
    /** What happens while one is being answered. */
    whenAnswering: undefined as (() => Promise<unknown>) | undefined,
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
    /** What a command of the app's answers. */
    answers: 'ok',
    /** The app's settings. */
    settings: {} as Record<string, unknown>,
    forked: [] as string[],
    /** What the chat's model was asked over the chat as it stands. It gives no answer where `isMute`: the call ends at its own time. */
    over: [] as { model?: string; prompt: string; timeoutMs?: number }[],
    isMute: false,
    /** What happens as it is asked. */
    whenAsked: undefined as (() => Promise<unknown>) | undefined,
    /** How full the plan's usage windows are, as the app tells it. */
    limits: [] as { kind: string; percentUsed: number; resetsAt?: string }[],
    /** What happens as the length of the chat is read. */
    whenMeasured: undefined as (() => Promise<unknown>) | undefined,
    /** What happens as the chat's messages are read. */
    whenReadBack: undefined as (() => Promise<unknown>) | undefined,
    /** What happens as the mod writes a value of its state. */
    whenWritten: undefined as ((key: string, value: unknown) => void) | undefined,
    /** What happens as the commands are listed. */
    whenLookedUp: undefined as (() => Promise<unknown>) | undefined,
    /** What happens as the app's model is read. The read fails where this does. */
    whenNamed: undefined as (() => Promise<unknown>) | undefined,
    /** What happens as a part of the mod's own state is read, and what is answered instead where it says so. */
    whenRead: undefined as ((key: string) => Promise<{ deny: string } | undefined>) | undefined,
    /** What happens as Claude uses a skill. */
    whenUsed: undefined as (() => Promise<unknown>) | undefined,
    /** What happens as a value of the store every chat shares is read, and as one is written. */
    whenStored: undefined as ((key: string) => Promise<unknown>) | undefined,
    whenKept: undefined as ((key: string) => Promise<unknown>) | undefined,
    /** The messages that went in. */
    entered: [] as string[],
    /** What the app does as one goes in. */
    whenEntered: undefined as (() => Promise<unknown>) | undefined,
    /** What it does beneath as a turn ends. */
    whenEnded: undefined as (() => Promise<unknown>) | undefined,
    /** The app lets none in. */
    isShut: false,
    /** It lets one in once this resolves. */
    lets: undefined as Promise<void> | undefined,
    /** What the terminal is waiting for, if anything: a dialog open there. */
    dialog: undefined as string | undefined,
    /** The judge answers once this resolves. */
    hold: undefined as Promise<void> | undefined,
    /** Why a fresh chat would suit now, where that is asked of a long one; it would not where null. */
    advice: null as string | null,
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
    on('store.set', (async (_$: unknown, e: { key: string; value: unknown }) => {
      await w.whenKept?.(e.key)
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
    const seeded: Record<string, unknown> = w.chatId === 'chat-a' ? { route: over.route, autoPicks: over.picks, isUltra: over.ultra, ...over.kept } : {}
    return { value: { ...got.value, value: seeded[e.key] } }
  }) as never)
  on('state.set', { plugin: 'effortless' } as never, ((_$: unknown, e: { key: string; value: unknown }, next: (e: unknown) => unknown) => {
    w.written.add(e.key)
    w.whenWritten?.(e.key, e.value)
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
  on('session.messages', async () => {
    await w.whenReadBack?.()
    return { value: [{ role: 'user', text: 'build the parser' }, { role: 'assistant', text: 'Built it.' }] } as never
  })
  on('session.usage', async (_$, e) => {
    await w.whenMeasured?.()
    const context = { tokens: w.tokens, window: 1_000_000, percent: w.tokens === undefined ? undefined : w.tokens / 10_000 }
    return { value: { context: (e as { breakdown?: string }).breakdown ? { ...context, breakdown: w.estimate === undefined ? undefined : { totalTokens: w.estimate } } : context, rateLimits: w.limits, ...(w.cachedTill !== undefined && { promptCache: { isWarm: true, expiresAt: w.cachedTill, ttl: '1h' } }) } } as never
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }) as never)
  on('session.compact', (_$, e) => (w.isBusy ? { skip: 'not now' } : { messages: e.messages }) as never)
  on('command.list', async () => {
    await w.whenLookedUp?.()
    return { value: w.commands } as never
  })
  on('command.register', () => ({ value: undefined }) as never)
  on('classic.SessionStart', () => ({}) as never)
  on('command.run', async (_$, e) => {
    w.ran.push(e.command)
    if (e.command === 'clear') await cleared(w.engine!, w)
    return { text: w.answers }
  })
  on('settings.read', () => ({ value: w.settings }) as never)
  on('prompt.attachment', (_$, e) => ({ text: e.text }) as never)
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
    const enters = w.whenEntered
    w.whenEntered = undefined
    await enters?.()
    return { text: e.text } as never
  })
  on('turn.start', (_$, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', async (_$, e) => {
    const ends = w.whenEnded
    w.whenEnded = undefined
    await ends?.()
    return { text: e.answer } as never
  })
  on('skill.prompt', (_$, e) => ({ text: e.text }) as never)
  on('tool.call', async (_$, e) => {
    await w.whenUsed?.()
    return { result: { success: true, commandName: (e as { skill?: string }).skill } } as never
  })
  on('classic.PostModelSwitch', () => ({}) as never)
  on('model.fork', (_$, e) => {
    w.forked.push(e.prompt)
    return { value: { isAnswered: true as const, text: `Goal: by the app's model.\n${'x'.repeat(120)}\n${HANDOFF_END}`, usage: USAGE } } as never
  })
  on('model.complete', async (_$, e) => {
    const asked = e as unknown as { system?: string; prompt: string; maxTokens?: number; model?: string; from?: object; timeoutMs?: number }
    if (asked.from) {
      w.over.push({ model: asked.model, prompt: asked.prompt, timeoutMs: asked.timeoutMs })
      await w.whenAsked?.()
      if (w.isMute) return { value: { isAnswered: false, reason: 'aborted', usage: USAGE } } as never
      return { value: { isAnswered: true as const, text: `Goal: by the chat's model.\n${'x'.repeat(120)}\n${HANDOFF_END}`, usage: { ...USAGE, cache_read_input_tokens: 60_000 } } } as never
    }
    if (asked.system?.includes('"ultra"')) return { value: { isAnswered: false, reason: 'aborted', usage: USAGE } } as never
    if (!asked.system?.includes('"effort"')) return { value: { isAnswered: true as const, text: JSON.stringify(w.advice ? { handoff: w.advice } : { advise: false }), usage: USAGE } } as never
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
    await w.whenAnswering?.()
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
const turn = ($: Engine, turnId: string, over = {}) => $.turn.complete({ turnId, answer: 'Done.', durationMs: 1, isAborted: false, reason: 'answer', ...over } as never)

/** One request, as the app sends it: the pieces the mod passed on. */
async function step($: Engine, w: World, over: Record<string, unknown> = {}) {
  const pieces: { kind: string; text?: string }[] = []
  for await (const piece of $.turn.step({ turnId: 't1', index: 0, model: w.app, effort: w.level, messageCount: 1, ...over } as never)) pieces.push(piece as never)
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
/** A message, and the request it starts with the app on this effort: what went out. */
async function askAt($: Engine, w: World, effort: Effort, text: string) {
  await $.prompt.submit({ text, ...typed })
  await step($, w, { effort })
  return w.sent.at(-1)
}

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
type Drawing = Awaited<ReturnType<Engine['ui']['mount']>>
const at = ($: Engine, surface: string, component = 'AbovePrompt', props = {}) => $.ui.mount({ ...(BAND as object), surface, component, props: { ...(BAND as { props: object }).props, ...props } } as never)
const narrowBand = ($: Engine, bodyColumns = 60) => at($, 'desktop', 'AbovePrompt', { bodyColumns })
/** An effort picked with the terminal's button, whose /effort is left in the prompt box: the app goes on at its own. */
async function pressEffort($: Engine, effort: Effort) {
  const rows = await at($, 'terminal')
  await rows.press({ key: `e-${effort}` })
  await rows.unmount()
}
/** The footer of the minimal look. */
const footerOf = ($: Engine) => at($, 'desktop', 'SessionMode', { modes: [] })
let lines = 0
/** The terminal's line under a reply that took so long. */
const lineUnder = ($: Engine, tookMs: number) => $.ui.mount({ plugin: 'effortless', surface: 'terminal', component: 'TurnDuration', requestId: `line-${++lines}`, props: { word: 'Baked', durationMs: tookMs } } as never)
/** The turn's end, and the line under its reply. */
async function replyLine($: Engine, turnId = 't1') {
  const tookMs = 3000 + lines
  await turn($, turnId, { durationMs: tookMs })
  return lineUnder($, tookMs)
}
/** The app in a theme of its own, light or dark: the mod reads it as it draws its band. */
const themed = (on: On, value: string) => on('config.list', () => ({ value: [{ key: 'theme', label: 'テーマ', kind: 'choice', value, provider: { kind: 'engine' }, isLocked: false }] }) as never)
/** The chat taken up again so many minutes after its last response: what is left of its cache is known before the next. */
const resumed = ($: Engine, minutes: number) =>
  $.classic.SessionStart({ hook_event_name: 'SessionStart', source: 'resume', session_id: 'chat-a', seconds_since_last_response: minutes * 60, prompt_cache_likely_expired: false } as never)
type Words = { text: string; color?: unknown }[]
/** The words drawn, a colour at a time; what a resting pointer reads is among them. */
const words = (node: unknown, color?: unknown): Words => {
  if (typeof node === 'string') return [{ text: node, color }]
  const { type, props, children = [] } = (node ?? {}) as { type?: string; props?: Record<string, unknown>; children?: unknown[] }
  return children.flat(9).flatMap(child => words(child, type === 'Text' ? props?.color ?? color : color))
}
const textsOf = (node: unknown) => words(node).map(({ text }) => text)
const textsIn = async (ui: Drawing, key?: string) => textsOf(key ? await ui.find({ key }) : await ui.drawn())
/** The colours for a dark face and for a light one, read here, before anything is drawn in them. `letters`: those of a
 * word of so many letters, under ultracode. */
const FACES = [false, true].map(isLight => {
  setInk('violet', isLight)
  return { ...ink(), letters: Array.from({ length: 9 }, (_, length) => Array.from({ length }, (_, i) => rainbowAt(i, length))) }
})
setInk('violet', false)
/** A word in every colour, a letter in each: on a dark face, or on a light one where told. */
const rainbow = (word: string, isLight = false) => [...word].map((text, i) => ({ text, color: FACES[Number(isLight)]!.letters[word.length]![i] }))

/** How often a word is among these with a colour to each letter. */
const inRainbow = (all: Words, word: string, isLight?: boolean) => all.filter((_, i) => JSON.stringify(all.slice(i, i + word.length)) === JSON.stringify(rainbow(word, isLight))).length
/** The pictures drawn, each with what a screen reader says of it. */
const pictures = (node: unknown): { source: string; alt: string }[] => {
  const { type, props, children = [] } = (node ?? {}) as { type?: string; props?: { source: string; alt: string }; children?: unknown[] }
  return [...(type === 'Svg' ? [props!] : []), ...children.flat(9).flatMap(pictures)]
}
const MARKS = [1, 2, 3].flatMap(rows => Array.from({ length: rows * 5 }, (_, i) => ({ rows, at: { row: Math.floor(i / 5), col: i % 5 } })))
  .flatMap(spot => (['auto', 'hand'] as const).flatMap(state => [false, true].map(isUltra => ({ ...spot, state, isUltra }))))
/** The chart of dots in a band: the place it marks and how ("auto": the large dot of what Auto picked, "hand": a ring; none
 * while it moves or the judge is at work), what a screen reader says of it, and what a resting pointer reads. */
async function chartIn(band: Drawing) {
  const cell = await band.find({ key: 'chart' })
  const { source, alt } = pictures(cell)[0]!
  return { mark: MARKS.find(chart => chartSvg(chart) === source), alt, says: textsOf(cell).join('') }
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

  for (const [what, sends] of [
    ['with Auto off', async ($: Engine, w: World) => {
      await say($, 'auto off')
      expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus medium')
      await say($, 'auto on')
    }],
    ['as Auto was switched off with the judge at work', async ($: Engine, w: World) => {
      let answers = () => {}
      w.hold = new Promise(ok => { answers = () => ok(undefined) })
      const sending = ask($, w, 'find why the parser hangs', HARD)
      await w.clock.settle()
      await say($, 'auto off')
      w.hold = undefined
      answers()
      expect(await sending).toBe('opus medium')
      await say($, 'auto on')
    }],
    ['to a model Auto pauses on', async ($: Engine, w: World) => {
      await pickInApp($, w, 'claude-opus-4-8')
      expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('claude-opus-4-8 medium')
      await pickInApp($, w, OPUS)
    }],
  ] as const)
    test(`a follow-up to a message sent ${what} is judged: what Auto picked last was for the one before that`, async ($, on) => {
      const w = chat(on)
      expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
      await sends($, w)
      const asked = w.asked.length
      expect([await ask($, w, '続けて', HARD), w.asked.length - asked]).toEqual(['opus high', 1])
    })

  test('so is one to a message whose model was being found as Auto was switched off', MODEL, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    w.whenMeasured = async () => {
      w.whenMeasured = undefined
      if (w.asked.length === 2) await say($, 'auto off')
    }
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus medium')
    await say($, 'auto on')
    expect([await ask($, w, '続けて', HARD), w.asked.length]).toEqual(['opus high', 3])
  })

  test('so is one to a message that waited for the end of the turn as Auto was switched off', async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    w.says = EASY
    await $.prompt.submit({ text: 'then rename this one variable', turnId: 't1', ...typed } as never)
    await say($, 'auto off')
    await turn($, 't1')
    await step($, w, { turnId: 't2' })
    expect(w.sent.at(-1)).toBe('opus medium')
    await say($, 'auto on')
    expect([await ask($, w, '続けて', { ...HARD, effort: 'max' }), w.asked.length]).toEqual(['opus max', 3])
  })

  test('a follow-up with Auto switched off and on again, and nothing sent between, goes on at the same level with no judge', async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
    await say($, 'auto off')
    await say($, 'auto on')
    expect([await ask($, w, '続けて', HARD), w.asked.length]).toEqual(['opus low', 1])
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
    const band = await $.ui.mount(BAND)
    expect(await drawn(band)).toContain('会話の長さを確認できないため Sonnet のまま')
    await band.unmount()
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

  test('the band says that Auto picked both, and the effort alone where the message named the model', MODEL, async ($, on) => {
    const w = chat(on)
    const under = async () => {
      await w.clock.advance(5000)
      const band = await $.ui.mount(BAND)
      const words = (await textsIn(band, 'dash-name')).slice(0, 3)
      await band.unmount()
      return words
    }
    await ask($, w, 'rename this one variable for me', EASY)
    expect(await under()).toEqual(['Sonnet', 'Low', '自動で選択'])
    await ask($, w, 'これは Opus でやって: 変数名を直す', { ...EASY, use: 'opus' })
    expect(await under()).toEqual(['Opus', 'Low', 'エフォートは自動'])
  })

  test('with the reason shown as well, what Auto picks is three choices at the width of the app', withOptions({ hide: 'swamp' }), async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', { ...EASY, why: '小さな変更' })
    await w.clock.advance(5000)
    const { props, ...at } = BAND as { props: object }
    const band = await $.ui.mount({ ...at, props: { ...props, bodyColumns: 89 } } as never)
    expect((await textsIn(band, 'dash-name')).slice(0, 3)).toEqual(['Sonnet', 'Low', '小さな変更'])
    expect(await band.find({ key: 'dash-cache-time' })).toBeDefined()
    expect(await band.find({ key: 'dash-auto-effort' })).toBeDefined()
    await band.unmount()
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

  /** A skill's text as it is read: `file`, what its file declares; the app's own have none. */
  const reads = ($: Engine, skill: string, file?: object) =>
    $.skill.prompt({ skill, text: 'do it', ...(file ? { source: 'userSettings', frontmatter: file } : { source: 'built-in', frontmatter: {} }) } as never)
  /** A command typed, in the order the app has it: as the message goes in, its text is read and its turn begins; then the
   * request, at the effort it sets. What went out. */
  const command = async ($: Engine, w: World, text: string, says: Says, effort: string, file?: object) => {
    const [name = '', args] = text.slice(1).split(/ (.*)/)
    if (file && !w.commands.some(c => c.name === name)) w.commands.push({ name, source: 'user', description: 'Digs in.' })
    w.says = says
    w.whenEntered = async () => {
      await reads($, name, file)
      const tags = `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>${args ? `\n<command-args>${args}</command-args>` : ''}`
      await $.turn.start({ turnId: 't1', text: tags } as never)
    }
    await $.prompt.submit({ text, ...typed })
    await step($, w, { effort })
    await turn($, 't1')
    return w.sent.at(-1)
  }

  test('a skill known to set an effort, typed again: the judge says which model alone, as where the message names the level', MODEL, async ($, on) => {
    const w = chat(on)
    const deep = { effort: 'xhigh' }
    // Not known yet, it is judged as any other message, and its own level goes out on the model that gives.
    expect(await command($, w, '/deep the parser', EASY, 'xhigh', deep)).toBe('sonnet xhigh')
    // Known, its level counts for the model as well: Extra high is for Opus, whatever level the judge says.
    expect(await command($, w, '/deep the parser', EASY, 'xhigh', deep)).toBe('opus xhigh')
    expect(await ask($, w, 'xhigh effort: dig into the parser', EASY)).toBe('opus xhigh')
    expect(w.asked).toHaveLength(3)
    expect(w.asked.every(a => a.system.includes('"tier"'))).toBe(true)
    expect(await say($, 'stats')).toMatch(/メッセージごと: Low 1 件、[^/]* \/ XHigh 2 件/)
    // The judge down: the level alone, on the model the chat is on.
    await cleared($, w)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    expect(await command($, w, '/deep the parser', null, 'xhigh', deep)).toBe('sonnet xhigh')
    // Held to the model picked in the app, there is nothing left to ask.
    await pickInApp($, w, SONNET)
    w.asked.length = 0
    expect(await command($, w, '/deep the parser', HARD, 'xhigh', deep)).toBe('sonnet xhigh')
    expect(w.asked).toEqual([])
  })

  for (const [name, does] of [
    ['the app’s own command, told the level', ($, w, effort) => command($, w, `/code-review ${effort}`, null, effort)],
    ['a skill typed, judged as easy work', ($, w, effort) => command($, w, `/dig-${effort} the parser`, EASY, effort, { effort })],
    ['a skill Claude used', async ($, w, effort) => {
      const skill = `dig-${effort}`
      w.whenUsed = () => reads($, skill, { effort })
      await $.tool.call({ tool: 'Skill', skill } as never)
      await step($, w, { index: 1, effort })
      return w.sent.at(-1)
    }],
  ] as [string, ($: Engine, w: World, effort: string) => Promise<string | undefined>][])
    test(`what failed is the work at the level a skill set, not at the one from before it (${name})`, withOptions({ mythos: 'on' }), async ($, on) => {
      const w = chat(on)
      const next: (string | undefined)[] = []
      for (const [before, since] of [['max', 'high'], ['medium', 'max']] as const) {
        expect(await ask($, w, 'redesign the whole pipeline', { effort: before, tier: 'opus' })).toBe(`opus ${before}`)
        expect(await does($, w, since)).toBe(`opus ${since}`)
        next.push(await ask($, w, 'the pipeline still drops rows', { effort: 'medium', tier: 'opus', redo: true }))
        await cleared($, w)
      }
      // A step above it on Opus. Mythos is for what Opus failed at Max.
      expect(next).toEqual(['opus xhigh', 'mythos max'])
    })

  test('a level that failed before a skill set its own is behind it as well: the next that fails goes up from the skill’s', MODEL, async ($, on) => {
    const w = chat(on)
    const still = { effort: 'medium', tier: 'opus', redo: true }
    expect(await ask($, w, 'redesign the whole pipeline', { effort: 'xhigh', tier: 'opus' })).toBe('opus xhigh')
    // Held under the level that failed, which is kept for the next to go up from.
    await say($, 'save')
    expect(await ask($, w, 'the pipeline still drops rows', still)).toBe('opus medium')
    await say($, 'save')
    expect(await command($, w, '/code-review high', null, 'high')).toBe('opus high')
    expect(await ask($, w, 'it drops them all the same', still)).toBe('opus xhigh')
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

  const PLAIN = 'rename the helper in the utils file'
  const NAMED = 'high effort: find why the parser hangs'
  const OPUS_ASKED = 'have Opus find why the parser hangs'
  /** Two messages typed while a turn runs, with what is said of each, and what a request goes out as after the turn. The verdict
   * on the first is back last, except where `isInTurn`. */
  for (const [picks, what, first, last, out, isInTurn] of [
    ['effort', 'the last names its level', [PLAIN, EASY], [NAMED, HARD], 'opus high'],
    ['model', 'the last names its level', [PLAIN, EASY], [NAMED, HARD], 'opus high'],
    ['model', 'both name their level', ['low effort: rename the helper', EASY], [NAMED, HARD], 'opus high'],
    ['effort', 'the first names its level, and the verdicts come in turn', [NAMED, HARD], [PLAIN, EASY], 'opus low', true],
    ['model', 'the first names its level, and the verdicts come in turn', [NAMED, HARD], [PLAIN, EASY], 'opus low', true],
    ['model', 'the first names its model, the last its level', ['have Sonnet rename the helper', { ...EASY, use: 'sonnet' }], [NAMED, HARD], 'sonnet high'],
    ['model', 'the last names its model', ['have Sonnet rename the helper', { ...EASY, use: 'sonnet' }], [OPUS_ASKED, { ...HARD, use: 'opus' }], 'opus low'],
    ['model', 'the last is a skill known to set a level, and names its model', [PLAIN, HARD], ['/checks with Sonnet', { ...EASY, use: 'sonnet' }], 'sonnet high'],
  ] as const)
    test(`two messages typed mid-turn, ${picks === 'model' ? 'the model picked as well' : 'the effort alone picked'}: ${what}`, { options: { autoPicks: picks } } as never, async ($, on) => {
      const w = chat(on)
      expect(await ask($, w, 'write the tests of the parser', { effort: 'medium', tier: 'opus' })).toBe('opus medium')
      await $.turn.start({ text: 'write the tests of the parser', turnId: 't1' } as never)
      const isSkill = last[0].startsWith('/')
      if (isSkill) {
        w.commands.push({ name: 'checks', source: 'user' })
        await $.skill.prompt({ skill: 'checks', text: 'Run them.', source: 'userSettings', frontmatter: { effort: 'high' } } as never)
      }
      const sent = async (text: string) => {
        let answer: () => void = () => undefined
        w.hold = new Promise<void>(resolve => (answer = resolve))
        const sending = $.prompt.submit({ text, ...typed, turnId: 't1' } as never)
        await w.clock.settle()
        return async (says: Says) => {
          w.says = says
          answer()
          await sending
        }
      }
      const one = await sent(first[0])
      const two = await sent(last[0])
      if (isInTurn) await one(first[1])
      await two(last[1])
      if (!isInTurn) await one(first[1])
      w.hold = undefined
      await turn($, 't1')
      if (isSkill) await $.turn.start({ turnId: 't2', text: '<command-message>checks</command-message>\n<command-name>/checks</command-name>\n<command-args>with Sonnet</command-args>' } as never)
      await step($, w, { turnId: 't2', ...(isSkill && { effort: 'high' }) })
      expect(w.sent.at(-1)).toBe(out)
    })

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

  test('an effort picked by hand after that, as the verdict is turned into a route: that one', MODEL, async ($, on) => {
    const w = chat(on)
    w.whenMeasured = async () => {
      if (!w.asked.length) return
      w.whenMeasured = undefined
      await pressEffort($, 'max')
    }
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus max')
  })

  test('an effort picked by hand as what waited for the end of the turn comes into force: that one', MODEL, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    w.says = { ...EASY, use: 'sonnet' }
    await $.prompt.submit({ text: 'then with sonnet, rename this one variable', turnId: 't1', ...typed } as never)
    w.whenEnded = async () => {
      w.whenNamed = async () => {
        w.whenNamed = undefined
        await pressEffort($, 'max')
      }
    }
    await turn($, 't1')
    await step($, w, { turnId: 't2' })
    expect(w.sent.at(-1)).toBe('opus max')
  })

  for (const [what, asks, act] of [
    ['a verdict', 1, async ($: Engine, w: World) => {
      w.says = HARD
      await $.prompt.submit({ text: 'find why the parser hangs', ...typed } as never)
    }],
    ['what waited for the end of the turn', 2, async ($: Engine, w: World) => {
      await ask($, w, 'find why the parser hangs', HARD)
      w.says = { ...EASY, use: 'sonnet' }
      await $.prompt.submit({ text: 'then with sonnet, rename this one variable', turnId: 't1', ...typed } as never)
      await turn($, 't1')
    }],
  ] as const)
    test(`an effort picked by hand while ${what} comes into force, however much of that is done by then: that one`, { ...(MODEL as object), timeoutMs: 30_000 } as never, async ($, on) => {
      const shared: Record<string, unknown> = { toldRouted: true }
      const w = chat(on, { app: SONNET, shared })
      const sent = new Set<string | undefined>()
      // At each read of the state in turn, from the last verdict on, till there is none left.
      for (let nth = 0, isPicked = true; isPicked; nth++) {
        isPicked = false
        let reads = 0
        w.asked.length = 0
        w.whenRead = async () => {
          if (w.asked.length < asks || reads++ < nth) return undefined
          w.whenRead = undefined
          isPicked = true
          await pressEffort($, 'max')
          return undefined
        }
        await act($, w)
        w.whenRead = undefined
        await step($, w, { turnId: 't2' })
        // The next chat starts from what is kept of it.
        if (isPicked) sent.add(`${w.sent.at(-1)}, kept ${(shared.pick as { effort: string }).effort}`)
        await turn($, 't2')
        await say($, 'auto on')
      }
      expect([...sent]).toEqual(['sonnet max, kept max'])
    })
})

describe('what the app does not answer', () => {
  const never = () => new Promise(() => undefined)
  /** What went in and out by just before the five seconds it is waited for, and once they are over. */
  async function waitedFor($: Engine, w: World, text: string) {
    w.says = EASY
    const sending = $.prompt.submit({ text, ...typed })
    await w.clock.advance(4_900)
    const seen = [w.asked.length, w.entered.length]
    await w.clock.advance(200)
    await sending
    await step($, w)
    return [...seen, w.asked.length, w.entered.length, w.sent.at(-1)]
  }

  test('the chat’s messages: the judge goes by the message alone after five seconds, and it goes in', async ($, on) => {
    const w = chat(on)
    await ask($, w, 'find why the parser hangs', HARD)
    expect(w.asked.at(-1)!.prompt).toContain('Built it.')
    w.whenReadBack = never
    expect(await waitedFor($, w, 'rename this one variable for me')).toEqual([1, 1, 2, 2, 'opus low'])
    expect(w.asked.at(-1)!.prompt).toContain('rename this one variable for me')
    expect(w.asked.at(-1)!.prompt).not.toContain('Built it.')
  })

  test('which command a typed name is: after five seconds it goes in as one of the app’s own, which is not judged', async ($, on) => {
    const w = chat(on)
    w.commands.push({ name: 'tidy', source: 'user', description: 'Tidies a file.' })
    expect(await ask($, w, '/tidy the parser', EASY)).toBe('opus low')
    w.whenLookedUp = never
    w.says = HARD
    expect(await waitedFor($, w, '/tidy the lexer')).toEqual([1, 1, 1, 2, 'opus low'])
  })

  test('the store, as what Auto picked is kept: neither the message nor its request waits for it', async ($, on) => {
    const w = chat(on, { shared: { toldRouted: true, setupDone: true } })
    w.whenKept = never
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
    expect(w.toasts).toEqual([])
  })

  test('the store, as an effort picked in the app is kept: the request goes out at it after five seconds, and it is said to hold here alone', async ($, on) => {
    const w = chat(on, { shared: { toldRouted: true, setupDone: true } })
    await ask($, w, 'rename this one variable for me', EASY)
    w.whenKept = never
    const sending = step($, w, { index: 1, effort: 'high' })
    await w.clock.advance(4_900)
    const seen = w.sent.length
    await w.clock.advance(200)
    await sending
    expect([seen, w.sent.slice(1), w.toasts[0]]).toEqual([1, ['opus high'], 'effortless: 自動のオン・オフとエフォートを保存できませんでした。この会話だけに効きます。'])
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

  test('one picked in the desktop app right after a reload of the mod holds the chat too, where a request of it had gone out', MODEL, async ($, on) => {
    const w = chat(on, { kept: { hasSent: true } })
    await start($)
    await pickInApp($, w, SONNET, 'sdk')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('sonnet high')
  })

  test('so does one picked there after a reload in a chat on a model that takes no effort', MODEL, async ($, on) => {
    const w = chat(on, { app: 'claude-haiku-5-5' })
    await start($)
    await $.prompt.submit({ text: 'rename this one variable for me', ...typed })
    await step($, w, { effort: undefined })
    await reloaded($, w)
    await pickInApp($, w, OPUS, 'sdk')
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('opus low')
  })

  test('but not after a /clear and a reload, as none of that chat has gone out: it may be the app’s own set-up', MODEL, async ($, on) => {
    const w = chat(on)
    await start($)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    await cleared($, w)
    await reloaded($, w)
    await pickInApp($, w, SONNET, 'sdk')
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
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
    expect(w.toasts.at(-1)).toBe('effortless: High を手で選んだため、自動をオフにしました。ここからは、アプリで選んだ Opus 5.6 が答えます。自動に戻すには、自動をオンにしてください。')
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
    expect(w.toasts.at(-1)).toBe('effortless: Low を手で選んだため、自動をオフにしました。自動に戻すには、自動をオンにしてください。')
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
    expect(off).toBe('自動をオフにしました。ここからは、アプリで選んだ Opus 5.6 が答えます。エフォートは自動では変えません。')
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
    expect(await run('auto off')).toBe('自動をオフにしました。エフォートは自動では変えません。')
    expect(await run('auto off')).toBe('自動をオフにしました。エフォートは自動では変えません。')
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

  for (const [app, says, went] of [
    ['claude-haiku-5-5', 'アプリで Haiku 5.5 を選んでいる間は、エフォートを変えません。', 'claude-haiku-5-5 medium'],
    ['claude-opus-4-8', 'アプリで Opus 4.8 を選んでいる間は、自動を一時停止します。', 'claude-opus-4-8 medium'],
    ['claude-fable-5-2', 'メッセージごとにエフォートを選びます。', 'claude-fable-5-2 low'],
  ] as const)
    test(`/effortless auto on, for the effort alone, with the app on another model: it says what Auto does there, and nothing of picking a model (${app})`, async ($, on) => {
      const w = chat(on, { app })
      await say($, 'auto off')
      for (const args of ['auto on', 'auto effort']) expect(await say($, args)).toBe(`自動をオンにしました。${says}`)
      expect(await ask($, w, 'rename this one variable for me', EASY)).toBe(went)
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

  /** A reload: what the chat keeps stays, and the module starts afresh. A mock's module goes on instead: here it is made to
   * forget the app's effort, as it does where the model is news to it. */
  async function reloaded($: Engine, w: World) {
    w.written.delete('model')
    await start($)
    await w.clock.settle()
  }
  /** What another chat has set for the chats begun after it. */
  const ELSEWHERE = {
    byHand: { isAuto: false, pick: { model: 'opus', effort: 'max', why: 'ボタンで選択', by: 'manual' } },
    auto: { isAuto: true, pick: { model: 'opus', effort: 'low', why: 'x', by: 'haiku' } },
  }

  test('a reload leaves a chat with Auto on as it is, whatever another chat has set since', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { shared })
    await start($)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
    Object.assign(shared, ELSEWHERE.byHand)
    await reloaded($, w)
    const band = await $.ui.mount(BAND)
    expect((await textsIn(band, 'dash-name')).slice(0, 3)).toEqual(['Opus', 'Low', 'エフォートは自動'])
    await band.unmount()
    expect([await ask($, w, 'find why the parser hangs', HARD), w.asked.length]).toEqual(['opus high', 2])
  })

  test('nor does it touch an effort picked by hand there, and Auto off with it', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { shared })
    await start($)
    await ask($, w, 'rename this one variable for me', EASY)
    await step($, w, { index: 1, effort: 'high' })
    Object.assign(shared, ELSEWHERE.auto)
    await reloaded($, w)
    const band = await $.ui.mount(BAND)
    expect((await textsIn(band, 'dash-name')).slice(0, 3)).toEqual(['Opus', 'High', '手で選択'])
    await band.unmount()
    expect([await askAt($, w, 'high', 'rename that one variable too'), w.asked.length]).toEqual(['opus high', 1])
  })

  test('a chat with no answer in it yet starts from what was set last, in whichever chat, after a reload too', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { shared })
    await start($)
    Object.assign(shared, ELSEWHERE.byHand)
    await reloaded($, w)
    const band = await $.ui.mount(BAND)
    expect((await textsIn(band, 'dash-name')).slice(0, 3)).toEqual(['Opus', 'Max', '手で選択'])
    await band.unmount()
    expect([await askAt($, w, 'max', 'rename this one variable for me'), w.asked.length]).toEqual(['opus max', 0])
  })

  test('but an effort picked by hand there, before its first message, stays with it', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { shared })
    await start($)
    await pressEffort($, 'high')
    Object.assign(shared, ELSEWHERE.auto)
    await reloaded($, w)
    const band = await $.ui.mount(BAND)
    expect((await textsIn(band, 'dash-name')).slice(0, 3)).toEqual(['Opus', 'High', '手で選択'])
    await band.unmount()
    expect([await askAt($, w, 'medium', 'rename this one variable for me'), w.asked.length]).toEqual(['opus high', 0])
  })

  test('and so does Auto, switched on again there since', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { shared })
    await start($)
    await pressEffort($, 'max')
    await say($, 'auto on')
    Object.assign(shared, ELSEWHERE.byHand)
    await reloaded($, w)
    expect([await ask($, w, 'rename this one variable for me', EASY), w.asked.length]).toEqual(['opus low', 1])
  })

  for (const [what, presses, elsewhere, went] of [
    ['off', ['auto off'], ELSEWHERE.auto, ['opus medium', 0]],
    ['off and on again', ['auto off', 'auto on'], ELSEWHERE.byHand, ['opus low', 1]],
  ] as const)
    test(`nor does a reload before its first message take back Auto switched ${what} there, with no effort picked`, async ($, on) => {
      const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
      const w = chat(on, { shared })
      await start($)
      for (const press of presses) await say($, press)
      Object.assign(shared, elsewhere)
      await reloaded($, w)
      expect([await askAt($, w, 'medium', 'rename this one variable for me'), w.asked.length]).toEqual(went)
    })

  test('nor in one opened again in its window', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { shared })
    await start($)
    await wholeTurn($, w, 'rename this one variable for me', EASY)
    await reopened($, w, 'end')
    await say($, 'auto off')
    Object.assign(shared, ELSEWHERE.auto)
    await reloaded($, w)
    expect([await askAt($, w, 'medium', 'rename that one variable too'), w.asked.length]).toEqual(['opus medium', 1])
  })

  for (const source of ['resume', 'fork'] as const)
    for (const isToldFirst of [true, false])
      test(`one opened again in a window of its own (${source}) starts from what was set last anywhere, its start told ${isToldFirst ? 'ahead of the rest' : 'after it'}`, async ($, on) => {
        const w = chat(on, { shared: { toldRouted: true, setupDone: true, ...ELSEWHERE.byHand } })
        const tells = () => $.classic.SessionStart({ hook_event_name: 'SessionStart', source, session_id: w.chatId, seconds_since_last_response: 60 } as never)
        if (isToldFirst) await tells()
        await start($)
        if (!isToldFirst) await tells()
        const band = await $.ui.mount(BAND)
        expect((await textsIn(band, 'dash-name')).slice(0, 3)).toEqual(['Opus', 'Max', '手で選択'])
        await band.unmount()
        expect([await askAt($, w, 'max', 'rename this one variable for me'), w.asked.length]).toEqual(['opus max', 0])
      })

  test('and once it has sent a request it stays as it is, though it is started once more', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { shared })
    await start($)
    await $.classic.SessionStart({ hook_event_name: 'SessionStart', source: 'resume', session_id: w.chatId, seconds_since_last_response: 60 } as never)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
    Object.assign(shared, ELSEWHERE.byHand)
    await start($)
    expect([await askAt($, w, 'medium', 'rename that one variable too'), w.asked.length]).toEqual(['opus low', 2])
  })

  for (const [what, isRead] of [['', true], [', and is not said to be on where that cannot be read', false]] as const)
    test(`Auto switched off as the start still reads what was kept stays off${what}`, async ($, on) => {
      const shared: Record<string, unknown> = { toldRouted: true, setupDone: true, isAuto: true }
      const w = chat(on, { shared })
      // It is read again where the first try fails.
      let fails = isRead ? 0 : 2
      let isGivenUp = () => {}
      const tried = new Promise<void>(ok => { isGivenUp = ok })
      if (isRead) isGivenUp()
      w.whenStored = async key => {
        if (key === 'isAuto' && fails > 0) {
          if (--fails === 0) isGivenUp()
          throw new Error('locked by another chat')
        }
        // The last of what it waits for: what Auto was at is read by then, or cannot be.
        if (key !== 'setupDone') return
        await tried
        w.whenStored = undefined
        await say($, 'auto off')
      }
      await start($)
      expect([await askAt($, w, 'medium', 'rename this one variable for me'), w.asked.length, shared.isAuto, w.toasts]).toEqual(['opus medium', 0, false, []])
    })

  test('so does an effort picked by hand as it reads, whatever was picked in another chat', async ($, on) => {
    const w = chat(on, { shared: { toldRouted: true, setupDone: true, ...ELSEWHERE.byHand } })
    w.whenStored = async key => {
      if (key !== 'setupDone') return
      w.whenStored = undefined
      await pressEffort($, 'high')
    }
    await start($)
    expect([await askAt($, w, 'medium', 'rename this one variable for me'), w.asked.length]).toEqual(['opus high', 0])
  })

  test('nor does a reload take what another chat has set since once its first request is out, with no answer yet', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { shared })
    await start($)
    w.refused.add(OPUS)
    await ask($, w, 'rename this one variable for me', EASY)
    w.refused.clear()
    Object.assign(shared, ELSEWHERE.byHand)
    await reloaded($, w)
    expect([await ask($, w, 'find why the parser hangs', HARD), w.asked.length]).toEqual(['opus high', 2])
  })

  test('nor does the one an update from 1.76.0 brings, which kept nothing of what Auto picks', async ($, on) => {
    const kept = { isAuto: false, pick: { model: 'opus', effort: 'max', why: 'ボタンで選択', by: 'manual' }, cacheMemo: { expires: 2_000_000, ttl: '1h', last: 900_000 } }
    const w = chat(on, { shared: { toldRouted: true, setupDone: true, ...ELSEWHERE.auto }, kept })
    await start($)
    expect([await askAt($, w, 'medium', 'rename this one variable for me'), w.asked.length]).toEqual(['opus max', 0])
  })

  test('nor on Haiku, where no request tells an effort of the app’s', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { app: 'claude-haiku-5-5', shared })
    w.level = undefined as never
    await start($)
    await wholeTurn($, w, 'rename this one variable for me', EASY)
    Object.assign(shared, ELSEWHERE.byHand)
    await reloaded($, w)
    const band = await $.ui.mount(BAND)
    expect(await textsIn(band, 'dash-name')).toContain('自動の対象外')
    await band.unmount()
  })

  test('nor what its window had as a /clear began it', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { shared })
    await start($)
    await cleared($, w)
    Object.assign(shared, ELSEWHERE.byHand)
    await reloaded($, w)
    expect([await askAt($, w, 'medium', 'rename this one variable for me'), w.asked.length]).toEqual(['opus low', 1])
  })

  for (const isReloaded of [false, true])
    test(`one picked by hand in another window gives way to the app’s${isReloaded ? ', after a reload before its first message too' : ''}`, async ($, on) => {
      const { isAuto, pick } = ELSEWHERE.byHand
      const w = chat(on, { ...(isReloaded ? { picks: 'effort', kept: { isAuto, pick } } : {}), shared: { toldRouted: true, setupDone: true, isAuto, pick } })
      const picks: unknown[] = []
      on('state.set', { plugin: 'effortless', key: 'pick' } as never, ((_$: unknown, e: { value?: unknown }, next: (e: unknown) => unknown) => {
        picks.push(e.value)
        return next(e)
      }) as never)
      await start($)
      expect(picks).toEqual([pick])
      expect([await askAt($, w, 'high', 'rename this one variable for me'), w.toasts]).toEqual(['opus high', ['effortless: エフォートを、アプリで選んでいる High に合わせました。']])
    })

  test('nor does a /clear before its first message lose it to a reload', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { shared })
    await start($)
    await pressEffort($, 'high')
    await cleared($, w)
    Object.assign(shared, ELSEWHERE.auto)
    await reloaded($, w)
    expect([await askAt($, w, 'medium', 'rename this one variable for me'), w.asked.length]).toEqual(['opus high', 0])
  })

  test('a /clear, then a reload: Auto goes on, whatever another chat has set since', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
    const w = chat(on, { shared })
    await start($)
    await ask($, w, 'rename this one variable for me', EASY)
    await cleared($, w)
    Object.assign(shared, ELSEWHERE.byHand)
    await reloaded($, w)
    expect([await ask($, w, 'rename that one variable too', EASY), w.asked.length]).toEqual(['opus low', 2])
  })

  for (const effort of ['medium', 'max'] as const)
    test(`a /clear, then a reload: the effort picked by hand goes on${effort === 'max' ? ', but for one picked in the app since' : ', as the app is where it was'}`, async ($, on) => {
      const shared: Record<string, unknown> = { toldRouted: true, setupDone: true }
      const w = chat(on, { shared })
      await start($)
      await ask($, w, 'rename this one variable for me', EASY)
      await pressEffort($, 'high')
      await cleared($, w)
      Object.assign(shared, ELSEWHERE.auto)
      await reloaded($, w)
      expect([await askAt($, w, effort, 'rename that one variable too'), w.asked.length]).toEqual([effort === 'max' ? 'opus max' : 'opus high', 1])
    })

  for (const [what, ends] of [['a reload', reloaded], ['a /clear', cleared]] as const) {
    test(`after ${what}, an effort changed in the app before the next message is the one it goes out at, and that is said`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await start($)
      await ask($, w, 'rename this one variable for me', EASY)
      await step($, w, { index: 1, effort: 'high' })
      w.toasts.length = 0
      await ends($, w)
      expect([await askAt($, w, 'max', 'rename that one variable too'), w.toasts]).toEqual(['opus max', ['effortless: エフォートを、アプリで選んでいる Max に合わせました。']])
    })

    test(`after ${what}, an effort picked by hand goes on where the app’s is left as it was`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await start($)
      await ask($, w, 'rename this one variable for me', EASY)
      await step($, w, { index: 1, effort: 'high' })
      w.toasts.length = 0
      await ends($, w)
      expect([await askAt($, w, 'high', 'rename that one variable too'), w.toasts, w.asked.length]).toEqual(['opus high', [], 1])
      // As the person's, not as the app's own.
      const band = await $.ui.mount(BAND)
      expect((await textsIn(band, 'dash-name')).slice(0, 3)).toEqual(['Opus', 'High', '手で選択'])
      await band.unmount()
    })

    test(`after ${what}, an effort picked with the terminal’s button alone goes on: the app’s was another already`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await start($)
      await ask($, w, 'rename this one variable for me', EASY)
      await pressEffort($, 'max')
      expect(await askAt($, w, 'medium', 'rename that one variable too')).toBe('opus max')
      w.toasts.length = 0
      await ends($, w)
      expect([await askAt($, w, 'medium', 'and the third one as well'), w.toasts]).toEqual(['opus max', []])
    })

    test(`after ${what}, an effort picked with the terminal’s button alone gives way to one changed in the app before the next message`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await start($)
      await ask($, w, 'rename this one variable for me', EASY)
      await pressEffort($, 'max')
      expect(await askAt($, w, 'medium', 'rename that one variable too')).toBe('opus max')
      w.toasts.length = 0
      await ends($, w)
      expect([await askAt($, w, 'high', 'and the third one as well'), w.toasts]).toEqual(['opus high', ['effortless: エフォートを、アプリで選んでいる High に合わせました。']])
    })

    test(`after ${what} and a message, an effort picked by hand goes on over another model picked in the app, whose own is another`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await start($)
      await ask($, w, 'rename this one variable for me', EASY)
      await step($, w, { index: 1, effort: 'high' })
      await ends($, w)
      expect(await askAt($, w, 'high', 'rename that one variable too')).toBe('opus high')
      w.toasts.length = 0
      await pickInApp($, w, SONNET)
      expect([await askAt($, w, 'medium', 'and the third one as well'), w.toasts]).toEqual(['sonnet high', []])
    })

    for (const when of ['before', 'after'] as const)
      test(`another model picked in the app right ${when} ${what}: at the next message an effort picked by hand goes on, whatever that model’s own is`, async ($, on) => {
        const w = chat(on, { stored: { setupDone: true } })
        await start($)
        await ask($, w, 'rename this one variable for me', EASY)
        await step($, w, { index: 1, effort: 'high' })
        w.toasts.length = 0
        if (when === 'before') await pickInApp($, w, SONNET)
        await ends($, w)
        if (when === 'after') await pickInApp($, w, SONNET)
        expect([await askAt($, w, 'medium', 'rename that one variable too'), w.toasts]).toEqual(['sonnet high', []])
        // As the person's, with the app's own told by that request.
        const band = await $.ui.mount(BAND)
        expect((await textsIn(band, 'dash-name')).slice(0, 3)).toEqual(['Sonnet', 'High', '手で選択'])
        await band.unmount()
      })

    test(`after ${what}, the same model picked in the app by its other name: an effort changed there before the next message still wins`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await start($)
      await ask($, w, 'rename this one variable for me', EASY)
      await step($, w, { index: 1, effort: 'high' })
      w.toasts.length = 0
      await ends($, w)
      await pickInApp($, w, `${OPUS}[1m]`)
      expect([await askAt($, w, 'max', 'rename that one variable too'), w.toasts]).toEqual([`${OPUS}[1m] max`, ['effortless: エフォートを、アプリで選んでいる Max に合わせました。']])
    })
  }

  test('an effort picked with the terminal’s button before a chat’s first message goes on after a /clear', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await start($)
    await pressEffort($, 'max')
    await cleared($, w)
    expect([await askAt($, w, 'medium', 'rename this one variable for me'), w.toasts]).toEqual(['opus max', []])
  })

  for (const [what, before] of [
    ['right after it opens', async () => undefined],
    ['after the switch of model the app sets it up with', ($: Engine, w: World) => pickInApp($, w, SONNET, 'sdk')],
    ['after a /clear', cleared],
  ] as const)
    test(`a window that starts from an effort picked by hand in another: the app’s own is what its first message goes out at, ${what}`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true, ...ELSEWHERE.byHand } })
      await start($)
      await before($, w)
      expect(await askAt($, w, 'medium', 'rename this one variable for me')).toBe(`${NAMES[w.app]} medium`)
      expect(w.toasts).toEqual(['effortless: エフォートを、アプリで選んでいる Medium に合わせました。'])
    })

  test('a choice the store does not take holds in this chat, and says that it does so only here', async ($, on) => {
    const w = chat(on, { shared: { toldRouted: true, setupDone: true }, full: true })
    await start($)
    expect(await say($, 'auto model')).toContain('モデルとエフォート')
    expect(w.toasts.filter(t => t.includes('この会話だけに効きます')).length).toBeGreaterThan(0)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
  })

  for (const [picks, more] of [['effort', ''], ['model', '。自動では Opus に切り替えません']] as const)
    test(`what Save mode says it does, and for how long, where Auto picks ${picks === 'model' ? 'the model too' : 'the effort alone'}`, { options: { autoPicks: picks } } as never, async ($, on) => {
      const w = chat(on)
      const till: unknown[] = []
      on('state.set', { plugin: 'effortless', key: 'saveUntil' } as never, ((_$: unknown, e: { value?: unknown }, next: (e: unknown) => unknown) => {
        till.push(e.value)
        return next(e)
      }) as never)
      const said = (howLong: string) => `節約モードを開始しました。${howLong}、自動で選ぶエフォートを Medium 以下に抑えます${more}`
      expect([await say($, 'save'), till]).toEqual([said('これから 5 時間'), [w.clock.now() + 5 * 3600_000]])
      expect(await say($, 'save')).toBe('節約モードを終了しました')
      // With a limit close: till that is reset.
      await say($, 'hot')
      expect(await say($, 'save')).toBe(said('上限がリセットされるまで'))
    })

  for (const [isTold, whenOff, whenOn] of [
    [true, '上限がリセットされるまで、', '上限がリセットされるまで、'],
    [false, 'これから 5 時間、', ''],
  ] as const)
    test(`Save mode’s button on the running-hot band, where the app ${isTold ? 'tells' : 'does not tell'} when the limit resets: for how long`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      w.limits = [{ kind: 'five_hour', percentUsed: 84, ...(isTold && { resetsAt: '2026-10-06T14:20:00Z' }) }]
      await start($)
      await w.clock.advance(16_000)
      const band = await at($, 'desktop')
      const says = async () => (await band.find({ key: 'hot-save-box' }))!.text
      const WHAT = '自動で選ぶエフォートを Medium 以下に'
      expect(await says()).toBe(`節約モード${whenOff}${WHAT}抑えます。`)
      await band.press({ key: 'hot-save' })
      expect(await says()).toBe(`節約モードを終了${whenOn}${WHAT}抑えています。`)
      await band.unmount()
    })

  test('the running-hot band closed, then a /clear: it stays closed in the fresh chat, till that window is nearly full', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    const isShown = async (percentUsed: number, closes = false) => {
      w.limits = [{ kind: 'five_hour', percentUsed, resetsAt: '2026-10-06T14:20:00Z' }]
      await w.clock.advance(16_000)
      const band = await at($, 'desktop')
      const isThere = Boolean(await band.find({ key: 'hot' }))
      if (closes) await band.press({ key: 'hot-close' })
      await band.unmount()
      return isThere
    }
    await start($)
    expect(await isShown(84, true)).toBe(true)
    expect(await isShown(85)).toBe(false)
    await cleared($, w)
    expect(await isShown(86)).toBe(false)
    expect(await isShown(96)).toBe(true)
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

  test('so they are with another chat opened in the same window, from its first message on', MODEL, async ($, on) => {
    const w = chat(on)
    const kept: unknown[] = []
    on('state.set', { plugin: 'effortless', key: 'autoPicks' } as never, ((_$: unknown, e: { value?: unknown }, next: (e: unknown) => unknown) => {
      kept.push(e.value)
      return next(e)
    }) as never)
    await start($)
    await wholeTurn($, w, 'rename this one variable for me', EASY)
    kept.length = 0
    await reopened($, w, 'end')
    await wholeTurn($, w, 'rename this one variable for me', EASY)
    await wholeTurn($, w, 'rename that one variable too', EASY)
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

  const FABLE_LOWER = withOptions({ mythos: 'on', helpers: 'on', fableEffortCeiling: 'high' })
  test('a fork whose model gives no answer counts under the level it went out at on the app’s', FABLE_LOWER, async ($, on) => {
    const w = chat(on)
    expect(await ask($, w, 'Mythos で原因を調べて', { effort: 'xhigh', tier: 'opus', use: 'mythos' })).toBe('mythos high')
    w.agents.push({ id: 'f1', type: 'fork' })
    w.refused.add(MYTHOS)
    w.says = { effort: 'xhigh' }
    w.sent.length = 0
    await $.turn.start({ turnId: 't8', agentId: 'f1', text: 'Find where the export starts.' } as never)
    await step($, w, { turnId: 't8', agentId: 'f1' })
    expect(w.sent).toEqual(['f1 mythos high', 'f1 opus xhigh'])
    await w.clock.settle()
    expect(String((await $.command.run({ command: 'effortless', args: 'stats' } as never)).text)).toContain('サブエージェント: 1 件（XHigh 1）')
  })

  test('a subagent’s answers do not move the chat’s cache', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    w.agents.push({ id: 'g1', type: 'general-purpose' })
    await step($, w, { agentId: 'g1' })
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('sonnet low')
  })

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

  test('a skill known to set a level, typed while a turn runs: the model as well as the level waits for the turn of its own', MODEL, async ($, on) => {
    const w = chat(on)
    w.commands.push({ name: 'checks', source: 'user' })
    await $.skill.prompt({ skill: 'checks', text: 'Run them.', source: 'userSettings', frontmatter: { effort: 'high' } } as never)
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    w.says = HARD
    await $.prompt.submit({ text: '/checks', turnId: 't1', ...typed } as never)
    await step($, w, { index: 1 })
    expect(w.sent.at(-1)).toBe('sonnet low')
    await turn($, 't1')
    await $.turn.start({ turnId: 't2', text: '<command-message>checks</command-message>\n<command-name>/checks</command-name>' } as never)
    await step($, w, { turnId: 't2', effort: 'high' })
    expect(w.sent.at(-1)).toBe('opus high')
  })

  test('a skill known to set a level, typed while a turn runs, its own at work before that one’s end is put through: it stays on the model it began on', MODEL, async ($, on) => {
    const w = chat(on)
    w.commands.push({ name: 'checks', source: 'user' })
    await $.skill.prompt({ skill: 'checks', text: 'Run them.', source: 'userSettings', frontmatter: { effort: 'xhigh' } } as never)
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    w.says = { ...EASY, use: 'sonnet' }
    await $.prompt.submit({ text: '/checks with Sonnet', turnId: 't1', ...typed } as never)
    w.whenEnded = async () => {
      await $.turn.start({ turnId: 't2', text: '<command-message>checks</command-message>\n<command-name>/checks</command-name>\n<command-args>with Sonnet</command-args>' } as never)
      await step($, w, { turnId: 't2', effort: 'xhigh' })
    }
    await turn($, 't1')
    await step($, w, { turnId: 't2', index: 1, effort: 'xhigh' })
    expect(w.sent.slice(-2)).toEqual(['opus xhigh', 'opus xhigh'])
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

  test('typed while a turn runs on Mythos that no judge answered: it stays there till the turn ends', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    await ask($, w, 'ask Mythos why the parser hangs', { ...HARD, use: 'mythos' })
    w.says = null
    await $.prompt.submit({ text: 'look at the lexer as well', turnId: 't1', ...typed } as never)
    await step($, w, { index: 1 })
    await turn($, 't1')
    await step($, w, { turnId: 't2' })
    expect(w.sent).toEqual(['mythos high', 'mythos high', 'opus high'])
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
    let fetched = 0
    on('http.fetch', () => {
      fetched++
      return { value: { status: 500, ok: false, headers: {}, text: '' } } as never
    })
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    // Nor where the effort alone is judged: a subagent's task, a chat held to a model, one on another model than the two.
    w.agents.push({ id: 'h1', type: 'Explore' })
    await $.turn.start({ text: 'list the files under hooks', turnId: 'h', agentId: 'h1' } as never)
    await step($, w, { agentId: 'h1', turnId: 'h' })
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

  /** The app at a level no work below is at: what goes on at the level of the work was handed on. */
  const APART = { level: 'xhigh' }

  test('a handoff is written by the model whose cache holds the chat, and the work goes on on it', MODEL, async ($, on) => {
    const w = chat(on, APART)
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
    const w = chat(on, APART)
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

  test('a handoff written by a skill that sets an effort: the work goes on at the level it had, which that one is not', withOptions({ handoffSkill: 'session-handoff' }), async ($, on) => {
    const w = chat(on, APART)
    const name = 'session-handoff'
    w.commands.push({ name, source: 'user' })
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await say($, 'handoff full')
    await w.clock.advance(5000)
    expect(w.ran).toEqual([name])
    // What the app does with that (seen on 2.1.355).
    w.whenEntered = async () => {
      await $.skill.prompt({ skill: name, text: 'Hand off.', source: 'userSettings', frontmatter: { effort: 'high' } } as never)
      await $.turn.start({ turnId: 't2', text: `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>` } as never)
    }
    await $.prompt.submit({ text: `/${name}`, origin: { kind: 'plugin', name: 'effortless' }, command: { name, args: '' } } as never)
    await step($, w, { turnId: 't2', effort: 'high' })
    expect(w.sent.at(-1)).toBe('sonnet high')
    await $.turn.complete({ turnId: 't2', answer: `Goal: by the skill.\n${'x'.repeat(120)}\n${HANDOFF_END}`, durationMs: 1, isAborted: false, reason: 'answer' } as never)
    await w.clock.advance(8000)
    expect(w.ran).toEqual([name, 'clear'])
    await step($, w, { turnId: 't9' })
    expect(w.sent.at(-1)).toBe('sonnet medium')
  })

  test('a command typed ahead of the handoff’s own message runs at the level it sets, and the work goes on after it', MODEL, async ($, on) => {
    const w = chat(on, APART)
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    const tags = '<command-message>code-review</command-message>\n<command-name>/code-review</command-name>\n<command-args>high</command-args>'
    await $.turn.start({ turnId: 't8', text: tags } as never)
    await step($, w, { turnId: 't8', effort: 'high' })
    expect(w.sent.at(-1)).toBe('opus high')
    await turn($, 't8')
    await $.turn.start({ turnId: 't9', text: w.entered.at(-1) } as never)
    await step($, w, { turnId: 't9' })
    expect(w.sent.at(-1)).toBe('sonnet medium')
  })

  /** The fresh chat of a handoff, its own message sent and not begun yet, with the skills `/checks` (it sets High), `/plain` (it
   * sets none) and `/unread` (nothing is known of it). What begins that message's turn, a skill's, and the next request of one. */
  const freshChat = async ($: Engine, on: On) => {
    const w = chat(on, APART)
    w.commands.push(...['checks', 'plain', 'unread'].map(name => ({ name, source: 'user' })))
    for (const [skill, frontmatter] of [['checks', { effort: 'high' }], ['plain', {}]] as const)
      await $.skill.prompt({ skill, text: 'Do it.', source: 'userSettings', frontmatter } as never)
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    const own = w.entered.at(-1)
    const begins = (name?: string) =>
      $.turn.start({ turnId: name ?? 'own', text: name ? `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>` : own } as never)
    const types = (name: string, says: Says, turnId?: string) => {
      w.says = says
      return $.prompt.submit({ text: `/${name}`, ...(turnId && { turnId }), ...typed } as never)
    }
    const sends = async (turnId = 'own', effort = w.level) => {
      await step($, w, { turnId, effort })
      return w.sent.at(-1)
    }
    return { begins, types, sends }
  }

  for (const [name, says] of [['checks', HARD], ['unread', EASY]] as const) {
    const [what, level] = name === 'checks' ? ['known to set a level', 'high'] : ['that may set a level', 'low']
    for (const isBegun of [false, true])
      test(`a skill ${what}, typed before the ${isBegun ? 'first request' : 'start'} of the handoff’s own turn: the work goes on there all the same`, MODEL, async ($, on) => {
        const { begins, types, sends } = await freshChat($, on)
        if (isBegun) await begins()
        await types(name, says, isBegun ? 'own' : undefined)
        if (!isBegun) await begins()
        expect(await sends()).toBe('sonnet medium')
      })

    test(`a skill ${what}, its turn ahead of the handoff’s own: it has its level, and the work goes on after it`, MODEL, async ($, on) => {
      const { begins, types, sends } = await freshChat($, on)
      await types(name, says)
      await begins(name)
      expect(await sends(name, name === 'checks' ? 'high' : undefined)).toMatch(new RegExp(` ${level}$`))
      await turn($, name)
      await begins()
      expect(await sends()).toBe('sonnet medium')
    })
  }

  test('a skill that sets no level, typed ahead of the handoff’s own message: its turn is judged, and not taken for the work that goes on', MODEL, async ($, on) => {
    const { begins, types, sends } = await freshChat($, on)
    await types('plain', EASY)
    await begins('plain')
    expect(await sends('plain')).toBe('sonnet low')
  })

  test('a small ask is no work to go on with: with no other known, the fresh chat of a handoff starts as the app is set', MODEL, async ($, on) => {
    const w = chat(on, { ...APART, route: { lane: 'opus', why: 'hard' } })
    await start($)
    // Opened again: what was done there before is not known.
    await wholeTurn($, w, 'how far did we get?', EASY)
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    await step($, w, { turnId: 't9' })
    expect(w.sent.at(-1)).toBe('opus xhigh')
  })

  test('a message no verdict came for leaves the work before it as it was, or its model where the message names a level, in a handoff', MODEL, async ($, on) => {
    const w = chat(on, APART)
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
    const w = chat(on, APART)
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
    const w = chat(on, APART)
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
    const w = chat(on, APART)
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
    const w = chat(on, APART)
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
    const w = chat(on, APART)
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    // Looked up once the handoff is in, not between the last look at the fresh chat and its sending.
    let wasIn: boolean | undefined
    w.whenNamed = async () => {
      if (w.ran.includes('clear')) wasIn ??= w.entered.some(text => text.includes('Goal:'))
    }
    expect(await handedOff($, w)).toBe('sonnet medium')
    expect(wasIn).toBe(true)
    // And once: Auto off and on again, the app's model has the chat till a message is judged. (The level in force stays.)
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
    expect(w.sent.at(-1)).toBe('sonnet xhigh')
  })

  for (const [name, options, isListed, begins] of [
    ['at work since before, and not listed', {}, false, false],
    ['at work since before', {}, true, false],
    ['begun there', {}, true, true],
    ['begun there, and Auto picks for it too', { helpers: 'on' }, true, true],
  ] as const)
    test(`the first request there is a subagent’s (${name}): the work is the chat’s all the same`, withOptions(options), async ($, on) => {
      const w = chat(on, APART)
      await start($)
      await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
      await say($, 'handoff')
      await w.clock.advance(5000)
      expect(w.ran).toContain('clear')
      if (isListed) w.agents.push({ id: 'h1', type: 'general-purpose' })
      w.says = HARD
      if (begins) await $.turn.start({ turnId: 't8', agentId: 'h1', text: 'Find where the export starts.' } as never)
      await step($, w, { turnId: 't8', agentId: 'h1' })
      await step($, w, { turnId: 't8', agentId: 'h1', index: 1 })
      // As the app sends it, or at what Auto picks for its own task: what goes on is not the subagent's work.
      expect(w.sent.slice(-2)).toEqual(Array(2).fill('helpers' in options ? 'h1 opus high' : 'h1 opus xhigh'))
      await step($, w, { turnId: 't9' })
      await step($, w, { turnId: 't9', index: 1 })
      expect(w.sent.slice(-2)).toEqual(['sonnet medium', 'sonnet medium'])
    })

  test('where that cannot be put in force the fresh chat goes on as the app is set', MODEL, async ($, on) => {
    const w = chat(on, APART)
    await start($)
    await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
    await say($, 'handoff')
    await w.clock.advance(5000)
    expect(w.ran).toContain('clear')
    w.whenNamed = async () => { throw new Error('no model') }
    await step($, w, { turnId: 't9' })
    w.whenNamed = undefined
    await step($, w, { turnId: 't9', index: 1 })
    expect(w.sent.slice(-2)).toEqual(['opus xhigh', 'opus xhigh'])
  })

  test('a handoff that goes in long after it was sent brings its work all the same, unless a message judged came before it', MODEL, async ($, on) => {
    const w = chat(on, APART)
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
    const w = chat(on, APART)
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
    const w = chat(on, { ...APART, app: SONNET })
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
    expect(await handedOff($, w)).toBe('sonnet xhigh')
  })

  test('a handoff goes on by the settings of then: Save mode begun since holds its model and level', MODEL, async ($, on) => {
    const w = chat(on, APART)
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
    const w = chat(on, APART)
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
    // The chat was cleared by then: none of its work is known there, and the next one starts as the app is set.
    expect(w.ran).toContain('clear')
    expect(await handedOff($, w)).toBe('opus xhigh')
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

  test('Auto off, then a /clear: an effort Auto had picked stays with the chat it was picked in, one picked by hand goes on', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
    await say($, 'auto off')
    await cleared($, w)
    await say($, 'auto on')
    const band = await at($, 'desktop')
    expect(await textsIn(band, 'dash-name')).toContain('次の依頼で選びます')
    // The judge gives no answer.
    expect(await ask($, w, 'and rename that one too', null)).toBe('opus medium')
    await band.unmount()
    const rows = await at($, 'terminal')
    await rows.press({ key: 'e-max' })
    await rows.unmount()
    await cleared($, w)
    expect(await ask($, w, 'then the third one as well', EASY)).toBe('opus max')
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

  for (const [where, tokens] of [
    ['the chat is a short one', 9_000],
    ['nothing tells how long the chat is', undefined],
  ] as const) {
    test(`so it does where ${where}`, withOptions({ handoffAfter: 'copy' }), async ($, on) => {
      const w = chat(on)
      await start($)
      await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
      w.tokens = tokens
      w.estimate = undefined
      await say($, 'handoff')
      await w.clock.advance(5000)
      expect([w.over.map(o => o.model), w.forked.length]).toEqual([[SONNET], 0])
    })
  }

  for (const isSeen of [true, false])
    test(`the app’s model cannot be read: the chat’s own ${isSeen ? 'is asked all the same, as a request has named the app’s' : 'is not known apart from it in a chat opened again, so the app’s writes it'}`, withOptions({ handoffAfter: 'copy' }), async ($, on) => {
      const w = chat(on, isSeen ? {} : { route: { lane: 'sonnet', why: 'easy' } })
      await start($)
      if (isSeen) await wholeTurn($, w, 'add the export button to the page', { effort: 'medium', tier: 'sonnet' })
      else await resumed($, 10)
      w.whenNamed = async () => { throw new Error('no model') }
      await say($, 'handoff')
      await w.clock.advance(5000)
      expect([w.over.map(o => o.model), w.forked.length]).toEqual(isSeen ? [[SONNET], 0] : [[], 1])
    })

  /** The person puts the app on other models, one after the other, and hands the chat off by a copy: which were asked over it. */
  const switchedAndHandedOff = async ($: Engine, w: World, ...to: string[]) => {
    for (const model of to) await pickInApp($, w, model)
    await say($, 'handoff')
    await w.clock.advance(5000)
    return { asked: w.over.map(o => o.model), forks: w.forked.length }
  }

  for (const autoPicks of ['effort', 'model'] as const)
    for (const isBack of [false, true])
      test(`the app was put on another model since the last answer${isBack ? ' and back: a fork writes the handoff, from the same cache' : ': the one that gave it writes the handoff'} (${autoPicks})`, withOptions({ autoPicks, handoffAfter: 'copy' }), async ($, on) => {
        const w = chat(on)
        await start($)
        await wholeTurn($, w, 'find why the parser hangs', HARD)
        const by = await switchedAndHandedOff($, w, 'claude-fable-5-2', ...(isBack ? [OPUS] : []))
        expect(by).toEqual(isBack ? { asked: [], forks: 1 } : { asked: [OPUS], forks: 0 })
      })

  for (const [what, app, isMute, asked] of [
    ['takes one effort for the whole request, so that it would read the chat afresh', 'claude-opus-4-5', false, []],
    ['gives no answer in half the time a handoff has', OPUS, true, [OPUS]],
  ] as const)
    test(`but the model the app is on now where the one before ${what}`, { options: { handoffAfter: 'copy' } } as never, async ($, on) => {
      const w = chat(on, { app })
      w.isMute = isMute
      await start($)
      await wholeTurn($, w, 'find why the parser hangs', HARD)
      expect(await switchedAndHandedOff($, w, SONNET)).toEqual({ asked, forks: 1 })
      expect(w.over.map(o => o.timeoutMs)).toEqual(asked.map(() => 150_000))
    })

  test('nor is the one before asked once the chat was compacted: its cache holds it no longer', { options: { handoffAfter: 'copy' } } as never, async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'find why the parser hangs', HARD)
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'The summary.', toolUses: [] }] } as never)
    expect(await switchedAndHandedOff($, w, SONNET)).toEqual({ asked: [], forks: 1 })
  })

  for (const [what, app, sets, asked, says] of [
    ['', OPUS, () => undefined, [OPUS], undefined],
    [', and is called off where it gives no answer', OPUS, (w: World) => { w.isMute = true }, [OPUS], 'Opus 5.6 が答えませんでした'],
    [', and is called off where that one would read the chat afresh as well', 'claude-opus-4-5', () => undefined, [], 'Opus 4.5 のキャッシュを使えません'],
    [', also where nothing tells how long the chat is by then', OPUS, (w: World) => { w.whenWritten = (key, value) => { if (key === 'handoffStage' && value === 'writing') w.tokens = w.estimate = undefined } }, [OPUS], undefined],
  ] as const)
    test(`an automatic handoff asks it as well${what}: no one asked for a read of the whole chat afresh`, { options: { autoHandoff: '40' }, timeoutMs: 30_000 } as never, async ($, on) => {
      on('classic.Stop', () => ({}) as never)
      on('prompt.read', () => ({ value: { text: '', cursor: 0 } }) as never)
      const w = chat(on, { app, stored: { setupDone: true } })
      w.tokens = 450_000
      sets(w)
      await start($)
      await wholeTurn($, w, 'find why the parser hangs', HARD)
      await $.classic.Stop({ hook_event_name: 'Stop', stop_hook_active: false, background_tasks: [], session_crons: [] } as never)
      await pickInApp($, w, SONNET)
      const fails = () => w.toasts.filter(toast => toast.includes('引き継ぎを作成できませんでした'))
      for (let gone = 0; !w.over.length && !w.forked.length && !fails().length && gone < 5 * 60_000; gone += 5000) await w.clock.advance(5000)
      await w.clock.settle()
      expect([w.over.map(o => o.model), w.forked.length, fails().length]).toEqual([asked, 0, says ? 1 : 0])
      if (says) expect(fails()[0]).toContain(`（${says}）`)
    })

  test('called off while the one before is asked, a handoff has no other write it', { options: { handoffAfter: 'copy' } } as never, async ($, on) => {
    const w = chat(on)
    w.isMute = true
    w.whenAsked = () => say($, 'handoff off')
    await start($)
    await wholeTurn($, w, 'find why the parser hangs', HARD)
    expect(await switchedAndHandedOff($, w, SONNET)).toEqual({ asked: [OPUS], forks: 0 })
  })
})

describe('a chat taken back to an earlier message, or another opened in its window', () => {
  /** The mod's hooks over a small app of the test's own, and asked straight: the kit lets no test answer for the app that a chat
   * is bound (session.load). One module serves all of them: each begins as after a /clear, with its own setting. */
  async function bare(autoPicks = 'model') {
    type Hook = (...args: unknown[]) => unknown
    const hooks: Record<string, Hook> = {}
    const registered: unknown = new Proxy(() => registered, { get: () => registered })
    register(((name: string, a: unknown, b?: unknown) => {
      if (b === undefined) hooks[name] = a as Hook
      return registered
    }) as never, { autoPicks } as never)
    const held = new Map<string, { value: unknown; version: number }>()
    const stored: Record<string, unknown> = { toldRouted: true }
    const w = {
      app: OPUS,
      chatId: 'chat-a',
      sent: [] as string[],
      /** What the mod wrote of the route. */
      routes: [] as unknown[],
      toasts: [] as string[],
      /** How often the size the chat compacts at was asked for. */
      sized: 0,
      state: (key: string) => held.get(key)?.value,
      /** The app writes the state itself, as it puts back what stood there. */
      puts: (key: string, value: unknown) => void held.set(key, { value, version: (held.get(key)?.version ?? 0) + 1 }),
    }
    let says: Says = null
    const app = {
      plugin: { name: 'effortless', root: '' },
      session: {
        id: async () => w.chatId,
        model: async () => w.app,
        messages: async () => [],
        usage: async (how?: unknown) => {
          if (how) w.sized++
          return { context: { tokens: 50_000, window: 1_000_000, percent: 5 }, rateLimits: [] }
        },
        info: async () => ({ state: { status: 'idle' } }),
        root: async () => '',
      },
      state: {
        get: async ({ key }: { key: string }) => held.get(key) ?? { value: undefined, version: 0 },
        set: async ({ key }: { key: string }, value: unknown, how?: { ifVersion?: number }) => {
          const version = held.get(key)?.version ?? 0
          if (how?.ifVersion !== undefined && how.ifVersion !== version) return { isSet: false, version }
          if (key === 'route') w.routes.push(value)
          held.set(key, { value, version: version + 1 })
          return { isSet: true, version: version + 1 }
        },
      },
      store: {
        get: async (key: string, how?: unknown) => (how ? { value: stored[key], version: 1 } : stored[key]),
        set: async (key: string, value: unknown) => {
          stored[key] = value
          return { isSet: true, version: 1 }
        },
      },
      clock: { now: async () => 1_000_000, sleep: () => new Promise(() => undefined), after: () => () => undefined, every: () => () => undefined },
      env: { get: async () => undefined },
      command: { list: async () => [], register: async () => undefined },
      fs: { read: async () => '{}' },
      agent: { list: async () => [] },
      ui: { toast: (text: string) => void w.toasts.push(text), invalidate: () => undefined, status: () => undefined },
      model: { complete: async () => ({ isAnswered: true, text: JSON.stringify({ model: 'opus', sure: 0.9, why: 'x', ...says }), usage: USAGE }) },
    }
    const submits = (text: string, judged: Says, turnId?: string) => {
      says = judged
      return hooks['prompt.submit']!(app, { text, wait: false, origin: { kind: 'composer' }, turnId }, async (e: object) => e)
    }
    const ask = async (text: string, judged: Says, effort = 'medium') => {
      await submits(text, judged)
      const answered = async function* (e: { model: string; effort: string }) {
        w.sent.push(`${NAMES[e.model]} ${e.effort}`)
        yield { kind: 'text', index: 0, text: 'ok' }
        return { turnId: 't1', index: 0, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: { ...USAGE, model: e.model } }
      }
      const pieces = hooks['turn.step']!(app, { turnId: 't1', index: 0, model: w.app, effort, messageCount: 1 }, Object.assign(answered, { signal: new AbortController().signal }))
      for await (const _ of pieces as AsyncIterable<unknown>) { /* to its end */ }
      return w.sent.at(-1)
    }
    /** The app opens the chat `e` names, having put back `route` where given: before it says that the chat is bound. */
    const loads = (e: object, bound: object, route?: unknown) =>
      hooks['session.load']!(app, e, async () => {
        if (route !== undefined) w.puts('route', route)
        return bound
      })
    const picks = (to: string, source = 'picker') => {
      const from = w.app
      w.app = to
      return hooks['classic.PostModelSwitch']!(app, { from_model: from, to_model: to, requested_model: null, source, context_tokens: 0 }, async () => ({}))
    }
    /** Another chat opened in this window, by /resume or /branch, in the order seen on 2.1.358: the one before ends, the start of
     * the next is told, and only after that the id is that one's. Its state, which begins with none, comes in after it was told,
     * or once `swaps` is over as it is. Its last answer was `ago` seconds ago. `meanwhile`: what else the app does as it opens it. */
    const opens = (e: { readonly id?: string; readonly messages?: readonly object[] }, { ago = 600, meanwhile, swaps, isTurnedDown = false }: { ago?: number; meanwhile?: () => unknown; swaps?: () => Promise<void>; isTurnedDown?: boolean } = {}) =>
      hooks['session.load']!(app, e, async () => {
        if (isTurnedDown) {
          await meanwhile?.()
          return { skip: 'busy' }
        }
        const id = `${w.chatId}+`
        await hooks['session.end']!(app, { reason: 'resume', sessionId: w.chatId }, async () => ({}))
        const told = hooks['classic.SessionStart']!(app, { source: e.id ? 'resume' : 'fork', session_id: id, seconds_since_last_response: ago }, async () => ({}))
        if (swaps) {
          await swaps()
          held.clear()
        }
        await told
        await meanwhile?.()
        if (!swaps) held.clear()
        w.chatId = id
        return { id }
      })
    const command = (args: string) => hooks['command.run']!(app, { command: 'effortless', args }, async () => ({}))
    await hooks['session.end']!(app, { reason: 'clear', sessionId: 'chat-0' }, async () => ({}))
    await command(`auto ${autoPicks}`)
    const starts = () => hooks['session.start']!(app, { cwd: '.', surface: 'terminal', isInteractive: true }, async (e: object) => e)
    /** The turn begins, or ends. */
    const turns = (what: 'start' | 'complete') => hooks[`turn.${what}`]!(app, { text: 'x', turnId: 't1', answer: 'ok' }, async () => ({}))
    return { w, stored, submits, ask, loads, picks, starts, turns, opens, say: command }
  }
  /** What `run` comes to with the mod so many steps on in what it does, for each number of them up to `most`. */
  async function atEachStep(most: number, run: (pause: () => Promise<void>) => Promise<unknown>) {
    const got = new Set<string>()
    for (let steps = 0; steps < most; steps++)
      got.add(JSON.stringify(await run(async () => { for (let i = 0; i < steps; i++) await null })))
    return [...got].map(one => JSON.parse(one) as unknown)
  }
  const ROW = { role: 'user', handle: 'h0' }
  const BACK = { id: 'chat-a', messages: [ROW] }
  const BOUND = { id: 'chat-a' }

  test('the model goes by the last answer that is left, not by one that is gone', async () => {
    const { ask, loads } = await bare()
    expect(await ask('rename this one variable for me', EASY)).toBe('sonnet low')
    expect(await ask('find why the parser hangs', HARD)).toBe('opus high')
    await loads(BACK, BOUND, { lane: 'sonnet', why: 'easy' })
    expect(await ask('rename that one variable too', EASY)).toBe('sonnet low')
  })

  test('/resume: the size that chat compacts at is asked for once it is open, not at the next tick', async () => {
    const { ask, opens, w } = await bare()
    await ask('rename this one variable for me', EASY)
    await opens({ id: 'chat-b' }, { meanwhile: () => { w.sized = 0 } })
    for (let i = 0; i < 50; i++) await null
    expect(w.sized).toBe(1)
  })

  test('taken back to before its first message, it starts as a new one', async () => {
    const { ask, loads } = await bare()
    expect(await ask('find why the parser hangs', HARD)).toBe('opus high')
    await loads({ id: 'chat-a', messages: [] }, BOUND, null)
    expect(await ask('rename this one variable for me', EASY)).toBe('sonnet low')
  })

  test('work that is gone is not what failed', async () => {
    const { ask, loads } = await bare()
    await ask('rename this one variable for me', EASY)
    await ask('redesign the whole pipeline', { effort: 'max', tier: 'opus' })
    await loads(BACK, BOUND, { lane: 'sonnet', why: 'easy' })
    expect(await ask('this button does nothing', { effort: 'medium', tier: 'sonnet', redo: true })).toBe('sonnet medium')
  })

  test('nor does the end of a turn bring what a message sent meanwhile was to begin with', async () => {
    const { ask, submits, loads, turns, w } = await bare()
    await turns('start')
    await ask('find why the parser hangs', HARD)
    await submits('rename this one variable for me', EASY, 't1')
    await loads(BACK, BOUND)
    await turns('complete')
    expect(w.state('pick')).toBe(null)
  })

  for (const autoPicks of ['effort', 'model'])
    test(`the effort Auto picked goes with it, one picked by hand stays (${autoPicks})`, async () => {
      const { ask, loads, w } = await bare(autoPicks)
      await ask('find why the parser hangs', HARD)
      expect(w.state('pick')).toMatchObject({ effort: 'high' })
      await loads(BACK, BOUND)
      expect(w.state('pick')).toBe(null)
      const byHand = { model: 'opus', effort: 'max', why: 'x', by: 'manual' }
      w.puts('pick', byHand)
      await loads(BACK, BOUND)
      expect(w.state('pick')).toEqual(byHand)
    })

  test('a model picked in the app still holds the chat, whatever the app puts back', async () => {
    const { ask, loads, picks, w } = await bare()
    await ask('rename this one variable for me', EASY)
    await picks(SONNET)
    await picks(OPUS)
    expect(w.state('route')).toEqual({ lane: 'opus', why: 'pinned' })
    await loads(BACK, BOUND, { lane: 'sonnet', why: 'easy' })
    expect(w.state('route')).toEqual({ lane: 'opus', why: 'pinned' })
    expect(await ask('rename that one variable too', EASY)).toBe('opus low')
  })

  test('no other route is written: what the app puts back may come later, and gives way to a write', async () => {
    const { ask, loads, w } = await bare()
    await ask('find why the parser hangs', HARD)
    w.routes.length = 0
    await loads(BACK, BOUND)
    expect(w.routes).toEqual([])
  })

  test('with Auto off the app’s own model answers there: whose cache it is stays known', async () => {
    const { ask, loads, w } = await bare()
    await ask('find why the parser hangs', HARD)
    w.puts('isAuto', false)
    await loads(BACK, BOUND, null)
    expect(w.state('cacheMemo')).toMatchObject({ model: OPUS })
  })

  test('taken back to before its first message, no time is left of its cache: nothing of it is there any more', async () => {
    const { ask, loads, w } = await bare()
    await ask('find why the parser hangs', HARD)
    expect([w.state('cacheMemo'), w.state('cacheLeft')]).toEqual([expect.objectContaining({ model: OPUS }), 60])
    await loads(BACK, BOUND)
    expect([w.state('cacheMemo'), w.state('cacheLeft')]).toEqual([expect.objectContaining({ lane: undefined }), 60])
    await loads({ id: 'chat-a', messages: [] }, BOUND, null)
    expect([w.state('cacheMemo'), w.state('cacheLeft')]).toEqual([expect.objectContaining({ expires: 0, model: undefined }), null])
  })

  const BY_HAND = { model: 'opus', effort: 'max', why: 'x', by: 'manual' }
  for (const autoPicks of ['effort', 'model'])
    for (const [how, e] of [['/resume', { id: 'chat-b' }], ['/branch', { messages: [ROW] }]] as const) {
      test(`Auto switched off, the effort picked by hand and Save mode go on in the chat ${how} opens (${autoPicks})`, async () => {
        const { ask, opens, say, w } = await bare(autoPicks)
        await say('auto off')
        await ask('find why the parser hangs', HARD)
        w.puts('pick', BY_HAND)
        w.puts('saveUntil', 2_000_000)
        await opens(e)
        expect(['isAuto', 'pick', 'saveUntil', 'autoPicks', 'isOwn'].map(w.state)).toEqual([false, BY_HAND, 2_000_000, autoPicks, true])
        expect(await ask('rename this one variable for me', EASY)).toBe('opus max')
        // Not one picked in the app since.
        await opens(e)
        expect(await ask('rename that one variable too', EASY, 'high')).toBe('opus high')
      })

      test(`Auto on goes on there, and what it picked is that of the chat before (${how}, ${autoPicks})`, async () => {
        const { ask, opens, w } = await bare(autoPicks)
        await ask('find why the parser hangs', HARD)
        await opens(e, { ago: 2 * 3600 })
        expect([w.state('isAuto'), w.state('pick')]).toEqual([true, undefined])
        expect(await ask('rename this one variable for me', EASY)).toBe(autoPicks === 'model' ? 'sonnet low' : 'opus low')
      })
    }

  for (const [how, e] of [['/resume', { id: 'chat-b' }], ['/branch', { messages: [ROW] }]] as const) {
    const shown = async (w: { state(key: string): unknown }) => {
      for (let i = 0; i < 20; i++) await null
      const { expires, app } = w.state('cacheMemo') as { expires: number; app?: string }
      return [w.state('cacheLeft'), (expires - 1_000_000) / 60_000, app, w.state('model'), w.state('paused')]
    }
    test(`the chat ${how} opens has the time left of its own cache from the start, kept for a reload too, and the model the app is on`, async () => {
      const { ask, opens, picks, w } = await bare('effort')
      await ask('find why the parser hangs', HARD)
      await opens(e)
      expect(await shown(w)).toEqual([50, 50, OPUS, 'opus', false])
      await opens(e, { ago: 1200, meanwhile: () => picks('claude-sonnet-4-5', 'resume') })
      expect(await shown(w)).toEqual([40, 40, 'claude-sonnet-4-5', 'sonnet', true])
    })

    test(`it has them at whatever time its own state comes in as its start is told (${how})`, async () => {
      expect(await atEachStep(80, async swaps => {
        const { ask, opens, w } = await bare('effort')
        await ask('find why the parser hangs', HARD)
        await opens(e, { swaps })
        return shown(w)
      })).toEqual([[50, 50, OPUS, 'opus', false]])
    })
  }

  test('one that is not opened after all takes back nothing set here meanwhile', async () => {
    const { opens, say, w } = await bare('effort')
    await opens({ id: 'chat-b' }, { isTurnedDown: true, meanwhile: () => say('auto off') })
    expect(w.state('isAuto')).toBe(false)
  })

  test('a chat opened on a model of its own: that one’s effort in the app is no change the person made', async () => {
    // The app tells of the model as it opens the chat: the mod is at any point of taking that in once the chat’s state is there.
    expect(await atEachStep(80, async pause => {
      const { ask, opens, picks, say, w } = await bare('effort')
      await say('auto off')
      await ask('find why the parser hangs', HARD)
      w.puts('pick', BY_HAND)
      let told: unknown
      await opens({ id: 'chat-b' }, { meanwhile: async () => {
        told = picks(SONNET, 'resume')
        await pause()
      } })
      await told
      return [w.state('appEffort'), (w.state('pick') as { model: string }).model, await ask('rename this one variable for me', EASY, 'high'), w.state('isAuto'), w.state('model')]
    })).toEqual([[null, 'sonnet', 'sonnet max', false, 'sonnet']])
  })

  for (const [what, is] of [['off', false], ['on', true]] as const)
    test(`Auto switched ${what} as the chat starts stands over what was set last anywhere, whatever of the start is done by then`, async () => {
      expect(await atEachStep(150, async pause => {
        const { say, starts, stored, w } = await bare('effort')
        for (const key of ['isAuto', 'isOwn', 'pick']) w.puts(key, undefined)
        Object.assign(stored, { isAuto: !is, setupDone: true })
        const starting = starts()
        await pause()
        await say(`auto ${what}`)
        await starting
        return [w.state('isAuto'), stored.isAuto]
      })).toEqual([[is, is]])
    })

  for (const [what, e, bound] of [
    ['turned down', BACK, { skip: 'busy' }],
    ['another chat turned down', { id: 'chat-c' }, { skip: 'busy' }],
    ['a branch', { messages: [ROW] }, { id: 'chat-b' }],
    ['another chat opened', { id: 'chat-c' }, { id: 'chat-c' }],
  ] as const)
    test(`nothing is let go for ${what}`, async () => {
      const { ask, loads, w } = await bare()
      await ask('redesign the whole pipeline', { effort: 'xhigh', tier: 'opus' })
      const pick = w.state('pick')
      await loads(e, bound)
      expect(w.state('pick')).toEqual(pick)
      expect(await ask('it still fails as before', { effort: 'medium', tier: 'sonnet', redo: true })).toBe('opus max')
    })
})

describe('what is shown', () => {
  for (const isUsed of [false, true])
    for (const [app, said] of [
      [OPUS, ['Opus', '次の依頼で選びます']],
      ['claude-haiku-5-5', ['Haiku', '自動の対象外']],
      ['claude-opus-4-5', ['Opus', '自動は一時停止中']],
    ] as const)
      test(`after a /clear the band names the model at once, and says whether Auto picks for it: ${app}, ${isUsed ? 'one message sent' : 'none sent yet'}`, async ($, on) => {
        const w = chat(on, { app, stored: { setupDone: true } })
        if (app === 'claude-haiku-5-5') w.level = undefined as never
        await start($)
        if (isUsed) {
          await wholeTurn($, w, 'rename this one variable for me', EASY)
          // Its requests told of it: the app is not asked again.
          w.whenNamed = () => { throw new Error('busy') }
        }
        await cleared($, w)
        const band = await $.ui.mount(BAND)
        const shown = await textsIn(band, 'dash-name')
        await band.unmount()
        expect([shown[0], shown.includes(said[1])]).toEqual([said[0], true])
      })

  test('the band names the model that answers, not the one the app is set to', MODEL, async ($, on) => {
    const w = chat(on)
    await ask($, w, 'rename this one variable for me', EASY)
    const band = await $.ui.mount(BAND)
    // The model's word comes first, what a resting pointer reads after it.
    const named = async () => (await band.find({ key: 'dash-name' }))?.text
    expect(await named()).toMatch(/^Sonnet/)
    await ask($, w, 'find why the parser hangs', HARD)
    expect(await named()).toMatch(/^Opus/)
    await band.unmount()
  })

  test('a chat opened again with the app on another model than the two: the band names that one', MODEL, async ($, on) => {
    const w = chat(on, { app: 'claude-opus-5-5', route: { lane: 'sonnet', why: 'easy' }, stored: { setupDone: true } })
    await start($)
    await w.clock.advance(1000)
    const band = await $.ui.mount(BAND)
    expect((await band.find({ key: 'dash-name' }))?.text).toMatch(/^Opus/)
    await band.unmount()
    expect(await say($, 'debug')).toContain('行き先 アプリのモデル')
  })

  test('the reason, where it is shown, says why the chat is on its model', withOptions({ hide: '' }), async ($, on) => {
    const w = chat(on)
    const band = await $.ui.mount(BAND)
    await ask($, w, 'find why the parser hangs', { ...HARD, why: '原因不明の不具合' })
    expect(await drawn(band)).toContain('Haiku の判定: 原因不明の不具合')
    await ask($, w, 'rename this one variable for me', { ...EASY, why: '小さな変更' })
    expect(await drawn(band)).toContain('Haiku の判定: 小さな変更。会話の読み直しを避けるため Opus のまま')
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
    await band.press({ key: 'settings-card-judge' })
    expect(await drawn(band)).toContain('Jev を選んでいても Haiku が判定します')
    await band.press({ key: 'settings-card-effort' })
    await band.press({ key: 'settings-auto-picks-effort' })
    await band.press({ key: 'settings-card-judge' })
    expect(await drawn(band)).not.toContain('Jev を選んでいても Haiku が判定します')
    await band.unmount()
  })

  test('the settings: what Auto picks and Mythos are kept, and apply', async ($, on) => {
    const w = chat(on)
    await say($, 'settings')
    const band = await $.ui.mount(BAND)
    await band.press({ key: 'settings-card-effort' })
    expect(await band.find({ key: 'settings-mythos' })).toBeUndefined()
    await band.press({ key: 'settings-auto-picks-model' })
    await band.press({ key: 'settings-mythos' })
    await band.press({ key: 'settings-save' })
    await band.unmount()
    expect(await ask($, w, 'Mythos に設計を頼みたい', { ...HARD, use: 'mythos' })).toBe('mythos high')
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
  })
})

describe('Auto where there is room for one button', () => {
  /** What Auto picks, its name, what hard work goes out as where the app is on Sonnet, and what is said of it. */
  const RANGES = [
    ['effort', 'エフォート', 'sonnet high', 'モデルはアプリのまま、考える深さだけを選びます。'],
    ['model', 'モデルも', 'opus high', 'やさしい依頼は Sonnet、難しい依頼は Opus で動かし、考える深さも選びます。'],
  ] as const
  const PLACES = [
    ['a narrow desktop', 'dash-auto', 'default', narrowBand],
    ['VS Code', 'dash-auto', 'default', ($: Engine) => at($, 'vscode')],
    ['a phone', 'dash-auto', 'default', ($: Engine) => at($, 'mobile', 'AbovePrompt', { bodyColumns: 44 })],
    ['the footer of the minimal look', 'auto', 'minimal', footerOf],
  ] as const
  for (const [where, key, layout, mount] of PLACES) for (const [picks, name, goes] of RANGES) {
    test(`${where}: the button is called by what is in force (${name})`, { options: { layout, autoPicks: picks } } as never, async ($, on) => {
      chat(on, { stored: { setupDone: true } })
      await start($)
      const ui = await mount($)
      // In the footer the name goes on with what the chat runs at.
      const label = async () => String((await ui.find({ key }))?.props.label).split('、')[0]
      const seen = [await label()]
      await say($, 'auto off')
      seen.push(await label())
      expect(seen).toEqual([`自動: ${name}`, '自動: オフ'])
      await ui.unmount()
    })

    test(`${where}: a press takes Auto off, the next one on again, and what it picks stays as it was set (${name})`, { options: { layout } } as never, async ($, on) => {
      const shared: Record<string, unknown> = { toldRouted: true, setupDone: true, savedSettings: { autoPicks: picks } }
      const w = chat(on, { app: SONNET, shared })
      await start($)
      const ui = await mount($)
      await ui.press({ key })
      const off = await ask($, w, 'find why the parser hangs', HARD)
      const savedThen = shared.savedSettings
      await ui.press({ key })
      const back = await ask($, w, 'find why the other parser hangs', HARD)
      expect({ off, savedThen, back, saved: shared.savedSettings }).toEqual({ off: 'sonnet medium', savedThen: { autoPicks: picks }, back: goes, saved: { autoPicks: picks } })
      await ui.unmount()
    })
  }

  test('what this chat was set to pick stays its own there, and what another chat has set since stays as well', async ($, on) => {
    const shared: Record<string, unknown> = { toldRouted: true, setupDone: true, savedSettings: { autoPicks: 'effort' } }
    const w = chat(on, { shared, picks: 'model' })
    await start($)
    const band = await narrowBand($)
    for (let i = 0; i < 2; i++) await band.press({ key: 'dash-auto' })
    expect([await ask($, w, 'rename this one variable for me', EASY), shared.savedSettings]).toEqual(['sonnet low', { autoPicks: 'effort' }])
    await band.unmount()
  })

  for (const [where, key, layout, mount] of PLACES)
    test(`${where}: on again, with the app on a model Auto does not replace: what it picks there is said, as where the three are`, withOptions({ layout }), async ($, on) => {
      const w = chat(on, { app: 'claude-fable-5-2', stored: { setupDone: true } })
      await start($)
      const ui = await mount($)
      await ui.press({ key })
      const off = w.toasts.length
      await ui.press({ key })
      expect([off, w.toasts]).toEqual([0, [expect.stringContaining('アプリで Fable 5.2 を選んでいる間は、エフォートだけを選びます。')]])
      await ui.unmount()
    })

  for (const [what, app, picks] of [['the app on a model Auto replaces', OPUS, 'model'], ['Auto to pick the effort alone', 'claude-fable-5-2', 'effort']] as const)
    test(`on again with ${what}: there is nothing to say`, { options: { autoPicks: picks } } as never, async ($, on) => {
      const w = chat(on, { app, stored: { setupDone: true } })
      await start($)
      const band = await narrowBand($)
      for (let i = 0; i < 2; i++) await band.press({ key: 'dash-auto' })
      expect([(await band.find({ key: 'dash-auto' }))?.props.label, w.toasts]).toEqual([`自動: ${picks === 'model' ? 'モデルも' : 'エフォート'}`, []])
      await band.unmount()
    })

  for (const [picks, name, , says] of RANGES)
    test(`a resting pointer reads there what is in force, and then what a press does (${name})`, { options: { autoPicks: picks } } as never, async ($, on) => {
      chat(on, { stored: { setupDone: true } })
      await start($)
      const band = await narrowBand($)
      expect((await textsIn(band)).join('')).toContain(`${says}押すとオフになります。何を選ぶかは、設定で替えられます。`)
      await say($, 'auto off')
      expect((await textsIn(band)).join('')).toContain(`アプリで選んだモデルとエフォートで動かします。押すと「${name}」に戻ります。何を選ぶかは、設定で替えられます。`)
      await band.unmount()
    })

  /** A chat Auto answers on the one model, held to the other since: that was picked in the app. */
  const held = async ($: Engine, on: On, from: string, to: string) => {
    const w = chat(on, { app: from, stored: { setupDone: true } })
    await start($)
    await ask($, w, 'find why the parser hangs', from === OPUS ? HARD : EASY)
    await pickInApp($, w, to)
    return w
  }
  test('held to the model picked in the app, it says how the model is given back to Auto', MODEL, async ($, on) => {
    await held($, on, SONNET, OPUS)
    const band = await narrowBand($)
    const read = (await textsIn(band)).join('')
    expect(read).toContain('アプリで Opus 5.6 を選んだため、この会話はそのモデルのままです。オフにしてからオンに戻すと、モデルも自動に戻ります。')
    expect(read).not.toContain('もう一度押すと')
    await band.unmount()
  })

  for (const [where, key, layout, mount] of PLACES)
    test(`${where}: off and on again gives the model back to Auto, where the chat was held to the one picked in the app`, withOptions({ layout }), async ($, on) => {
      const w = await held($, on, OPUS, SONNET)
      expect(await ask($, w, 'find why the other parser hangs', HARD)).toBe('sonnet high')
      const ui = await mount($)
      for (let i = 0; i < 2; i++) await ui.press({ key })
      expect(await ask($, w, 'find why the third parser hangs', HARD)).toBe('opus high')
      await ui.unmount()
    })

  test('the wide band keeps its three choices; there one more press on the one in force gives the model back', MODEL, async ($, on) => {
    const w = await held($, on, OPUS, SONNET)
    const band = await $.ui.mount(BAND)
    const names = async () => Promise.all(['off', 'effort', 'model'].map(async range => (await band.find({ key: `dash-auto-${range}` }))?.props.label))
    expect(await names()).toEqual(['自動: オフ', '自動: エフォート', '自動: モデルも（選択中）'])
    expect((await textsIn(band)).join('')).toContain('を選んだため、この会話はそのモデルのままです。もう一度押すと、モデルも自動に戻ります。')
    await band.press({ key: 'dash-auto-model' })
    expect(await ask($, w, 'find why the other parser hangs', HARD)).toBe('opus high')
    await band.press({ key: 'dash-auto-effort' })
    expect(await names()).toEqual(['自動: オフ', '自動: エフォート（選択中）', '自動: モデルも'])
    await band.unmount()
  })
})

describe('the chart of dots: a large dot for what Auto picked, a ring for anything else', () => {
  const ON_ULTRA = 'Ultracode がオンの間は、虹色になります。'
  const RING = '輪が今の選択です。自動で選んだ物ではありません。'
  const WAITS = '輪が今の選択です。判定が終わると、替わることがあります。'
  const DOT = '大きい点が今の選択です。'
  const hasRing = async (band: Drawing) => pictures(await band.find({ key: 'chart' }))[0]!.source.includes('fill="none"')
  /** What is said of the mark and of ultracode, of all that is read of the chart. */
  const said = (says: string) => [RING, WAITS, DOT].flatMap(one => (says.includes(`${one}${ON_ULTRA}`) ? [one, ON_ULTRA] : says.includes(one) ? [one] : []))

  for (const [picks, rows] of [['effort', 1], ['model', 2]] as const) for (const isUltra of [false, true])
    test(`a level the message names is a ring, and what Auto picks a dot (${picks}${isUltra ? ', under ultracode' : ''})`, { options: { autoPicks: picks } } as never, async ($, on) => {
      const w = chat(on, { ultra: isUltra, stored: { setupDone: true } })
      const band = await $.ui.mount(BAND)
      const lit = isUltra ? [ON_ULTRA] : []
      const under = isUltra ? '、Ultracode がオン' : ''
      expect(await ask($, w, 'max effort: check every row', HARD)).toBe('opus max')
      const named = await chartIn(band)
      expect({ ...named, says: said(named.says) }).toEqual({ mark: { rows, at: { row: 0, col: 4 }, state: 'hand', isUltra }, alt: `Opus Max${under}`, says: [RING, ...lit] })
      expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
      // Past the moment in which the light goes over.
      await w.clock.advance(3000)
      const picked = await chartIn(band)
      expect({ ...picked, says: said(picked.says) }).toEqual({ mark: { rows, at: { row: 0, col: 2 }, state: 'auto', isUltra }, alt: `Opus High（自動）${under}`, says: [DOT, ...lit] })
      await band.unmount()
    })

  test('what Auto picked is the large dot, and said to be its own', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    const band = await $.ui.mount(BAND)
    await ask($, w, 'rename this one variable for me', EASY)
    const { mark, alt, says } = await chartIn(band)
    expect([mark, alt, said(says)]).toEqual([{ rows: 1, at: { row: 0, col: 0 }, state: 'auto', isUltra: false }, 'Opus Low（自動）', [DOT]])
    await band.unmount()
  })

  for (const [what, app, sets, shown] of [
    ['an effort picked by hand', OPUS, async ($: Engine) => {
      const rows = await at($, 'terminal')
      await rows.press({ key: 'e-high' })
      await rows.unmount()
    }, 'Opus High'],
    ['the app’s effort with Auto off', OPUS, ($: Engine) => say($, 'auto off'), 'Opus Medium'],
    ['the app’s effort with Auto paused', 'claude-fable-5-1', async () => undefined, 'Fable Medium'],
  ] as const) for (const isUltra of [false, true])
    test(`a ring is said to be no pick of Auto’s: ${what}${isUltra ? ', under ultracode' : ''}`, async ($, on) => {
      const w = chat(on, { app, ultra: isUltra, stored: { setupDone: true } })
      await start($)
      await w.clock.settle()
      await step($, w)
      await sets($)
      const band = await $.ui.mount(BAND)
      const { mark, alt, says } = await chartIn(band)
      expect([mark?.state, alt, said(says)]).toEqual(['hand', `${shown}${isUltra ? '、Ultracode がオン' : ''}`, [RING, ...(isUltra ? [ON_ULTRA] : [])]])
      await band.unmount()
    })

  for (const isUltra of [false, true])
    test(`while the judge is at work, the ring is said to be what is in use till it has decided${isUltra ? ', under ultracode' : ''}`, async ($, on) => {
      const w = chat(on, { ultra: isUltra, stored: { setupDone: true } })
      const band = await $.ui.mount(BAND)
      await ask($, w, 'rename this one variable for me', EASY)
      let decide = () => {}
      w.hold = new Promise<void>(resolve => { decide = resolve })
      const asked = ask($, w, 'find why the parser hangs', HARD)
      await w.clock.settle()
      const [{ alt, says }, isRing] = [await chartIn(band), await hasRing(band)]
      decide()
      expect(await asked).toBe('opus high')
      expect([alt, isRing, said(says)]).toEqual(['判定中', true, [WAITS, ...(isUltra ? [ON_ULTRA] : [])]])
      await band.unmount()
    })

  test('while the judge is at work on the first message, no mark is drawn, and none is spoken of', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    const band = await $.ui.mount(BAND)
    let decide = () => {}
    w.hold = new Promise<void>(resolve => { decide = resolve })
    const asked = ask($, w, 'rename this one variable for me', EASY)
    await w.clock.settle()
    const [{ alt, says }, isRing] = [await chartIn(band), await hasRing(band)]
    decide()
    expect(await asked).toBe('opus low')
    expect([alt, isRing, says.includes('今の選択です')]).toEqual(['判定中', false, false])
    await band.unmount()
  })
})

describe('the level shown is the one that goes out', () => {
  /** What the places the default look has say of what the chat runs at. */
  async function shownIn($: Engine) {
    const line = await replyLine($)
    const [band, terminal] = [await $.ui.mount(BAND), await at($, 'terminal')]
    const { mark, alt } = await chartIn(band)
    const got = {
      band: (await textsIn(band, 'dash-name')).slice(0, 3),
      chart: [mark?.state, mark?.at.col, alt],
      terminal: (await textsIn(terminal)).find(text => /^(Opus|Sonnet|Fable)/.test(text)),
      steps: (await terminal.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('e-') && b.props.variant === 'primary').map(b => b.key),
      line: (await textsIn(line)).flatMap(text => /^· (\w+)/.exec(text)?.[1] ?? [])[0],
    }
    for (const ui of [band, terminal, line]) await ui.unmount()
    return got
  }
  const LEFT = [
    ['the effort Auto picked last', 'effort', 'rename this one variable for me', 'opus low', 'Low'],
    ['the model and the effort Auto picked last', 'model', 'rename this one variable for me', 'sonnet low', 'Low'],
    ['a level a message named', 'effort', 'max effort: check every row', 'opus max', 'Max'],
  ] as const

  for (const [what, picks, text, went, name] of LEFT) {
    test(`Auto off: the app’s, not ${what}, on the band, its chart and the terminal`, { options: { autoPicks: picks } } as never, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      expect(await ask($, w, text, EASY)).toBe(went)
      await say($, 'auto off')
      await step($, w)
      expect(w.sent.at(-1)).toBe('opus medium')
      expect(await shownIn($)).toEqual({ band: ['Opus', 'Medium', '自動はオフ'], chart: ['hand', 1, 'Opus Medium'], terminal: 'Opus Medium', steps: ['e-medium'], line: 'Medium' })
    })

    test(`Auto paused: the app’s, not ${what}, on the band, its chart and the terminal`, { options: { autoPicks: picks } } as never, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      expect(await ask($, w, text, EASY)).toBe(went)
      await pickInApp($, w, 'claude-fable-5-1')
      await step($, w)
      expect(w.sent.at(-1)).toBe('claude-fable-5-1 medium')
      expect(await shownIn($)).toEqual({ band: ['Fable', 'Medium', '自動は一時停止中'], chart: ['hand', 1, 'Fable Medium'], terminal: 'Fable Medium · 自動は一時停止中', steps: ['e-medium'], line: 'Medium' })
    })

    for (const stops of ['off', 'paused'] as const)
      test(`Auto ${stops}: the footer of the minimal look says the app’s as well, not ${what}`, { options: { layout: 'minimal', autoPicks: picks } } as never, async ($, on) => {
        const w = chat(on, { stored: { setupDone: true } })
        expect(await ask($, w, text, EASY)).toBe(went)
        if (stops === 'off') await say($, 'auto off')
        else await pickInApp($, w, 'claude-fable-5-1')
        await step($, w)
        const footer = await footerOf($)
        const level = (await textsIn(footer)).find(said => /^(Opus|Fable)/.test(said))
        expect(level).toMatch(stops === 'off' ? /^Opus Medium$/ : /^Fable( 5\.1)? Medium\b/)
        expect(level).not.toContain(name)
        await footer.unmount()
      })
  }

  for (const isOn of [true, false]) {
    const stops = isOn ? ' · 自動は一時停止中' : ''
    /** An effort picked by hand, and then a model Auto pauses on. */
    const paused = async ($: Engine, w: World) => {
      await ask($, w, 'rename this one variable for me', EASY)
      await pressEffort($, 'max')
      expect(await askAt($, w, 'medium', 'rename that one variable too')).toBe('opus max')
      if (isOn) await say($, 'auto on')
      await pickInApp($, w, 'claude-opus-4-8')
      await step($, w)
      expect(w.sent.at(-1)).toBe('claude-opus-4-8 medium')
    }
    test(`on a model Auto pauses on: the app’s, not an effort picked by hand before, on the band, its chart and the terminal (Auto ${isOn ? 'on' : 'off'})`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await paused($, w)
      expect(await shownIn($)).toEqual({ band: ['Opus', 'Medium', isOn ? '自動は一時停止中' : '自動はオフ'], chart: ['hand', 1, 'Opus Medium'], terminal: `Opus Medium${stops}`, steps: ['e-medium'], line: 'Medium' })
    })

    test(`on a model Auto pauses on: the footer of the minimal look says the app’s as well, not an effort picked by hand before (Auto ${isOn ? 'on' : 'off'})`, { options: { layout: 'minimal' } } as never, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await paused($, w)
      const footer = await footerOf($)
      expect((await textsIn(footer)).find(text => text.startsWith('Opus'))).toBe(`Opus Medium${stops}`)
      await footer.unmount()
    })
  }

  test('on Haiku the terminal gives no reason for an effort picked by hand before: the app’s goes out', { options: { layout: 'minimal', hide: 'swamp' } } as never, async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await ask($, w, 'rename this one variable for me', EASY)
    await pressEffort($, 'medium')
    const rows = await at($, 'terminal')
    const reason = async () => (await textsIn(rows)).filter(text => /ボタンで選択|アプリの設定/.test(text))
    const seen = [await reason()]
    await pickInApp($, w, 'claude-haiku-5-5')
    await step($, w)
    seen.push(await reason())
    expect([w.sent.at(-1), seen]).toEqual(['claude-haiku-5-5 medium', [['ボタンで選択'], ['アプリの設定のまま']]])
    await rows.unmount()
  })

  for (const [what, sets] of [
    ['after a /clear', async ($: Engine, w: World) => {
      await ask($, w, 'rename this one variable for me', EASY)
      await cleared($, w)
    }],
    ['switched on after a message sent with it off', async ($: Engine, w: World) => {
      await say($, 'auto off')
      await ask($, w, 'rename this one variable for me', EASY)
      await say($, 'auto on')
    }],
  ] as const)
    test(`Auto with nothing picked yet, ${what}: neither the terminal nor the settings say the app’s effort is in use`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await sets($, w)
      const terminal = await at($, 'terminal')
      const steps = (await terminal.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('e-')).map(b => b.props.variant)
      const isSaid = (await textsIn(terminal)).includes('次の依頼で選びます')
      await terminal.unmount()
      await say($, 'settings')
      const panel = await $.ui.mount(BAND)
      await panel.press({ key: 'settings-card-effort' })
      const plan = await panel.find({ key: 'settings-plan' })
      const now = [textsOf(plan).join(''), pictures(plan)[0]!.alt].map(said => said.includes('今は'))
      expect({ steps, isSaid, now }).toEqual({ steps: Array(5).fill(undefined), isSaid: true, now: [false, false] })
      await panel.unmount()
    })

  for (const isOn of [true, false])
    test(`on Haiku the terminal’s line under a reply says nothing of an effort, nor of Auto (Auto ${isOn ? 'on' : 'off'})`, async ($, on) => {
      const w = chat(on, { app: 'claude-haiku-5-5', stored: { setupDone: true } })
      if (!isOn) await say($, 'auto off')
      await ask($, w, 'rename this one variable for me', EASY)
      const line = await replyLine($)
      expect((await textsIn(line)).filter(text => !text.startsWith('· キャッシュ'))).toEqual(['Baked 3秒'])
      await line.unmount()
    })

  test('nor is one of the chat this window opens next that of the reply that ended here, however alike the two took', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await ask($, w, 'find why the parser hangs', HARD)
    await turn($, 't1', { durationMs: 9004 })
    await reopened($, w, 'end')
    const line = await lineUnder($, 9004)
    expect((await textsIn(line)).filter(text => /^· (Low|Medium|High)/.test(text))).toEqual([])
    await line.unmount()
  })

  test('while what a reply left at work in the background goes on, the line under it is the app’s, which says that; then it says what the reply ran at', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    const line = async (props = {}) => {
      const ui = await $.ui.mount({ plugin: 'effortless', surface: 'terminal', component: 'TurnDuration', requestId: 'the-line', props: { word: 'Baked', durationMs: 9004, ...props } } as never)
      const texts = await textsIn(ui)
      await ui.unmount()
      return texts
    }
    await ask($, w, 'find why the parser hangs', HARD)
    await turn($, 't1', { durationMs: 9004 })
    // Drawn by the mod is nothing: the app's own stands.
    expect(await line({ waitingFor: { agents: [{ id: 'g1', agentType: 'general-purpose' }], workflows: 1 } })).toEqual([])
    await ask($, w, 'rename this one variable for me', EASY)
    await turn($, 't1', { durationMs: 4321 })
    expect((await line()).slice(0, 2)).toEqual(['Baked 9秒', '· High'])
  })

  test('a reply the judge gave no verdict for: the line under it says the app’s effort, which it ran at', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    expect(await ask($, w, 'rename this one variable for me', null)).toBe('opus medium')
    const line = await replyLine($)
    expect(await textsIn(line)).toContain('· Medium')
    await line.unmount()
  })

  for (const [stops, to, name, says] of [['off', SONNET, 'Sonnet', '自動はオフ'], ['paused', 'claude-opus-4-8', 'Opus', '自動は一時停止中']] as const) {
    const more = stops === 'paused' ? ` · ${says}` : ''
    /** The app put on that model since the last request. */
    const moved = async ($: Engine, w: World) => {
      await ask($, w, 'rename this one variable for me', EASY)
      if (stops === 'off') await say($, 'auto off')
      await step($, w)
      await pickInApp($, w, to)
    }
    test(`Auto ${stops}, another model picked in the app: no effort is said of it till its first request tells the app’s`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await moved($, w)
      const { band, ...before } = await shownIn($)
      // The line is that of the reply before, which ran at the app's with Auto off, and at Auto's while it was on.
      expect({ ...before, band: band.slice(0, 2) }).toEqual({
        band: [name, stops === 'off' ? 'アプリの設定のまま' : says], chart: [undefined, undefined, 'アプリの設定のまま'], terminal: `${name}${more}`, steps: [], line: stops === 'off' ? 'Medium' : 'Low',
      })
      await step($, w, { effort: 'high' })
      expect(await shownIn($)).toEqual({ band: [name, 'High', says], chart: ['hand', 2, `${name} High`], terminal: `${name} High${more}`, steps: ['e-high'], line: 'High' })
    })

    test(`Auto ${stops}, another model picked in the app: nor in the footer of the minimal look`, { options: { layout: 'minimal' } } as never, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await moved($, w)
      const footer = await footerOf($)
      const level = async () => (await textsIn(footer)).find(text => text.startsWith(name))
      const seen = [await level()]
      await step($, w, { effort: 'high' })
      seen.push(await level())
      expect(seen).toEqual([stops === 'off' ? 'Sonnet · アプリの設定のまま' : `Opus${more}`, `${name} High${more}`])
      await footer.unmount()
    })
  }

  test('Auto off, the same model picked in the app by another name: its effort stays shown', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await say($, 'auto off')
    await ask($, w, 'rename this one variable for me', EASY)
    await pickInApp($, w, `${OPUS}[1m]`)
    expect(await shownIn($)).toMatchObject({ band: ['Opus', 'Medium', '自動はオフ'], steps: ['e-medium'] })
  })

  test('Auto on, another model picked in the app: the terminal says what /effort is once its first request tells it', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await ask($, w, 'rename this one variable for me', EASY)
    const rows = await at($, 'terminal')
    const note = async () => (await textsIn(rows)).find(text => text.startsWith('/effort'))
    const seen = [await note()]
    await pickInApp($, w, SONNET)
    seen.push(await note())
    await step($, w, { effort: 'high' })
    seen.push(await note())
    expect(seen).toEqual(['/effort は Medium', undefined, '/effort は High'])
    await rows.unmount()
  })

  test('Auto off: the chart in the settings says the app’s as well', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await ask($, w, 'rename this one variable for me', EASY)
    await say($, 'auto off')
    await step($, w)
    await say($, 'settings')
    const panel = await $.ui.mount(BAND)
    await panel.press({ key: 'settings-card-effort' })
    expect((await textsIn(panel, 'settings-plan')).join('')).toContain('今は Medium。')
    await panel.unmount()
  })

  /** What the terminal's line under a reply says besides how long it took and the cache. */
  const ranAt = async (line: Drawing) => (await textsIn(line)).filter(text => !/^(Baked|· キャッシュ)/.test(text))

  test('the terminal’s line under a reply goes on saying what that one ran at as later ones run at others, and with Auto off', MODEL, async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    const lines: Drawing[] = []
    for (const [text, verdict] of [['rename this one variable for me', EASY], ['find why the parser hangs', HARD]] as const) {
      await ask($, w, text, verdict)
      lines.push(await replyLine($))
    }
    await say($, 'auto off')
    await step($, w)
    lines.push(await replyLine($))
    expect([w.sent, await Promise.all(lines.map(ranAt))]).toEqual([['sonnet low', 'opus high', 'opus medium'], [['· Sonnet Low'], ['· Opus High'], ['· Medium']]])
    for (const line of lines) await line.unmount()
  })

  test('a lower verdict that waited for the turn to end is not said under the reply of that turn', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    w.says = EASY
    await $.prompt.submit({ text: 'and rename this one variable for me', turnId: 't1', ...typed } as never)
    const line = await replyLine($)
    expect(await ranAt(line)).toEqual(['· High'])
    await step($, w, { turnId: 't2' })
    expect([w.sent.at(-1), await ranAt(line)]).toEqual(['opus low', ['· High']])
    await line.unmount()
  })

  test('the terminal’s line says nothing under a reply from before the load, whenever it is drawn, nor under a subagent’s, or one the mod sent no request for', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await start($)
    const older = [await lineUnder($, 9001)]
    await ask($, w, 'find why the parser hangs', HARD)
    // One scrolled to while the turn runs, and one as it has ended.
    older.push(await lineUnder($, 9002))
    await turn($, 'a1', { agentId: 'g1', durationMs: 9003 })
    older.push(await lineUnder($, 9003))
    await turn($, 't1', { durationMs: 9004 })
    older.push(await lineUnder($, 9005))
    const newest = await lineUnder($, 9004)
    await turn($, 't2', { durationMs: 9006 })
    older.push(await lineUnder($, 9006))
    expect([await ranAt(newest), await Promise.all(older.map(ranAt))]).toEqual([['· High'], [[], [], [], [], []]])
    for (const line of [newest, ...older]) await line.unmount()
  })

  test('on again, what Auto picked last is back; and an effort picked by hand stays shown with Auto off', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await ask($, w, 'rename this one variable for me', EASY)
    await say($, 'auto off')
    await step($, w)
    await say($, 'auto on')
    // The last reply ran at the app's, which the line under it goes on saying.
    expect(await shownIn($)).toMatchObject({ band: ['Opus', 'Low', 'エフォートは自動'], chart: ['auto', 0, 'Opus Low（自動）'], steps: ['e-low'], line: 'Medium' })
    const rows = await at($, 'terminal')
    await rows.press({ key: 'e-xhigh' })
    await rows.unmount()
    await step($, w)
    expect(w.sent.at(-1)).toBe('opus xhigh')
    expect(await shownIn($)).toMatchObject({ band: ['Opus', 'XHigh', '手で選択'], chart: ['hand', 3, 'Opus XHigh'], steps: ['e-xhigh'], line: 'XHigh' })
  })
})

describe('the guide’s first step with Auto off', () => {
  const WAYS = ['setup-range-effort', 'setup-range-model']
  /** The guide open in a chat where Auto is off. */
  async function opened($: Engine, on: On, surface: string) {
    const w = chat(on, { stored: { setupDone: true } })
    await start($)
    await say($, 'auto off')
    await say($, 'setup')
    return { w, guide: await at($, surface) }
  }
  /** How a way is drawn, but for its name. */
  const lookOf = async (guide: Drawing, key: string) => {
    const { key: _, label: __, ...look } = (await guide.find({ key }))!.props as Record<string, unknown>
    return look
  }
  /** Whether a dot is lit in the picture of each way; none is where there is no picture. */
  const litIn = async (guide: Drawing) =>
    Promise.all(WAYS.map(async key => pictures(await guide.find({ key })).some(({ source }) => [...source.matchAll(/(?:fill|stroke)="(#\w+)"/g)].some(m => m[1] !== FACES[0]!.dot))))

  for (const surface of ['desktop', 'vscode', 'terminal'] as const) {
    for (const picks of ['effort', 'model'] as const)
      test(`neither way is the one picked, and it is said that a press switches Auto on (${surface}, Auto last on ${picks})`, { options: { autoPicks: picks } } as never, async ($, on) => {
        const { guide } = await opened($, on, surface)
        const labels = await Promise.all(WAYS.map(async key => (await guide.find({ key }))?.props.label))
        expect([labels, await litIn(guide)]).toEqual([['エフォート', 'モデルも'], [false, false]])
        expect(await lookOf(guide, WAYS[0]!)).toEqual(await lookOf(guide, WAYS[1]!))
        expect((await textsIn(guide)).join('')).toContain('自動は今オフです。どちらかを選ぶと、オンになります。')
        await guide.unmount()
      })

    test(`gone past with no press on either, Auto stays off (${surface})`, async ($, on) => {
      const { w, guide } = await opened($, on, surface)
      await guide.press({ key: 'setup-next' })
      expect(await guide.find({ key: WAYS[0]! })).toBeUndefined()
      expect(await guide.find({ key: 'setup-back' })).toBeDefined()
      expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus medium')
      expect(w.asked).toEqual([])
      await guide.unmount()
    })
  }

  test('a press on one of them switches Auto on and marks it, and a guide opened with Auto on has its mark', async ($, on) => {
    const { w, guide } = await opened($, on, 'desktop')
    const marks = async (ui: Drawing) => [await Promise.all(WAYS.map(async key => (await ui.find({ key }))?.props.label)), await litIn(ui)]
    await guide.press({ key: 'setup-range-model' })
    expect(await marks(guide)).toEqual([['エフォート', 'モデルも（選択中）'], [false, true]])
    expect((await textsIn(guide)).join('')).not.toContain('自動は今オフです')
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('sonnet low')
    await guide.press({ key: 'setup-range-effort' })
    await guide.press({ key: 'setup-next' })
    await guide.unmount()
    await say($, 'setup')
    const again = await at($, 'desktop')
    expect(await marks(again)).toEqual([['エフォート（選択中）', 'モデルも'], [true, false]])
    expect((await textsIn(again)).join('')).not.toContain('自動は今オフです')
    await again.unmount()
  })
})

test('a change is shown for its two and a half seconds, though another came just before it', { options: { layout: 'minimal' } } as never, async ($, on) => {
  const w = chat(on, { stored: { setupDone: true } })
  await start($)
  const footer = await footerOf($)
  const level = async () => (await textsIn(footer)).find(text => /^(Opus|Low|Medium|High)\b/.test(text))
  await ask($, w, 'rename this one variable for me', { effort: 'low' })
  await ask($, w, 'find why the parser hangs', { effort: 'high' })
  expect(await level()).toBe('Low → High')
  await w.clock.advance(1500)
  await ask($, w, 'add the export button to the page', { effort: 'medium' })
  const seen = [await level()]
  // The first change is 2.7 s old by now, and the second 1.2 s, then 2.4 and 2.6.
  for (const ms of [1200, 1200, 200]) {
    await w.clock.advance(ms)
    seen.push(await level())
  }
  expect(seen).toEqual(['High → Medium', 'High → Medium', 'High → Medium', 'Opus Medium'])
  await footer.unmount()
})

describe('the settings’ chart, and Haiku', () => {
  const HEADS = ['この設定で選ばれる範囲', '新しい会話で選ばれる範囲', 'Opus・Sonnet のときの範囲']
  /** The page of the settings about the effort, over the chat as it is. */
  async function effortPage($: Engine, w: World) {
    await w.clock.settle()
    await say($, 'settings')
    const panel = await $.ui.mount(BAND)
    await panel.press({ key: 'settings-card-effort' })
    return panel
  }
  const headOf = async (panel: Drawing) => (await textsIn(panel)).filter(text => HEADS.includes(text))

  for (const [app, head] of [
    [OPUS, '新しい会話で選ばれる範囲'],
    [SONNET, '新しい会話で選ばれる範囲'],
    ['claude-haiku-5-5', 'Opus・Sonnet のときの範囲'],
    ['claude-fable-5-2', 'Opus・Sonnet のときの範囲'],
    ['claude-opus-5-5', 'Opus・Sonnet のときの範囲'],
  ] as const)
    test(`what the levels in the chart are of is said over it, where the model is picked too (${app})`, async ($, on) => {
      const w = chat(on, { app, stored: { setupDone: true } })
      await start($)
      const panel = await effortPage($, w)
      // For the effort alone, as it was; then as picked there, saved or not.
      const seen = [await headOf(panel)]
      await panel.press({ key: 'settings-auto-picks-model' })
      seen.push(await headOf(panel))
      expect(seen).toEqual([['この設定で選ばれる範囲'], [head]])
      await panel.unmount()
    })

  test('Mythos at work: its row says so and what it costs, and no more', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await start($)
    let panel = await effortPage($, w)
    const row = async () => (await textsIn(panel, 'settings-plan')).join('')
    expect(await row()).toContain('Opus の Max でうまくいかなかったとき（費用は 2〜4 倍）')
    await panel.press({ key: 'settings-close' })
    await panel.unmount()
    expect(await ask($, w, 'Mythos に設計を頼みたい', { effort: 'max', tier: 'opus', use: 'mythos' })).toBe('mythos max')
    panel = await effortPage($, w)
    expect(await row()).toContain('今は Max。費用は Opus の 2〜4 倍です。')
    expect(await row()).not.toContain('うまくいかなかったとき')
    expect(await row()).not.toContain('（費用は 2〜4 倍）')
    await panel.unmount()
  })

  for (const [isOn, says, other] of [
    [true, '自動は一時停止中', '自動をオンにしても一時停止します'],
    [false, '自動をオンにしても一時停止します', '自動は一時停止中'],
  ] as const)
    test(`on a model Auto pauses on, the row of the chart says that it is paused, or that it would be (Auto ${isOn ? 'on' : 'off'})`, async ($, on) => {
      const w = chat(on, { app: 'claude-opus-4-8', stored: { setupDone: true } })
      await start($)
      if (!isOn) await say($, 'auto off')
      const panel = await effortPage($, w)
      const row = (await textsIn(panel, 'settings-plan')).join('')
      expect([row.includes(says), row.includes(other)]).toEqual([true, false])
      await panel.unmount()
    })

  test('on Haiku Auto picks nothing, and it is never said to have no effort', async ($, on) => {
    const w = chat(on, { app: 'claude-haiku-5-5', stored: { setupDone: true } })
    await start($)
    await w.clock.settle()
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('claude-haiku-5-5 medium')
    const band = await $.ui.mount(BAND)
    const seen = { chart: (await chartIn(band)).alt, name: await textsIn(band, 'dash-name'), all: await drawn(band) }
    await band.unmount()
    const panel = await effortPage($, w)
    const row = (await textsIn(panel, 'settings-plan')).join('')
    expect(seen.chart).toBe('自動の対象外（アプリの設定のまま）')
    expect(seen.name).toContain('Haiku では自動で選びません。エフォートはアプリの設定のままです。')
    expect(row).toContain('自動の対象外（アプリの設定のまま）')
    for (const said of [seen.all, await drawn(panel)]) expect(said).not.toMatch(/エフォートがありません|エフォートがない/)
    await panel.unmount()
  })

  for (const [appearance, app, face] of [['dark', 'light', 'dark'], ['light', 'dark', 'light'], ['auto', 'light', 'light'], ['auto', 'dark', 'dark']] as const)
    test(`the accents to pick from are in the colours of the face they lie on, whatever is picked for later (${appearance}, in a ${app} app)`, { options: { appearance } } as never, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      themed(on, app)
      await start($)
      const band = await $.ui.mount(BAND)
      await w.clock.advance(100)
      await band.unmount()
      await say($, 'settings')
      const panel = await $.ui.mount(BAND)
      await panel.press({ key: 'settings-card-show' })
      /** Which of the accents are drawn, and for which face. */
      const swatches = async () => Promise.all(THEMES.map(async theme => {
        const source = pictures(await panel.find({ key: `settings-theme-${theme}` }))[0]!.source
        return [false, true].filter(light => source.includes(`"${accentOf(theme, light)}"`)).map(light => `${theme} ${light ? 'light' : 'dark'}`).join()
      }))
      const seen = [await swatches()]
      for (const other of ['dark', 'light', 'auto']) {
        await panel.press({ key: `settings-appearance-${other}` })
        seen.push(await swatches())
      }
      expect(seen).toEqual(seen.map(() => THEMES.map(theme => `${theme} ${face}`)))
      await panel.unmount()
    })
})

describe('what is drawn straight on the app’s own face', () => {
  /** The colours of the words that start so. */
  const colours = async (ui: Drawing, start: string) => [...new Set(words(await ui.drawn()).filter(({ text }) => text.startsWith(start)).map(({ color }) => color))]

  for (const [app, faces] of [['light', 'dark'], ['dark', 'light'], ['light', 'auto'], ['dark', 'auto']] as const) {
    const isLight = app === 'light'
    const face = FACES[Number(isLight)]!
    const where = `a ${app} app, the mod’s own faces set to ${faces}`
    const LOOK = { options: { layout: 'minimal', autoPicks: 'effort', appearance: faces } } as never
    /** The chat under that app, whose theme the mod has had the time to read, and the footer. */
    async function opened($: Engine, on: On, isUltra = false) {
      const w = chat(on, { ultra: isUltra, stored: { setupDone: true } })
      themed(on, app)
      await start($)
      const band = await $.ui.mount(BAND)
      await w.clock.advance(100)
      const footer = await footerOf($)
      return { w, footer, close: (line: Drawing) => Promise.all([band, footer, line].map(ui => ui.unmount())) }
    }

    test(`${where}: a change of the effort, and save mode, in the accent and the amber of the app’s`, { options: { ...(LOOK as { options: object }).options, theme: 'rose' } } as never, async ($, on) => {
      const { w, footer, close } = await opened($, on)
      await ask($, w, 'rename this one variable for me', EASY)
      await ask($, w, 'find why the parser hangs', HARD)
      const line = await replyLine($)
      const seen = { moved: await colours(footer, 'Low → High'), line: await colours(line, '· High') }
      await w.clock.advance(3000)
      await say($, 'save')
      const accent = accentOf('rose', isLight)
      expect({ ...seen, saving: await colours(footer, 'Opus High') }).toEqual({ moved: [accent], line: [accent], saving: [face.warn] })
      await close(line)
    })

    test(`${where}: the cache as it runs out, in the amber and the red of the app’s`, { ...(LOOK as object), timeoutMs: 20_000 } as never, async ($, on) => {
      const { w, footer, close } = await opened($, on)
      const line = await replyLine($)
      await resumed($, 45)
      const seen = async (left: string) => [await colours(footer, `キャッシュ ${left}`), await colours(line, `· キャッシュ ${left}`)]
      const late = await seen('14分')
      await w.clock.advance(10.5 * 60_000)
      expect([late, await seen('4分')]).toEqual([[[face.warn], [face.warn]], [[face.fault], [face.fault]]])
      await close(line)
    })

    test(`${where}: ultracode in the colours of the app’s`, LOOK, async ($, on) => {
      const { w, footer, close } = await opened($, on, true)
      await ask($, w, 'rename this one variable for me', EASY)
      const line = await replyLine($)
      const seen = await Promise.all([footer, line].map(async ui => {
        const all = words(await ui.drawn())
        return [isLight, !isLight].map(light => inRainbow(all, 'Low', light))
      }))
      expect(seen).toEqual([[1, 0], [1, 0]])
      await close(line)
    })
  }

  test('Auto paused: the footer of the minimal look says so after the level', { options: { layout: 'minimal' } } as never, async ($, on) => {
    const w = chat(on, { app: 'claude-fable-5-1', stored: { setupDone: true } })
    await start($)
    await w.clock.settle()
    await step($, w)
    const footer = await footerOf($)
    expect((await textsIn(footer)).join(' ')).toMatch(/(^| )Fable( 5\.1)? Medium · 自動は一時停止中( |$)/)
    await footer.unmount()
  })
})

describe('save mode where Auto picks nothing', () => {
  for (const [what, app] of [['on Haiku', 'claude-haiku-5-5'], ['on a model Auto pauses on', 'claude-opus-4-8']] as const) {
    test(`${what} it holds nothing down: neither the band nor its narrow one says so`, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await ask($, w, 'add the export button to the page', { effort: 'medium', tier: 'opus' })
      await say($, 'save')
      const seen = async () => {
        const [wide, narrow] = [await $.ui.mount(BAND), await narrowBand($)]
        const said = [(await textsIn(wide, 'dash-name')).some(text => text.startsWith('節約モード中です')), (await textsIn(narrow, 'dash-name')).includes('節約')]
        for (const band of [wide, narrow]) await band.unmount()
        return said
      }
      const held = await seen()
      await pickInApp($, w, app)
      await step($, w)
      expect([held, await seen()]).toEqual([[true, true], [false, false]])
    })

    test(`${what} the footer of the minimal look is not in the amber of an effort held down`, { options: { layout: 'minimal' } } as never, async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await ask($, w, 'add the export button to the page', { effort: 'medium', tier: 'opus' })
      await say($, 'save')
      const footer = await footerOf($)
      const colour = async () => words(await footer.drawn()).filter(({ text }) => /^(Opus|Haiku)/.test(text)).map(({ color }) => color)
      const held = await colour()
      await pickInApp($, w, app)
      await step($, w)
      expect([held, await colour()]).toEqual([[FACES[0]!.warn], [undefined]])
      await footer.unmount()
    })
  }
})

describe('a band too narrow for a line of small words', () => {
  const PAUSED = ['停止中', '自動は一時停止中']
  const SAVING = ['節約', '節約モード']
  /** What the band says after the effort, at widths from a narrow one to a wide one. */
  async function saidAfter($: Engine, level: string) {
    const seen: (string | undefined)[] = []
    for (let columns = 44; columns <= 100; columns += 4) {
      const band = await narrowBand($, columns)
      const [, effort, next] = await textsIn(band, 'dash-name')
      expect(effort).toBe(level)
      seen.push(next)
      await band.unmount()
    }
    return seen
  }

  for (const [what, [short, long], app, sets] of [
    ['Auto paused', PAUSED, 'claude-fable-5-1', async () => undefined],
    ['save mode', SAVING, OPUS, ($: Engine) => say($, 'save')],
  ] as const)
    test(`${what} is said at every width: after the effort, and in short where that has the second line`, async ($, on) => {
      const w = chat(on, { app, stored: { setupDone: true } })
      await start($)
      await w.clock.settle()
      await ask($, w, 'add the export button to the page', { effort: 'medium', tier: 'opus' })
      await sets($)
      const seen = await saidAfter($, 'Medium')
      expect([[...new Set(seen)].sort(), seen.at(-1)]).toEqual([[short, long].sort(), long])
    })

  for (const [what, app, sets] of [
    ['Auto at work', OPUS, async () => undefined],
    ['Auto off on a model it would pause on', 'claude-fable-5-1', ($: Engine) => say($, 'auto off')],
    ['save mode with Auto off', OPUS, async ($: Engine) => { await say($, 'save'); await say($, 'auto off') }],
  ] as const)
    test(`neither is said where it is not so: ${what}`, async ($, on) => {
      const w = chat(on, { app, stored: { setupDone: true } })
      await start($)
      await w.clock.settle()
      await ask($, w, 'add the export button to the page', { effort: 'medium', tier: 'opus' })
      await sets($)
      const seen = await saidAfter($, 'Medium')
      expect(seen.filter(said => [...PAUSED, ...SAVING].includes(said ?? ''))).toEqual([])
    })
})

for (const surface of ['vscode', 'mobile'] as const) {
  test(`a button with a key of its own has it where only its name is drawn: the handoff that is advised (${surface})`, async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await start($)
    w.tokens = 450_000
    const band = await at($, surface)
    const key = async () => (await band.find({ key: 'dash-handoff' }))?.props.hotkey
    // Where nothing advises it, the button takes no key.
    expect(await key()).toBeUndefined()
    w.advice = '前の作業は終わっています'
    for (let i = 0; i < 4; i++) {
      await ask($, w, `add the export button to page ${i}`, { effort: 'medium', tier: 'opus' })
      await turn($, `t${i}`)
      await w.clock.settle()
    }
    expect(await key()).toBe('h')
    await band.unmount()
  })

  test(`and so has the one that calls an automatic handoff off (${surface})`, { options: { autoHandoff: '40' }, timeoutMs: 30_000 } as never, async ($, on) => {
    on('classic.Stop', () => ({}) as never)
    on('prompt.read', () => ({ value: { text: '', cursor: 0 } }) as never)
    const w = chat(on, { stored: { setupDone: true } })
    w.tokens = 450_000
    await start($, surface)
    await $.classic.Stop({ hook_event_name: 'Stop', stop_hook_active: false, background_tasks: [], session_crons: [] } as never)
    const band = await at($, surface)
    let button
    // The notice stands for ten seconds, once the chat has been quiet for three minutes.
    for (let gone = 0; !button && gone < 5 * 60_000; gone += 5000) {
      await w.clock.advance(5000)
      button = await band.find({ key: 'auto-handoff-cancel' })
    }
    expect([button?.props.label, button?.props.hotkey]).toEqual(['今はしない', 'n'])
    await band.unmount()
  })
}

test('with no cache to show, before the first reply, a narrow band gives up the scale of the chat’s length as well, a wide one does not', async ($, on) => {
  const w = chat(on, { stored: { setupDone: true } })
  await start($)
  await w.clock.settle()
  const seen: unknown[] = []
  for (const columns of [60, 100]) {
    const band = await narrowBand($, columns)
    expect(await band.find({ key: 'dash-cache-time' })).toBeUndefined()
    const length = await band.find({ key: 'dash-context' })
    seen.push([textsOf(length).join('').includes('5%'), pictures(length).length > 0])
    await band.unmount()
  }
  expect(seen).toEqual([[true, false], [true, true]])
})

for (const hide of ['', 'handoff'])
  test(`a long chat, its notice closed: what is read beside its length ${hide ? 'names no way out of it with their buttons hidden' : 'names the ways out of it, which are not hidden'}`, { options: { layout: 'default', hide } } as never, async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    w.tokens = 900_000
    await start($)
    await w.clock.settle()
    const band = await $.ui.mount(BAND)
    await band.press({ key: 'swamp-close' })
    const said = textsOf(await band.find({ key: 'dash-context' })).join('')
    expect([said.includes('90%（900k / 1.0M トークン）まで埋まっています。'), said.includes('圧縮か引き継ぎがおすすめです。'), (await band.find({ key: 'dash-compact' })) !== undefined]).toEqual([true, !hide, !hide])
    await band.unmount()
  })

test('with a cache to show, a narrow band gives up both scales, and keeps what is read beside them', async ($, on) => {
  chat(on, { stored: { setupDone: true } })
  await start($)
  await resumed($, 15)
  const seen: unknown[] = []
  for (const columns of [60, 100]) {
    const band = await narrowBand($, columns)
    const [length, left] = [await band.find({ key: 'dash-context' }), await band.find({ key: 'dash-cache-time' })]
    // The time left is read off a clock, a picture of its own.
    seen.push([textsOf(length).join('').includes('5%'), pictures(length).length, pictures(left).length])
    await band.unmount()
  }
  expect(seen).toEqual([[true, 0, 1], [true, 1, 2]])
})

test('the scale of the time left turns amber and red with the clock beside it', async ($, on) => {
  chat(on, { stored: { setupDone: true } })
  await start($)
  await resumed($, 15)
  const band = await $.ui.mount(BAND)
  const turns = pictures(await band.find({ key: 'dash-cache-time' })).map(({ source }) => [...source.matchAll(/class="[ab]" style="animation-delay:(-?[\d.]+)s/g)].map(m => Number(m[1])))
  // Of an hour 45 minutes are left: amber at 21, red at 6.
  expect(turns).toEqual([[24 * 60, 39 * 60], [24 * 60, 39 * 60]])
  await band.unmount()
})

test('the colour of the time left is of the face it is drawn on: the one given, or the one drawn now', () => {
  const mine = { ...FACES[1]!, warn: '#111111', fault: '#222222' }
  const given = (minutesLeft: number) => (cacheColor as (minutesLeft: number, ink?: object) => string | undefined)(minutesLeft, mine)
  expect([40, 15, 4, 0].map(given)).toEqual([undefined, '#111111', '#222222', '#111111'])
  expect([40, 15, 4, 0].map(minutesLeft => cacheColor(minutesLeft))).toEqual([undefined, ink().warn, ink().fault, ink().warn])
})

describe('the time left of the chat’s cache, once the app is on another model', () => {
  const FABLE = 'claude-fable-5-2'
  /** What the band shows of it, in minutes: '0' where it ran out, 'null' where there is none to show. */
  const left = async ($: Engine) => /、表示 (\w+)、/.exec(await say($, 'debug'))![1]
  /** One answered two minutes ago. */
  const answered = async ($: Engine, w: World, says: Says = HARD) => {
    await start($)
    await wholeTurn($, w, 'find why the parser hangs', says)
    await w.clock.advance(2 * 60_000)
  }

  test('another picked there: none is shown, till that one has answered or the one before is picked again', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await answered($, w)
    const band = await $.ui.mount(BAND)
    const isShown = async () => Boolean(await band.find({ key: 'dash-cache-time' }))
    expect([await left($), await isShown()]).toEqual(['58', true])
    await pickInApp($, w, SONNET)
    expect([await left($), await isShown()]).toEqual(['null', false])
    await pickInApp($, w, OPUS)
    expect([await left($), await isShown()]).toEqual(['58', true])
    await pickInApp($, w, SONNET)
    await wholeTurn($, w, 'rename this one variable for me', EASY)
    expect([await left($), await isShown()]).toEqual(['60', true])
    await band.unmount()
  })

  for (const source of ['command', 'sdk', 'auto', 'resume'])
    test(`so it is however it came to be on another (${source})`, async ($, on) => {
      const w = chat(on)
      await answered($, w)
      await pickInApp($, w, SONNET, source)
      expect(await left($)).toBe('null')
    })

  test('the same model by another id is no other', async ($, on) => {
    const w = chat(on)
    await answered($, w)
    for (const id of [`${OPUS}[1m]`, `${OPUS}-20260929`]) {
      await pickInApp($, w, id)
      expect(await left($)).toBe('58')
    }
  })

  test('a cache that ran out stays so on any model', async ($, on) => {
    const w = chat(on)
    await start($)
    await resumed($, 61)
    expect(await left($)).toBe('0')
    await pickInApp($, w, SONNET)
    expect(await left($)).toBe('0')
  })

  test('picked while a turn runs: what that one still asks on the model before brings nothing back', async ($, on) => {
    const w = chat(on)
    await start($)
    await $.turn.start({ text: 'find why the parser hangs', turnId: 't1' } as never)
    await step($, w)
    await pickInApp($, w, SONNET)
    await step($, w, { index: 1, model: OPUS })
    await turn($, 't1')
    await w.clock.settle()
    expect(await left($)).toBe('null')
    await wholeTurn($, w, 'rename this one variable for me', EASY)
    expect(await left($)).toBe('60')
    // Back on that one with no word of a switch: a turn begun since tells where the app is.
    w.app = OPUS
    await wholeTurn($, w, 'rename that one variable too', EASY)
    expect(await left($)).toBe('60')
  })

  test('picked twice while a turn runs: nor does it take the app back to the model before', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await start($)
    await $.turn.start({ text: 'find why the parser hangs', turnId: 't1' } as never)
    await step($, w)
    await pickInApp($, w, SONNET)
    await pickInApp($, w, FABLE)
    await step($, w, { index: 1, model: OPUS })
    expect(await left($)).toBe('null')
    const band = await $.ui.mount(BAND)
    expect((await textsIn(band, 'dash-name'))[0]).toBe('Fable')
    await band.unmount()
    // Begun since, one tells where the app is, also with no word of a switch.
    w.app = OPUS
    await $.turn.start({ text: 'rename this one variable for me', turnId: 't2' } as never)
    await step($, w, { turnId: 't2' })
    expect(await left($)).toBe('60')
  })

  test('picked while a turn runs, with Auto off: nor is the effort that turn goes on at said of it', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true, isAuto: false } })
    await start($)
    await $.turn.start({ text: 'find why the parser hangs', turnId: 't1' } as never)
    await step($, w, { effort: 'high' })
    await pickInApp($, w, SONNET)
    await step($, w, { index: 1, model: OPUS, effort: 'high' })
    const said = async () => {
      const band = await $.ui.mount(BAND)
      const [model, effort] = await textsIn(band, 'dash-name')
      await band.unmount()
      return [model, effort]
    }
    expect(await said()).toEqual(['Sonnet', 'アプリの設定のまま'])
    await turn($, 't1')
    await $.turn.start({ text: 'rename this one variable for me', turnId: 't2' } as never)
    await step($, w, { turnId: 't2', effort: 'medium' })
    expect(await said()).toEqual(['Sonnet', 'Medium'])
  })

  test('an answer Mythos gives, called in for one message, makes the cache the chat goes on with no younger', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    await answered($, w)
    expect(await left($)).toBe('58')
    // Nor does what the app reads of it, which counts from the last request, whatever model that went to: as that one is still
    // at it, and once it has answered.
    w.whenAnswering = async () => {
      w.cachedTill = w.clock.now() + 60 * 60_000
      await w.clock.advance(16_000)
    }
    await wholeTurn($, w, 'ask Mythos why the parser hangs', { ...HARD, use: 'mythos' })
    w.whenAnswering = undefined
    expect([w.sent.at(-1), await left($)]).toEqual(['mythos high', '58'])
    await w.clock.advance(60_000)
    expect(await left($)).toBe('57')
    w.cachedTill = w.clock.now() + 60 * 60_000
    await wholeTurn($, w, 'rename this one variable for me', EASY)
    expect([w.sent.at(-1), await left($)]).toEqual(['opus low', '60'])
  })

  test('nor has the chat a time left where Mythos answered its first message', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    await start($)
    await wholeTurn($, w, 'ask Mythos why the parser hangs', { ...HARD, use: 'mythos' })
    expect([w.sent.at(-1), await left($)]).toEqual(['mythos high', 'null'])
  })

  test('where Auto picks the model it goes by the cache, and the time is shown; not once the app’s own is to answer', MODEL, async ($, on) => {
    const w = chat(on)
    await answered($, w, EASY)
    // Sonnet has the chat, the app is on Opus.
    expect([w.sent.at(-1), await left($)]).toEqual(['sonnet low', '58'])
    await say($, 'auto off')
    expect(await left($)).toBe('null')
    await say($, 'auto on')
    expect(await left($)).toBe('58')
    // Held to the model that is picked there: Sonnet's cache goes on, Opus has none.
    await pickInApp($, w, SONNET)
    expect(await left($)).toBe('58')
    await pickInApp($, w, OPUS)
    expect(await left($)).toBe('null')
    await say($, 'auto model')
    expect(await left($)).toBe('58')
    // One that Auto does not pick for, and the effort alone.
    await pickInApp($, w, FABLE)
    expect(await left($)).toBe('null')
    await pickInApp($, w, OPUS, 'auto')
    expect(await left($)).toBe('58')
    await say($, 'auto effort')
    expect(await left($)).toBe('null')
  })

  test('nor is a cache of another model’s shown where Auto picks between the two alone', MODEL, async ($, on) => {
    const w = chat(on, { app: FABLE })
    await answered($, w)
    expect([w.sent.at(-1), await left($)]).toEqual(['claude-fable-5-2 high', '58'])
    // Claude Code has another stand in for it.
    await pickInApp($, w, OPUS, 'auto')
    expect(await left($)).toBe('null')
  })

  test('a chat opened again: its cache is of the model it was left on', async ($, on) => {
    const w = chat(on)
    await start($)
    await resumed($, 10)
    // Its own model as it is set up again, before the first request there.
    for (const source of ['resume', 'auto', 'sdk']) {
      await pickInApp($, w, w.app === OPUS ? SONNET : OPUS, source)
      expect(await left($)).toBe('50')
    }
    await pickInApp($, w, OPUS)
    expect(await left($)).toBe('null')
    await pickInApp($, w, SONNET)
    expect(await left($)).toBe('50')
  })

  test('and of the one Auto had left it on, where it picks the model', MODEL, async ($, on) => {
    const w = chat(on, { route: { lane: 'sonnet', why: 'easy' } })
    await start($)
    await resumed($, 10)
    await pickInApp($, w, SONNET, 'command')
    expect(await left($)).toBe('50')
    await pickInApp($, w, OPUS, 'command')
    expect(await left($)).toBe('null')
  })

  test('a subagent that goes on on Mythos after that message does not keep what the app reads from being taken', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on)
    w.agents.push({ id: 'f1', type: 'fork' })
    await start($)
    await ask($, w, 'ask Mythos why the parser hangs', { ...HARD, use: 'mythos' })
    await step($, w, { agentId: 'f1' })
    await answered($, w)
    await step($, w, { agentId: 'f1', index: 1 })
    expect([w.sent.at(-1), await left($)]).toEqual(['f1 mythos high', '58'])
    w.cachedTill = w.clock.now() + 60 * 60_000
    await w.clock.advance(16_000)
    expect(await left($)).toBe('60')
  })

  test('left on Mythos, which was called in for a message, nothing tells whose the cache is: the time is shown', withOptions({ mythos: 'on' }), async ($, on) => {
    const w = chat(on, { route: { lane: 'mythos', why: 'named' } })
    await start($)
    await resumed($, 10)
    for (const model of [SONNET, OPUS]) {
      await pickInApp($, w, model, 'command')
      expect(await left($)).toBe('50')
    }
  })

  test('where that cannot be kept, a model picked in the app holds the chat all the same', MODEL, async ($, on) => {
    const w = chat(on)
    let isFull = false
    on('state.set', { plugin: 'effortless', key: 'cacheMemo' } as never, ((_$: unknown, e: unknown, next: (e: unknown) => unknown) => (isFull ? { deny: 'state unwritable' } : next(e))) as never)
    await answered($, w, EASY)
    isFull = true
    await pickInApp($, w, SONNET)
    await pickInApp($, w, OPUS)
    isFull = false
    expect(await ask($, w, 'rename this one variable for me', EASY)).toBe('opus low')
  })

  test('it is kept with the chat which model has it, and which the app is on', async ($, on) => {
    const w = chat(on)
    let memo: unknown
    on('state.set', { plugin: 'effortless', key: 'cacheMemo' } as never, ((_$: unknown, e: { value?: unknown }, next: (e: unknown) => unknown) => {
      memo = e.value
      return next(e)
    }) as never)
    await start($)
    // Nothing to keep where nothing was answered.
    await pickInApp($, w, SONNET)
    await pickInApp($, w, OPUS)
    expect(memo).toBeUndefined()
    await wholeTurn($, w, 'find why the parser hangs', HARD)
    expect(memo).toMatchObject({ lane: 'opus', model: OPUS, app: OPUS })
    await pickInApp($, w, FABLE)
    expect(memo).toMatchObject({ lane: 'opus', model: OPUS, app: FABLE })
  })

  test('once the chat is compacted none is left, after a reload too, whatever the app tells of its last request; till the next answer', async ($, on) => {
    const w = chat(on)
    const kept: unknown[] = []
    w.whenWritten = (key, value) => { if (key === 'cacheMemo') kept.push(value) }
    const compact = () => $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'The chat.', toolUses: [] }] } as never)
    await answered($, w)
    w.isBusy = true
    await compact()
    expect(await left($)).toBe('58')
    w.isBusy = false
    await compact()
    expect([await left($), kept.at(-1)]).toEqual(['null', expect.objectContaining({ expires: 0 })])
    w.cachedTill = w.clock.now() + 60 * 60_000
    await w.clock.advance(16_000)
    expect(await left($)).toBe('null')
    w.cachedTill = undefined
    await wholeTurn($, w, 'find why the other parser hangs', HARD)
    expect(await left($)).toBe('60')
  })

  test('nor is any where /compact, pressed on the band, was run by another mod: the context counted afresh tells of it', async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await answered($, w)
    w.whenMeasured = async () => { if (w.ran.includes('compact')) w.tokens = undefined }
    const band = await $.ui.mount(BAND)
    await band.press({ key: 'dash-compact' })
    await band.press({ key: 'compact-go' })
    await band.unmount()
    expect([w.ran, w.toasts, await left($)]).toEqual([['compact'], [], 'null'])
  })

  for (const [what, ids, shown] of [
    ['the app on another', { model: OPUS, app: SONNET }, 'null'],
    ['the app on it', { model: OPUS, app: `${OPUS}[1m]` }, '30'],
    ['kept by a version before, which named neither', {}, '30'],
  ] as const)
    test(`so it is known after a reload (${what})`, async ($, on) => {
      const w = chat(on, { picks: 'effort', kept: { cacheMemo: { expires: 1_000_000 + 30 * 60_000, ttl: '1h', last: 1_000_000 - 30 * 60_000, lane: 'opus', ...ids } } })
      await start($)
      // The band is drawn at once, and the time is looked at every quarter of a minute.
      const band = await $.ui.mount(BAND)
      await w.clock.advance(16_000)
      expect(await left($)).toBe(shown)
      await band.unmount()
    })

  for (const [when, swap] of [
    ['before', cleared],
    ['while', cleared],
    ['before', ($: Engine, w: World) => reopened($, w, 'start')],
    ['while', ($: Engine, w: World) => reopened($, w, 'start')],
  ] as const)
    test(`not so one that ${swap === cleared ? 'a /clear' : '/resume'} ends ${when} it is read back: the next has none of its own till an answer`, async ($, on) => {
      const w = chat(on)
      await start($)
      if (when === 'before') await swap($, w)
      w.whenRead = async key => {
        if (key !== 'cacheMemo') return undefined
        w.whenRead = undefined
        if (when === 'while') await swap($, w)
        return { value: { value: { expires: 1_000_000 + 30 * 60_000, ttl: '1h', last: 1_000_000 - 30 * 60_000, lane: 'opus', model: OPUS, app: OPUS }, version: 1 } } as never
      }
      const band = await $.ui.mount(BAND)
      await w.clock.advance(16_000)
      expect(await left($)).toBe('null')
      await band.unmount()
    })
})

describe('what the band says a workflow’s subagents run at under ultracode', () => {
  const says = (at: string) => `Ultracode がオンです。ワークフローのサブエージェントは、指定がなければ、アプリで選んだモデル${at}`
  const [PICKED, APPS] = [says('で動きます。エフォートは自動で選びます。'), says('とエフォートで動きます。')]
  for (const [what, helpers, app, isOff, said] of [
    ['Helpers on', 'on', OPUS, false, PICKED],
    ['Helpers off', 'off', OPUS, false, APPS],
    ['Helpers on, Auto off', 'on', OPUS, true, APPS],
    ['Helpers on, Auto paused', 'on', 'claude-fable-5-1', false, APPS],
    ['Helpers on, the app on Haiku', 'on', 'claude-haiku-5-5', false, APPS],
  ] as const)
    test(what, { options: { layout: 'default', helpers } } as never, async ($, on) => {
      const w = chat(on, { app, ultra: true, stored: { setupDone: true } })
      await start($)
      await w.clock.settle()
      if (isOff) await say($, 'auto off')
      await step($, w)
      const band = await at($, 'desktop')
      expect((await textsIn(band, 'dash-name')).filter(text => text.startsWith('Ultracode'))).toEqual([said])
      await band.unmount()
    })
})

describe('ultracode', () => {
  /** Another mod, whose /reads has the settings read: a test's $ cannot, and every mod is told of a read as of the app's own. */
  const reader = {
    name: 'reader',
    register(on: On) {
      on('command.run', { command: 'reads' }, async ($, e, next) => {
        await (e.args ? $.settings.read({ source: 'user' }) : $.settings.read())
        return next(e)
      })
    },
  }
  const withReader = (options: Record<string, string> = {}) => ({ options: { autoPicks: 'model', ...options }, plugins: [reader] }) as never
  const readOver = ($: Engine, args = '') => $.command.run({ command: 'reads', args } as never)
  /** The app's switch: a setting, read over as it is pressed. */
  const switched = ($: Engine, w: World, is: boolean) => {
    w.settings = { ultracode: is }
    return readOver($)
  }
  /** What Claude is told with the next message once it was switched, however that was. */
  const told = ($: Engine, is: boolean, over = {}) => $.prompt.attachment({ type: `ultra_effort_${is ? 'enter' : 'exit'}`, text: 'Ultracode.', origin: { kind: 'engine' }, ...over } as never)
  const typedCommand = ($: Engine, w: World, args: string, answer: string) => {
    w.answers = answer
    return $.command.run({ command: 'effort', args } as never)
  }
  const isLit = async (ui: { drawn: () => Promise<unknown> }) => (await drawn(ui)).includes('url(#all)')

  test('Auto picks as it would without it; the effort in use is in every colour, dot and word', withReader({ hide: '' }), async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    expect(await ask($, w, 'rename this one variable for me', { effort: 'medium', tier: 'sonnet' })).toBe('sonnet medium')
    const places = { band: await at($, 'desktop'), terminal: await at($, 'terminal'), line: await replyLine($) }
    /** How often each place has the word with a colour to each letter. */
    const seen = async () => Object.fromEntries(await Promise.all(Object.entries(places).map(async ([name, ui]) => {
      const all = words(await ui.drawn())
      return [name, inRainbow(all, 'Medium') + inRainbow(all, 'medium')]
    })))
    expect(await seen()).toEqual({ band: 0, terminal: 0, line: 0 })
    expect(await isLit(places.band)).toBe(false)
    await switched($, w, true)
    // The terminal has it twice: what the chat runs at, and the button of that effort. The reply before ran without it.
    expect(await seen()).toEqual({ band: 1, terminal: 2, line: 0 })
    expect(await isLit(places.band)).toBe(true)
    expect(await ask($, w, 'rename that one variable too', EASY)).toBe('sonnet low')
    const next = await replyLine($)
    expect(inRainbow(words(await next.drawn()), 'Low')).toBe(1)
    await next.unmount()
    expect(await ask($, w, 'find why the parser hangs', HARD)).toBe('opus high')
    expect(w.toasts).toEqual([])
    await switched($, w, false)
    expect(await isLit(places.band)).toBe(false)
    for (const ui of Object.values(places)) await ui.unmount()
  })

  test('the footer of the minimal look: the effort in force in every colour, a piece of its own; the one it came from is plain', withReader({ layout: 'minimal' }), async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await ask($, w, 'rename this one variable for me', EASY)
    const footer = await footerOf($)
    const plain = words(await footer.drawn())
    expect(plain.map(({ text }) => text)).toContain('Sonnet Low')
    await switched($, w, true)
    // Each but the last ends in the space ahead of the next.
    const said = (all: Words) => all.slice(all.findIndex(({ text }) => text.startsWith('Sonnet'))).map(word => ({ ...word, text: word.text.trimEnd() }))
    expect(said(words(await footer.drawn())).slice(0, 4)).toEqual([{ text: 'Sonnet', color: undefined }, ...rainbow('Low')])
    await ask($, w, 'find why the parser hangs', HARD)
    const moved = said(words(await footer.drawn()))
    expect(moved.map(({ text }) => text).slice(0, 6)).toEqual(['Sonnet Low →', 'Opus', ...'High'])
    expect([moved[0]!.color, moved[1]!.color, ...moved.slice(2, 6)]).toEqual([FACES[0]!.on, FACES[0]!.on, ...rainbow('High')])
    await switched($, w, false)
    expect(words(await footer.drawn()).map(({ text }) => text)).toContain('Sonnet Low → Opus High')
    await footer.unmount()
  })

  test('typed as /effort ultracode, it is heard in the answer, and the setting that stays as it was takes nothing back', withReader(), async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    const band = await $.ui.mount(BAND)
    await ask($, w, 'rename this one variable for me', EASY)
    await switched($, w, true)
    await typedCommand($, w, 'ultracode off', 'Ultracode off. Effort stays medium.')
    expect(await isLit(band)).toBe(false)
    await readOver($)
    expect(await isLit(band)).toBe(false)
    await typedCommand($, w, 'ultracode', 'Ultracode on (this session only): …. Effort stays medium.')
    expect(await isLit(band)).toBe(true)
    // Another answer of the command is about the effort alone.
    await typedCommand($, w, 'high', 'Set effort level to high (this session only)')
    expect(await isLit(band)).toBe(true)
    await switched($, w, false)
    expect(await isLit(band)).toBe(false)
    await band.unmount()
  })

  test('switched any other way, it is known from what Claude is told with the next message; what a subagent is told is its own', MODEL, async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    const band = await $.ui.mount(BAND)
    await ask($, w, 'rename this one variable for me', EASY)
    await told($, true, { agentId: 'g1' })
    expect(await isLit(band)).toBe(false)
    expect(await say($, 'debug')).toContain('Ultracode: 不明')
    await told($, true)
    expect(await isLit(band)).toBe(true)
    await told($, false, { agentId: 'g1' })
    expect(await isLit(band)).toBe(true)
    await told($, false)
    expect(await isLit(band)).toBe(false)
    await band.unmount()
  })

  test('what one source of the settings holds is not what the app runs under', withReader(), async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    const band = await $.ui.mount(BAND)
    await ask($, w, 'rename this one variable for me', EASY)
    w.settings = { ultracode: true }
    await readOver($, 'user')
    expect(await isLit(band)).toBe(false)
    await readOver($)
    expect(await isLit(band)).toBe(true)
    await band.unmount()
  })

  for (const is of [true, false])
    test(`a /clear leaves it ${is ? 'on' : 'off'}, whatever the settings say when they are read next`, withReader(), async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await start($)
      await ask($, w, 'rename this one variable for me', EASY)
      await told($, is)
      await cleared($, w)
      await ask($, w, 'rename that one variable too', EASY)
      const band = await $.ui.mount(BAND)
      const seen = [await isLit(band)]
      await switched($, w, !is)
      seen.push(await isLit(band))
      expect(seen).toEqual([is, is])
      await band.unmount()
    })

  for (const [kept, says] of [[undefined, true], [undefined, false], [false, true], [true, false]] as const)
    test(
      kept === undefined
        ? `at the start of a chat the settings, as they are first read, tell that it is ${says ? 'on' : 'off'}`
        : `after a reload the chat keeps it ${kept ? 'on' : 'off'}, as it was last told of it, though the settings first read say ${says ? 'on' : 'off'}`,
      withReader(),
      async ($, on) => {
        const w = chat(on, { stored: { setupDone: true }, ultra: kept })
        await ask($, w, 'rename this one variable for me', EASY)
        await switched($, w, says)
        const band = await $.ui.mount(BAND)
        const is = kept ?? says
        expect(await isLit(band)).toBe(is)
        expect(await say($, 'debug')).toContain(`Ultracode: ${is}`)
        await band.unmount()
      },
    )

  for (const first of ['start', 'end'] as const)
    test(`another chat opened in the same window, where the setting stayed on, is lit as its settings are read (the ${first === 'start' ? 'start of the one' : 'end of the other'} told first)`, withReader(), async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      await start($)
      await switched($, w, true)
      await reopened($, w, first)
      await ask($, w, 'rename this one variable for me', EASY)
      const band = await $.ui.mount(BAND)
      await readOver($)
      const seen = [await isLit(band)]
      // Off by the command, which leaves the setting as it is: that takes nothing back here either.
      await typedCommand($, w, 'ultracode off', 'Ultracode off. Effort stays medium.')
      await readOver($)
      seen.push(await isLit(band))
      expect(seen).toEqual([true, false])
      await band.unmount()
    })

  for (const isKnown of [false, true])
    test(`where a change of it could not be kept, the settings read next tell it again (${isKnown ? 'known to be off till then' : 'nothing known till then'})`, withReader(), async ($, on) => {
      const w = chat(on, { stored: { setupDone: true } })
      let isFull = false
      on('state.set', { plugin: 'effortless', key: 'isUltra' } as never, ((_$: unknown, e: unknown, next: (e: unknown) => unknown) => (isFull ? { deny: 'state unwritable' } : next(e))) as never)
      const band = await $.ui.mount(BAND)
      await ask($, w, 'rename this one variable for me', EASY)
      if (isKnown) await switched($, w, false)
      isFull = true
      await switched($, w, true)
      const seen = [await isLit(band)]
      isFull = false
      await readOver($)
      seen.push(await isLit(band))
      expect(seen).toEqual([false, true])
      await band.unmount()
    })

  test('the terminal’s button of the effort in use: in every colour, on no filled ground, while it is on', withReader(), async ($, on) => {
    const w = chat(on, { stored: { setupDone: true } })
    await ask($, w, 'add the export button to the page', { effort: 'medium', tier: 'opus' })
    const terminal = await at($, 'terminal')
    const seen: unknown[] = []
    for (const is of [false, true, false]) {
      await switched($, w, is)
      const [button, other] = [await terminal.find({ key: 'e-medium' }), await terminal.find({ key: 'e-high' })]
      seen.push([button?.props.variant, inRainbow(words(button), 'medium'), other?.props.variant])
    }
    expect(seen).toEqual([['primary', 0, undefined], ['secondary', 1, undefined], ['primary', 0, undefined]])
    await terminal.unmount()
  })
})
