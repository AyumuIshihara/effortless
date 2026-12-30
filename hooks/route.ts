// Which model a prompt runs on while Auto picks the model too: plain rules, no state and no engine, so the tests and
// bench/routing run the very code the mod does. The judge says how hard the work is, as an effort, and that level runs on
// whichever model does it: asked as if the chat ran on Sonnet and as if on Opus, it names the same one for 81 messages in 87.
// The figures behind each rule, and how they were measured, are in bench/routing/README.md.
import type { Effort, Lane, RouteWhy } from '../types'

export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
export const atLeast = (effort: Effort, floor: Effort) => EFFORTS.indexOf(effort) >= EFFORTS.indexOf(floor)
const higher = (a: Effort, b: Effort) => (atLeast(a, b) ? a : b)
const above = (effort: Effort) => EFFORTS[EFFORTS.indexOf(effort) + 1] ?? effort

/** The models a prompt can be sent to. Haiku and Fable never are. */
export const LANES: readonly Lane[] = ['sonnet', 'opus', 'mythos']
export const WHYS: readonly RouteWhy[] = ['hard', 'easy', 'named', 'failed', 'stays', 'long', 'unread', 'saving', 'goesOn', 'down', 'pinned']

/** Where the judge does not say which model the work is for, a level from here up goes to Opus; where it says Sonnet, from
 * Extra high up. For what comes out, not for the price: the level stays the judged one, and at one and the same level Opus
 * costs 2.6 times what Sonnet does at Low, 2.4 at Medium, 1.7 at High, 1.5 at Extra high and 2.2 at Max. At Extra high that
 * is the least more, and what Sonnet gets there Opus gets at Low, for 0.66 of the price: raising Sonnet on and on does not
 * pay. */
export const OPUS_FROM: Effort = 'high'
/** In a chat of more tokens than this, work for Opus alone does not move it off Sonnet: Opus would read all of it afresh,
 * and past here that costs more for each failure it saves than Opus does where the chat is read afresh in any case. */
export const LONG_CHAT = 200_000
/** Opus failed at this level, its last: only then is Mythos tried, and at this level itself. Below it the next level up on Opus
 * comes out higher in the benchmarks, and for less, than Mythos at the level that failed. */
export const MYTHOS_AFTER: Effort = 'max'

/** Work that was done: the model and the level it ran at. */
export type Done = { lane: Lane; effort: Effort }

export type Ask = {
  /** The level the judge put the work at, the person's slider, Min and Max applied. */
  need: Effort
  /** The model the judge would give the work to, where it said. */
  tier?: 'sonnet' | 'opus'
  /** The model whose prompt cache holds the chat now. None at a break: a chat's first message, or the first after a clear,
   * a compaction or an hour idle. Whatever answers there reads the chat afresh, so moving costs nothing more. Never Mythos:
   * it is called in for a message, and the chat stays where it was. */
  warm: 'sonnet' | 'opus' | undefined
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
  // Mythos takes it up at the level it had: a step above that would cost twice as much again.
  const onMythos = failed ? higher(need, failed.effort) : need
  if (use && (use !== 'mythos' || mythos)) return { lane: use, effort: use === 'mythos' ? onMythos : effort, why: 'named' }
  if (saving) return warm === 'opus' ? { lane: 'opus', effort, why: 'stays' } : { lane: 'sonnet', effort, why: 'saving' }
  // By itself only into a chat that is not long: it reads all of it afresh, at twice what Opus takes for that.
  if (mythos && failed?.lane === 'opus' && atLeast(failed.effort, MYTHOS_AFTER) && tokens <= LONG_CHAT) return { lane: 'mythos', effort: onMythos, why: 'failed' }
  // The judge's own pick of the model stands below Extra high; from there up, and after a failure, the level decides.
  const isHard = tier === 'opus' || atLeast(effort, tier && !failed ? 'xhigh' : OPUS_FROM)
  const why = !isHard ? 'easy' : failed ? 'failed' : 'hard'
  if (warm === undefined) return { lane: isHard ? 'opus' : 'sonnet', effort, why }
  if (warm === 'opus') return { lane: 'opus', effort, why: isHard ? why : 'stays' }
  if (!isHard) return { lane: 'sonnet', effort, why }
  return failed || tokens <= LONG_CHAT || atLeast(effort, 'xhigh') ? { lane: 'opus', effort, why } : { lane: 'sonnet', effort, why: tokens === Infinity ? 'unread' : 'long' }
}

/** $ per million tokens at the public API prices: input, written to the 5-minute and to the 1-hour cache, read from the
 * cache, and output. A plan's own limits are not told in dollars; the ratios are what matter there. */
export const PRICE: Record<Lane, { input: number; write5m: number; write1h: number; read: number; out: number }> = {
  sonnet: { input: 2, write5m: 2.5, write1h: 4, read: 0.1, out: 10 },
  opus: { input: 4, write5m: 5, write1h: 8, read: 0.2, out: 20 },
  mythos: { input: 8, write5m: 10, write1h: 16, read: 0.2, out: 40 },
}

/** The tokens an answer's usage says went to the 1-hour cache and to the 5-minute one. The API nests the two counts under
 * cache_creation, the usage a hook gets has them beside the rest (seen on 2.1.358). */
export function writesOf(usage: unknown): { '1h': number; '5m': number } {
  type Counts = { ephemeral_1h_input_tokens?: number; ephemeral_5m_input_tokens?: number }
  const u = usage as (Counts & { cache_creation?: Counts | null }) | null | undefined
  const wrote = (key: keyof Counts) => Math.max(u?.cache_creation?.[key] ?? 0, u?.[key] ?? 0)
  return { '1h': wrote('ephemeral_1h_input_tokens'), '5m': wrote('ephemeral_5m_input_tokens') }
}

type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }
/** What a request cost at the public API prices, in dollars. A write whose lifetime is not told is priced as five minutes',
 * as Claude Code's own /cost does. */
export function dollars(lane: Lane, usage: Usage): number {
  const p = PRICE[lane]
  const write = usage.cache_creation_input_tokens ?? 0
  const long = Math.min(writesOf(usage)['1h'], write)
  return (usage.input_tokens * p.input + long * p.write1h + (write - long) * p.write5m + (usage.cache_read_input_tokens ?? 0) * p.read + usage.output_tokens * p.out) / 1e6
}
