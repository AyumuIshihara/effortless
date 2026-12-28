// Which model a prompt runs on while Auto picks the model too: plain rules, no state and no engine, so the tests and
// bench/routing run the very code the mod does. The judge says how hard the work is, as an effort, and that level runs on
// whichever model does it: asked as if the chat ran on Sonnet and as if on Opus, it names the same one.
// The figures behind each rule, and how they were measured, are in bench/routing/README.md.
import type { Effort, Lane, ModelKey, RouteWhy } from '../types'

export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
const atLeast = (effort: Effort, floor: Effort) => EFFORTS.indexOf(effort) >= EFFORTS.indexOf(floor)
const higher = (a: Effort, b: Effort) => (atLeast(a, b) ? a : b)
const above = (effort: Effort) => EFFORTS[EFFORTS.indexOf(effort) + 1] ?? effort

/** The models a prompt can be sent to. Haiku and Fable never are. */
export const LANES: readonly Lane[] = ['sonnet', 'opus', 'mythos']

/** Where the judge does not say which model the work is for, a level from here up goes to Opus: from High up Sonnet costs
 * as much as an Opus setting that beats it on every one of the seven benchmarks compared (at High that is Opus at Low, for
 * 1.08 times the price); below, any Opus costs twice as much. */
export const OPUS_FROM: Effort = 'high'
/** In a chat of more tokens than this, work for Opus alone does not move it off Sonnet: Opus would read all of it afresh,
 * and past here that costs more for each failure it saves than Opus does where the chat is read afresh in any case. */
export const LONG_CHAT = 200_000
/** Opus failed at this level or above: only then is Mythos worth its price, four times Opus's for no better a mean. */
export const MYTHOS_AFTER: Effort = 'xhigh'

/** Work that was done: the model and the level it ran at. */
export type Done = { lane: Lane; effort: Effort }

export type Ask = {
  /** The level the judge put the work at, the person's slider, Min and Max applied. */
  need: Effort
  /** The model the judge would give the work to, where it said. */
  tier?: 'sonnet' | 'opus'
  /** The model whose prompt cache holds the chat now. None at a break: a chat's first message, or the first after a clear,
   * a compaction or an hour idle. Whatever answers there reads the chat afresh, so moving costs nothing more. */
  warm: Lane | undefined
  /** How long the chat is, in tokens. */
  tokens: number
  /** The model the person asked for in this message. */
  use?: Lane
  /** The work the person says did not come out right. */
  failed?: Done
  /** Save mode is on. */
  saving: boolean
  /** The person lets Auto use Mythos. */
  mythos: boolean
}

/** The model and the level for a prompt. Up at once, down only at a break: a move mid-chat has the other model read the
 * whole chat. */
export function routeTo({ need, tier, warm, tokens, use, failed, saving, mythos }: Ask): Done & { why: RouteWhy } {
  // Work that failed goes on a step above the level it ran at, whatever the judge makes of it now.
  const effort = failed ? higher(need, above(failed.effort)) : need
  if (use && (use !== 'mythos' || mythos)) return { lane: use, effort, why: 'named' }
  if (saving) return warm === 'opus' ? { lane: 'opus', effort, why: 'stays' } : { lane: 'sonnet', effort, why: 'saving' }
  // At the level Opus had: a step above it would cost twice as much again.
  if (mythos && failed?.lane === 'opus' && atLeast(failed.effort, MYTHOS_AFTER)) return { lane: 'mythos', effort: higher(need, failed.effort), why: 'failed' }
  // The judge's own pick of the model stands below Extra high; from there up, and after a failure, the level decides.
  const isHard = tier === 'opus' || atLeast(effort, tier && !failed ? 'xhigh' : OPUS_FROM)
  const why = !isHard ? 'easy' : failed ? 'failed' : 'hard'
  // Mythos answers what it was asked for alone: the next message picks again.
  if (warm === undefined || warm === 'mythos') return { lane: isHard ? 'opus' : 'sonnet', effort, why }
  if (warm === 'opus') return { lane: 'opus', effort, why: isHard ? why : 'stays' }
  if (!isHard) return { lane: 'sonnet', effort, why }
  return failed || tokens <= LONG_CHAT || atLeast(effort, 'xhigh') ? { lane: 'opus', effort, why } : { lane: 'sonnet', effort, why: 'long' }
}

/** $ per million tokens at the public API prices: input, written to the 5-minute and to the 1-hour cache, read from the
 * cache, and output. A plan's own limits are not told in dollars; the ratios are what matter there. */
export const PRICE: Record<ModelKey, { input: number; write5m: number; write1h: number; read: number; out: number }> = {
  haiku: { input: 0.1, write5m: 0.125, write1h: 0.2, read: 0.01, out: 0.5 },
  sonnet: { input: 2, write5m: 2.5, write1h: 4, read: 0.1, out: 10 },
  opus: { input: 4, write5m: 5, write1h: 8, read: 0.2, out: 20 },
  fable: { input: 8, write5m: 10, write1h: 16, read: 0.2, out: 40 },
  mythos: { input: 8, write5m: 10, write1h: 16, read: 0.2, out: 40 },
}

type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null; ephemeral_5m_input_tokens?: number }
/** What a request cost at the public API prices, in dollars. */
export function dollars(lane: Lane, usage: Usage): number {
  const p = PRICE[lane]
  const write = usage.cache_creation_input_tokens ?? 0
  const short = Math.min(usage.ephemeral_5m_input_tokens ?? 0, write)
  return (usage.input_tokens * p.input + short * p.write5m + (write - short) * p.write1h + (usage.cache_read_input_tokens ?? 0) * p.read + usage.output_tokens * p.out) / 1e6
}
