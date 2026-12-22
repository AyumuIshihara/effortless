import { atom, read, update } from 'claude-code'
import type { EngineInterface, ModelForkResult, Register, RenderInput } from 'claude-code'

import type { AgentRec, Effort, HandoffAfter, HandoffChoice, ModelKey, Pick, SettingsDraft, Spent } from '../types'
import { agentsPane, demoAgents, demoFiles, demoSteps, importsOf, relPath, toolLine, touchOf, withTouch, withWaits } from './agents'
import { ART_COLUMNS, ART_FRAME_MS, ART_MIN_WIDTH, ART_ROWS, type ArtKind, artFrame, MOVING } from './art'
import { MARK_SVG } from './brand-mark'
import { accent, setLight, setTheme, themedEls, type ThemeName, THEMES, tintHex } from './theme'
import { PILL_H, stepsFromTodos, thinkingSvg, THINK_W, withTaskCreated, withTaskUpdated } from './progress'

// The ladders the two sliders walk, cheapest first.
export const MODELS: { key: ModelKey; label: string; long: string; id: string }[] = [
  { key: 'haiku', label: 'Haiku', long: 'Haiku 5.5', id: 'claude-haiku-5-5' },
  { key: 'sonnet', label: 'Sonnet', long: 'Sonnet 5.6', id: 'claude-sonnet-5-6' },
  { key: 'opus', label: 'Opus', long: 'Opus 5.6', id: 'claude-opus-5-6' },
  { key: 'fable', label: 'Fable', long: 'Fable 5.2', id: 'claude-fable-5-2' },
  { key: 'mythos', label: 'Mythos', long: 'Mythos 5.2', id: 'claude-mythos-5-2' },
]
export const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
// What one token costs relative to an uncached input token, the same ratios on every Claude model. Measured over
// 80k requests of real Claude Code use, cache reads are about 76% of a session's cost, cache writes 16% and output 8%: effort
// mostly changes how many tool calls a prompt makes, not what one answer writes, so all four are counted.
const WEIGHT = { input: 1, write: 1.25, read: 0.1, out: 5 }
// Changing effort between two requests keeps the prompt cache on these models only. On older Opus, and on Fable 5.1
// before Claude Code 2.1.260, the next request rewrote 56-100% of the cache (measured), which costs more than any
// effort can save; the mod does not read Claude Code's version, so Fable 5.1 pauses. Fable 5.2 keeps it (Claude Code's
// prompt-caching docs; measured 2026-11-10 on 2.1.321: low -> high and high -> low read the same cache as an unchanged
// effort). Mythos 5.2, the same model as Fable 5.2, keeps it too (measured 2026-11-23 on 2.1.330: after a 116k-token
// turn, the next one read 115,943 cached tokens and wrote about 3,150 with low -> low, low -> high and high -> low alike).
// Opus 5.6 and Sonnet 5.6 keep it as well (measured 2026-12-22 on 2.1.354: in a 104k-token chat low -> high, high -> low,
// low -> medium and medium -> xhigh each read the whole cache and wrote under 400 tokens, as an unchanged effort did; Opus
// 4.8 in the same run rewrote over 100k on three of the four. max was not measured).
// Listed by version, so a model not checked yet pauses. The whole id must be one of these, with nothing more than a date
// or [1m] after it: an id with another suffix (a preview) or a platform prefix (Bedrock's anthropic., global.anthropic.,
// us.anthropic. and so on, where Claude Code's docs say an effort change rewrites the cache) pauses too.
export const cacheSafe = (modelId: string) => /^claude-((opus|sonnet)-5-[56]|(fable|mythos)-5-2)(-\d{8})?(\[1[mM]\])?$/.test(modelId)
// The accent the effort in the footer is written in: the brand violet, or Claude orange when the theme says so.
let ACCENT = accent()
/** Takes the theme the settings name; the accent and every drawing follow it. */
function applyTheme() {
  setTheme(config.theme)
  ACCENT = accent()
  BRAND_BG = tintHex('#15121f')
  BRAND_EDGE = tintHex('#4a3f80')
  BRAND_HEAD = tintHex('#221c3a')
  FLASH_COLOR = tintHex('#9b7bff')
  // The panel greys lean blue beside the violet; with Claude orange they are the app's own neutral greys.
  const neutral = config.theme !== 'violet'
  DASH_BG = neutral ? '#151515' : '#141416'
  DASH_EDGE = neutral ? '#2a2a2a' : '#2a2a2f'
  DASH_HEAD = neutral ? '#191919' : '#18181b'
  CARD_HOVER = neutral ? '#1c1c1c' : '#1c1c20'
  CARD_HOVER_EDGE = neutral ? '#3b3b3b' : '#3b3b42'
  HOVER_BOX = neutral ? '#2b2b2b' : '#2b2b2f'
  applyAppearance()
}

// Claude Code's own theme, read from its /config row: a light one turns everything light when appearance is auto.
let claudeIsLight = false
let appearanceCheckedAt = -Infinity
function applyAppearance() {
  setLight(config.appearance === 'light' || (config.appearance === 'auto' && claudeIsLight))
}
/** Reads Claude Code's theme row (at most every few seconds) and redraws when light or dark changed. */
async function refreshAppearance($: EngineInterface) {
  const now = await $.clock.now().catch(() => Date.now())
  if (now - appearanceCheckedAt < 4000) return
  appearanceCheckedAt = now
  const rows = await $.config.list().catch(() => [])
  const value = rows.find(row => row.key === 'theme')?.value
  const lightNow = typeof value === 'string' && value.startsWith('light')
  if (lightNow === claudeIsLight) return
  claudeIsLight = lightNow
  applyAppearance()
  $.ui.invalidate('ui.render')
}
let BRAND_BG = '#15121f'
let BRAND_EDGE = '#4a3f80'
// The settings panel's header bar: a shade lighter than the panel, so it reads as a title bar.
let BRAND_HEAD = '#221c3a'
// The box behind the level while it is hovered: the grey of the app's own pills.
let HOVER_BOX = '#2b2b2f'
const EFFORT_LABELS: Record<Effort, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' }

// Auto is two switches. `isAuto` is effort (the name stays: it is what the store and state hold);
// `isAutoModel` lets the judge suggest another model and starts off.
const isAuto = atom({ plugin: 'effortless', key: 'isAuto' } as const, true)
const JEV_TIMEOUT_MS = 3000
// The settings panel's Test waits this long for Jev, so a slow answer shows how slow instead of only "in time" failing.
const JEV_TEST_TIMEOUT_MS = 15_000
// The request itself is canceled this long after the judge gave up on it, so a stalled one does not run on for 30 s.
// The margin lets the judge's own wait win the race, so a stall always reads as a timeout.
const JEV_CANCEL_MARGIN_MS = 500
// What the judge's own wait throws: a timeout is this value, never an error whose words happen to say "timeout".
const JEV_TIMED_OUT = Symbol('jev timeout')
const JEV_URL = 'https://api.typesafe.ai/v1/systemone'
const EMPTY_SPENT: Spent = { prompts: 0, requests: 0, input: 0, write: 0, read: 0, out: 0, byEffort: {}, judge: { jev: 0, haiku: 0, ms: 0, tokens: 0 }, moved: 0, redone: 0 }
const SWITCHED_MS = 2500
// The prompt cache lives this long after the last request read or wrote it. A response may say which lifetime its
// cache writes got (usage.cache_creation: ephemeral_1h / ephemeral_5m); until one does, 1 hour is assumed: 99% of
// the cache writes in 80k requests of real Claude Code use (289k of 292k) were 1 hour.
const CACHE_TTL = { '5m': 5 * 60_000, '1h': 60 * 60_000 } as const
const CACHE_TICK_MS = 15_000
// Under this much time left the countdown turns amber: send now, or pay to write the whole context again.
// Shown minutes at or under these turn the countdown yellow, then red: grey while there is time, yellow at 20, red at 5.
const CACHE_YELLOW_MIN = 20
const CACHE_RED_MIN = 5
const ICE = '#7cc4ff'
const ICE_BG = '#0e1820'
const ICE_EDGE = '#2f5c80'
const BOG = '#a7c98f'
const BOG_BG = '#111710'
const BOG_EDGE = '#3e5a33'
const EMBER = '#f08a3c'
const EMBER_BG = '#1a110c'
const EMBER_EDGE = '#6a3418'
const SLATE = '#b4b8c4'
const SLATE_BG = '#12141b'
const SLATE_EDGE = '#39415a'
const YELLOW = '#e0a33a'
const RED = '#e5534b'
const isAutoModel = atom({ plugin: 'effortless', key: 'isAutoModel' } as const, false)
const pick = atom({ plugin: 'effortless', key: 'pick' } as const, null)
const isJudging = atom({ plugin: 'effortless', key: 'isJudging' } as const, false)
const suggestion = atom({ plugin: 'effortless', key: 'suggestion' } as const, null)
const appEffort = atom({ plugin: 'effortless', key: 'appEffort' } as const, null)
const model = atom({ plugin: 'effortless', key: 'model' } as const, null)
// The last change Auto made to the effort, shown for a moment as "Low → High" and then cleared.
const switched = atom({ plugin: 'effortless', key: 'switched' } as const, null)
// What the prompts Auto steered cost this session, measured, and what judging them took.
const saved = atom({ plugin: 'effortless', key: 'saved' } as const, EMPTY_SPENT)
// True while the session runs a model where Auto must not change effort (see cacheSafe).
const paused = atom({ plugin: 'effortless', key: 'paused' } as const, false)
// How long the main conversation's prompt cache stays warm, in whole minutes left: null before the first response,
// 0 once it has gone cold. Updated only when the minute changes, so the footer redraws once a minute at most.
const cacheLeft = atom({ plugin: 'effortless', key: 'cacheLeft' } as const, null)
const cacheMemo = atom({ plugin: 'effortless', key: 'cacheMemo' } as const, null)
const isCompacting = atom({ plugin: 'effortless', key: 'isCompacting' } as const, false)
// The compact bar: open after Compact is pressed, with a field for what the summary should keep.
const compactAsk = atom({ plugin: 'effortless', key: 'compactAsk' } as const, false)
// What is typed in that field. Kept here, not in state: a write per key would redraw the bar under the cursor.
let compactNote = ''
// When the compact bar opened: its first half second fades the swamped band's colours out (see compactFadeSvg).
let compactOpenedAt = 0
const COMPACT_FADE_MS = 450
/** The swamped band's colours over the compact bar, fading to nothing: the band seems to turn from green to violet. */
function compactFadeSvg(elapsedMs: number): string {
  return inPhase(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="240" viewBox="0 0 1600 240" preserveAspectRatio="none"><style>.f{animation:f ${COMPACT_FADE_MS / 1000}s ease-out forwards}@keyframes f{from{opacity:1}to{opacity:0}}</style><rect class="f" width="1600" height="240" fill="${BOG_BG}"/></svg>`, elapsedMs)
}
// The person closed the cold band; it comes back the next time the cache goes cold.
// The test pane of /effortless try pane.
// Where a handoff is: null idle, writing (the handoff turn runs), clearing (clear and resend).
const handoffStage = atom({ plugin: 'effortless', key: 'handoffStage' } as const, null)
// The handoff bar above the prompt, open with the choice shown in it, or null.
const handoffPick = atom({ plugin: 'effortless', key: 'handoffPick' } as const, null)
// The context is swamped: tokens read per request, or null below the line. Drives the swamp band.
const swamped = atom({ plugin: 'effortless', key: 'swamped' } as const, null)
// Why Haiku thinks a handoff would suit now, or null. It lights Handoff and says why; there is no percent threshold.
const handoffAdvice = atom({ plugin: 'effortless', key: 'handoffAdvice' } as const, null)
// An auto handoff about to begin: the band counts down to `until` and offers to call it off. Null when none.
const autoHandoffAsk = atom({ plugin: 'effortless', key: 'autoHandoffAsk' } as const, null)
/** The advice as it is shown, on the dashboard and in the minimal footer alike: none while a subagent works, as a
 * clear would cut it off from its report. */
async function adviceShown($: EngineInterface): Promise<string | null> {
  return agentsLive > 0 ? null : ((await read($, handoffAdvice)) ?? null)
}
// The swamp band was closed at this many tokens; it comes back once the context has grown well past it.
// The handoff card above the prompt: shown from the start of a handoff, and once it lands ('done' in the
// cleared chat, 'copied'). It goes with the next message, its ✕, or HANDOFF_CARD_MS after it was set.
type HandoffCard = { kind: 'writing' | 'done' | 'copied' | 'compacting' | 'compacted'; full: boolean; at: number; seen: boolean }
// Kinds still under way: they stay until they land, with moving art. Compacting shares the card with the handoff.
const cardRunning = (kind: HandoffCard['kind']) => kind === 'writing' || kind === 'compacting'
// Kinds that landed well: the card turns green with a checkmark.
const cardLanded = (kind: HandoffCard['kind']) => kind === 'done' || kind === 'compacted'
const handoffCard = atom({ plugin: 'effortless', key: 'handoffCard' } as const, null)
const updateCard = atom({ plugin: 'effortless', key: 'updateCard' } as const, null)
const startRoot = atom({ plugin: 'effortless', key: 'startRoot' } as const, null)
const HANDOFF_CARD_MS = 2 * 60_000
// The handoff card's art while it is written: sparkles carried from left to right.
const HANDOFF_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="64" viewBox="0 0 360 30" preserveAspectRatio="xMaxYMid slice"><style>:root{color-scheme:light dark}html,body{margin:0}svg{background:transparent;display:block}.d{fill:#d9d1ff;opacity:0;animation-name:go;animation-timing-function:ease-in-out;animation-iteration-count:infinite}@keyframes go{0%{opacity:0;transform:translate(0,0)}15%{opacity:.9}85%{opacity:.7}100%{opacity:0;transform:translate(190px,0)}}.br{animation:br 2.4s ease-in-out infinite}@keyframes br{0%,100%{opacity:.75}50%{opacity:1}}</style><defs><linearGradient id="bg" x1="0" x2="1"><stop offset=".43" stop-color="#7c6cf0" stop-opacity="0"/><stop offset=".7" stop-color="#7c6cf0" stop-opacity=".2"/><stop offset="1" stop-color="#b3a6ff" stop-opacity=".46"/></linearGradient><linearGradient id="fade" x1="0" x2="1"><stop offset=".43" stop-color="#fff" stop-opacity="0"/><stop offset=".7" stop-color="#fff" stop-opacity="1"/></linearGradient><mask id="m"><rect width="360" height="30" fill="url(#fade)"/></mask><pattern id="grain" width="2" height="2" patternUnits="userSpaceOnUse"><rect width=".6" height=".6" fill="#fff" fill-opacity=".07"/></pattern></defs><g mask="url(#m)"><rect class="br" width="360" height="30" fill="url(#bg)"/><circle class="d" cx="170" cy="9.2" r="0.83" style="animation-duration:2.7s;animation-delay:-2.2s"/><circle class="d" cx="170" cy="17.8" r="0.54" style="animation-duration:2.2s;animation-delay:-3.0s"/><circle class="d" cx="170" cy="9.7" r="0.64" style="animation-duration:3.6s;animation-delay:-1.7s"/><circle class="d" cx="170" cy="22.4" r="0.79" style="animation-duration:3.1s;animation-delay:-0.5s"/><circle class="d" cx="170" cy="18.0" r="1.02" style="animation-duration:2.9s;animation-delay:-2.7s"/><circle class="d" cx="170" cy="18.8" r="0.54" style="animation-duration:3.3s;animation-delay:-2.1s"/><circle class="d" cx="170" cy="10.6" r="0.52" style="animation-duration:3.4s;animation-delay:-1.7s"/><circle class="d" cx="170" cy="19.8" r="1.03" style="animation-duration:3.2s;animation-delay:-3.3s"/><circle class="d" cx="170" cy="12.7" r="0.98" style="animation-duration:2.8s;animation-delay:-3.4s"/><circle class="d" cx="170" cy="23.3" r="0.56" style="animation-duration:2.4s;animation-delay:-0.8s"/><circle class="d" cx="170" cy="25.2" r="0.76" style="animation-duration:3.1s;animation-delay:-1.1s"/><circle class="d" cx="170" cy="15.2" r="0.73" style="animation-duration:2.7s;animation-delay:-2.1s"/><circle class="d" cx="170" cy="16.9" r="1.04" style="animation-duration:3.2s;animation-delay:-3.3s"/><circle class="d" cx="170" cy="22.8" r="1.09" style="animation-duration:3.1s;animation-delay:-0.6s"/><rect width="360" height="30" fill="url(#grain)"/></g></svg>`

async function setHandoffCard($: EngineInterface, kind: HandoffCard['kind'], full: boolean, seen = false) {
  const at = await $.clock.now()
  await update($, handoffAdvice, () => null)
  await update($, handoffCard, () => ({ kind, full, at, seen }))
  // Gone after a while even with no reply; a timer that dies with its request leaves the next reply to clear it.
  if (!cardRunning(kind)) {
    try {
      $.clock.after(HANDOFF_CARD_MS, () => void update($, handoffCard, card => (card && card.at === at ? null : card)))
    } catch {}
  }
}

// The newest reply's text, so the warning card goes under its last block and nowhere else.
const lastAnswer = atom({ plugin: 'effortless', key: 'lastAnswer' } as const, '')
const lastTurn = atom({ plugin: 'effortless', key: 'lastTurn' } as const, null)
// The weighted tokens of the main thread's requests since the prompt; kept in lastTurn when the turn ends.
let turnCost = 0
const swampHiddenAt = atom({ plugin: 'effortless', key: 'swampHiddenAt' } as const, null)
// The first-run setup is not done: the footer offers "Setup".
const setupPending = atom({ plugin: 'effortless', key: 'setupPending' } as const, false)
// Why the judge the person picked is failing (Haiku stands in), or null when it works.
// The effortless settings panel is open above the prompt.
const settingsOpen = atom({ plugin: 'effortless', key: 'settingsOpen' } as const, false)
// What was changed in the panel and not saved yet, by field; Save applies it all, the cross drops it.
// The user and plugin skills, read when the settings panel opens.
const installedSkills = atom({ plugin: 'effortless', key: 'installedSkills' } as const, [])
const settingsDraft = atom({ plugin: 'effortless', key: 'settingsDraft' } as const, {})
const judgeDown = atom({ plugin: 'effortless', key: 'judgeDown' } as const, null)
// Which part of the settings panel is open: null for the cards.
type SettingsCard = 'effort' | 'model' | 'judge' | 'handoff' | 'show'
const settingsCard = atom({ plugin: 'effortless', key: 'settingsCard' } as const, null)
/** The settings panel's parts: a card each on the overview, and what the part is for, said once it is open. */
const CARDS: readonly { id: SettingsCard; title: string; about: string }[] = [
  { id: 'effort', title: 'Effort', about: 'How hard Claude thinks. The slider tips close calls; Min and Max are hard limits.' },
  { id: 'model', title: 'Model', about: "Whether a simple prompt may run on a cheaper model, and which model writes a compaction." },
  { id: 'handoff', title: 'Handoff & alerts', about: 'The full handoff skill, when to suggest compacting, and which alerts show.' },
  { id: 'show', title: 'Customize', about: 'How effortless looks and which parts it shows. Uninstall removes it.' },
  { id: 'judge', title: 'Judge', about: 'Haiku judges prompts and handoffs. Add Jev for quicker effort calls. Test checks it answers.' },
]
// The Model card: the two ways to run. Effort follows the judge in both.
const MODEL_CHOICES = [
  { value: 'on', label: 'Cheaper when it can', tag: 'experimental', about: "A simple prompt may run on Haiku or Sonnet. Rarely pays: the other model has to reread the whole chat." },
  { value: 'off', label: "Always the chat's", tag: '', about: "Every prompt keeps the model you picked. Only effort changes." },
] as const
const BIAS_WORDS = ['Cheapest', 'Cheaper', 'Balanced', 'Smarter', 'Smartest'] as const
// The settings panel's judge test: running, or what it found. Null before a test and once the panel closes.
const judgeTest = atom({ plugin: 'effortless', key: 'judgeTest' } as const, null)
// Counts the tests started and the panel closings: a test writes its result only while nothing came after it, so a
// slow one that returns after the panel closed, or after a newer test, does not show its old line.
let judgeTestRun = 0
// The judge-down band was closed for this reason; a new kind of failure (failureKind) shows it again.
const judgeDownHidden = atom({ plugin: 'effortless', key: 'judgeDownHidden' } as const, null)
// A usage limit is close: which window, how much is used, when it resets. Null below the line.
const hot = atom({ plugin: 'effortless', key: 'hot' } as const, null)
// The running-hot band was closed at this many percent; it returns ten points later or in a new window.
// The running-hot band closed with its cross: in which window and how full. Kept in the store too, so a new chat keeps it closed.
const hotHidden = atom({ plugin: 'effortless', key: 'hotHidden' } as const, null as HotClosed | null)
// The agent panel: this chat's subagents, and the card opened in it (hooks/agents.tsx).
const agentsState = atom({ plugin: 'effortless', key: 'agents' } as const, [])
const agentsOpen = atom({ plugin: 'effortless', key: 'agentsOpen' } as const, null)
// The panel's map: the files touched, the main chat's own steps, the module opened in its list.
const agentFiles = atom({ plugin: 'effortless', key: 'agentFiles' } as const, [])
const agentSteps = atom({ plugin: 'effortless', key: 'agentSteps' } as const, null)
const agentsModule = atom({ plugin: 'effortless', key: 'agentsModule' } as const, null)
// Save mode: Auto picks at most medium until this time (ms), when the limit resets.
const saveUntil = atom({ plugin: 'effortless', key: 'saveUntil' } as const, null)
const isColdHidden = atom({ plugin: 'effortless', key: 'isColdHidden' } as const, false)
// The setup guide above the prompt: which step it shows, or null when it is closed.
const setupStep = atom({ plugin: 'effortless', key: 'setupStep' } as const, null)
// What was picked in the setup guide and not saved yet: it is saved in one go at Done or ✕. Each saved setting reloads
// the plugin, and the app says so in the chat, so a save per click filled the chat with notices.
const setupDraft = atom({ plugin: 'effortless', key: 'setupDraft' } as const, {})

// The band above the prompt when the cache has gone cold: an icy gradient with snowflakes drifting down.
const FROST_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="64" viewBox="0 0 360 30" preserveAspectRatio="xMaxYMid slice"><style>:root{color-scheme:light dark}html,body{margin:0}svg{background:transparent;display:block}.f path{stroke:#eaf6ff;stroke-width:.5;stroke-linecap:round;fill:none}.f{transform-box:fill-box;transform-origin:center;animation:spin linear infinite;opacity:.75}@keyframes spin{to{transform:rotate(360deg)}}.fr{stroke:#dff1ff;stroke-width:.4;fill:none;stroke-linecap:round;opacity:.5}.gl{fill:#fff;opacity:0;animation:tw 3.6s ease-in-out infinite}@keyframes tw{0%,70%,100%{opacity:0}80%{opacity:.9}}.br{animation:br 6s ease-in-out infinite}@keyframes br{0%,100%{opacity:.85}50%{opacity:1}}</style><defs><linearGradient id="ice" x1="0" x2="1"><stop offset=".43" stop-color="#5aa9e6" stop-opacity="0"/><stop offset=".62" stop-color="#5aa9e6" stop-opacity=".12"/><stop offset=".85" stop-color="#8fd0ff" stop-opacity=".28"/><stop offset="1" stop-color="#cdeaff" stop-opacity=".42"/></linearGradient><radialGradient id="cold" cx="330" cy="15" r="60" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#e9f6ff" stop-opacity=".22"/><stop offset="1" stop-color="#e9f6ff" stop-opacity="0"/></radialGradient><linearGradient id="rime" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".18"/><stop offset=".22" stop-color="#fff" stop-opacity="0"/><stop offset=".78" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".15"/></linearGradient><linearGradient id="fade" x1="0" x2="1"><stop offset=".43" stop-color="#fff" stop-opacity="0"/><stop offset=".7" stop-color="#fff" stop-opacity="1"/></linearGradient><mask id="m"><rect width="360" height="30" fill="url(#fade)"/></mask><pattern id="grain" width="2" height="2" patternUnits="userSpaceOnUse"><rect width=".6" height=".6" fill="#fff" fill-opacity=".07"/></pattern></defs><g mask="url(#m)"><rect class="br" width="360" height="30" fill="url(#ice)"/><rect width="360" height="30" fill="url(#cold)"/><rect width="360" height="30" fill="url(#rime)"/><rect width="360" height="30" fill="url(#grain)"/><path class="fr" d="M360.0 3.0L354.1 2.1M354.1 2.1L349.8 1.8M349.8 1.8L346.7 2.1M346.7 2.1L344.4 2.2M348.2 1.9L347.5 3.2M351.9 1.9L350.3 3.1M350.3 3.1L349.2 3.8M357.0 2.5L355.1 0.6M355.1 0.6L353.5 -0.5M353.5 -0.5L352.4 -1.4M356.1 1.6L354.9 1.4M360.0 27.0L354.1 27.9M354.1 27.9L349.8 28.5M349.8 28.5L346.9 29.6M346.9 29.6L345.0 30.8M348.3 29.0L347.1 28.4M351.9 28.2L350.9 29.9M350.9 29.9L350.3 31.1M357.0 27.5L355.2 29.4M355.2 29.4L353.9 30.9M353.9 30.9L352.8 31.8M356.1 28.4L354.9 28.5M350.0 30.0L348.8 26.2M348.8 26.2L347.9 23.4M347.9 23.4L347.6 21.4M347.6 21.4L347.7 19.9M348.4 24.8L348.9 23.6M349.4 28.1L350.2 26.5M350.2 26.5L350.8 25.3M352.0 0.0L351.0 3.9M351.0 3.9L350.4 6.7M350.4 6.7L349.6 8.6M349.6 8.6L349.0 10.0M350.7 5.3L349.6 5.9M351.5 1.9L352.2 3.6M352.2 3.6L352.9 4.7"/><circle class="gl" cx="228" cy="26" r="0.5" style="animation-delay:0s"/><circle class="gl" cx="205" cy="4" r="0.45" style="animation-delay:1.3s"/><circle class="gl" cx="186" cy="26" r="0.4" style="animation-delay:2.4s"/><circle class="gl" cx="262" cy="6" r="0.5" style="animation-delay:0.7s"/><circle class="gl" cx="300" cy="25" r="0.45" style="animation-delay:3.1s"/><circle class="gl" cx="330" cy="6" r="0.5" style="animation-delay:1.9s"/><g class="f" style="animation-duration:10s;animation-delay:0s"><path d="M236.0 9.0L236.0 13.2M236.0 10.9L237.0 11.8M236.0 10.9L235.0 11.8M236.0 11.9L236.7 12.6M236.0 11.9L235.3 12.6M236.0 9.0L232.4 11.1M234.4 9.9L234.0 11.2M234.4 9.9L233.1 9.6M233.5 10.5L233.2 11.4M233.5 10.5L232.6 10.2M236.0 9.0L232.4 6.9M234.4 8.1L233.1 8.4M234.4 8.1L234.0 6.8M233.5 7.5L232.6 7.8M233.5 7.5L233.2 6.6M236.0 9.0L236.0 4.8M236.0 7.1L235.0 6.2M236.0 7.1L237.0 6.2M236.0 6.1L235.3 5.4M236.0 6.1L236.7 5.4M236.0 9.0L239.6 6.9M237.6 8.1L238.0 6.8M237.6 8.1L238.9 8.4M238.5 7.5L238.8 6.6M238.5 7.5L239.4 7.8M236.0 9.0L239.6 11.1M237.6 9.9L238.9 9.6M237.6 9.9L238.0 11.2M238.5 10.5L239.4 10.2M238.5 10.5L238.8 11.4"/></g><g class="f" style="animation-duration:12s;animation-delay:-4s"><path d="M214.0 21.0L214.0 24.2M214.0 22.4L214.7 23.2M214.0 22.4L213.3 23.2M214.0 23.2L214.5 23.7M214.0 23.2L213.5 23.7M214.0 21.0L211.2 22.6M212.8 21.7L212.5 22.7M212.8 21.7L211.8 21.5M212.1 22.1L211.9 22.8M212.1 22.1L211.4 21.9M214.0 21.0L211.2 19.4M212.8 20.3L211.8 20.5M212.8 20.3L212.5 19.3M212.1 19.9L211.4 20.1M212.1 19.9L211.9 19.2M214.0 21.0L214.0 17.8M214.0 19.6L213.3 18.8M214.0 19.6L214.7 18.8M214.0 18.8L213.5 18.3M214.0 18.8L214.5 18.3M214.0 21.0L216.8 19.4M215.2 20.3L215.5 19.3M215.2 20.3L216.2 20.5M215.9 19.9L216.1 19.2M215.9 19.9L216.6 20.1M214.0 21.0L216.8 22.6M215.2 21.7L216.2 21.5M215.2 21.7L215.5 22.7M215.9 22.1L216.6 21.9M215.9 22.1L216.1 22.8"/></g><g class="f" style="animation-duration:11s;animation-delay:-7s"><path d="M194.0 8.0L194.0 10.6M194.0 9.2L194.6 9.8M194.0 9.2L193.4 9.8M194.0 9.8L194.4 10.2M194.0 9.8L193.6 10.2M194.0 8.0L191.7 9.3M193.0 8.6L192.8 9.4M193.0 8.6L192.2 8.4M192.4 8.9L192.3 9.5M192.4 8.9L191.9 8.8M194.0 8.0L191.7 6.7M193.0 7.4L192.2 7.6M193.0 7.4L192.8 6.6M192.4 7.1L191.9 7.2M192.4 7.1L192.3 6.5M194.0 8.0L194.0 5.4M194.0 6.8L193.4 6.2M194.0 6.8L194.6 6.2M194.0 6.2L193.6 5.8M194.0 6.2L194.4 5.8M194.0 8.0L196.3 6.7M195.0 7.4L195.2 6.6M195.0 7.4L195.8 7.6M195.6 7.1L195.7 6.5M195.6 7.1L196.1 7.2M194.0 8.0L196.3 9.3M195.0 8.6L195.8 8.4M195.0 8.6L195.2 9.4M195.6 8.9L196.1 8.8M195.6 8.9L195.7 9.5"/></g><g class="f" style="animation-duration:13s;animation-delay:-2s"><path d="M176.0 19.0L176.0 21.2M176.0 20.0L176.5 20.5M176.0 20.0L175.5 20.5M176.0 20.5L176.3 20.9M176.0 20.5L175.7 20.9M176.0 19.0L174.1 20.1M175.1 19.5L175.0 20.2M175.1 19.5L174.5 19.3M174.7 19.8L174.5 20.2M174.7 19.8L174.2 19.6M176.0 19.0L174.1 17.9M175.1 18.5L174.5 18.7M175.1 18.5L175.0 17.8M174.7 18.2L174.2 18.4M174.7 18.2L174.5 17.8M176.0 19.0L176.0 16.8M176.0 18.0L175.5 17.5M176.0 18.0L176.5 17.5M176.0 17.5L175.7 17.1M176.0 17.5L176.3 17.1M176.0 19.0L177.9 17.9M176.9 18.5L177.0 17.8M176.9 18.5L177.5 18.7M177.3 18.2L177.5 17.8M177.3 18.2L177.8 18.4M176.0 19.0L177.9 20.1M176.9 19.5L177.5 19.3M176.9 19.5L177.0 20.2M177.3 19.8L177.8 19.6M177.3 19.8L177.5 20.2"/></g><g class="f" style="animation-duration:14s;animation-delay:-9s"><path d="M252.0 22.0L252.0 24.4M252.0 23.1L252.5 23.6M252.0 23.1L251.5 23.6M252.0 23.7L252.4 24.1M252.0 23.7L251.6 24.1M252.0 22.0L249.9 23.2M251.1 22.5L250.9 23.3M251.1 22.5L250.3 22.3M250.5 22.8L250.4 23.4M250.5 22.8L250.0 22.7M252.0 22.0L249.9 20.8M251.1 21.5L250.3 21.7M251.1 21.5L250.9 20.7M250.5 21.2L250.0 21.3M250.5 21.2L250.4 20.6M252.0 22.0L252.0 19.6M252.0 20.9L251.5 20.4M252.0 20.9L252.5 20.4M252.0 20.3L251.6 19.9M252.0 20.3L252.4 19.9M252.0 22.0L254.1 20.8M252.9 21.5L253.1 20.7M252.9 21.5L253.7 21.7M253.5 21.2L253.6 20.6M253.5 21.2L254.0 21.3M252.0 22.0L254.1 23.2M252.9 22.5L253.7 22.3M252.9 22.5L253.1 23.3M253.5 22.8L254.0 22.7M253.5 22.8L253.6 23.4"/></g></g></svg>`
// The frost is drawn larger than the band and cut by it: wide enough for the right side, tall enough for any band.
const FROST_WIDTH = 440
const FROST_HEIGHT = 64
// TypeSafe's mark (from typesafe.ai), drawn beside the Jev button: a Button holds text only.
const TYPESAFE_MARK = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="18" viewBox="0 0 16.487 24"><style>svg{background:transparent;display:block}</style><path d="M 12.756 2.928 L 12.756 7.067 L 16.486 9.487 L 16.487 18.652 L 8.244 24 L 3.732 21.073 L 3.732 16.82 L 0 14.399 L 0 5.35 L 0.355 5.118 L 8.244 0 Z M 5.94 20.65 L 8.242 22.144 L 14.275 18.227 L 11.975 16.735 Z M 9.022 10.332 L 9.022 14.4 L 5.29 16.822 L 5.29 19.216 L 11.197 15.383 L 11.197 8.921 Z M 12.756 15.384 L 14.928 16.794 L 14.928 10.332 L 12.756 8.922 Z M 2.21 13.976 L 4.511 15.47 L 6.812 13.976 L 4.512 12.485 Z M 1.559 6.193 L 1.559 12.544 L 3.731 11.134 L 3.731 7.066 L 7.464 4.643 L 7.464 2.36 L 1.56 6.193 Z M 5.291 11.132 L 7.463 12.542 L 7.463 10.332 L 5.292 8.921 L 5.292 11.132 Z M 5.94 7.487 L 8.244 8.981 L 10.544 7.488 L 8.244 5.994 Z M 9.024 4.643 L 11.196 6.054 L 11.196 3.774 L 9.024 2.359 Z" fill="#ffffff"/></svg>`
// Claude's mark (from claude.ai) in white, drawn beside the Haiku button.
const CLAUDE_MARK = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 248 248"><style>svg{background:transparent;display:block}</style><path d="M52.4285 162.873L98.7844 136.879L99.5485 134.602L98.7844 133.334H96.4921L88.7237 132.862L62.2346 132.153L39.3113 131.207L17.0249 130.026L11.4214 128.844L6.2 121.873L6.7094 118.447L11.4214 115.257L18.171 115.847L33.0711 116.911L55.485 118.447L71.6586 119.392L95.728 121.873H99.5485L100.058 120.337L98.7844 119.392L97.7656 118.447L74.5877 102.732L49.4995 86.1905L36.3823 76.62L29.3779 71.7757L25.8121 67.2858L24.2839 57.3608L30.6515 50.2716L39.3113 50.8623L41.4763 51.4531L50.2636 58.1879L68.9842 72.7209L93.4357 90.6804L97.0015 93.6343L98.4374 92.6652L98.6571 91.9801L97.0015 89.2625L83.757 65.2772L69.621 40.8192L63.2534 30.6579L61.5978 24.632C60.9565 22.1032 60.579 20.0111 60.579 17.4246L67.8381 7.49965L71.9133 6.19995L81.7193 7.49965L85.7946 11.0443L91.9074 24.9865L101.714 46.8451L116.996 76.62L121.453 85.4816L123.873 93.6343L124.764 96.1155H126.292V94.6976L127.566 77.9197L129.858 57.3608L132.15 30.8942L132.915 23.4505L136.608 14.4708L143.994 9.62643L149.725 12.344L154.437 19.0788L153.8 23.4505L150.998 41.6463L145.522 70.1215L141.957 89.2625H143.994L146.414 86.7813L156.093 74.0206L172.266 53.698L179.398 45.6635L187.803 36.802L193.152 32.5484H203.34L210.726 43.6549L207.415 55.1159L196.972 68.3492L188.312 79.5739L175.896 96.2095L168.191 109.585L168.882 110.689L170.738 110.53L198.755 104.504L213.91 101.787L231.994 98.7149L240.144 102.496L241.036 106.395L237.852 114.311L218.495 119.037L195.826 123.645L162.07 131.592L161.696 131.893L162.137 132.547L177.36 133.925L183.855 134.279H199.774L229.447 136.524L237.215 141.605L241.8 147.867L241.036 152.711L229.065 158.737L213.019 154.956L175.45 145.977L162.587 142.787H160.805V143.85L171.502 154.366L191.242 172.089L215.82 195.011L217.094 200.682L213.91 205.172L210.599 204.699L188.949 188.394L180.544 181.069L161.696 165.118H160.422V166.772L164.752 173.152L187.803 207.771L188.949 218.405L187.294 221.832L181.308 223.959L174.813 222.777L161.187 203.754L147.305 182.486L136.098 163.345L134.745 164.2L128.075 235.42L125.019 239.082L117.887 241.8L111.902 237.31L108.718 229.984L111.902 215.452L115.722 196.547L118.779 181.541L121.58 162.873L123.291 156.636L123.14 156.219L121.773 156.449L107.699 175.752L86.304 204.699L69.3663 222.777L65.291 224.431L58.2867 220.768L58.9235 214.27L62.8713 208.48L86.304 178.705L100.44 160.155L109.551 149.507L109.462 147.967L108.959 147.924L46.6977 188.512L35.6182 189.93L30.7788 185.44L31.4156 178.115L33.7079 175.752L52.4285 162.873Z" fill="#ffffff"/></svg>`
// The band when the context is swamped: murky green, bubbles rising, slow ripples.
const SWAMP_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="64" viewBox="0 0 360 30" preserveAspectRatio="xMaxYMid slice"><style>:root{color-scheme:light dark}html,body{margin:0}svg{background:transparent;display:block}.b{fill:none;stroke:#cfe8b8;stroke-width:.5;opacity:0;animation-name:rise;animation-timing-function:ease-in;animation-iteration-count:infinite}@keyframes rise{0%{opacity:0;transform:translate(0,0)}15%{opacity:.7}80%{opacity:.5}100%{opacity:0;transform:translate(3px,-30px)}}.rp{fill:none;stroke:#a7c98f;stroke-width:.4;stroke-linecap:round;opacity:.25;animation:drift 7s ease-in-out infinite}@keyframes drift{0%,100%{transform:translate(0,0);opacity:.15}50%{transform:translate(4px,0);opacity:.4}}.mk{animation:mk 8s ease-in-out infinite}@keyframes mk{0%,100%{opacity:.85}50%{opacity:1}}</style><defs><linearGradient id="bog" x1="0" x2="1"><stop offset=".43" stop-color="#4f7a3a" stop-opacity="0"/><stop offset=".62" stop-color="#4f7a3a" stop-opacity=".16"/><stop offset=".85" stop-color="#6f9a4f" stop-opacity=".32"/><stop offset="1" stop-color="#9cc27a" stop-opacity=".42"/></linearGradient><linearGradient id="silt" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset=".6" stop-color="#2b3a1f" stop-opacity=".18"/><stop offset="1" stop-color="#1c2614" stop-opacity=".45"/></linearGradient><linearGradient id="fade" x1="0" x2="1"><stop offset=".43" stop-color="#fff" stop-opacity="0"/><stop offset=".7" stop-color="#fff" stop-opacity="1"/></linearGradient><mask id="m"><rect width="360" height="30" fill="url(#fade)"/></mask><pattern id="grain" width="2" height="2" patternUnits="userSpaceOnUse"><rect width=".6" height=".6" fill="#fff" fill-opacity=".06"/></pattern></defs><g mask="url(#m)"><rect class="mk" width="360" height="30" fill="url(#bog)"/><rect width="360" height="30" fill="url(#silt)"/><rect width="360" height="30" fill="url(#grain)"/><path class="rp" style="animation-delay:-0s" d="M190 22 q6 -2 12 0 t12 0"/><path class="rp" style="animation-delay:-2.5s" d="M226 9 q6 -2 12 0 t12 0"/><path class="rp" style="animation-delay:-5s" d="M250 18 q6 -2 12 0 t12 0"/><path class="rp" style="animation-delay:-1.5s" d="M300 24 q6 -2 12 0 t12 0"/><path class="rp" style="animation-delay:-3.8s" d="M322 7 q6 -2 12 0 t12 0"/><circle class="b" cx="168" cy="32" r="1.6" style="animation-duration:6.5s;animation-delay:-0s"/><circle class="b" cx="182" cy="32" r="1.1" style="animation-duration:8s;animation-delay:-2.1s"/><circle class="b" cx="197" cy="32" r="2.0" style="animation-duration:7s;animation-delay:-4.2s"/><circle class="b" cx="210" cy="32" r="1.3" style="animation-duration:9s;animation-delay:-1.0s"/><circle class="b" cx="224" cy="32" r="1.7" style="animation-duration:7.5s;animation-delay:-3.3s"/><circle class="b" cx="238" cy="32" r="1.0" style="animation-duration:8.5s;animation-delay:-5.1s"/><circle class="b" cx="252" cy="32" r="1.4" style="animation-duration:6.8s;animation-delay:-2.6s"/><circle class="b" cx="176" cy="32" r="0.9" style="animation-duration:9.5s;animation-delay:-6.0s"/><circle class="b" cx="232" cy="32" r="0.8" style="animation-duration:10s;animation-delay:-0.5s"/></g></svg>`
// The band when a usage limit is close: embers, sparks rising.
const EMBER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="64" viewBox="0 0 360 30" preserveAspectRatio="xMaxYMid slice"><style>:root{color-scheme:light dark}html,body{margin:0}svg{background:transparent;display:block}.s{fill:#ffb06a;opacity:0;animation-name:up;animation-timing-function:ease-out;animation-iteration-count:infinite}@keyframes up{0%{opacity:0;transform:translate(0,0)}12%{opacity:.95}70%{opacity:.6}100%{opacity:0;transform:translate(4px,-30px)}}.br{animation:br 3.4s ease-in-out infinite}@keyframes br{0%,100%{opacity:.8}50%{opacity:1}}.br2{animation:br2 2.2s ease-in-out infinite}@keyframes br2{0%,100%{opacity:.7}40%{opacity:1}70%{opacity:.8}}</style><defs><linearGradient id="heat" x1="0" x2="1"><stop offset=".43" stop-color="#b8461b" stop-opacity="0"/><stop offset=".62" stop-color="#b8461b" stop-opacity=".16"/><stop offset=".85" stop-color="#d9622a" stop-opacity=".32"/><stop offset="1" stop-color="#f08a3c" stop-opacity=".42"/></linearGradient><linearGradient id="glow" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset=".55" stop-color="#e2581f" stop-opacity=".08"/><stop offset="1" stop-color="#ff7a2e" stop-opacity=".32"/></linearGradient><linearGradient id="fade" x1="0" x2="1"><stop offset=".43" stop-color="#fff" stop-opacity="0"/><stop offset=".7" stop-color="#fff" stop-opacity="1"/></linearGradient><mask id="m"><rect width="360" height="30" fill="url(#fade)"/></mask><pattern id="grain" width="2" height="2" patternUnits="userSpaceOnUse"><rect width=".6" height=".6" fill="#fff" fill-opacity=".06"/></pattern></defs><g mask="url(#m)"><rect class="br" width="360" height="30" fill="url(#heat)"/><rect class="br2" width="360" height="30" fill="url(#glow)"/><circle class="s" cx="166" cy="31" r="0.7" style="animation-duration:3.2s;animation-delay:-0s"/><circle class="s" cx="178" cy="31" r="0.5" style="animation-duration:4.1s;animation-delay:-1.2s"/><circle class="s" cx="191" cy="31" r="0.8" style="animation-duration:3.6s;animation-delay:-2.4s"/><circle class="s" cx="203" cy="31" r="0.5" style="animation-duration:4.6s;animation-delay:-0.7s"/><circle class="s" cx="216" cy="31" r="0.7" style="animation-duration:3.9s;animation-delay:-3.0s"/><circle class="s" cx="228" cy="31" r="0.6" style="animation-duration:4.3s;animation-delay:-1.8s"/><circle class="s" cx="241" cy="31" r="0.8" style="animation-duration:3.4s;animation-delay:-0.4s"/><circle class="s" cx="254" cy="31" r="0.5" style="animation-duration:4.8s;animation-delay:-2.9s"/><circle class="s" cx="184" cy="31" r="0.4" style="animation-duration:5.0s;animation-delay:-3.6s"/><circle class="s" cx="236" cy="31" r="0.4" style="animation-duration:4.4s;animation-delay:-2.1s"/><rect width="360" height="30" fill="url(#grain)"/></g></svg>`
// The band when the judge the person picked is failing: signal lost, a blip sweeping along a flat line.
const DOWN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="64" viewBox="0 0 360 30" preserveAspectRatio="xMaxYMid slice"><style>:root{color-scheme:light dark}html,body{margin:0}svg{background:transparent;display:block}.tr{fill:none;stroke:#e6ecf8;stroke-width:.6;stroke-linecap:round;stroke-linejoin:round}.gw{fill:none;stroke:#9fb0d6;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;opacity:.35}.hd{animation:hd 4.8s linear infinite}@keyframes hd{0%{transform:translate(150px,0)}88%,100%{transform:translate(372px,0)}}.gl{animation:gl 4.8s ease-in-out infinite}@keyframes gl{0%,100%{opacity:.75}50%{opacity:1}}</style><defs><linearGradient id="steel" x1="0" x2="1"><stop offset=".43" stop-color="#5d6a86" stop-opacity="0"/><stop offset=".65" stop-color="#5d6a86" stop-opacity=".16"/><stop offset=".88" stop-color="#7d8aa8" stop-opacity=".32"/><stop offset="1" stop-color="#a3afca" stop-opacity=".42"/></linearGradient><radialGradient id="glow" cx="330" cy="15" r="80" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#c4cee6" stop-opacity=".22"/><stop offset="1" stop-color="#8d9ab8" stop-opacity="0"/></radialGradient><pattern id="grid" width="7.5" height="7.5" patternUnits="userSpaceOnUse"><path d="M7.5 0 L0 0 L0 7.5" fill="none" stroke="#fff" stroke-opacity=".06" stroke-width=".25"/></pattern><linearGradient id="trail" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".85" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="1"/></linearGradient><linearGradient id="fade" x1="0" x2="1"><stop offset=".43" stop-color="#fff" stop-opacity="0"/><stop offset=".7" stop-color="#fff" stop-opacity="1"/></linearGradient><mask id="m"><rect width="360" height="30" fill="url(#fade)"/></mask><mask id="sweep"><g class="hd"><rect x="-110" y="0" width="110" height="30" fill="url(#trail)"/></g></mask></defs><g mask="url(#m)"><rect class="gl" width="360" height="30" fill="url(#steel)"/><rect width="360" height="30" fill="url(#glow)"/><rect width="360" height="30" fill="url(#grid)"/><g mask="url(#sweep)"><g transform="translate(0 3.5)"><path class="gw" d="M150 15 L196 15 L196.0 15.0 L199.0 13.8 L202.0 15.0 L204.0 15.0 L205.5 16.5 L208.0 5.0 L210.5 19.0 L212.0 15.0 L216.0 15.0 L220.0 13.0 L224.0 15.0 L238 15 L238.0 15.0 L241.0 14.2 L244.0 15.0 L246.0 15.0 L247.5 16.1 L250.0 8.0 L252.5 17.8 L254.0 15.0 L258.0 15.0 L262.0 13.6 L266.0 15.0 L278 15 L278.0 15.0 L281.0 14.5 L284.0 15.0 L286.0 15.0 L287.5 15.6 L290.0 11.2 L292.5 16.5 L294.0 15.0 L298.0 15.0 L302.0 14.2 L306.0 15.0 L316 15 L316.0 15.0 L319.0 14.9 L322.0 15.0 L324.0 15.0 L325.5 15.2 L328.0 13.8 L330.5 15.5 L332.0 15.0 L336.0 15.0 L340.0 14.8 L344.0 15.0 L360 15"/><path class="tr" d="M150 15 L196 15 L196.0 15.0 L199.0 13.8 L202.0 15.0 L204.0 15.0 L205.5 16.5 L208.0 5.0 L210.5 19.0 L212.0 15.0 L216.0 15.0 L220.0 13.0 L224.0 15.0 L238 15 L238.0 15.0 L241.0 14.2 L244.0 15.0 L246.0 15.0 L247.5 16.1 L250.0 8.0 L252.5 17.8 L254.0 15.0 L258.0 15.0 L262.0 13.6 L266.0 15.0 L278 15 L278.0 15.0 L281.0 14.5 L284.0 15.0 L286.0 15.0 L287.5 15.6 L290.0 11.2 L292.5 16.5 L294.0 15.0 L298.0 15.0 L302.0 14.2 L306.0 15.0 L316 15 L316.0 15.0 L319.0 14.9 L322.0 15.0 L324.0 15.0 L325.5 15.2 L328.0 13.8 L330.5 15.5 L332.0 15.0 L336.0 15.0 L340.0 14.8 L344.0 15.0 L360 15"/></g></g></g></svg>`
// The right of the setup guide, pure decoration (the name is on the left): a purple gradient with a soft glow,
// faint light streaks and grain, a still star, and small sparkles that twinkle in and out here and there. One constant source, so the app never rebuilds its frame (a changing source flickers); the
// motion is CSS inside it.
const BRAND_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="64" viewBox="0 0 360 30" preserveAspectRatio="xMaxYMid slice"><style>:root{color-scheme:light dark}html,body{margin:0}svg{background:transparent;display:block}.sp{fill:#fff;opacity:0;transform:scale(0);animation-name:gl;animation-timing-function:ease-in-out;animation-iteration-count:infinite}@keyframes gl{0%,72%,100%{opacity:0;transform:scale(0) rotate(0deg)}82%{opacity:.9;transform:scale(1) rotate(30deg)}92%{opacity:0;transform:scale(.2) rotate(60deg)}}.br{animation:br 6s ease-in-out infinite}@keyframes br{0%,100%{opacity:.85}50%{opacity:1}}</style><defs><linearGradient id="bg" x1="0" x2="1"><stop offset=".43" stop-color="#7c6cf0" stop-opacity="0"/><stop offset=".62" stop-color="#7c6cf0" stop-opacity=".16"/><stop offset=".85" stop-color="#8f7ff0" stop-opacity=".34"/><stop offset="1" stop-color="#b3a6ff" stop-opacity=".48"/></linearGradient><radialGradient id="glow" cx="320" cy="15" r="70" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#c9bdff" stop-opacity=".28"/><stop offset="1" stop-color="#9a86ff" stop-opacity="0"/></radialGradient><linearGradient id="fade" x1="0" x2="1"><stop offset=".43" stop-color="#fff" stop-opacity="0"/><stop offset=".7" stop-color="#fff" stop-opacity="1"/></linearGradient><mask id="m"><rect width="360" height="30" fill="url(#fade)"/></mask><pattern id="grain" width="2" height="2" patternUnits="userSpaceOnUse"><rect width=".6" height=".6" fill="#fff" fill-opacity=".07"/></pattern></defs><g mask="url(#m)"><rect class="br" width="360" height="30" fill="url(#bg)"/><rect width="360" height="30" fill="url(#glow)"/><rect width="360" height="30" fill="url(#grain)"/><line x1="186" y1="32" x2="198" y2="-2" stroke="#fff" stroke-opacity="0.04" stroke-width="3"/><line x1="204" y1="32" x2="216" y2="-2" stroke="#fff" stroke-opacity="0.05" stroke-width="1.2"/><line x1="226" y1="32" x2="238" y2="-2" stroke="#fff" stroke-opacity="0.05" stroke-width="4"/><line x1="262" y1="32" x2="274" y2="-2" stroke="#fff" stroke-opacity="0.04" stroke-width="1.5"/><line x1="290" y1="32" x2="302" y2="-2" stroke="#fff" stroke-opacity="0.05" stroke-width="3"/><line x1="320" y1="32" x2="332" y2="-2" stroke="#fff" stroke-opacity="0.04" stroke-width="1.2"/><path class="sp" style="transform-origin:168px 8px;animation-duration:4.2s;animation-delay:0.3s" d="M168 6.4 L168.34 7.66 L169.6 8 L168.34 8.34 L168 9.6 L167.66 8.34 L166.4 8 L167.66 7.66 Z"/><path class="sp" style="transform-origin:182px 22px;animation-duration:5.1s;animation-delay:2.1s" d="M182 20.7 L182.27 21.73 L183.3 22 L182.27 22.27 L182 23.3 L181.73 22.27 L180.7 22 L181.73 21.73 Z"/><path class="sp" style="transform-origin:196px 6px;animation-duration:3.8s;animation-delay:1.2s" d="M196 4.2 L196.38 5.62 L197.8 6 L196.38 6.38 L196 7.8 L195.62 6.38 L194.2 6 L195.62 5.62 Z"/><path class="sp" style="transform-origin:208px 19px;animation-duration:4.6s;animation-delay:3.4s" d="M208 17.8 L208.25 18.75 L209.2 19 L208.25 19.25 L208 20.2 L207.75 19.25 L206.8 19 L207.75 18.75 Z"/><path class="sp" style="transform-origin:221px 9px;animation-duration:5.4s;animation-delay:0.9s" d="M221 7.5 L221.31 8.69 L222.5 9 L221.31 9.31 L221 10.5 L220.69 9.31 L219.5 9 L220.69 8.69 Z"/><path class="sp" style="transform-origin:232px 23px;animation-duration:4.0s;animation-delay:2.7s" d="M232 21.9 L232.23 22.77 L233.1 23 L232.23 23.23 L232 24.1 L231.77 23.23 L230.9 23 L231.77 22.77 Z"/><path class="sp" style="transform-origin:244px 7px;animation-duration:4.8s;animation-delay:1.8s" d="M244 5.7 L244.27 6.73 L245.3 7 L244.27 7.27 L244 8.3 L243.73 7.27 L242.7 7 L243.73 6.73 Z"/><path class="sp" style="transform-origin:176px 15px;animation-duration:5.8s;animation-delay:4.0s" d="M176 14.0 L176.21 14.79 L177.0 15 L176.21 15.21 L176 16.0 L175.79 15.21 L175.0 15 L175.79 14.79 Z"/><path class="sp" style="transform-origin:214px 26px;animation-duration:4.4s;animation-delay:3.0s" d="M214 25.0 L214.21 25.79 L215.0 26 L214.21 26.21 L214 27.0 L213.79 26.21 L213.0 26 L213.79 25.79 Z"/><path class="sp" style="transform-origin:238px 15px;animation-duration:3.6s;animation-delay:0.1s" d="M238 14.0 L238.21 14.79 L239.0 15 L238.21 15.21 L238 16.0 L237.79 15.21 L237.0 15 L237.79 14.79 Z"/></g></svg>`

// The handoff card once it has landed: the brand's art in green, with a big dark checkmark on the right.
// The dashboard sits there all the time, so it is grey: purple is kept for the moments that ask for attention. Its
// art is the brand's, in grey and at 40% of its strength; only the ✦ keeps the accent.
const DASH_SVG = BRAND_SVG.replace(/stop-opacity="([0-9.]+)"/g, (_m, v: string) => `stop-opacity="${(Number(v) * 0.4).toFixed(3)}"`)
  .replace(/#(7c6cf0|8f7ff0|b3a6ff|c9bdff|9a86ff)/g, '#9a9aa2')
let DASH_BG = '#141416'
let DASH_EDGE = '#2a2a2f'
/** The settings title's word in the website hero's style: crisp, going soft and grainy at its bottom right (a radial
 * mask fades the crisp copy out there and a copy through the site's #grainy filter takes over). The app gives the image
 * the band's font. */
const SETTINGS_TITLE = `<svg xmlns="http://www.w3.org/2000/svg" width="92" height="28" viewBox="0 0 92 28"><defs><radialGradient id="c" cx="1" cy="1" r=".75" gradientTransform="matrix(.7 0 0 2.3 .3 -1.3)"><stop offset=".35" stop-color="#000"/><stop offset="1" stop-color="#fff"/></radialGradient><radialGradient id="s" cx=".9" cy=".85" r=".55" gradientTransform="matrix(.7 0 0 2.3 .27 -1.1)"><stop offset=".4" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient><mask id="mc"><rect width="92" height="28" fill="url(#c)"/></mask><mask id="ms"><rect width="92" height="28" fill="url(#s)"/></mask><filter id="g" x="-20%" y="-40%" width="140%" height="180%"><feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="1" seed="7" result="noise"/><feDisplacementMap in="SourceGraphic" in2="noise" scale="2.5" xChannelSelector="R" yChannelSelector="G" result="moved"/><feGaussianBlur in="moved" stdDeviation="0.35" result="soft"/><feComponentTransfer in="noise" result="dots"><feFuncA type="discrete" tableValues="0 1 1 1 1"/></feComponentTransfer><feComposite in="soft" in2="dots" operator="in"/></filter></defs><g font-size="21" font-weight="600" letter-spacing="-.5"><text x="1" y="20" fill="#ffffff" mask="url(#mc)">effortless</text><g mask="url(#ms)"><text x="1" y="20" fill="#ffffff" filter="url(#g)">effortless</text></g></g></svg>`
/** The mark as the settings bar shows it: big, tilted and faint, cut off by the bar. */
const SETTINGS_MARK = MARK_SVG.replace('<g mask=', '<g opacity=".2" transform="rotate(9 50 50)" mask=')
// The dashboard's mark (see dash-mark): its size, and its look with Auto off.
const DASH_MARK_SIZE = 18
const DASH_MARK_OFF = MARK_SVG.replace('<g mask=', '<g opacity=".35" mask=')
/** How long a band's entrance runs: it is drawn only this long after the band appears, since every redraw of the band
 * (a choice, the minute tick) would replay it. */
const INTRO_MS = 1300
// The band last drawn above the prompt, and when it appeared (see introShows).
let introKind = ''
let introAt = 0
/** Whether the band of `kind` is still in its entrance: true for INTRO_MS after it replaced another band. */
/** An animated Svg drawn `elapsedMs` into its animations. Every redraw rebuilds the band and starts its images' CSS
 * animations over; with this, a redraw mid-animation picks it up where it was instead of jumping back. */
export function inPhase(svg: string, elapsedMs: number): string {
  return svg.replace('</svg>', `<style>svg *{animation-delay:${(-Math.max(0, elapsedMs) / 1000).toFixed(3)}s !important}</style></svg>`)
}
// How far the entrance on screen is, for introLayer.
let introElapsed = 0
// Set when a band replaces another, taken by the first draw of the new one.
let introFresh = false
async function introShows($: EngineInterface, kind: string): Promise<boolean> {
  const now = await $.clock.now()
  if (kind !== introKind) {
    introKind = kind
    introAt = now
    introFresh = true
    $.clock.after(INTRO_MS + 100, () => $.ui.invalidate('ui.render'))
  }
  introElapsed = now - introAt
  return introElapsed < INTRO_MS
}
/** The entrance layer (INTRO_SVG) in a band's own colours, or nothing once the entrance is over. */
// The mark beside a card's title, sized to one line of text.
const TITLE_MARK_SIZE = 16

/** A card's title with the effortless mark where the ✦ stood; the ✦ stays where the surface draws no images. */
function markTitle(els: { Box: unknown; Text: unknown; Svg?: unknown }, key: string, color: string, title: string, mark = MARK_SVG) {
  const { Box: B, Text: T, Svg: S } = els as unknown as { Box: (p: Record<string, unknown>) => unknown; Text: (p: Record<string, unknown>) => unknown; Svg?: (p: Record<string, unknown>) => unknown }
  if (!S) return <T key={key} color={color} bold wrap="truncate">{title}</T>
  return (
    <B key={key} flexDirection="row" alignItems="center" flexShrink={1} minWidth={0}>
      <B flexShrink={0} marginRight={1} alignItems="center">
        <S source={mark} alt="effortless" width={TITLE_MARK_SIZE} height={TITLE_MARK_SIZE} />
      </B>
      <T color={color} bold wrap="truncate">{title.replace(/^✦ /, '')}</T>
    </B>
  )
}

function introLayer(els: { Box: unknown; Svg?: unknown }, key: string, show: boolean, wash = '#8b6cff', light = '#b9a7ff') {
  if (!els.Svg || !show) return null
  const { Box: B, Svg: S } = els as unknown as { Box: (p: Record<string, unknown>) => unknown; Svg: (p: Record<string, unknown>) => unknown }
  return (
    <B key={`${key}-intro`} position="absolute" top={-1} left={0} right={0} bottom={-1}>
      <S source={inPhase(INTRO_SVG.replace('#8b6cff', wash).replace('#b9a7ff', light), introElapsed)} alt="" width={1600} height={240} />
    </B>
  )
}
/** The settings panel's top bar: a shade above the band. */
let DASH_HEAD = '#18181b'
const DASH_TEXT = '#d4d4d8'
/** The dashboard's quieter figures: the cache countdown while it has time left. */
const DASH_DIM = '#8b8b93'
// A settings card under the pointer: a shade up from the band, its edge a shade up from that.
let CARD_HOVER = '#1c1c20'
let CARD_HOVER_EDGE = '#3b3b42'
const DONE_SVG = BRAND_SVG
  .replace(/#7c6cf0/g, '#2fae62').replace(/#8f7ff0/g, '#3cc472').replace(/#b3a6ff/g, '#7fe0a4')
  .replace(/#c9bdff/g, '#b4f0c8').replace(/#9a86ff/g, '#4fd486')
  .replace('</g></svg>', '<path d="M323 15.5 L330 22 L345 7.5" fill="none" stroke="#0c3a20" stroke-opacity=".8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></g></svg>')
const DONE_ACCENT = '#7fe0a4'
const DONE_BG = '#0f1c15'
// The Updated card: near black, a dim green edge; the green is in its title, the check and the sparkles.
const UPDATED_BG = '#08090a'
const UPDATED_EDGE = '#1f4a33'
// The brand art of the offer card, mirrored to the left and turned green: the landed card keeps its texture and sparkles
// behind the mark and title, while the links on the right stay on near black.
const UPDATED_GLOW_SVG = BRAND_SVG
  .replace('preserveAspectRatio="xMaxYMid slice"', 'preserveAspectRatio="xMinYMid slice"')
  .replace('</defs>', '</defs><g transform="translate(360 0) scale(-1 1)">').replace('</svg>', '</g></svg>')
  .replace(/#7c6cf0/g, '#2f9a5e').replace(/#8f7ff0/g, '#3fae6e').replace(/#b3a6ff/g, '#7fe0a4').replace(/#c9bdff/g, '#a8ecc2').replace(/#9a86ff/g, '#4cbf7c')
  .replace(/stop-opacity="([0-9.]+)"/g, (_m, v: string) => `stop-opacity="${(Number(v) * 0.6).toFixed(3)}"`)
// The Share icon: an arrow leaving a tray, white like the GitHub mark beside it.
const SHARE_MARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16"><path fill="none" stroke="#ffffff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M8 10V1.8M4.8 4.8L8 1.6l3.2 3.2M2.5 8.5v4.8c0 .4.3.7.7.7h9.6c.4 0 .7-.3.7-.7V8.5"/></svg>`
// A thin vertical line between the links on the Updated card.
const DIVIDER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="18" viewBox="0 0 1 18"><rect width="1" height="18" fill="#ffffff" fill-opacity=".16"/></svg>`
// Hover on the near-black card: a light veil (the dark one used elsewhere is invisible here).
const UPDATED_HOVER = '#ffffff1f'
const DONE_EDGE = '#2f7a4c'
// The mark in the done green, for the titles of cards that have landed.
const DONE_MARK_SVG = MARK_SVG.replace(/#7566d8/g, '#2f9a5e').replace(/#a79cf7/g, '#7fe0a4').replace(/#cfc7ff/g, '#c8f4d8')

const JUDGE_SYSTEM = `You choose which Claude model and reasoning effort an agentic assistant (it reads files, runs tools and edits things, not only code) should use for the user's next message. Pick the cheapest pair that will still do the job well.

Models, cheapest first:
- haiku: quick questions, lookups, renames, small edits in one or two files, summaries, chit-chat. It can read files and run tools; pick it for any small, well-defined job.
- sonnet: normal coding, edits across a few files, explanations, writing.
- opus: hard debugging, architecture, large refactors, careful reviews.
- fable: the hardest long-horizon or research-level work.
- mythos: the same model as fable (same strength and price), for organizations Anthropic has verified. Pick it only when Current is mythos and fable would be picked; otherwise pick fable.

Effort: low for quick answers, medium for normal work, high for hard problems, xhigh or max only for very hard ones.

Effort is relative to the model in use ("Current" names it): a stronger model needs less effort for the same job. Opus at medium does about what Sonnet does at high, and Fable (and Mythos, the same model) is stronger again. So for one and the same task pick one step lower on Opus than on Sonnet, and lower still on Fable or Mythos; on Sonnet, go one step higher for hard work than you would on Opus.

Judge the SCOPE and the amount of work, not whether it is code. A short message can ask for a lot: "go through my whole drive and clean it up", "review the entire repo", "migrate everything" are big, multi-step, tool-heavy jobs where mistakes are costly: never low, usually high. Low is only for answers that need no tools and no planning.

If the message answers a question in the assistant's last reply (picks an option, says which one, confirms a plan), judge only the work that answer starts, as the reply describes it, not the length of the answer and not the work done before the question: "B" can mean "build the complicated section B" (high), while "yes" or "no" to one small action ("should I archive this?", "delete the old ones too?") is low, and picking a value for one setting (a log level, a colour, a font) is low. But picking which way to build something ("option 1", "the same shapes", "B") starts that build: judge the build. Approving a whole plan or several steps takes the effort of that plan. A plain "yes", "ok" or "do it" after "Is that OK? Then I'll build X" or "Should I build X?" approves building X: judge X, not the word.

A message that pushes back on, corrects or adds to a plan or claim under discussion continues that work: keep at least the effort that work had, never drop to low for it. Thanks, praise or a closing remark with no new request is low. A question about how to do something, or about effort itself, that needs no tools is low.

If the person asks for deep thought ("think hard", "ultrathink", "be thorough"), pick at least high; if they ask for a quick answer, pick low.

If the message only says to go on with ongoing work ("go", "continue", "next", or the same in any language), keep the current pair. "yes" and "ok" are approvals: judge the work they start.

Reply with JSON only: {"model":"haiku|sonnet|opus|fable|mythos","effort":"low|medium|high|xhigh|max","sure":0.0-1.0 how sure you are of the effort,"why":"at most 6 words, in the user's language"}`

/** Reads `{ model, effort, why }` out of a reply, or nothing when it doesn't hold one. */
export function parseVerdict(text: string): { model: ModelKey; effort: Effort; why: string; sure?: number; handoff?: string } | undefined {
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) return undefined
  let raw: unknown
  try {
    raw = JSON.parse(match[0])
  } catch {
    return undefined
  }
  if (typeof raw !== 'object' || raw === null) return undefined
  const { model, effort, why, sure, handoff } = raw as Record<string, unknown>
  const key = typeof model === 'string' ? model.toLowerCase() : ''
  const found = MODELS.find(m => key === m.key || key === m.id || key.includes(m.key))
  if (!found || !EFFORTS.includes(effort as Effort)) return undefined
  const how = typeof sure === 'number' && sure >= 0 && sure <= 1 ? { sure } : {}
  // Only a reason counts: "handoff":"" or false is no advice.
  const advice = typeof handoff === 'string' && handoff.trim() ? { handoff: handoff.trim().slice(0, 70) } : {}
  return { model: found.key, effort: effort as Effort, why: typeof why === 'string' ? why.slice(0, 60) : '', ...how, ...advice }
}

/**
 * What the judge reads besides the new message: the person's previous message and the assistant's last reply. The
 * reply is kept long and from its end, where a question with options ("A, B or C?") sits: "B" alone looks like a
 * small job, the reply says what B sets off.
 */
async function recentContext($: EngineInterface): Promise<string> {
  return contextFrom(await $.session.messages())
}

/** The context text from the conversation so far: the last user message, short, and the assistant's last reply's end. */
export function contextFrom(messages: readonly { role: string; text: string }[]): string {
  const lastUser = [...messages].reverse().find(m => m.role === 'user' && userText(m.text))
  const lastAssistant = lastAssistantText(messages)
  return [lastUser ? `user: ${userText(lastUser.text).slice(0, 400)}` : '', lastAssistant ? `assistant: ${lastAssistant.slice(-2000)}` : '']
    .filter(Boolean)
    .join('\n')
}

/** The assistant's last reply, or nothing. */
function lastAssistantText(messages: readonly { role: string; text: string }[]): string {
  return [...messages].reverse().find(m => m.role === 'assistant' && m.text.trim())?.text ?? ''
}


// Jev answers typed questions with probabilities; these are the options it picks between.
const JEV_EFFORTS: Record<Effort, string> = {
  low: 'quick answer, no tools, no planning',
  medium: 'normal work: a few tool calls or edits',
  high: 'hard or large multi-step job: many tool calls, costly mistakes',
  xhigh: 'very hard: a long investigation',
  max: 'the hardest research-level work',
}
const JEV_MODELS: Record<ModelKey, string> = {
  haiku: 'trivial questions, lookups, renames, chit-chat',
  sonnet: 'normal coding, edits across a few files, explanations, writing',
  opus: 'hard debugging, architecture, large refactors, careful reviews',
  fable: 'the hardest long-horizon or research-level work',
  mythos: 'the same model as fable, for verified organizations: pick it only when the current model is mythos and fable would be picked',
}
const JEV_TASK =
  'Choose the reasoning effort (and model) an agentic assistant should use for the next user message. It reads files, ' +
  'runs tools and edits things, not only code. Pick the cheapest that still does the job well. Judge the scope and the ' +
  'amount of work, not whether it is code: "go through my whole drive and clean it up" is a big tool-heavy job. ' +
  'Effort is relative to current_model: a stronger model needs less for the same job. Opus at medium does about what ' +
  'Sonnet does at high, so for one task pick one step lower on Opus than on Sonnet. ' +
  'A message that only says to go on ("go", "continue", in any language) keeps the current effort. When the message answers a ' +
  "question in the assistant's last reply (picks an option), judge only the work that answer starts, not its length and " +
  'not the work before the question: yes/no to one small action, or picking a value for one setting (a log level, a colour), is low; picking which way to build something starts that build, so judge the build; ' +
  'approving a whole plan takes the effort of that plan; a plain yes to "Then I will build X" means judge X. Pushing back on or adding to a plan under discussion continues that work: keep its effort, never low. Thanks or a closing remark with no new request is low. A ' +
  'question about how to do something that needs no tools is low. "think hard", "ultrathink" or "be thorough" means ' +
  'at least high; "quick question" means low.'

/** The skill or custom command a typed "/name args" runs, or nothing for the app's own commands and effortless's. */
async function typedSkill($: EngineInterface, text: string): Promise<{ name: string; description: string } | undefined> {
  const name = text.trim().slice(1).split(/\s+/)[0]
  if (!name) return undefined
  const found = (await $.command.list().catch(() => [])).find(c => c.name === name)
  if (!found || !['user', 'plugin', 'mcp'].includes(found.source) || found.plugin === 'effortless') return undefined
  return { name, description: found.description ?? '' }
}

const LEVEL_WORD = '(low|medium|high|xhigh|x-high|extra[- ]high|maximum|max)'
// What may follow the level for it to be an instruction: the end or a mark, with a word that applies the level before it
// at most, or an English word that goes on to the task. Anything else ("max effort jobs fail", "effort: maxで行った
// レビュー", "エフォートは max でいいですか?") talks about the level, and the judge reads it.
const LEVEL_END = '(?=\\s{0,3}(?:(?:please|on|for|to|and|then)\\b|(?:で|に|でお願い|でお願いします|でやって|でやってください|にして|にしてください|please)?\\s{0,3}(?:$|[\\n,、。.!:;])))'
const NAMED_LEVEL = [
  new RegExp(`^(?:please\\s{1,3})?(?:(?:use|with|at)\\s{1,3})?${LEVEL_WORD}\\s{1,3}effort${LEVEL_END}`),
  new RegExp(`^(?:please\\s{1,3})?(?:set\\s{1,3})?(?:effort(?:\\s{1,3}level)?(?=[\\s:=はを])|エフォート|推論の強さ|推論強度)\\s{0,3}(?:[:=はを]|(?:to|at|on)\\b)?\\s{0,3}${LEVEL_WORD}${LEVEL_END}`),
  // The one level whose name means nothing else, on its own.
  new RegExp(`^(xhigh)${LEVEL_END}`),
]
const LEVEL_OF: Record<string, Effort> = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', 'x-high': 'xhigh', 'extra high': 'xhigh', 'extra-high': 'xhigh', max: 'max', maximum: 'max' }

/**
 * The level a prompt asks for by name at its start ("max effort: ...", "effort: high", "エフォートは high で、..."), or
 * nothing. Only the start: a level further on is mostly someone else's (a pasted log, a handoff, "review it with Opus at
 * xhigh"), and a named level runs without the judge and past Max.
 */
export function namedEffort(text: string): Effort | undefined {
  // Longer than any instruction the patterns take, so the cut is never read as the end of the message.
  const head = text.trimStart().slice(0, 200).normalize('NFKC').toLowerCase()
  for (const named of NAMED_LEVEL) {
    const level = head.match(named)?.[1]
    if (level) return LEVEL_OF[level.replace(/\s+/, ' ')]
  }
  return undefined
}

// The whole message, once trimmed of case, width and closing marks. Words of approval ("yes", "ok", "はい", "お願いします",
// "進めて") are left out on purpose: they can start a big job the last reply offered, so the judge reads them. So is
// anything only short: "最新情報に更新して" is nine characters and a whole task.
const FOLLOW_UPS = new Set([
  'go', 'go on', 'continue', 'please continue', 'keep going', 'carry on', 'resume', 'fortsätt',
  '続けて', '続けてください', '続けて下さい', 'つづけて', 'つづけてください', '続けてお願いします', 'そのまま続けて', 'そのまま続けてください',
  '作業を続けて', '作業を続けてください', '続き', '続きを', '続きをお願い', '続きをお願いします', '続きをやって', '続行', '続行して', '続行してください',
])

/** A bare "go on" such as "go", "continue" or "続けて": nothing new is asked. */
export function isFollowUp(text: string): boolean {
  const short = text.trim()
  // Longer than any of them with its marks: a pasted text is not searched.
  if (short.length > 60) return false
  return FOLLOW_UPS.has(short.normalize('NFKC').toLowerCase().replace(/[\s。.!、,~〜]+$/, '').replace(/\s+/g, ' '))
}

/**
 * Whether the assistant's last reply ended on a question ("Should I archive it?", "A, B or C?", "どちらにしますか。"). A
 * short message after one answers it, and the answer can start a small or a big job, so it goes to the judge instead of
 * keeping the effort. A question mark that asked nothing costs one judge call.
 */
export function endsOnQuestion(context: string): boolean {
  const reply = context.split('\nassistant: ').pop() ?? ''
  return context.includes('assistant: ') && /[?？]|か[」』）)]?\s*(?:[。.!！\n]|$)/.test(reply.slice(-400))
}

/** The person's own words: the <system-reminder> blocks the desktop app puts in front of the message taken out. */
export function userText(text: string): string {
  // Only the blocks at the head: one the person pasted further on (a log, a prompt to review) is their words.
  // A block holds no second start tag: one left open does not reach on to a later block's end and take what lies between.
  return text.replace(/^(?:\s*<system-reminder>(?:(?!<system-reminder>)[\s\S])*?<\/system-reminder>)+/, '').trim()
}

/**
 * A long message cut to `max` characters for a judge: its start (where the notes below stand) and its end (where a
 * request under a pasted text stands), a mark between them. Never cuts through a character of two units.
 */
export function clipped(text: string, max: number): string {
  if (text.length <= max) return text
  const mark = '\n[... cut ...]\n'
  const tail = Math.floor(max / 3)
  const head = text.slice(0, max - tail - mark.length).replace(/[\ud800-\udbff]$/, '')
  return `${head}${mark}${text.slice(-tail).replace(/^[\udc00-\udfff]/, '')}`
}

// The notes to the judge stand before the message, not after it: a judge reads a long one cut (see clipped).
/** The message as the judge reads it: images and files it carries are named, since the judge sees only text. */
export function withAttachments(text: string, attachments?: readonly { type: string }[]): string {
  if (!attachments?.length) return text
  const counts = new Map<string, number>()
  for (const a of attachments) counts.set(a.type, (counts.get(a.type) ?? 0) + 1)
  const said = [...counts].map(([type, n]) => `${n} ${type}${n > 1 ? 's' : ''}`).join(', ')
  return `[The message comes with ${said} to look at.]

${text}`
}

/** The message as the judge reads it when it was typed while a task was still running. */
export function withMidTurn(text: string, effort: Effort): string {
  return `[Sent while the assistant was still working on the last task at ${effort} effort. If it adds to, corrects or steers that task, keep ${effort}; judge it on its own only if it is a separate new request.]

${text}`
}
// A lower verdict for a message typed mid-turn, applied when that turn ends (see prompt.submit).
let heldPick: Pick | null = null

/** A short follow-up that keeps the current effort: "go" between two steps, not an answer to a question. */
export function keepsEffort(message: string, context: string): boolean {
  return isFollowUp(message) && !endsOnQuestion(context)
}

/** The TypeSafe key in a ~/.config/jev/.env file's text, the same file the jev-* skills read. */
export function parseJevKey(text: string): string | undefined {
  const value = text.match(/^\s*TYPESAFE_API_KEY\s*=\s*(.*?)\s*$/m)?.[1].replace(/^['"]|['"]$/g, '')
  return value || undefined
}

/**
 * Jev's answer as a verdict. Below even odds on the effort it is unsure, and an unsure call keeps the
 * current effort: that is what a "go" between two steps of work should do.
 */
const UNSURE = 'unsure, keeping'
export function parseJevAnswer(text: string, current: Pick | null): { model: ModelKey; effort: Effort; why: string; sure?: number } | undefined {
  let json: Record<string, unknown>
  try {
    json = JSON.parse(text)
  } catch {
    return undefined
  }
  const answers = (json.answers ?? (json.result as Record<string, unknown> | undefined)?.answers) as
    | Record<string, { choice?: string; confidence?: number; probabilities?: Record<string, number> }>
    | undefined
  const effort = answers?.effort?.choice as Effort | undefined
  if (!effort || !EFFORTS.includes(effort)) return undefined
  const model = MODELS.find(m => m.key === answers?.model?.choice)?.key ?? current?.model ?? 'sonnet'
  const sure = answers?.effort?.confidence ?? answers?.effort?.probabilities?.[effort]
  if (current && typeof sure === 'number' && sure < 0.5) return { model, effort: current.effort, why: UNSURE, sure }
  if (typeof sure !== 'number') return { model, effort, why: '' }
  return { model, effort, why: `${Math.round(sure * 100)}% sure`, sure }
}

let askJevFile: EnvAsk | undefined
// A key was saved from the settings panel into ~/.config/jev/.env: that file wins over an older key in the settings.
let keyFromFile = false
/**
 * The TypeSafe key: from the settings, else TYPESAFE_API_KEY. Only when the person picked the jev judge outright is
 * ~/.config/jev/.env read as well: a mod should not open a file holding a secret it was not asked to use.
 */
async function jevKey($: EngineInterface): Promise<string | undefined> {
  if (config.typesafeKey && !keyFromFile) return config.typesafeKey
  const fromEnv = await envJevKey($)
  if (fromEnv) return fromEnv
  if (config.judge !== 'jev' && !keyFromFile) return undefined
  askJevFile =
    askJevFile ??
    (async () => {
      const home = (await envUserProfile($)) ?? (await envHome($))
      if (!home) return undefined
      const text = await $.fs.read(`${home}/.config/jev/.env`).catch(() => '')
      return parseJevKey(typeof text === 'string' ? text : '')
    })()
  return askJevFile
}

/** A judge's answer. For Jev also how long it took (ms) and the model id the reply named, e.g. jev-1.14.0. */
type Judged = { verdict?: Pick; tokens: number; ms?: number; model?: string }

/** Why a judge the person picked could not answer, in words: what a status code means for them. */
export function judgeFailure(name: string, status: number | 'timeout', body?: string, secret?: string): string {
  if (status === 'timeout') return `${name} did not answer in time`
  const said = failureMessage(body, secret)
  const why = said ? `: ${said}` : ''
  if (status === 401 || status === 403) return `${name} rejected the key (${status})${why}`
  if (status === 402) return `${name} is out of credits (${status})${why}`
  if (status === 429) return `${name} is rate limited (${status})${why}`
  return `${name} failed (${status})${why}`
}
/**
 * The server's own words in a JSON error body ({"detail": "…"}, {"detail": {"message": "…"}} or
 * {"error": {"message": "…"}}), on one short line. Anything else (an HTML page, plain text, a list of
 * validation errors) says nothing, so a proxy's page never lands in a toast. The key is masked in case
 * the server echoes it.
 */
export function failureMessage(body: string | undefined, secret?: string): string | undefined {
  let json: unknown
  try {
    json = JSON.parse(body ?? '')
  } catch {
    return undefined
  }
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined)
  const root = obj(json)
  for (const text of [root?.detail, obj(root?.detail)?.message, obj(root?.error)?.message]) {
    if (typeof text !== 'string') continue
    // Control, zero-width and direction marks would garble the toast and the band.
    let line = text
      .replace(/[\u0000-\u001f\u007f-\u009f­؜᠎​-‏‪-‮⁠-⁯﻿]+|[\u{e0000}-\u{e007f}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[.。]+$/, '')
    // A key too short to be a real one would mask ordinary letters ("k" in "Unknown").
    if (secret && secret.length >= 8) line = line.split(secret).join('…')
    if (!line) continue
    const chars = Array.from(line)
    return chars.length > 120 ? `${chars.slice(0, 119).join('')}…` : line
  }
  return undefined
}
/**
 * What a judge failure is, without the server's words: "Jev failed (400)" for "Jev failed (400): Unknown model".
 * The toast and the closed band go by this, so a server line that changes each time (a retry delay, a request id)
 * does not toast on every prompt or bring a closed band back.
 */
export function failureKind(reason: string): string {
  return reason.split(': ')[0]
}
const warned = new Set<string>()
// Jev failures in a row. One slow or failed answer is often a passing network hiccup, so the band and the toast wait
// for the second failure in a row; an answer the judge waited for starts the count over.
// A reload (a saved setting, an update) starts the count over too; a band already up stays until Jev answers.
let jevFailedInRow = 0
const JUDGE_DOWN_AFTER = 2
/**
 * Once Jev has failed twice in a row, shows the judge-down band, and tells the person once per session and kind of
 * failure that their judge failed and Haiku stands in.
 */
function warnJudge($: EngineInterface, reason: string) {
  void proof($, `judge fallback: ${reason}`)
  jevFailedInRow += 1
  if (jevFailedInRow < JUDGE_DOWN_AFTER) return
  void update($, judgeDown, () => reason).then(() => $.ui.invalidate('ui.render'))
  if (warned.has(failureKind(reason))) return
  warned.add(failureKind(reason))
  $.ui.toast(`effortless: ${reason}. Haiku judges for now.`)
}

/** Which judge the person picked in the plugin's settings, and what it needs. */
export type JudgeConfig = {
  judge: 'auto' | 'haiku' | 'jev'
  typesafeKey: string
  /** A skill or slash command that writes the handoff instead of the built-in prompt, e.g. "session-handoff". */
  handoffSkill: string
  /** What follows the handoff: clear and carry on, clear and wait, or keep the chat and copy the handoff. The handoff
   *  bar opens on the choice made last; this is the first one. */
  handoffAfter: HandoffAfter
  /** The effort slider, -2 (cheaper) to 2 (smarter): tips the judge's close calls that way. */
  bias: number
  /** Auto never goes below this effort. */
  floor: Effort
  /** Auto never goes above this effort. */
  ceiling: Effort
  /** On Fable and Mythos, Auto never goes above this effort instead of the ceiling; same follows the ceiling. */
  fableCeiling: Effort | 'same'
  /** What the person switched off: the footer's handoff button and any of the alert bands. */
  hide: Hideable[]
  /** The swamp band shows once the context fills this share of the window, in percent. */
  swampAt: number
  /** default: the dashboard band above the prompt; minimal: the footer's small buttons and no band. */
  layout: 'default' | 'minimal'
  /** Who writes a compaction's summary: Haiku 5.5 (the default, a fraction of the price) or the chat's own model. */
  compactWith: 'haiku' | 'session'
  /** advised: the dashboard's slot is Compact until Haiku advises a handoff. always: it is always the Handoff button.
   * The minimal footer's ⇥ is always there and only lights up with the advice. */
  handoffButton: 'advised' | 'always'
  /** off, or the share of the compaction window from which an idle chat gets a quick handoff written, which waits for a press to clear and carry on. */
  autoHandoff: AutoHandoff
  /** A prompt the judge calls simple runs on a cheaper model than the chat's (never a dearer one). */
  modelAuto: 'on' | 'off'
  /** on: every subagent the chat sends off gets an effort picked by the judge before it starts. */
  helpers: 'on' | 'off'
  /** The accent colour of everything effortless draws: the brand violet, Claude orange or cherry-blossom rose. */
  theme: ThemeName
  /** auto: light when Claude Code's own theme is light. dark and light fix it. */
  appearance: 'auto' | 'dark' | 'light'
}

/** The swamp thresholds the settings offer, in percent of the context window. */
export const SWAMP_STEPS = [10, 20, 30, 40, 50, 60, 70, 80] as const
export const AUTO_HANDOFF_STEPS = ['off', '40', '50', '60', '70', '80'] as const
export type AutoHandoff = (typeof AUTO_HANDOFF_STEPS)[number]

/** The parts of effortless a person can switch off: the footer's (setup) and the progress bar's (setup, settings).
 * The context (swamp), running-low (hot) and cold-cache alerts can be switched off for good in Customize; the judge-down
 * alert always shows. Each alert also has its own ✕. */
export const HIDEABLE = ['handoff', 'timer', 'reason', 'progress', 'sounds', 'swamp', 'hot', 'cold'] as const
export type Hideable = (typeof HIDEABLE)[number]
// What the app passed to register, so settings kept in the store can be laid over it at session start.
let pluginOptions: Record<string, unknown> = {}
let config: JudgeConfig = {
  judge: 'auto',
  typesafeKey: '',
  handoffSkill: '',
  handoffAfter: 'continue',
  bias: 0,
  floor: 'low',
  ceiling: 'max',
  fableCeiling: 'same',
  hide: ['reason'],
  swampAt: 70,
  layout: 'default',
  compactWith: 'haiku',
  handoffButton: 'advised',
  autoHandoff: 'off',
  modelAuto: 'off',
  helpers: 'off',
  theme: 'violet',
  appearance: 'auto',
}

/** The settings as the engine hands them over (defaults filled in), cleaned to the shape the judge reads. */
export function readConfig(options: unknown): JudgeConfig {
  const o = (options ?? {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const picked = str(o.judge)
  return {
    judge: picked === 'haiku' || picked === 'jev' ? picked : 'auto',
    typesafeKey: str(o.typesafeKey),
    handoffSkill: str(o.handoffSkill).replace(/^\//, ''),
    handoffAfter: (['confirm', 'copy'] as const).find(a => a === str(o.handoffAfter)) ?? 'continue',
    bias: Math.max(-2, Math.min(2, Math.round(Number(str(o.effortBias)) || 0))),
    floor: EFFORTS.includes(str(o.effortFloor) as Effort) ? (str(o.effortFloor) as Effort) : 'low',
    ceiling: EFFORTS.includes(str(o.effortCeiling) as Effort) ? (str(o.effortCeiling) as Effort) : 'max',
    fableCeiling: EFFORTS.includes(str(o.fableEffortCeiling) as Effort) ? (str(o.fableEffortCeiling) as Effort) : 'same',
    swampAt: SWAMP_STEPS.includes(Number(str(o.swampAt)) as (typeof SWAMP_STEPS)[number]) ? Number(str(o.swampAt)) : 70,
    layout: str(o.layout) === 'minimal' ? 'minimal' : 'default',
    compactWith: str(o.compactWith) === 'session' ? 'session' : 'haiku',
    handoffButton: str(o.handoffButton) === 'always' ? 'always' : 'advised',
    // Off unless switched on: it writes a handoff, at a cost, with nobody asking for it.
    // A hand-written 60 or "60%" reads as "60".
    autoHandoff: AUTO_HANDOFF_STEPS.find(s => s === (typeof o.autoHandoff === 'number' ? String(o.autoHandoff) : str(o.autoHandoff).replace(/\s*%$/, '').toLowerCase())) ?? 'off',
    // Off unless switched on: one prompt on another model rewrites the whole chat into that model's cache, which costs
    // more than it saves in a chat that is in use (measured 2026-10-10).
    modelAuto: str(o.modelAuto) === 'on' ? 'on' : 'off',
    helpers: str(o.helpers) === 'on' ? 'on' : 'off',
    theme: THEMES.find(t => t === str(o.theme)) ?? 'violet',
    appearance: (['dark', 'light'] as const).find(a => a === str(o.appearance)) ?? 'auto',
    // The judge's line is off until switched on; an empty string saved from the panel means everything shows.
    hide: (o.hide === undefined ? 'reason' : str(o.hide))
      .split(',')
      .map(part => part.trim())
      .filter((part): part is Hideable => (HIDEABLE as readonly string[]).includes(part)),
  }
}

/** The text the judge reads: the current pair, the last turns and the next message. */
function judgeQuestion(prompt: string, current: Pick | null, context: string): string {
  return [
    current ? `Current: ${current.model} / ${current.effort}` : 'Current: none',
    context ? `Recent conversation:\n${context}` : '',
    `Next message:\n${clipped(prompt, 2000)}`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * Haiku always judges; Jev is the optional quick one. Jev is asked first when a TypeSafe key is found (unless the
 * setting is haiku), and Haiku makes the call whenever Jev is unsure, down or slow. Any judge that fails or takes longer than JEV_TIMEOUT_MS falls back to
 * Haiku, which needs nothing but the session's own login. Never throws.
 */
async function judge($: EngineInterface, prompt: string, current: Pick | null): Promise<Judged> {
  const context = await recentContext($).catch(() => '')
  const key = await judgeJevKey($)
  if (key) {
    const jev = await askJev($, key, prompt, current, context)
    if (jev) return jev.verdict?.why === UNSURE ? haikuAfter($, jev, prompt, current, context) : jev
  }
  return askHaiku($, prompt, current, context)
}

/** The key the judge sends Jev, or nothing when the judge asks Haiku alone. */
async function judgeJevKey($: EngineInterface): Promise<string | undefined> {
  return config.judge !== 'haiku' ? await jevKey($).catch(() => undefined) : undefined
}

/** Jev was unsure: Haiku makes the call, and both judges' tokens count. */
async function haikuAfter($: EngineInterface, jev: Judged, prompt: string, current: Pick | null, context: string): Promise<Judged> {
  const haiku = await askHaiku($, prompt, current, context)
  return haiku.verdict ? { verdict: haiku.verdict, tokens: haiku.tokens + jev.tokens } : jev
}

/** The model id a System One reply names (jev-1.14.0), or nothing when it names none that looks like one. */
export function jevModelOf(text: string): string | undefined {
  try {
    const model = (JSON.parse(text) as { model?: unknown }).model
    return typeof model === 'string' && /^[\w.-]{1,40}$/.test(model) ? model : undefined
  } catch {
    return undefined
  }
}

/**
 * Jev on TypeSafe: an answer, or nothing when it fails, is unsure of its own format or takes longer than the judge
 * waits. The answer says how long it took and which model answered. A test from the settings panel passes `test`:
 * it waits longer, takes the reason of a failure for its own line instead of the toast and the judge-down band, and
 * clears that band only with an answer the judge itself would have waited for, to the key the judge uses (`isJudgeKey`).
 * Only this call's failure lands there, not one of the judge that runs beside it. `waitMs` replaces the test's longer wait.
 */
async function askJev($: EngineInterface, key: string, prompt: string, current: Pick | null, context: string, test?: { reason?: string; isJudgeKey?: boolean; waitMs?: number }): Promise<Judged | undefined> {
  const waitMs = test ? (test.waitMs ?? JEV_TEST_TIMEOUT_MS) : JEV_TIMEOUT_MS
  const warn = (reason: string) => (test ? (test.reason = reason) : warnJudge($, reason))
  try {
    const url = (await envJevUrl($)) ?? JEV_URL
    // Timed from here, where the wait below starts too.
    const start = await $.clock.now()
    // A stalled endpoint must not hold the prompt: after waitMs the judge falls through to Haiku.
    const res = await Promise.race([
      $.http.fetch(url, {
        method: 'POST',
        timeoutMs: waitMs + JEV_CANCEL_MARGIN_MS,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: 'jev-latest',
          state: {
            task: JEV_TASK,
            current_model: current?.model ?? null,
            current_effort: current?.effort ?? null,
            recent_conversation: context,
            next_message: clipped(prompt, 4000),
          },
          questions: {
            effort: { type: 'choice', instructions: 'Which effort fits the next message?', criteria: JEV_EFFORTS },
            model: { type: 'choice', instructions: 'Which model fits the next message?', criteria: JEV_MODELS },
          },
        }),
      }),
      $.clock.sleep(waitMs).then(() => {
        throw JEV_TIMED_OUT
      }),
    ])
    const ms = (await $.clock.now()) - start
    if (!res.ok) warn(judgeFailure('Jev', res.status, res.text, key))
    const verdict = res.ok ? parseJevAnswer(res.text, current) : undefined
    if (verdict) {
      let used = 0
      try {
        const usage = (JSON.parse(res.text) as { usage?: { input_tokens?: number; output_tokens?: number } }).usage
        used = (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0)
      } catch {
        // No usage in the reply: counted as 0.
      }
      // A test answer proves nothing about the real judge when it was slower than the judge waits, or came with a key
      // the judge does not use (one pasted and not saved): the band and the count stay.
      if (!test || (test.isJudgeKey && ms <= JEV_TIMEOUT_MS)) {
        jevFailedInRow = 0
        if (await read($, judgeDown)) await update($, judgeDown, () => null)
      }
      return { verdict: { ...verdict, by: 'jev' }, tokens: used, ms, model: jevModelOf(res.text) }
    }
  } catch (error) {
    // Jev down or slow: fall through to Haiku, and say so.
    warn(error === JEV_TIMED_OUT ? judgeFailure('Jev', 'timeout') : 'Jev could not be reached')
  }
  return undefined
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/**
 * The Test line for an answer from Jev: how long it took and which model answered. An answer slower than the judge
 * waits is a failure, since the real judge would have given up on it: "Jev answered in 4.2 s (jev-1.14.0), over the 3 s limit".
 */
export function jevTested(said: string, j: { ms?: number; model?: string }): { ok: boolean; text: string } {
  const ms = j.ms ?? 0
  const model = j.model ? ` (${j.model})` : ''
  // Rounded up, so an answer just past the limit never reads "3.0 s ... over the 3 s limit".
  if (ms > JEV_TIMEOUT_MS) return { ok: false, text: `Jev answered in ${seconds(Math.ceil(ms / 100) * 100)}${model}, over the ${JEV_TIMEOUT_MS / 1000} s limit` }
  return { ok: true, text: `${said} in ${seconds(ms)}${model}` }
}

/** The prompt a judge test sends: small and plain, so any working judge answers it. */
const JUDGE_TEST_PROMPT = 'rename one variable in a single file'

/** Asks the judge picked in the panel (its unsaved key, URL and model included) one sample prompt, and says in a line
 * whether it answered, with what and how fast, or why not. Never falls back to Haiku: the point is the judge itself. */
async function testJudge($: EngineInterface, judgeKind: string, draftKey: string): Promise<{ ok: boolean; text: string }> {
  const start = await $.clock.now()
  const took = async () => `${(((await $.clock.now()) - start) / 1000).toFixed(1)} s`
  const said = (name: string, j: Judged | undefined) =>
    j?.verdict?.why === UNSURE ? `${name} answered, unsure on the sample` : `${name} answered: ${j?.verdict?.effort}`
  try {
    if (judgeKind === 'jev' || judgeKind === 'auto') {
      const key = parseJevKey(draftKey) ?? (draftKey.trim() || undefined) ?? (await jevKey($).catch(() => undefined)) ?? (await typesafeKeyAnywhere($).catch(() => undefined))
      if (!key && judgeKind === 'jev') return { ok: false, text: 'No TypeSafe key found' }
      if (key) {
        // Waits longer than the judge does, so a slow Jev shows how slow it is and a dead one still says so.
        // The key the judge itself would send: only an answer to that one may clear the judge-down band.
        const judgeKey = await judgeJevKey($)
        const isJudgeKey = key === judgeKey
        const tested: { reason?: string; isJudgeKey?: boolean } = { isJudgeKey }
        const j = await askJev($, key, JUDGE_TEST_PROMPT, null, '', tested)
        if (j?.verdict) {
          const result = jevTested(said('Jev', j), j)
          // Answered, but the judge sends another key (this one is pasted and not saved, or another one wins): the band
          // stays, and the line says why. Not said where the judge has no key yet, as when Jev is being added.
          return result.ok && judgeKey !== undefined && !isJudgeKey ? { ok: true, text: `${result.text} · not the key the judge uses` } : result
        }
        const reason = tested.reason ?? 'Jev gave no usable answer'
        return { ok: false, text: reason === judgeFailure('Jev', 'timeout') ? `${reason} (waited ${seconds(JEV_TEST_TIMEOUT_MS)})` : reason }
      }
    }
    const h = await askHaiku($, JUDGE_TEST_PROMPT, null, '')
    return h.verdict ? { ok: true, text: `${said('Haiku', h)} in ${await took()}` } : { ok: false, text: 'Haiku gave no answer' }
  } catch (error) {
    return { ok: false, text: String(error).slice(0, 80) }
  }
}

/** How long the judge waits for Haiku's answer. */
const HAIKU_TIMEOUT_MS = 6000
/** Haiku through the session's own login: the judge that needs no key, and the fallback for the others. */
async function askHaiku($: EngineInterface, prompt: string, current: Pick | null, context: string): Promise<Judged> {
  const used = lastContext && lastContext.window ? `Context used: ${Math.round(lastContext.percent)}% of the window` : ''
  const asked = [judgeQuestion(prompt, current, context), used].filter(Boolean).join('\n\n')
  const ask = (model: string) => $.model.complete({ model, system: JUDGE_SYSTEM, prompt: asked, maxTokens: 160, effort: 'low', timeoutMs: HAIKU_TIMEOUT_MS })
  // Haiku 5.5 by name: Claude Code builds that predate it map the plain alias to Haiku 4.5, at ten times the price.
  // Where 5.5 does not answer, the alias stands in, unless the time ran out ('aborted'): the prompt is held meanwhile, and
  // a slow Haiku would be as slow by its other name.
  let r = await ask(COMPACT_MODEL)
  if (!r.isAnswered && r.reason !== 'aborted') r = await ask('haiku')
  const verdict = r.isAnswered ? parseVerdict(r.text) : undefined
  const tokens = r.isAnswered && r.usage ? r.usage.input_tokens + r.usage.output_tokens : 0
  return { verdict: verdict && { ...verdict, by: 'haiku' }, tokens }
}

// Whether a fresh chat would now serve better than carrying on: Haiku's call, whatever judge picks the effort. It runs
// from HANDOFF_CHECK_FROM percent of context, every HANDOFF_CHECK_EVERY messages, so it costs a cent now and then. It
// reads more than the effort judge: what the chat was for, the trail of topics, the last turns, the context and the cache.
const HANDOFF_CHECK_FROM = 30
const HANDOFF_CHECK_EVERY = 2
const HANDOFF_SYSTEM = `You decide whether the person should hand off now: start a fresh chat that carries over a short summary, instead of carrying on in this one. You are shown what the chat was for, the trail of what the person asked, the last turns, the next message, how full the context is and whether the cache is cold.

Say yes only for a clear reason: the task just finished and the next message is something else, the topic has changed so the old context is dead weight, the chat keeps going in circles on the same problem, or a long chat now holds so much unrelated history that a clean start would be sharper. A normal next step of the same work is never a reason, a long chat by itself is not one, and neither is a high context share when the work is going well. When unsure, say no: a wrong yes costs the person more than a missed one.

Reply with JSON only: {"handoff":"reason of at most 8 words, in the person's language"} for yes, or {"handoff":null} for no.`

/** What the handoff check reads: the chat's purpose, a trail of the person's messages, the last reply's end. */
export function handoffEvidence(messages: readonly { role: string; text: string }[], next: string, percent: number, cold: boolean): string {
  const asked = messages.filter(m => m.role === 'user').map(m => userText(m.text)).filter(Boolean)
  const first = asked[0]?.slice(0, 500) ?? ''
  const trail = asked.slice(-8, -1).map(t => `- ${t.slice(0, 160).replace(/\s+/g, ' ')}`)
  const reply = lastAssistantText(messages).slice(-700)
  return [
    first ? `What the chat was for (first message):\n${first}` : '',
    trail.length ? `Trail of earlier messages:\n${trail.join('\n')}` : '',
    reply ? `The assistant's last reply (its end):\n${reply}` : '',
    `Next message:\n${next.slice(0, 600)}`,
    `Context used: ${Math.round(percent)}% of the window; ${asked.length} messages so far; the cache is ${cold ? 'cold' : 'warm'}.`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Reads Haiku's answer: a reason, or null for no (anything unreadable is no). */
export function parseHandoffAnswer(text: string): string | null {
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) return null
  try {
    const { handoff } = JSON.parse(match[0]) as { handoff?: unknown }
    return typeof handoff === 'string' && handoff.trim() ? handoff.trim().slice(0, 70) : null
  } catch {
    return null
  }
}

let promptsSinceHandoffCheck = 0
/** Called with each message the person sends. Sets or clears the advice; never throws, never holds the message. */
async function checkHandoff($: EngineInterface, next: string) {
  const percent = lastContext?.percent ?? 0
  if (percent < HANDOFF_CHECK_FROM) {
    promptsSinceHandoffCheck = 0
    if ((await read($, handoffAdvice)) !== null) {
      await update($, handoffAdvice, () => null)
      $.ui.invalidate('ui.render')
    }
    return
  }
  if (agentsLive > 0) return
  promptsSinceHandoffCheck++
  if (promptsSinceHandoffCheck < HANDOFF_CHECK_EVERY) return
  promptsSinceHandoffCheck = 0
  try {
    const evidence = handoffEvidence(await $.session.messages(), next, percent, (await cacheMinutes($)) === 0 && cacheExpires > 0)
    const ask = (model: string) => $.model.complete({ model, system: HANDOFF_SYSTEM, prompt: evidence, maxTokens: 60, effort: 'low', timeoutMs: 8000 })
    let r = await ask(COMPACT_MODEL)
    if (!r.isAnswered) r = await ask('haiku')
    if (!r.isAnswered) return
    const reason = parseHandoffAnswer(r.text)
    void proof($, `handoff check at ${Math.round(percent)}%: ${reason ?? 'no'}`)
    if (reason !== (await read($, handoffAdvice))) {
      await update($, handoffAdvice, () => reason)
      $.ui.invalidate('ui.render')
    }
  } catch {
    // A failed check changes nothing.
  }
}

// The judge benchmark (/effortless bench): labelled prompts in bench/judge-cases.json, each run through the same
// pipeline a real prompt takes (a bare "go on" keeps the current effort, anything else goes to a judge).
export type BenchCase = { id: string; kind: string; holdout?: boolean; current: Pick; context?: string; message: string; ok: Effort[] }
export type BenchAnswer = { id: string; judge: string; effort?: Effort; by?: string; why?: string; sure?: number; model?: ModelKey; ms: number; tokens: number }

/** Where an answer lands against the labels: right, too low (risks quality), too high (wastes), or no answer. */
export function benchGrade(c: BenchCase, effort: Effort | undefined): 'hit' | 'under' | 'over' | 'none' {
  if (!effort) return 'none'
  if (c.ok.includes(effort)) return 'hit'
  const rank = EFFORTS.indexOf(effort)
  return rank < Math.min(...c.ok.map(e => EFFORTS.indexOf(e))) ? 'under' : 'over'
}

/** The benchmark's table: per judge the share it got right, how it missed, and how fast it was; then per kind. */
export function benchReport(cases: BenchCase[], answers: BenchAnswer[]): string {
  const byId = new Map(cases.map(c => [c.id, c]))
  const judges = [...new Set(answers.map(a => a.judge))]
  const kinds = [...new Set(cases.map(c => c.kind))]
  const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '-')
  const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b)
    return s.length ? s[Math.floor(s.length / 2)] : 0
  }
  const lines = ['| Judge | Right | Too low | Too high | No answer | Median ms |', '| --- | --- | --- | --- | --- | --- |']
  for (const j of judges) {
    const mine = answers.filter(a => a.judge === j)
    const g = mine.map(a => benchGrade(byId.get(a.id)!, a.effort))
    const n = (k: string) => g.filter(x => x === k).length
    const asked = mine.filter(a => a.ms > 0).map(a => a.ms)
    lines.push(`| ${j} | ${pct(n('hit'), g.length)} | ${n('under')} | ${n('over')} | ${n('none')} | ${asked.length ? median(asked) : '-'} |`)
  }
  // The held-out cases were never tuned against: the honest score. The rest shaped the judge prompts.
  const sets = [
    ['tuned on', cases.filter(c => !c.holdout)],
    ['held out', cases.filter(c => c.holdout)],
  ] as const
  lines.push('', `| Set (cases) | ${judges.join(' | ')} |`, `| --- | ${judges.map(() => '---').join(' | ')} |`)
  for (const [name, set] of sets) {
    if (!set.length) continue
    const ids = set.map(c => c.id)
    const cells = judges.map(j => {
      const mine = answers.filter(a => a.judge === j && ids.includes(a.id))
      return pct(mine.filter(a => benchGrade(byId.get(a.id)!, a.effort) === 'hit').length, mine.length)
    })
    lines.push(`| ${name} (${set.length}) | ${cells.join(' | ')} |`)
  }
  lines.push('', `| Kind (cases) | ${judges.join(' | ')} |`, `| --- | ${judges.map(() => '---').join(' | ')} |`)
  for (const k of kinds) {
    const ids = cases.filter(c => c.kind === k).map(c => c.id)
    const cells = judges.map(j => {
      const mine = answers.filter(a => a.judge === j && ids.includes(a.id))
      return pct(mine.filter(a => benchGrade(byId.get(a.id)!, a.effort) === 'hit').length, mine.length)
    })
    lines.push(`| ${k} (${ids.length}) | ${cells.join(' | ')} |`)
  }
  // Does "unsure" predict a miss? The Smarter lean and the cheaper-model guard both act on it, so it is measured here.
  const judged = judges.filter(j => !j.startsWith('always'))
  const sureLines = ['', '| Judge | Sure when right | Sure when wrong | Misses under 65% sure | Misses under 85% sure | Answers under 65% | Answers under 85% |', '| --- | --- | --- | --- | --- | --- | --- |']
  for (const j of judged) {
    const mine = answers.filter(a => a.judge === j && a.effort && typeof a.sure === 'number')
    if (!mine.length) continue
    const wrong = mine.filter(a => benchGrade(byId.get(a.id)!, a.effort) !== 'hit')
    const right = mine.filter(a => benchGrade(byId.get(a.id)!, a.effort) === 'hit')
    const avg = (xs: BenchAnswer[]) => (xs.length ? `${Math.round((xs.reduce((t, a) => t + a.sure!, 0) / xs.length) * 100)}%` : '-')
    const under = (xs: BenchAnswer[], t: number) => xs.filter(a => a.sure! < t).length
    sureLines.push(`| ${j} (${mine.length} with a score) | ${avg(right)} | ${avg(wrong)} | ${under(wrong, 0.65)} of ${wrong.length} | ${under(wrong, 0.85)} of ${wrong.length} | ${under(mine, 0.65)} | ${under(mine, 0.85)} |`)
  }
  const pickLines = ['', '| Judge | Haiku | Sonnet | Opus | Other |', '| --- | --- | --- | --- | --- |']
  for (const j of judged) {
    const mine = answers.filter(a => a.judge === j && a.model)
    if (!mine.length) continue
    const n = (k: string) => mine.filter(a => a.model === k).length
    pickLines.push(`| ${j} | ${n('haiku')} | ${n('sonnet')} | ${n('opus')} | ${mine.length - n('haiku') - n('sonnet') - n('opus')} |`)
  }
  lines.push(...(sureLines.length > 3 ? sureLines : []), ...(pickLines.length > 3 ? pickLines : []))
  // A judge that fell back to Haiku (it failed, or was unsure) is scored on Haiku's answers: said, so a dead key shows.
  const via = judged.flatMap(j => {
    const mine = answers.filter(a => a.judge === j && a.ms > 0)
    const other = mine.filter(a => a.by && a.by !== j).length
    return other ? [`- ${j}: ${other} of ${mine.length} answers came from ${[...new Set(mine.filter(a => a.by && a.by !== j).map(a => a.by))].join('/')}`] : []
  })
  if (via.length) lines.push('', 'Fallbacks:', ...via)
  const misses = answers
    .filter(a => !a.judge.startsWith('always') && benchGrade(byId.get(a.id)!, a.effort) !== 'hit')
    .map(a => `- ${a.judge}${a.by && a.by !== a.judge ? ` (via ${a.by})` : ''} ${a.id}: said ${a.effort ?? 'nothing'}${a.why ? ` (${a.why})` : ''}, wanted ${byId.get(a.id)!.ok.join('/')}: "${byId.get(a.id)!.message.slice(0, 60)}"`)
  return [...lines, '', 'Misses:', ...(misses.length ? misses : ['- none'])].join('\n')
}

/** Runs every case through each available judge, a few at a time, and returns the answers. */
async function runBench($: EngineInterface, cases: BenchCase[]): Promise<BenchAnswer[]> {
  const key = await typesafeKeyAnywhere($).catch(() => undefined)
  const judges: [string, (c: BenchCase) => Promise<Judged | undefined>][] = [
    ['haiku', c => askHaiku($, c.message, c.current, c.context ?? '')],
  ]
  if (key)
    judges.push([
      'jev',
      async c => {
        // The judge's wait, and its outcome stays in the bench: a key the judge may not use neither raises nor clears the
        // judge-down band.
        const jev = await askJev($, key, c.message, c.current, c.context ?? '', { waitMs: JEV_TIMEOUT_MS })
        if (!jev) return askHaiku($, c.message, c.current, c.context ?? '')
        return jev.verdict?.why === UNSURE ? haikuAfter($, jev, c.message, c.current, c.context ?? '') : jev
      },
    ])
  const answers: BenchAnswer[] = []
  // Baselines: what a fixed effort would score on the same labels.
  for (const fixed of ['medium', 'high'] as Effort[])
    for (const c of cases) answers.push({ id: c.id, judge: `always ${fixed}`, effort: fixed, ms: 0, tokens: 0 })
  const jobs = judges.flatMap(([name, ask]) => cases.map(c => ({ name, ask, c })))
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const { name, ask, c } = jobs[next++]
      // The mod never asks a judge about a bare "go on": it keeps the current effort.
      if (keepsEffort(c.message, c.context ?? '')) {
        answers.push({ id: c.id, judge: name, effort: c.current.effort, ms: 0, tokens: 0 })
        continue
      }
      const started = await $.clock.now()
      const got = await ask(c).catch(() => undefined)
      answers.push({ id: c.id, judge: name, effort: got?.verdict?.effort, by: got?.verdict?.by, why: got?.verdict?.why, sure: got?.verdict?.sure, model: got?.verdict?.model, ms: (await $.clock.now()) - started, tokens: got?.tokens ?? 0 })
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  return answers
}

function keyOf(id: string): ModelKey | undefined {
  return MODELS.find(m => id.includes(m.key))?.key
}

/** Records the model the session now runs; the pick follows it, so the band never shows a stale one. */
async function modelIs($: EngineInterface, id: string) {
  const pause = !cacheSafe(id) && keyOf(id) !== 'haiku'
  if (pause !== (await read($, paused))) await update($, paused, () => pause)
  const key = keyOf(id)
  if (!key || key === (await read($, model))) return
  await update($, model, () => key)
  // The engine's effort can differ per model, so a change across a switch is not the person's doing;
  // and a model turned down earlier may be suggested again.
  engineEffort = undefined
  declined = null
  // Another model may compact at another size: its window is read afresh, now rather than at the next tick.
  compactWindow = undefined
  void checkSwamp($).catch(() => undefined)
  // Only the model is stamped on, past choose: still the pick kept from the last chat, so the app's effort may still
  // win over it at the first request (see takesApp). Stamped on the pick as it is when written, not as read before.
  let stamped = null as Pick | null
  await update($, pick, p => (p && p.model !== key ? (stamped = { ...p, model: key }) : p))
  if (stamped) await $.store.set('pick', stamped).catch(() => undefined)
  if ((await read($, suggestion)) === key) await update($, suggestion, () => null)
}

async function sessionModel($: EngineInterface): Promise<ModelKey> {
  const id = await $.session.model()
  return MODELS.find(m => id.includes(m.key))?.key ?? 'sonnet'
}


// Proof log: every verdict, /effort and request effort, written to EFFORTLESS_LOG, or to
// %TEMP%/effortless-proof.log while the mod is loaded from a dev-mods folder. Off otherwise.
const proofLines: string[] = []
// An environment variable does not change while the session runs, so each one is asked for once. The
// engine wants the name spelled out in every $.env.get call, hence one small getter per variable.
type EnvAsk = Promise<string | undefined> | undefined
let askLog: EnvAsk
let askTemp: EnvAsk
let askTmpdir: EnvAsk
let askModelUi: EnvAsk
let askJevUrl: EnvAsk
let askJevKey: EnvAsk
let askUserProfile: EnvAsk
let askHome: EnvAsk
let askConfigDir: EnvAsk
const envLog = ($: EngineInterface) => (askLog = askLog ?? $.env.get('EFFORTLESS_LOG'))
const envTemp = ($: EngineInterface) => (askTemp = askTemp ?? $.env.get('TEMP'))
const envTmpdir = ($: EngineInterface) => (askTmpdir = askTmpdir ?? $.env.get('TMPDIR'))
const envModelUi = ($: EngineInterface) => (askModelUi = askModelUi ?? $.env.get('EFFORTLESS_MODEL_UI'))
const envJevUrl = ($: EngineInterface) => (askJevUrl = askJevUrl ?? $.env.get('JEV_URL'))
const envJevKey = ($: EngineInterface) => (askJevKey = askJevKey ?? $.env.get('TYPESAFE_API_KEY'))
const envUserProfile = ($: EngineInterface) => (askUserProfile = askUserProfile ?? $.env.get('USERPROFILE'))
const envHome = ($: EngineInterface) => (askHome = askHome ?? $.env.get('HOME'))
const envConfigDir = ($: EngineInterface) => (askConfigDir = askConfigDir ?? $.env.get('CLAUDE_CONFIG_DIR'))

async function proofPath($: EngineInterface): Promise<string | undefined> {
  const named = await envLog($)
  if (named) return named
  if (!$.plugin.root.replace(/\\/g, '/').includes('/dev-mods/')) return undefined
  const tmp = (await envTemp($)) ?? (await envTmpdir($)) ?? '/tmp'
  return `${tmp}/effortless-proof.log`
}
async function proof($: EngineInterface, line: string) {
  const path = await proofPath($).catch(() => undefined)
  if (!path) return
  proofLines.push(`${new Date().toISOString()} ${line}`)
  await $.fs.write(path, proofLines.slice(-200).join('\n') + '\n').catch(() => undefined)
}

// The effort the engine itself last asked for on the main loop (the app's setting; this mod only
// rewrites the request, never the setting). It changing means the person set it (the app's Effort
// control, their own /effort): that wins and Auto goes off.
let engineEffort: string | undefined
// The pick was carried over from the last chat (the store), not made in this one: the app's effort may overrule it.
let pickCarried = false
// The last main-chat request, for /effortless debug: what the app asked for and what the mod sent instead, if anything.
let lastRequest: { index: number; appModel: string; appEffort: unknown; model: string; effort: unknown; at: number } | null = null
// The slash command this mod last typed into the prompt box.
let lastTyped = ''
// The toast about pressing Enter is shown once; on every click it is only noise.
let toldAboutEnter = false
let lastFooter = ''
// A model the person turned down; not suggested again until they pick something else.
let declined: ModelKey | null = null

/**
 * Types a slash command into the prompt box for the person to send with Enter. A command the person
 * sends is read by the app itself, so its own Model and Effort controls follow; one the mod runs
 * inside the engine is not. Never overwrites a draft: returns false when the box is not empty.
 */
async function typeCommand($: EngineInterface, text: string): Promise<boolean> {
  try {
    const draft = (await $.prompt.read()).text.trim()
    // A draft of your own is never overwritten; the mod's own earlier command is replaced.
    if (draft !== '' && draft !== lastTyped) return false
    const filled = await $.prompt.fill({ text })
    if (filled.isFilled) lastTyped = text
    if (filled.isFilled && !toldAboutEnter) {
      toldAboutEnter = true
      $.ui.toast(`Press Enter to send ${text} so the app's own control follows`)
    }
    return filled.isFilled
  } catch {
    return false
  }
}

/** What a command that seems not to have run answered, for a toast: the first line of its text, else that nothing shows
 * it ran. */
function commandSaid(result: { text?: string } | undefined, command: string): string {
  const line = (result?.text ?? '').trim().split('\n')[0]?.trim() ?? ''
  return line === '' ? `nothing shows that ${command} ran` : line.slice(0, 120)
}

/** What /model is given for a model: its alias, or the full id for Mythos, which Claude Code has no alias for. */
export function modelArg(model: ModelKey): string {
  return model === 'mythos' ? (MODELS.find(m => m.key === model)?.id ?? model) : model
}

// The model the app last said it switched to (PostModelSwitch): heard before /model returns, where the session's own
// answer can still be the old one for a moment.
let switchedTo = ''
// What switched it: 'command' for a /model, else a resumed chat's own model, an automatic change, a picker.
let switchedBy: string | undefined

/** Whether the session runs that model now. /model that returns is no proof: another mod's hook can answer it without
 * running it, and the app's own answer to a model it refuses is a text too. An id that names no family (a custom one)
 * is taken for it when it is not the one from `before`; one that cannot be read tells nothing and is let pass. */
async function runsModel($: EngineInterface, model: ModelKey, before: string): Promise<boolean> {
  const isIt = (id: string) => id === '' || (keyOf(id) ? keyOf(id) === model : id !== before)
  // The app's own word for a switch: an alias may be set to a model of another family.
  if (switchedBy === 'command' || (switchedTo !== '' && isIt(switchedTo))) return true
  if (isIt(await $.session.model().catch(() => ''))) return true
  await $.clock.sleep(300)
  return isIt(await $.session.model().catch(() => ''))
}

/** A model change reloads the context, so it only happens when the person says yes. */
async function switchModel($: EngineInterface, model: ModelKey) {
  try {
    const before = await $.session.model().catch(() => '')
    switchedTo = ''
    switchedBy = undefined
    const said = await $.command.run({ command: 'model', args: modelArg(model) })
    if (!(await runsModel($, model, before))) {
      $.ui.toast(`effortless: the model was not switched (${commandSaid(said, '/model')})`)
      return
    }
    declined = null
    await update($, suggestion, () => null)
    const current = await read($, pick)
    if (current) await choose($, { ...current, model })
  } catch {
    $.ui.toast('Could not switch the model right now')
  }
}

/**
 * The tally in its current shape. A hot reload keeps the state an older version wrote ({ requests, actual,
 * baseline } before 0.2.0), so every read goes through this.
 */
export function asSpent(t: unknown): Spent {
  const v = (t ?? {}) as Partial<Spent>
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)
  const judged = (v.judge ?? {}) as Partial<Spent['judge']>
  return {
    prompts: num(v.prompts),
    requests: num(v.requests),
    input: num(v.input),
    write: num(v.write),
    read: num(v.read),
    out: num(v.out),
    byEffort: v.byEffort && typeof v.byEffort === 'object' ? v.byEffort : {},
    judge: { jev: num(judged.jev), haiku: num(judged.haiku), ms: num(judged.ms), tokens: num(judged.tokens) },
    moved: num(v.moved),
    redone: num(v.redone),
    helpers: {
      runs: v.helpers?.runs && typeof v.helpers.runs === 'object' ? v.helpers.runs : {},
      requests: num(v.helpers?.requests),
      cost: num(v.helpers?.cost),
    },
  }
}

/** A request's tokens weighted by price, in input-token terms (see WEIGHT). */
export function weighted(usage: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }): number {
  return (
    (usage.input_tokens ?? 0) * WEIGHT.input +
    (usage.cache_creation_input_tokens ?? 0) * WEIGHT.write +
    (usage.cache_read_input_tokens ?? 0) * WEIGHT.read +
    (usage.output_tokens ?? 0) * WEIGHT.out
  )
}

/** Adds one request Auto steered: every kind of token it used, under the effort it ran at. */
async function tally(
  $: EngineInterface,
  effort: Effort,
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null },
) {
  const cached = usage.cache_read_input_tokens ?? 0
  const write = usage.cache_creation_input_tokens ?? 0
  const cost = usage.input_tokens * WEIGHT.input + write * WEIGHT.write + cached * WEIGHT.read + usage.output_tokens * WEIGHT.out
  await update($, saved, old => {
    const t = asSpent(old)
    const bucket = t.byEffort[effort] ?? { prompts: 0, cost: 0 }
    return {
      ...t,
      requests: t.requests + 1,
      input: t.input + usage.input_tokens,
      write: t.write + write,
      read: t.read + cached,
      out: t.out + usage.output_tokens,
      byEffort: { ...t.byEffort, [effort]: { ...bucket, cost: bucket.cost + cost } },
    }
  })
}

/** Counts one prompt Auto judged: under its effort, and what the judge took. */
async function countPrompt($: EngineInterface, effort: Effort | undefined, by: Pick['by'] | undefined, ms: number, judgeTokens: number) {
  await update($, saved, old => {
    const t = asSpent(old)
    const judged = {
      jev: t.judge.jev + (by === 'jev' ? 1 : 0),
      haiku: t.judge.haiku + (by === 'haiku' ? 1 : 0),
      ms: t.judge.ms + ms,
      tokens: t.judge.tokens + judgeTokens,
    }
    if (!effort) return { ...t, judge: judged }
    const bucket = t.byEffort[effort] ?? { prompts: 0, cost: 0 }
    return { ...t, judge: judged, prompts: t.prompts + 1, byEffort: { ...t.byEffort, [effort]: { ...bucket, prompts: bucket.prompts + 1 } } }
  })
}

/** The cache lifetime a response's writes got, when it says; nothing when it wrote nothing or does not say. */
export function cacheTtlOf(usage: unknown): keyof typeof CACHE_TTL | undefined {
  const c = (usage as { cache_creation?: { ephemeral_1h_input_tokens?: number; ephemeral_5m_input_tokens?: number } } | null)
    ?.cache_creation
  if ((c?.ephemeral_1h_input_tokens ?? 0) > 0) return '1h'
  if ((c?.ephemeral_5m_input_tokens ?? 0) > 0) return '5m'
  return undefined
}

/** Most of the prompt came from the cache: it was still warm. */
export function mostlyCached(usage: unknown): boolean {
  const u = (usage ?? {}) as { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
  const read_ = u.cache_read_input_tokens ?? 0
  const all = read_ + (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
  return all > 0 && read_ / all > 0.5
}

/** Save mode on or off: Auto stays at medium or below until the limit resets. The hot band's button and
 *  /effortless save. Says what it did. */
async function toggleSave($: EngineInterface): Promise<string> {
  const saving = (await read($, saveUntil)) !== null
  const heat = await read($, hot)
  const until = heat?.resetsAt ? new Date(heat.resetsAt).getTime() : (await $.clock.now()) + 5 * 3600_000
  await update($, saveUntil, () => (saving ? null : until))
  return saving ? 'save mode off' : 'save mode on, Auto stays at medium or below until the limit resets'
}

/** Below this a cold cache costs too little to warn about: the next message rereads the chat at full price once. A chat
 * that compacts sooner (a 1M model near 400k) never gets that far, so there it is half the window it compacts at. */
const COLD_MIN_TOKENS = 400_000
function coldMinTokens(): number {
  // Only the window read for the model the last usage reading was for.
  const held = compactWindow && compactWindow.modelWindow === lastModelWindow ? compactWindow : undefined
  const at = held?.at
  return held && at !== undefined && at < held.modelWindow ? Math.min(COLD_MIN_TOKENS, Math.floor(at / 2)) : COLD_MIN_TOKENS
}

/** The context's tokens when the cold band is worth showing: the cache is cold, the band not closed, and the chat big
 * enough that rereading it matters. Null otherwise, and while the size is not known yet. */
async function coldWorth($: EngineInterface, left = read($, cacheLeft)): Promise<number | null> {
  if ((await left) !== 0 || config.hide.includes('cold') || (await read($, isColdHidden))) return null
  // Not while a subagent is at work: Compact or Handoff would pull the chat from under it.
  if (agentsLive > 0) return null
  const tokens = lastContext?.tokens
  if (coldForced) return tokens ?? 0
  return tokens !== undefined && tokens >= coldMinTokens() ? tokens : null
}

/** The countdown's colour for whole minutes left (rounded up, as cacheMinutes gives): none (grey), yellow or red. */
export function cacheColor(minutesLeft: number): string | undefined {
  const shown = minutesLeft - 1
  if (minutesLeft <= 0) return ICE
  if (shown > CACHE_YELLOW_MIN) return undefined
  return shown <= CACHE_RED_MIN ? RED : YELLOW
}

/** The footer's words for the time left: "58m", "<1m", or "Cold". */
export function cacheLabel(minutesLeft: number): string {
  if (minutesLeft <= 0) return '❄ Cold'
  if (minutesLeft === 1) return '<1m'
  return `${minutesLeft - 1}m`
}

/** The dashboard's countdown to the second: "58:41", or "Cold" once it ran out. */
export function cacheClock(msLeft: number): string {
  if (msLeft <= 0) return '❄ Cold'
  const s = Math.ceil(msLeft / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** How many seconds the countdown image carries: the band is redrawn once a minute, with some slack. */
const CLOCK_FRAMES = 75
/** The dashboard's countdown as an image that ticks by itself: one frame per second, each shown for its second by a
 * CSS animation. The band is redrawn only once a minute: every redraw rebuilds the band, which restarts every image's
 * animation (the Handoff glow restarted each second while the band was redrawn for the seconds). The app sets the
 * image's font and colour to the band's, so the digits match the text around them. */
export function cacheClockSvg(msLeft: number, color: string): string {
  const start = Math.max(0, Math.ceil(msLeft / 1000))
  const frames: string[] = []
  for (let j = 0; j < CLOCK_FRAMES && start - j > 0; j++) {
    const left = start - j
    const label = `cache ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
    frames.push(`<text x="0" y="12.5" style="animation-delay:${j}s">${label}</text>`)
  }
  frames.push(`<text x="0" y="12.5" style="animation-delay:${frames.length}s;animation-duration:100000s">❄ Cold</text>`)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="84" height="17" viewBox="0 0 84 17"><style>text{font-size:13px;fill:${color};opacity:0;animation:f 1s step-end 1}@keyframes f{0%{opacity:1}100%{opacity:0}}</style>${frames.join('')}</svg>`
}

let cacheTtl: keyof typeof CACHE_TTL = '1h'
let cacheExpires = 0
/** The countdown's variables live in the module, and a reload (an update, a plugin switch) starts the module over: the
 * chat's cache did not go cold for that, so the countdown is read back from the session's state before the band draws
 * (it showed "Cold" after every reload). */
let cacheRestored = false
async function restoreCache($: EngineInterface) {
  if (cacheRestored) return
  cacheRestored = true
  const memo = await read($, cacheMemo)
  if (!memo || cacheExpires !== 0 || memo.expires <= 0) {
    // Nothing to go on: a "Cold" left in the shared state by the copy before is not this chat's cache. This runs from
    // the band's draw, where the state cannot be written: it is cleared right after, if still nothing has come in.
    $.clock.after(0, () =>
      void (async () => {
        if (cacheExpires !== 0 || coldForced || (await read($, cacheLeft)) !== 0) return
        // Checked again as it is written: a response or /effortless cold may have come in during the read.
        let cleared = false
        await update($, cacheLeft, left => {
          if (left !== 0 || cacheExpires !== 0 || coldForced) return left
          cleared = true
          return null
        })
        if (cleared) $.ui.invalidate('ui.render')
      })().catch(() => undefined),
    )
    return
  }
  cacheExpires = memo.expires
  cacheTtl = memo.ttl
  lastResponseAt = memo.last
}
const rememberCache = ($: EngineInterface) => update($, cacheMemo, () => ({ expires: cacheExpires, ttl: cacheTtl, last: lastResponseAt }))
/** Writes the minutes left when they changed; the session's one timer (started in session.start) calls it. */
// What /effortless swamp shows as a test: a swamped chat's context.
const SWAMP_TOKENS = 150_000
// Closed, the band stays away until the context has grown this much more.
const SWAMP_REGROW = 50_000

/** Whether the context is swamped, from the status line's figures. Cheap: no counting, no model call. */
// A usage window this full shows the running-hot band.
const HOT_PERCENT = 80
// Closed, the running-hot band stays away for the rest of its window, and comes back once at this many percent.
export const HOT_FINAL = 95

/** The running-hot band closed with its cross: the window (kind and reset time) and how full it was then. */
export type HotClosed = { window: string; percent: number }
const hotWindow = (heat: { kind: string; resetsAt: string | null }) =>
  // To the quarter hour: the reset time the app reports can shift by seconds between checks.
  `${heat.kind} ${heat.resetsAt ? Math.round(new Date(heat.resetsAt).getTime() / 900_000) : ''}`

/** Whether the running-hot band shows: always until closed; closed, not again in that window unless it passes HOT_FINAL. */
export function hotVisible(heat: { kind: string; percent: number; resetsAt: string | null }, closed: HotClosed | null): boolean {
  if (!closed || closed.window !== hotWindow(heat)) return true
  return heat.percent >= HOT_FINAL && closed.percent < HOT_FINAL
}

let hotClosedLoaded = false
/** The closed band as the store keeps it, read once per session (a new chat starts with the atom empty). */
async function hotClosedNow($: EngineInterface): Promise<HotClosed | null> {
  if (!hotClosedLoaded) {
    hotClosedLoaded = true
    const kept = (await $.store.get('hotClosed').catch(() => null)) as HotClosed | null
    if (kept && typeof kept.window === 'string') await update($, hotHidden, () => kept)
  }
  return read($, hotHidden)
}

async function closeHot($: EngineInterface, heat: { kind: string; percent: number; resetsAt: string | null }) {
  const closed: HotClosed = { window: hotWindow(heat), percent: heat.percent }
  await update($, hotHidden, () => closed)
  await $.store.set('hotClosed', closed).catch(() => undefined)
}

/** The fullest of the 5-hour and weekly windows, once one passes HOT_PERCENT. Save mode ends with its window. */
async function checkHot($: EngineInterface, limits: readonly { kind: string; percentUsed: number; resetsAt?: string }[]) {
  const windows = limits.filter(l => l.kind === 'five_hour' || l.kind === 'seven_day')
  const top = windows.sort((a, b) => b.percentUsed - a.percentUsed)[0]
  const next = top && top.percentUsed >= HOT_PERCENT ? { kind: top.kind, percent: top.percentUsed, resetsAt: top.resetsAt ?? null } : null
  const was = await read($, hot)
  if (JSON.stringify(next) !== JSON.stringify(was)) {
    await update($, hot, () => next)
    $.ui.invalidate('ui.render')
  }
  const until = await read($, saveUntil)
  if (until !== null && (await $.clock.now()) >= until) await update($, saveUntil, () => null)
}

/** "14:20" for a reset time today, "Mon 14:20" further out. */
export function resetLabel(iso: string | null, now: number): string {
  if (!iso) return ''
  const at = new Date(iso)
  const hm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  return at.getTime() - now < 20 * 3600_000 ? hm : `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][at.getDay()]} ${hm}`
}

/**
 * A message that says the last answer was wrong or did not work. After a prompt ran on a cheaper model, this is the
 * signal the cheaper model missed: the retry and the next few prompts stay on the chat's own model.
 */
const REDO_RE = /^(no|nope|nah)(?![a-z'])(?! +(problem|worries|thanks|thank|need|rush|hurry))|^(that'?s |this is |it'?s )?(wrong|incorrect|not (right|correct|what i))|^(it |that |this )?(still )?(doesn'?t|didn'?t|isn'?t|does not|did not|is not) (work|fix|help|change|run|compile|pass)|^still (not|broken|wrong|failing|fails|the same|happening|doesn'?t)|^(not working|try again|do it again|redo|you missed|you forgot|you broke)|^(fel|inte rätt|funkar inte|fungerar inte|försök igen|gör om|det är fel)(?![a-zåäö])|(still (broken|wrong|failing)|try again|funkar fortfarande inte)/i
export const REDO_STAY_PROMPTS = 4
export function looksLikeRedo(text: string): boolean {
  return REDO_RE.test(text.trim().replace(/^["'“ ]+/, ''))
}

/**
 * The effort slider tips close calls only: a verdict the judge was unsure of moves one step toward cheaper or smarter.
 * The outer stops count more calls as close. A sure verdict, or one without a confidence, stays as it is.
 */
export function tipped(effort: Effort, sure: number | undefined, bias: number): Effort {
  if (!bias || sure === undefined || sure >= (Math.abs(bias) === 1 ? 0.65 : 0.85)) return effort
  const i = Math.max(0, Math.min(EFFORTS.length - 1, EFFORTS.indexOf(effort) + Math.sign(bias)))
  return EFFORTS[i]
}

/** Floor and ceiling from the settings: what Auto picks stays between them. */
export function bounded(effort: Effort, floor: Effort, ceiling: Effort): Effort {
  const lo = EFFORTS.indexOf(floor)
  const hi = Math.max(lo, EFFORTS.indexOf(ceiling))
  return EFFORTS[Math.max(lo, Math.min(hi, EFFORTS.indexOf(effort)))]
}

/** The highest effort Auto picks on this model: Fable's own Max (Mythos is the same model) when one is set, else the Max for every model. */
export function ceilingFor(key: ModelKey | undefined, cfg: { ceiling: Effort; fableCeiling: Effort | 'same' } = config): Effort {
  return (key === 'fable' || key === 'mythos') && cfg.fableCeiling !== 'same' ? cfg.fableCeiling : cfg.ceiling
}

/** A helper's effort brought down to its model's Max (Fable/Mythos max on Fable and Mythos). Unlike modelCapped, Max wins over Min
 * here, as helperFloor has it for helpers. */
export function helperCapped(effort: Effort, modelId: string, cfg: { ceiling: Effort; fableCeiling: Effort | 'same' } = config): Effort {
  const hi = EFFORTS.indexOf(ceilingFor(keyOf(modelId), cfg))
  return EFFORTS.indexOf(effort) > hi ? EFFORTS[hi] : effort
}

/** The reason shown for Auto's pick on this model: save mode only where it changes what goes out here, your settings
 * where the slider, Min or this model's Max moved the judge's level, else the judge's own words. */
export function judgedWhy(verdict: { effort: Effort; why: string }, leaned: Effort, saving: boolean, modelId: string, cfg: { floor: Effort; ceiling: Effort; fableCeiling: Effort | 'same' } = config): string {
  const atModel = modelCapped(leaned, modelId, cfg)
  if (capped(atModel, saving) !== atModel) return 'save mode'
  return leaned !== verdict.effort || atModel !== leaned ? 'your settings' : verdict.why
}

/** The highest Max any model has: what a helper is judged within before its model is known. */
export function loosestCeiling(cfg: { ceiling: Effort; fableCeiling: Effort | 'same' } = config): Effort {
  return cfg.fableCeiling !== 'same' && EFFORTS.indexOf(cfg.fableCeiling) > EFFORTS.indexOf(cfg.ceiling) ? cfg.fableCeiling : cfg.ceiling
}

/** An effort Auto picked, brought down to the Max of the model the request goes to (Fable/Mythos max on Fable and Mythos), never
 * below Min: as in bounded, Min wins over a lower Max. It only lowers, so a pick within the model's range passes. */
export function modelCapped(effort: Effort, modelId: string, cfg: { floor: Effort; ceiling: Effort; fableCeiling: Effort | 'same' } = config): Effort {
  const hi = Math.max(EFFORTS.indexOf(cfg.floor), EFFORTS.indexOf(ceilingFor(keyOf(modelId), cfg)))
  return EFFORTS.indexOf(effort) > hi ? EFFORTS[hi] : effort
}

/** Save mode caps what Auto picks at medium; a higher pick comes down to it. */
export function capped(effort: Effort, saving: boolean): Effort {
  return saving && EFFORTS.indexOf(effort) > EFFORTS.indexOf('medium') ? 'medium' : effort
}

// A main-conversation turn is running: set when it starts and at each request, cleared when the turn ends (an
// aborted one too). The swamp band and card wait for it: Compact or Handoff mid-turn would cut the reply off. A turn
// with no request for TURN_STALE_MS counts as over, so a missed end never hides the band for good.
let turnBusyAt: number | undefined
const TURN_STALE_MS = 10 * 60_000
// A message or command sent whose turn has not begun: waited for till the next main turn.start. A turn.complete does
// not end it (a message typed mid-turn may run as a turn of its own right after). Once no turn runs, it is given
// SENT_TURN_WAIT_MS to begin, since many commands (/context, /cost, /model) and a message that went into the running
// turn begin none. A dropped submission is no wait at all. TURN_STALE_MS bounds it should the submission never return.
let sentAt: number | undefined
// When no turn ran any more with the submission still waiting: its SENT_TURN_WAIT_MS run from here. Counted down by
// the session's timer as well (sentTicksLeft), which a test's clock drives; either ends the wait.
let sentClockAt: number | undefined
let sentTicksLeft = 0
const SENT_TURN_WAIT_MS = 10_000
function sentWaits(): boolean {
  if (sentAt === undefined) return false
  const now = Date.now()
  if (now - sentAt >= TURN_STALE_MS) return false
  return sentClockAt === undefined || (sentTicksLeft > 0 && now - sentClockAt < SENT_TURN_WAIT_MS)
}
/** No turn runs while a submission still waits for its own: its SENT_TURN_WAIT_MS start now (once). The bound for a
 * submission that never returns restarts here too, so a long turn it waited behind does not use it up. */
function startSentClock() {
  if (sentAt === undefined || sentClockAt !== undefined) return
  sentAt = Date.now()
  sentClockAt = sentAt
  sentTicksLeft = Math.ceil(SENT_TURN_WAIT_MS / HANDOFF_POLL_MS)
}
function endSentWait() {
  sentAt = undefined
  sentClockAt = undefined
  sentTicksLeft = 0
}
function turnBusy(): boolean {
  return sentWaits() || (turnBusyAt !== undefined && Date.now() - turnBusyAt < TURN_STALE_MS)
}
async function setTurnBusy($: EngineInterface, busy: boolean) {
  const was = turnBusyAt !== undefined
  turnBusyAt = busy ? Date.now() : undefined
  if (was !== busy) $.ui.invalidate('ui.render')
}

// Subagents still at work, read from $.agent.list() each second. One in the background outlives the turn that started
// it: Compact or Handoff offered then, and a handoff clearing the chat under it, would leave it nowhere to report to.
let agentsLive = 0
// The last read of the list failed: an auto handoff cannot tell no subagents from an unread list, and waits.
let agentsUnread = false
const LIVE_AGENT = new Set(['pending', 'running', 'waiting'])
// The reads asked for and the newest list taken: the second's poll and a waiting handoff each read, and an older list
// that comes back after a newer one is not taken. (Not one shared read: a read that never answers would hold every later
// one.)
let agentsAsked = 0
let agentsTaken = 0
// The newest read that has come back, read or not: whether the list is unread is said by it alone.
let agentsBack = 0
async function checkAgentsLive($: EngineInterface): Promise<number> {
  const asked = ++agentsAsked
  // A list that cannot be read keeps the count last read: subagents seen at work are not taken as done.
  const agents = await $.agent.list().catch(() => undefined)
  if (asked >= agentsBack) {
    agentsBack = asked
    agentsUnread = !Array.isArray(agents)
  }
  if (!Array.isArray(agents) || asked < agentsTaken) return agentsLive
  agentsTaken = asked
  const live = agents.filter(a => LIVE_AGENT.has(a.status)).length
  if (live !== agentsLive) {
    agentsLive = live
    $.ui.invalidate('ui.render')
  }
  return live
}
/** The main turn or a subagent is still at work. */
const chatBusy = () => turnBusy() || agentsLive > 0

/** A context share to draw the bars with instead of the real one, from ~/.claude/effortless-preview.json
 * ({"contextPercent": 45}), so how a level looks can be checked on screen without filling a chat. No file, no change. */
async function previewPercent($: EngineInterface): Promise<number | undefined> {
  const home = (await envUserProfile($)) ?? (await envHome($))
  if (!home) return undefined
  const text = await $.fs.read(`${home}/.claude/effortless-preview.json`).catch(() => '')
  if (!text) return undefined
  try {
    const n = Number((JSON.parse(text) as { contextPercent?: unknown }).contextPercent)
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined
  } catch {
    return undefined
  }
}

/** The window a chat is measured against, and its share of it: the compaction window when it is smaller than the
 * model's (a 1M chat compacting near 400k), as /context and the status line count it. The share stops at 100. */
export function contextShare(tokens: number, modelWindow: number, compactAt: number | undefined): { window: number; percent: number } {
  const window = compactAt !== undefined && compactAt > 0 && (!modelWindow || compactAt < modelWindow) ? compactAt : modelWindow
  return { window, percent: window ? Math.min(100, (tokens / window) * 100) : 0 }
}

// The compaction window, by the model's window it was read for: read once per chat and model, as /context counts it
// (the breakdown's rawMaxTokens). Not told yet: asked again a minute later, the model's window used till then.
let compactWindow: { modelWindow: number; at: number | undefined; askedAt: number } | undefined
const COMPACT_WINDOW_RETRY_MS = 60_000
async function compactWindowFor($: EngineInterface, modelWindow: number): Promise<number | undefined> {
  if (!modelWindow) return undefined
  const held = compactWindow?.modelWindow === modelWindow ? compactWindow : undefined
  if (held && (held.at !== undefined || Date.now() - held.askedAt < COMPACT_WINDOW_RETRY_MS)) return held.at
  const asking: NonNullable<typeof compactWindow> = { modelWindow, at: held?.at, askedAt: Date.now() }
  compactWindow = asking
  const told = await $.session.usage({ breakdown: 'summary' }).then(
    u => u?.context?.breakdown,
    () => undefined,
  )
  const raw = told?.rawMaxTokens
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !(raw > 0)) return asking.at
  // Kept only if nothing asked again meanwhile (another model, a new chat): this answer is for this ask alone.
  if (compactWindow === asking) {
    compactWindow = { modelWindow, at: raw, askedAt: Date.now() }
    // A usage check made while this was read (two at a start) counted without it: count again, and draw again, as the
    // window may change the share and whether the cold band shows.
    if (asking.at !== raw) {
      void checkSwamp($).catch(() => undefined)
      $.ui.invalidate('ui.render')
    }
    void proof($, `compaction window ${raw} of ${modelWindow} (${told?.autocompactSource ?? '?'})`)
  }
  return raw
}

// The countdown runs from a response this copy saw (not one read back after a reload or a resume), and since then no
// compaction or /effortless cold: only then is the app's reading taken.
let cacheFromResponse = false
// The last main reply ran on the chat's own model (not routed to a cheaper one).
let lastReplyOnChatModel = true
// Moves on whenever the countdown is set here; a reading asked for before that belongs to the time before, and is dropped.
let cacheGen = 0
// The newest usage reading asked for, and the newest whose cache and whose context were taken: an older one that
// comes back later is dropped.
let usageAsked = 0
let usageTaken = 0
let contextTaken = 0
// The model's window of the newest usage reading taken (the cold band's minimum goes by its compaction window).
let lastModelWindow = 0

/** The app's own reading of the prompt cache (Claude Code 2.1.333 and later): when it expires, counted from the last
 * request or keep-alive, and how long it lives. It moves the countdown once this copy has seen a response; before that
 * (a reload, a resume) and after a compaction, the countdown keeps its own reading, as does /effortless cold. */
async function takePromptCache($: EngineInterface, told: unknown, gen: number, asked: number) {
  const c = told as { expiresAt?: unknown; ttl?: unknown } | undefined
  if (!c || !cacheFromResponse || !lastReplyOnChatModel || coldForced || gen !== cacheGen || asked < usageTaken) return
  // An expiry of 0 or less says nothing usable; isWarm is not read, as an expiry past already shows the cache cold.
  if (typeof c.expiresAt !== 'number' || !Number.isFinite(c.expiresAt) || c.expiresAt <= 0) return
  usageTaken = asked
  const ttl = c.ttl === '5m' || c.ttl === '1h' ? c.ttl : cacheTtl
  if (c.expiresAt === cacheExpires && ttl === cacheTtl) return
  cacheTtl = ttl
  cacheExpires = c.expiresAt
  // The band's countdown is redrawn for the new time, not only when its minute changes.
  clockMinute = -1
  await rememberCache($)
  await showCache($)
  $.ui.invalidate('ui.render')
}

async function checkSwamp($: EngineInterface) {
  const gen = cacheGen
  const asked = ++usageAsked
  const usage = await $.session.usage()
  const { context, rateLimits } = usage
  // The app's reading of the cache is extra: should it fail, the context and the limits are still read.
  await takePromptCache($, (usage as { promptCache?: unknown }).promptCache, gen, asked).catch(() => undefined)
  const preview = await previewPercent($)
  const modelWindow = context.window || (preview !== undefined ? 200_000 : 0)
  const compactAt = await compactWindowFor($, modelWindow).catch(() => undefined)
  if (asked < contextTaken) return
  contextTaken = asked
  lastModelWindow = modelWindow
  const share = contextShare(context.tokens ?? 0, modelWindow, compactAt)
  const tokens = preview === undefined ? (context.tokens ?? 0) : Math.round((share.window * preview) / 100)
  // Before the first response the app has no tokens, and without a window none can be counted: the app's own
  // percent, if any, stands in.
  const percent = preview ?? (context.tokens && share.window ? share.percent : (context.percent ?? 0))
  const wasStep = handoffGlowStep(lastContext?.percent ?? 0)
  lastContext = { tokens, window: share.window, percent }
  // The Handoff button turns white and glows harder with the context: redraw the band when it crosses a step.
  if (handoffGlowStep(percent) !== wasStep) $.ui.invalidate('ui.render')
  await checkHot($, rateLimits ?? [])
  if (asked < contextTaken) return
  const over = percent >= config.swampAt
  const next = over ? tokens : null
  if (next !== (await read($, swamped))) {
    await update($, swamped, () => next)
    $.ui.invalidate('ui.render')
  }
}

// Redraws still owed after a chat was opened again: the app may draw the band before it is ready for one, so the
// session's 1 s timer asks again a few times (see redrawSoon).
let redrawsOwed = 0
// The countdown's minute the band was last redrawn for (see cacheClockSvg).
let clockMinute = -1
// When the redraws were asked for: once the band has been drawn after that, none are owed any more. Each redraw
// rebuilds the band and restarts its animations, so asking blindly 4 more times reset the cold band's spin 4 times.
let redrawAskedAt = 0
// A draw this soon after the ask may come before the app has the band up, so it does not count.
const REDRAW_SETTLE_MS = 500
function redrawSoon(times = 5) {
  redrawsOwed = Math.max(redrawsOwed, times)
  redrawAskedAt = Date.now()
}

async function showCache($: EngineInterface) {
  // No response seen by this copy yet (it loaded mid-chat, after a plugin switch or reload): a 0 left in the shared
  // state by an earlier copy is not this chat's cache, so the countdown goes blank until the next response.
  if (cacheExpires === 0) {
    if (!coldForced && (await read($, cacheLeft)) !== null) {
      await update($, cacheLeft, () => null)
      $.ui.invalidate('ui.render')
    }
    return
  }
  const minutes = await cacheMinutes($)
  const was = await read($, cacheLeft)
  if (minutes === was) return
  await update($, cacheLeft, () => minutes)
  // Going cold or warm adds or removes the band above the prompt; the desktop app redraws that site only when asked.
  if ((minutes === 0) !== (was === 0)) $.ui.invalidate('ui.render')
}

/** Minutes left, rounded up, so "1" means under a minute and 0 means cold. */
async function cacheMinutes($: EngineInterface): Promise<number> {
  const left = cacheExpires - (await $.clock.now())
  return left <= 0 ? 0 : Math.ceil(left / 60_000)
}

/** A response came back: the cache is warm again for its whole lifetime, and the countdown restarts. */
let usageLogged = false
let lastResponseAt: number | undefined
// Main-conversation replies this copy has seen, for /effortless debug.
let repliesSeen = 0
async function cacheTouched($: EngineInterface, usage: unknown) {
  const now = await $.clock.now()
  repliesSeen++
  if (!usageLogged) {
    usageLogged = true
    void proof($, `first response usage: ${JSON.stringify(usage)}`)
  }
  // When the response does not say, the cache tells by itself: read back after more than 5 minutes means 1 hour.
  const ttl = cacheTtlOf(usage) ?? (lastResponseAt !== undefined && now - lastResponseAt > CACHE_TTL['5m'] && mostlyCached(usage) ? '1h' : undefined)
  lastResponseAt = now
  coldForced = false
  // A reply that wrote only a short 5-minute tail still reads the rest from the 1-hour cache: once 1h is seen, a
  // 5m reading never pulls the countdown back down (that showed "Cold" while the cache was warm).
  if (ttl && ttl !== cacheTtl && !(ttl === '5m' && cacheTtl === '1h' && mostlyCached(usage))) {
    cacheTtl = ttl
    void proof($, `cache lifetime ${ttl}`)
  }
  cacheExpires = now + CACHE_TTL[cacheTtl]
  cacheFromResponse = true
  cacheGen++
  await rememberCache($)
  if (await read($, isColdHidden)) await update($, isColdHidden, () => false)
  await showCache($)
}

// The main chat's compactions whose summary passed this mod's own session.compact hook.
let compactsHeard = 0
// The chat Compact was pressed in while its /compact waits its turn or runs, else ''.
let compactAskedIn = ''
let compactTurnedDown = false

/** Whether the app has counted this chat's context: not before its first reply, nor right after a compaction. Undefined
 * when it cannot be read. */
async function contextCounted($: EngineInterface): Promise<boolean | undefined> {
  const context = (await $.session.usage().catch(() => undefined))?.context
  return context && context.tokens !== undefined
}

/**
 * Compacts the conversation from the footer once the cache has gone cold: the next message would write the whole
 * context to the cache again, so a summary makes it small first. The countdown hides until the next response.
 */
async function compactCold($: EngineInterface, note = '') {
  if (await read($, isCompacting)) return
  // A compact under a subagent at work would take the chat it reports to from under it (the note bar's Go comes here
  // too, and a subagent may have begun since the bar opened).
  if ((await checkAgentsLive($)) > 0) {
    $.ui.toast('effortless: a subagent is still at work. Compact once it is done.')
    return
  }
  await update($, compactAsk, () => false)
  await update($, isCompacting, () => true)
  await setHandoffCard($, 'compacting', false)
  let compacted = false
  try {
    // The app's own /compact, run as if typed: nothing lands in the prompt box, nothing to send. It waits for the
    // session to be idle, where a direct $.session.compact() is refused whenever the app counts a turn as running.
    // A note goes after /compact as the app's own instructions for the summary.
    const heard = compactsHeard
    const wasCounted = await contextCounted($)
    // Queued behind an answer, it waits under an open /resume list too and then ran in the chat picked there (seen on
    // 2.1.354): the session.compact hook turns it down in any chat but this one.
    compactTurnedDown = false
    compactAskedIn = await $.session.id().catch(() => '')
    const said = await $.command.run({ command: 'compact', args: note.trim() })
    // Returning is no proof: another mod's hook can answer /compact without running it, a hook can turn the compaction
    // down ("Not compacted"), and the app refuses a chat too short, all with a text. It happened when its summary was
    // heard, or when the app counts the context afresh.
    const isRefused = compactTurnedDown || /^not compacted/i.test((said?.text ?? '').trim())
    const isAfresh = async () => wasCounted === true && (await contextCounted($)) === false
    if (isRefused || (compactsHeard === heard && !(await isAfresh()))) throw new Error(commandSaid(said, '/compact'))
    cacheExpires = 0
    cacheFromResponse = false
    cacheGen++
    await rememberCache($)
    await update($, cacheLeft, () => null)
    compacted = true
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    void proof($, `compact failed: ${why}`)
    $.ui.toast(`effortless: compact failed: ${toastWhy(why)}`)
  } finally {
    compactAskedIn = ''
    await update($, isCompacting, () => false)
    // Complete, or gone when it failed (the toast says why).
    if (compacted) {
      await setHandoffCard($, 'compacted', false)
      $.clock.after(COMPACT_CARD_MS + 100, () => $.ui.invalidate('ui.render'))
    } else await update($, handoffCard, card => (card?.kind === 'compacting' ? null : card))
  }
}

// The handoff: one click writes a handoff, clears the chat and sends the handoff into it as the first message.
// The quick handoff is written by a fork, which has no tools: it says what the chat last saw and marks what it cannot
// check. The full handoff (the person's own skill) is the one that inspects git and saves files.
export const HANDOFF_PROMPT = [
  'Write a handoff so this work can continue in a fresh chat that has no other context.',
  '',
  'Start with the project, its folder and the branch. Then:',
  '- Goal: one or two lines.',
  '- Done: what changed, with file paths, and how each change was checked. Never present something planned, skipped or untested as done.',
  '- Not done: what is half done, what was skipped, and the concrete blocker (a failed check, a missing approval, an open question).',
  '- Git: local changes, local commits, pushed commits and open PRs, as last seen in this chat. You cannot check now, so say "as of last check".',
  '- Facts read from a screen or a tool (versions, times, IDs, states): give the date the chat shows each was last checked ("date unknown" when it shows none; never put the current date or a guess), and mark one not checked again after that date as "unverified".',
  '- Next steps in priority order. Make the first one runnable: a file path, a command or a specific decision. Mark every step that needs the user with "needs user". Anything waiting for the user\'s approval or answer is a "needs user" step, never a step to run.',
  '- To resume: the start command, the preview URL, and the limits on what is allowed (what needs the user\'s approval, test vs production).',
  '- Do not redo: decisions made and why, approaches that failed.',
  '',
  'Give only the final state of anything that changed during the chat. Point to specs, plans and files instead of ' +
    'copying them. Leave out what is finished and no longer matters. Never include secrets, environment values or raw ' +
    'logs. Write in the language the user writes in. Short bullets, at most about 40 lines. Do not use tools. Reply ' +
    'with the handoff only, no preamble or farewell.',
].join('\n')

/** The full handoff when no skill of the person's is picked: a turn that may check git and save the handoff, then
 * replies with it. Slower than the quick fork, and it leaves HANDOFF.md in the project for the next chat to read. */
export const HANDOFF_FULL_PROMPT = [
  'Write a handoff so this work can continue in a fresh chat that has no other context. You may use tools for this.',
  '',
  '1. Check the real state: git status, the last few commits, whether the branch is pushed, open PRs if gh is set up.',
  '2. Rewrite HANDOFF.md in the project root from scratch (keep it under 80 lines): branch and open PRs, what is half done,',
  '   next steps with the first one runnable, what only the user can do, and pointers to specs, plans and files.',
  '   Never put secrets or environment values in it.',
  '3. Reply with the handoff itself, in the same shape:',
  '',
  HANDOFF_PROMPT.split('\n')
    .slice(2)
    .join('\n')
    .replace('Do not use tools. ', '')
    .replace('as last seen in this chat. You cannot check now, so say "as of last check".', 'as checked in step 1.'),
].join('\n')

/** The start of a written handoff for the ready band: its first lines that say something, on one line. Cut by
 * characters, so a pair of surrogates is never split. */
export function handoffStart(text: string): string {
  const said = Array.from(text.split('\n').map(l => l.trim()).filter(Boolean).join(' '))
  return said.length > 140 ? `${said.slice(0, 139).join('')}…` : said.join('') || '(empty)'
}

/** Whether a submission is effortless's own slash command, by the command the engine names or, failing that, by the
 * typed line. */
export function ownCommand(name: string | undefined, typed: string): boolean {
  if (name !== undefined) return name === 'effortless' || name === 'effortless:effortless'
  return /^\/effortless(:effortless)?(\s|$)/.test(typed.trim())
}

/** The first message of the fresh chat: the handoff, then what to do with it. `auto`: the context share at which the
 * handoff was written by itself, when nobody asked for it; only its start was read before the press, so what waited on
 * the person waits. */
export function handoffMessage(handoff: string, after: HandoffAfter, skill?: string, auto?: number): string {
  const ask =
    (after === 'confirm'
      ? 'これを読み、今の状況と次にする事を 2 行で書いてから、私の指示を待ってください。'
      : '次の手順から続けてください。「needs user」と付いた手順は、要る物を書いて待ってください。') +
    '日付の付いた事実と Git の状態は、使う前に実物で確かめ直してください。' +
    (auto === undefined ? '' : '前の会話で人の承認や回答を待っていた事は、実行せずに待ってください。')
  if (auto !== undefined) return `前の会話のコンテキストが ${Math.round(auto)}% になり、離れている間に effortless が自動で書いた引き継ぎです。\n\n${handoff.trim()}\n\n${ask}`
  // A full handoff is the person's own skill: it saves the handoff (a file, memories), and its last words in the chat
  // are often only a note that it did. The new chat is told to read what the skill saved before anything else.
  if (skill)
    return (
      `前の会話からの引き継ぎです。前の会話は /${skill} を流して引き継ぎを保存しました。その最後の言葉:\n\n${handoff.trim()}\n\n` +
      `先に /${skill} が保存した引き継ぎを読んでください（上に名前のあるファイル。無ければプロジェクトの HANDOFF.md）。${ask}`
    )
  return `前の会話からの引き継ぎです。\n\n${handoff.trim()}\n\n${ask}`
}

/** Where the handoff is. 'queued': asked for and not begun; begun from the session's timer, where a prompt may be sent
 * (a command or a press may hold the turn, and the app refuses a prompt sent from there). Till then it waits for a
 * turn to end and, if it clears the chat, for the subagents at work. 'writing': a fork or Haiku writes it; anything
 * begun meanwhile calls it off, and nothing is cleared. 'turn': its own turn was sent and its answer is awaited.
 * 'ready': written by a turn (since which turn's answer it is cannot be told for sure) or, for an auto handoff, by a
 * fork or Haiku while nobody was there; the person reads its start and presses to clear (or copy). 'clearing': the chat is being cleared and the text sent. One handoff at a time. */
let handoffPhase: 'idle' | 'queued' | 'writing' | 'turn' | 'ready' | 'clearing' = 'idle'
let handoffText: string | undefined
// Quick: a fork with the built-in prompt, seconds. Full: the person's own skill as a turn, which may check and save.
let handoffFull = false
// What follows this handoff once it is written (HandoffAfter).
let handoffThen: HandoffAfter = 'continue'
// What the handoff was last said to wait for (the answer, an open dialog, or subagents): each said once per wait.
let handoffWaitSaid: '' | 'turn' | 'dialog' | 'agents' = ''
// Which handoff this is: a start or a call-off moves it on. Whatever was begun for one handoff checks it after each
// wait, and drops its result once it has moved on, so a call-off never waits on a step that does not return.
let handoffGen = 0
// The handoff whose run from the timer is under way: one run per handoff.
let handoffRunGen: number | undefined
// The written handoff the person pressed to go on with (its handoffGen): the timer clears and sends it, as a press or a
// command may hold the turn and the app refuses a prompt sent from there.
let handoffGoAsked: number | undefined
// The chat the handoff was asked in (its session id): a /clear, /resume or /branch keeps this module and its state but
// moves to another chat, which must not be cleared for it. '' when it could not be read: then nothing is cleared.
let handoffChat = ''
// Ends of chats heard since the handoff went on to its clear: that chat's own by a clear (what the handoff asked
// for), any other (the person opened another chat meanwhile), and whether such another chat was cleared.
let handoffClearHeard = false
let handoffChatLeft = false
let handoffOtherCleared = false
// The surface this session began on. Only a terminal's own session can swap its chat at once ($.session.load).
let chatSurface: string | null | undefined
// How long a clear in the terminal waits for an open dialog (the /resume list) to be closed.
const HANDOFF_CLEAR_WAIT_MS = 60_000
// The person's skill that writes a Full handoff, as set when it was asked for: the fresh chat is told to read what
// that skill saved, even if the setting changes while the handoff waits.
let handoffSkillUsed = ''
// When the handoff's own prompt or skill was sent with no turn begun for it yet: one that never begins (a skill that
// runs as a fork, a command that asks no model) calls the handoff off after HANDOFF_TURN_WAIT_MS.
let handoffSentAt: number | undefined
const HANDOFF_TURN_WAIT_MS = 60_000
// The context share an auto handoff started at while it is written, or undefined for one the person asked for. An auto
// handoff is quick only, never falls back to a turn, clears nothing by itself and leaves the person's last choice in
// the handoff bar alone: once written it waits on the ready band like a Full one.
let handoffAuto: number | undefined
// The moves seen when the auto handoff's band was shown: anything begun since calls it off rather than waiting.
let handoffAutoMoves = 0
// The share of the auto handoff now waiting on the ready band, for its first message; undefined for any other.
let handoffAutoWritten: number | undefined

/** Whether this is still the chat the handoff was asked in. False when either id cannot be read. */
async function sameChat($: EngineInterface): Promise<boolean> {
  const now = await $.session.id().catch(() => '')
  return handoffChat !== '' && now === handoffChat
}
// The id of the first main turn begun after the handoff's own turn was sent: its answer is the handoff.
let handoffTurnId: string | undefined
// Main-loop turns begun and not yet ended, by id: the app follows every turn.start with its turn.complete. No time
// bound: a turn may go long with no request (a long tool, a permission asked), and a handoff that took it for over
// would queue its /clear behind it. A missed end holds the handoff (it can be called off) rather than clear wrongly.
const openTurns = new Set<string>()
function openTurnsLive(): number {
  return openTurns.size
}
// Main turns begun and ended: a turn that ran between the last look and the handoff's /clear (queued to run once the
// session is idle) is told by these.
let turnsBegun = 0
let turnsEnded = 0
// Moves on at every main turn begun and every message sent from elsewhere: a handoff that clears by itself is called
// off when it moved while the handoff was written.
let chatMoves = 0

function resetHandoff() {
  // An auto handoff that ends here without clearing the chat counts against that chat (see noteAutoMiss).
  if (handoffAuto !== undefined) noteAutoMiss(handoffChat, handoffAuto)
  handoffAuto = undefined
  handoffAutoWritten = undefined
  handoffGen++
  handoffPhase = 'idle'
  handoffText = undefined
  handoffWaitSaid = ''
  handoffTurnId = undefined
  handoffGoAsked = undefined
  handoffSentAt = undefined
}

/** Starts a handoff: asks for it (built-in prompt or the person's own skill); the rest follows from the timer. False
 * when one is already under way. `auto`: an auto handoff, held to the chat and the moves its band was shown for. */
async function startHandoff($: EngineInterface, full = false, after: HandoffAfter = config.handoffAfter, auto?: { percent: number; chat: string; moves: number }): Promise<boolean> {
  if (handoffPhase !== 'idle') return false
  handoffGen++
  handoffPhase = 'queued'
  handoffFull = full
  handoffThen = after
  handoffAuto = auto?.percent
  handoffAutoMoves = auto?.moves ?? 0
  handoffSkillUsed = full ? config.handoffSkill : ''
  handoffChat = auto?.chat ?? ''
  const gen = handoffGen
  const chat = auto ? auto.chat : await $.session.id().catch(() => '')
  // Called off while the id was read: nothing is drawn for a handoff that no longer runs.
  if (gen !== handoffGen) return false
  // A chat whose id cannot be read could never be cleared for it: said now, before anything is written.
  if (!chat) {
    resetHandoff()
    $.ui.toast('effortless: handoff not started: the chat could not be told apart from another, so it could not be cleared')
    return false
  }
  handoffChat = chat
  await update($, handoffStage, () => 'writing')
  // Called off meanwhile (its call-off cleared the stage and card before this wrote them): taken back, unless a new
  // handoff has begun since and drawn its own.
  if (gen !== handoffGen) {
    if (handoffPhase === 'idle') await update($, handoffStage, () => null)
    return false
  }
  await setHandoffCard($, 'writing', handoffFull)
  if (gen !== handoffGen) {
    if (handoffPhase === 'idle') await update($, handoffCard, card => (card?.kind === 'writing' ? null : card))
    return false
  }
  return true
}

/** The choice the handoff bar opens on: the one made last, else quick and the configured after. */
async function lastHandoffChoice($: EngineInterface): Promise<HandoffChoice> {
  const kept = (await $.store.get('handoffChoice').catch(() => null)) as Partial<HandoffChoice> | null
  const kind = kept?.kind === 'full' ? 'full' : 'quick'
  const after = (['continue', 'confirm', 'copy'] as const).find(a => a === kept?.after) ?? config.handoffAfter
  return { kind, after }
}

// From its last look on, the handoff goes on: /clear queued with the engine cannot be taken back, nor a copy made.
const CLEARING_SAID = 'The handoff is going on now (the chat is cleared once Claude is idle and no dialog is open, or the handoff is copied), so it can no longer be called off.'

/** Calls off a handoff not being cleared yet: waiting, being written, or written. A turn of its own still running
 * answers on, and its answer is not taken. `kept`: where what was written went (keptWhere). */
async function callOffHandoff($: EngineInterface, why = 'called off', kept?: string): Promise<boolean> {
  if (handoffPhase === 'idle' || handoffPhase === 'clearing') return false
  resetHandoff()
  await update($, handoffStage, () => null)
  await update($, handoffCard, () => null)
  if (kept) $.ui.toast(`effortless: ${kept} (${why})`, WHERE_TOAST)
  else $.ui.toast(`effortless: handoff ${why}`)
  $.ui.invalidate('ui.render')
  return true
}

/** Opens the handoff bar above the prompt: the footer's ⇥ and the swamp band's Handoff. Pressed again while a handoff
 * waits, it calls that handoff off. */
async function openHandoffBar($: EngineInterface) {
  if (handoffPhase === 'clearing') {
    $.ui.toast(`effortless: ${CLEARING_SAID}`)
    return
  }
  // An auto handoff's band gives way to the bar; one already being written is called off, as Not now would.
  if (autoAsk) await callOffAutoHandoff($)
  else if (handoffAuto !== undefined) {
    await callOffAutoHandoff($)
    return
  }
  if (await callOffHandoff($)) return
  if (handoffPhase !== 'idle') return
  const choice = await lastHandoffChoice($)
  await update($, handoffPick, () => choice)
  $.ui.invalidate('ui.render')
}

/** The Enter mark as Claude's prompt box draws it: a return arrow, down the right side and back left. */
export function enterSvg(color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><g fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 2.5V7.2A1.8 1.8 0 0 1 9.7 9H2.8"/><path d="M5.3 6.4 2.7 9l2.6 2.6"/></g></svg>`
}
/** The compact bar's Compact: a white pill like the app's primary buttons, GO_CELLS wide. */
// The narrowest bar (in cells) that still has room for a Compact button beside Auto and Handoff.
const COMPACT_BUTTON_MIN_COLUMNS = 80
const GO_CELLS = 12
const GO_W = Math.round(GO_CELLS * 7.9)
function goPillSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${GO_W}" height="20" viewBox="0 0 ${GO_W} 20"><rect width="${GO_W}" height="20" rx="5" fill="#ffffff"/></svg>`
}
/** Compact pressed: on desktop a bar asks for an optional note first; the terminal compacts at once. */
async function openCompact($: EngineInterface, e: { surface: string }) {
  // A compact under a subagent at work would take the chat it reports to from under it.
  if ((await checkAgentsLive($)) > 0) {
    $.ui.toast('effortless: a subagent is still at work. Compact once it is done.')
    return
  }
  if (e.surface === 'terminal') return compactCold($)
  compactNote = ''
  compactOpenedAt = await $.clock.now()
  await update($, compactAsk, () => true)
}
async function closeHandoffBar($: EngineInterface) {
  await update($, handoffPick, () => null)
  $.ui.invalidate('ui.render')
}

/** Go in the handoff bar: keeps the choice for next time and starts the handoff. */
async function goHandoff($: EngineInterface, choice: HandoffChoice) {
  await $.store.set('handoffChoice', choice).catch(() => undefined)
  await closeHandoffBar($)
  if (handoffPhase !== 'idle') {
    $.ui.toast(handoffPhase === 'clearing' ? `effortless: ${CLEARING_SAID}` : 'effortless: a handoff is already under way. Press Handoff again, or run /effortless handoff off, to call it off first.')
    return
  }
  await startHandoff($, choice.kind === 'full', choice.after)
}

/** What the handoff does, by the choice: who writes it, then what follows. */
export function handoffWhat(choice: HandoffChoice, skill: string): { by: string; then: string } {
  // Full is written as a turn, whose answer the person checks before anything follows.
  const by = choice.kind === 'full' ? (skill ? `/${skill}, slower, you check it` : 'Checks git and saves HANDOFF.md, slower, you check it') : 'Done in seconds'
  const then =
    choice.after === 'copy'
      ? 'Copied, chat stays.'
      : choice.after === 'confirm'
          ? 'Clears chat, then waits.'
          : 'Clears chat, carries on.'
  return { by, then }
}

/** What a handoff fork came to, in a few words for /effortless debug: its reason when it wrote nothing. */
export function forkOutcome(result: unknown, ms: number): string {
  const took = `${(ms / 1000).toFixed(1)}s`
  if (result instanceof Error) return `threw: ${result.message.slice(0, 120)} (${took})`
  const r = result as ModelForkResult | undefined
  if (!r || typeof r !== 'object' || !('isAnswered' in r)) return `threw: ${String(result).slice(0, 120)} (${took})`
  if (r.isAnswered) {
    const u = r.usage
    const input = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
    const cached = input ? Math.round((u.cache_read_input_tokens / input) * 100) : 0
    return r.text.trim() ? `answered, ${u.output_tokens} out, ${cached}% cached (${took})` : `answered with blank text (${took})`
  }
  if (r.reason === 'api-error') return `api-error ${r.status ?? 'no response'} ${r.error} (${took})`
  return `${r.reason} (${took})`
}

/** Sends the handoff's own turn (the built-in prompt, or the person's skill) and waits for its answer: the first main
 * turn begun after it. A refused prompt calls the handoff off. */
async function sendHandoffTurn($: EngineInterface, gen: number, text: string | undefined) {
  // Marked before the send: its turn begins before the send resolves.
  handoffPhase = 'turn'
  handoffTurnId = undefined
  handoffSentAt = undefined
  if (text === undefined) await $.command.run({ command: handoffSkillUsed, args: '' })
  else {
    const sent = await $.prompt.submit({ text })
    if (gen === handoffGen && 'drop' in sent && sent.drop !== undefined) {
      await callOffHandoff($, `called off: its prompt was refused (${String(sent.drop).slice(0, 80)})`)
      return
    }
  }
  // Sent, and no turn begun for it yet: the timer gives it HANDOFF_TURN_WAIT_MS to begin.
  if (gen === handoffGen && handoffPhase === 'turn' && handoffTurnId === undefined) handoffSentAt = await $.clock.now().catch(() => Date.now())
}

/** A handoff whose own prompt or skill was sent and began no turn within HANDOFF_TURN_WAIT_MS: called off, so it does
 * not hang, nor take a turn begun much later for its own. */
async function checkHandoffTurnBegan($: EngineInterface) {
  if (handoffPhase !== 'turn' || handoffTurnId !== undefined || handoffSentAt === undefined) return
  const now = await $.clock.now().catch(() => Date.now())
  // Queued behind a turn still running: its minute starts once no turn runs.
  if (turnRunsOrWaits()) {
    if (handoffPhase === 'turn' && handoffTurnId === undefined && handoffSentAt !== undefined) handoffSentAt = now
    return
  }
  if (handoffPhase === 'turn' && handoffTurnId === undefined && handoffSentAt !== undefined && now - handoffSentAt >= HANDOFF_TURN_WAIT_MS)
    await callOffHandoff($, 'called off: no turn began for it, so nothing was written or cleared')
}

/** Whether something began since `moves` was read: a turn, a message sent, or (for a handoff that clears) a subagent. */
async function chatMoved($: EngineInterface, moves: number): Promise<boolean> {
  if (chatMoves !== moves || turnRunsOrWaits()) return true
  return handoffThen !== 'copy' && (await checkAgentsLive($)) > 0
}

/** Writes the handoff: quick by a fork with the built-in prompt (Haiku on a cold cache), full by the person's own skill
 * or the built-in full prompt as a turn. A fork's or Haiku's text goes on at once, unless anything began while it was
 * written: then the handoff is called off. A turn's answer waits for the person (see the ready band). */
async function writeHandoff($: EngineInterface, gen: number) {
  handoffPhase = 'writing'
  const moves = handoffAuto !== undefined ? handoffAutoMoves : chatMoves
  const calledOff =
    handoffAuto !== undefined
      ? 'called off: something began while the auto handoff was written'
      : 'called off: something began while it was written, so nothing was cleared. Press Handoff to write it afresh'
  try {
    if (handoffFull) {
      await sendHandoffTurn($, gen, handoffSkillUsed ? undefined : HANDOFF_FULL_PROMPT)
      return
    }
    let text: string | undefined
    let haikuFail: string | undefined
    // A cold cache: a fork would reread the whole chat at full price and write it to the cache again (one handoff took
    // 8% of a person's 5-hour limit). Haiku writes it from the transcript instead, at a fraction of the price.
    const now = await $.clock.now().catch(() => Date.now())
    const cold = (await read($, cacheLeft)) === 0 || (cacheExpires > 0 && now >= cacheExpires)
    if (cold) {
      const messages = await $.session.messages().catch(() => null)
      const got = messages?.length
        ? await haikuHandoff($, messages).catch((error: unknown) => ({ fail: String(error).slice(0, 80) }))
        : { fail: messages ? 'the chat is empty' : 'the chat could not be read' }
      if ('text' in got) text = got.text
      else haikuFail = got.fail
      // Called off, or to be called off below since something began, while Haiku wrote: no fork is paid for.
      const moved = gen === handoffGen && text === undefined && handoffThen !== 'copy' && (await chatMoved($, moves))
      const did = gen !== handoffGen || moved ? 'called off while Haiku wrote it' : haikuFail === undefined ? 'written by Haiku' : `Haiku failed (${haikuFail}), ${handoffAuto !== undefined ? 'auto handoff called off' : 'forked'}`
      await $.store.set('lastFork', { at: Date.now(), outcome: `cold cache: ${did}` }).catch(() => undefined)
      if (gen !== handoffGen) return
      if (moved) {
        await callOffHandoff($, calledOff)
        return
      }
    }
    let outcome = ''
    // An auto handoff no one asked for does not pay for a fork over a cold cache: Haiku alone, or nothing.
    if (text === undefined && cold && handoffAuto !== undefined) outcome = `cold cache: Haiku failed, ${haikuFail}`
    else if (text === undefined) {
      // The built-in handoff is written by a fork: the same model over this chat as it stands, its start read from the
      // prompt cache, no tools and no turn in the chat. Much quicker than a turn that may go exploring first.
      const startedAt = Date.now()
      const forked = await $.model.fork({ prompt: HANDOFF_PROMPT }).catch((error: unknown) => error)
      outcome = forkOutcome(forked, Date.now() - startedAt)
      // Kept in the store: before a chat's first message the mod's session may start afresh, and its variables with it.
      await $.store.set('lastFork', { at: Date.now(), outcome: haikuFail === undefined ? outcome : `cold cache: Haiku failed (${haikuFail}), forked: ${outcome}` }).catch(() => undefined)
      const answered = forked as ModelForkResult
      if (answered?.isAnswered && answered.text.trim()) text = answered.text
    }
    if (gen !== handoffGen) return
    // A copy clears nothing: what began meanwhile cuts nothing off.
    if (handoffThen !== 'copy' && (await chatMoved($, moves))) {
      if (gen === handoffGen) {
        // Written already: kept on the clipboard rather than thrown away. Not an auto handoff's: nobody asked for it,
        // and the clipboard may hold what the person copied.
        const kept = text !== undefined && handoffAuto === undefined ? keptWhere(await copyHandoff($, handoffMessage(text, handoffThen))) : undefined
        if (gen !== handoffGen) return
        await callOffHandoff($, kept ? 'something began while it was written, so nothing was cleared' : calledOff, kept)
      }
      return
    }
    if (gen !== handoffGen) return
    if (text !== undefined && handoffAuto !== undefined) {
      // Written while the person was away: it waits on the ready band for their press, as a Full one does. That chat
      // is held as Not now holds it, so a handoff passed over (a message typed, ✕) is not written again every quiet
      // spell. Written for another chat than the one now open (/clear, /resume meanwhile), it is not shown here.
      const here = await sameChat($)
      if (gen !== handoffGen) return
      if (!here) {
        await callOffHandoff($, 'called off: the chat changed while the auto handoff was written')
        return
      }
      // A message sent while the chat's id was read: the handoff no longer covers all of the work.
      if (chatMoves !== moves || turnRunsOrWaits()) {
        await callOffHandoff($, calledOff)
        return
      }
      const percent = handoffAuto
      autoHold.set(handoffChat, { quietBelow: percent + AUTO_REGROW, misses: 0 })
      handoffAuto = undefined
      handoffAutoWritten = percent
      handoffText = text
      handoffPhase = 'ready'
      await update($, handoffCard, () => null)
      $.ui.invalidate('ui.render')
      return
    }
    if (text !== undefined) {
      handoffText = text
      await deliverHandoff($, gen, moves)
      return
    }
    // An auto handoff never becomes a turn: it would run in the chat while the person is away.
    if (handoffAuto !== undefined) {
      await callOffHandoff($, `called off: no handoff was written${outcome ? ` (${outcome})` : ''}`)
      return
    }
    // A dialog opened while the fork ran: a prompt sent now would be held back behind it and could run in the chat picked
    // there. Asked for afresh, so it waits for the dialog to be closed.
    if (await dialogOpen($)) {
      if (gen === handoffGen) handoffPhase = 'queued'
      return
    }
    if (gen !== handoffGen) return
    // Nothing to fork (no reply yet) or the fork failed: write it as a turn, as before, and say why.
    if (!outcome.startsWith('nothing-to-fork')) $.ui.toast(`effortless: the fork wrote no handoff (${outcome}); writing it as a turn`)
    await sendHandoffTurn($, gen, HANDOFF_PROMPT)
  } catch (error) {
    if (gen !== handoffGen) return
    resetHandoff()
    await update($, handoffStage, () => null)
    await update($, handoffCard, () => null)
    $.ui.toast(`effortless: handoff failed: ${toastWhy(error instanceof Error ? error.message : String(error))}`)
  }
}

function turnRunsOrWaits(): boolean {
  return openTurnsLive() > 0 || turnBusy()
}

/** Whether the terminal waits on the person: a dialog open, such as the /resume list, or a request for a permission or
 * an answer. False where that cannot be told. */
async function dialogOpen($: EngineInterface): Promise<boolean> {
  if (chatSurface !== 'terminal') return false
  try {
    return (await $.session.info()).state?.status === 'waiting'
  } catch {
    // Refused, or a Claude Code without it.
    return false
  }
}

/** Whether the handoff waits for now, before it is begun: for a turn to end (its
 * answer is not the handoff, and a clear would cut it off), for an open dialog (a prompt or skill sent under the /resume
 * list is held back and would run in the chat picked there), and, if it clears the chat, for the subagents at work, so
 * they have a chat to report to. */
async function handoffMustWait($: EngineInterface): Promise<boolean> {
  const callOff = 'Press Handoff again, or run /effortless handoff off, to call it off.'
  // A turn running, or a message sent whose turn has not begun yet.
  if (turnRunsOrWaits()) {
    if (handoffWaitSaid !== 'turn') {
      handoffWaitSaid = 'turn'
      $.ui.toast(`effortless: the handoff waits for the answer to end. ${callOff}`)
    }
    return true
  }
  if (await dialogOpen($)) {
    if (handoffWaitSaid !== 'dialog') {
      handoffWaitSaid = 'dialog'
      $.ui.toast(`effortless: the handoff waits for the open dialog to be closed. ${callOff}`)
    }
    return true
  }
  if (handoffThen === 'copy') return false
  const live = await checkAgentsLive($)
  if (live === 0) return false
  if (handoffWaitSaid !== 'agents') {
    handoffWaitSaid = 'agents'
    $.ui.toast(`effortless: the handoff waits for ${live} subagent${live === 1 ? '' : 's'} to finish. ${callOff}`)
  }
  return true
}

/** An auto handoff waiting on the ready band while another chat is open (/clear, /resume) and no end of its chat was
 * heard (session.end calls any handoff off): set aside, so a band nobody asked for does not stay over a chat it was not
 * written for. An id that cannot be read sets nothing aside. */
let readyChatChecking = false
async function setAsideInAnotherChat($: EngineInterface) {
  if (readyChatChecking || handoffChat === '') return
  readyChatChecking = true
  try {
    const gen = handoffGen
    const now = await $.session.id().catch(() => '')
    if (gen === handoffGen && handoffPhase === 'ready' && handoffGoAsked !== gen && now !== '' && now !== handoffChat)
      await callOffHandoff($, 'set aside: another chat is open, so nothing was cleared')
  } finally {
    readyChatChecking = false
  }
}

/** Runs from the session's timer, one run per handoff: begins a handoff asked for once nothing holds it, and goes on
 * with a written one the person pressed for. */
export async function finishHandoff($: EngineInterface) {
  if (handoffRunGen === handoffGen) return
  if (handoffPhase === 'turn') return checkHandoffTurnBegan($)
  if (handoffPhase === 'ready' && handoffGoAsked === handoffGen) return goOnHandoff($)
  if (handoffPhase === 'ready' && handoffAutoWritten !== undefined) return setAsideInAnotherChat($)
  if (handoffPhase !== 'queued') return
  const gen = handoffGen
  handoffRunGen = gen
  try {
    // An auto handoff never waits: anything begun since its band calls it off.
    if (handoffAuto !== undefined) {
      const live = await checkAgentsLive($)
      if (gen !== handoffGen) return
      const held = live > 0 || agentsUnread || turnRunsOrWaits() || chatMoves !== handoffAutoMoves || !(await sameChat($)) || (await barsOpen($)) || (await dialogOpen($)) || (await boxHolds($))
      if (gen !== handoffGen) return
      if (held) {
        await callOffHandoff($, 'called off: something began after the auto handoff was shown')
        return
      }
    }
    if (await handoffMustWait($)) return
    // Called off, or a message sent, while the subagents were read.
    if (gen !== handoffGen || handoffPhase !== 'queued' || turnRunsOrWaits()) return
    // Moved to another chat while it waited: nothing is written there for this one.
    const here = await sameChat($)
    if (gen !== handoffGen || handoffPhase !== 'queued' || turnRunsOrWaits()) return
    if (!here) {
      await callOffHandoff($, 'called off: this is not the chat it was asked in, so nothing was written or cleared')
      return
    }
    handoffWaitSaid = ''
    await writeHandoff($, gen)
  } finally {
    if (handoffRunGen === gen) handoffRunGen = undefined
  }
}

/** A written handoff the person pressed for: cleared and sent (or copied) now, or, if a turn or (for one that clears) a
 * subagent is at work, not at all: it stays on the band to press again. It never waits to go on later by itself. */
async function goOnHandoff($: EngineInterface) {
  const gen = handoffGen
  handoffRunGen = gen
  handoffGoAsked = undefined
  try {
    if (turnRunsOrWaits()) {
      $.ui.toast('effortless: Claude is answering, so the handoff did not go on. Press it again once the answer has ended.')
      return
    }
    const moves = chatMoves
    if (handoffThen !== 'copy') {
      const live = await checkAgentsLive($)
      if (gen !== handoffGen || handoffPhase !== 'ready') return
      if (live > 0) {
        $.ui.toast(`effortless: ${live} subagent${live === 1 ? ' is' : 's are'} still at work, so the handoff did not go on. Press it again once ${live === 1 ? 'it is' : 'they are'} done.`)
        return
      }
    }
    await deliverHandoff($, gen, moves)
  } finally {
    if (handoffRunGen === gen) handoffRunGen = undefined
    // A press that did not go on leaves the band: its "Going on" turns back to the button.
    $.ui.invalidate('ui.render')
  }
}

// Auto handoff (setting autoHandoff): once a chat over the share set has sat idle for AUTO_IDLE_MS (no turn, no
// subagent, nothing typed, no bar open), a band counts down AUTO_ASK_MS with a button to call it off; then a quick
// handoff is written while the cache is warm and waits on the ready band: only the person's press clears the chat and
// carries on. Long enough idle that the person has read the reply, short of the cache going cold.
const AUTO_IDLE_MS = 3 * 60_000
const AUTO_ASK_MS = 10_000
// Called off by the person, or missed AUTO_MISSES times: no more asks in that chat until its context grows this much.
const AUTO_REGROW = 10
const AUTO_MISSES = 3
// Since when the chat has been quiet enough, in which chat and at which moves: another chat or anything begun counts
// the quiet afresh. Undefined while it is not quiet.
let autoIdle: { since: number; chat: string; moves: number } | undefined
// The ask on the band: the chat it was made in and the moves seen then, so a /clear, /resume or anything begun during
// the countdown sends nothing on.
let autoAsk: { chat: string; moves: number; until: number; percent: number } | undefined
// Per chat (session id): the share below which no ask comes, and the auto handoffs that ended unwritten.
const autoHold = new Map<string, { quietBelow: number; misses: number }>()
// The second's check is still running: the next one waits for it.
let autoChecking = false
// When the last check ran: a gap longer than AUTO_GAP_MS (a sleep, a paused app) starts the quiet and the band over.
let autoLastCheck: number | undefined
const AUTO_GAP_MS = 5_000
// The app's survey covers the band's spot when it was last drawn there: the countdown cannot be seen, so it waits.
let surveyAt = 0

/** An auto handoff that ended without being written (called off, or nothing written): the third in a chat holds asks
 * off till its context has grown from the share that auto handoff started at. */
function noteAutoMiss(chat: string, percent: number) {
  if (!chat) return
  const hold = autoHold.get(chat) ?? { quietBelow: 0, misses: 0 }
  hold.misses++
  if (hold.misses >= AUTO_MISSES) {
    hold.misses = 0
    hold.quietBelow = percent + AUTO_REGROW
  }
  autoHold.set(chat, hold)
}

/** Whether the prompt box holds text: someone is there. A read that fails holds. Where the app draws its own box it
 * reads empty; an auto handoff written then only costs the writing, as nothing is cleared without a press. */
async function boxHolds($: EngineInterface): Promise<boolean> {
  const box = await $.prompt.read().catch(() => undefined)
  if (!box || typeof box.text !== 'string') return true
  return box.text.trim() !== ''
}

/** A bar, the survey or a compaction over the band, other than the handoff's own stage: an auto handoff waits. */
async function barsOpen($: EngineInterface): Promise<boolean> {
  if (Date.now() - surveyAt < AUTO_GAP_MS) return true
  if ((await read($, handoffPick)) || (await read($, compactAsk)) || (await read($, isCompacting))) return true
  return Boolean((await read($, settingsOpen)) || (await read($, setupStep)))
}

/** Why no auto handoff may be asked for or begun now, or '' when nothing holds it. */
async function autoHeld($: EngineInterface): Promise<string> {
  if (config.autoHandoff === 'off') return 'off'
  if (handoffPhase !== 'idle' || turnRunsOrWaits() || agentsLive > 0) return 'busy'
  if (agentsUnread) return 'subagents unread'
  if ((await read($, handoffStage)) !== null || (await barsOpen($))) return 'bar'
  if (await dialogOpen($)) return 'dialog'
  if (await boxHolds($)) return 'draft'
  return ''
}

/** This chat's context share read now from the app, without the preview file the bars may draw with; undefined when
 * it cannot be read or the chat has no tokens yet. */
async function autoShare($: EngineInterface): Promise<number | undefined> {
  const usage = await $.session.usage().catch(() => undefined)
  const context = usage?.context
  if (!context?.tokens || !context.window) return undefined
  const compactAt = await compactWindowFor($, context.window).catch(() => undefined)
  // Whole points, as the band shows it: the share Not now holds off from is the one the person saw.
  return Math.round(contextShare(context.tokens, context.window, compactAt).percent)
}

async function dropAutoAsk($: EngineInterface) {
  autoAsk = undefined
  await update($, autoHandoffAsk, () => null)
  $.ui.invalidate('ui.render')
}

/** The band's Not now while an auto handoff is asked, or ⇥ or /effortless handoff off while it is asked or written:
 * no auto handoff in this chat until its context has grown AUTO_REGROW more. An auto handoff being written is called
 * off. Everything that stops it is done before the first await, so a step of the handoff that resumes
 * meanwhile sees it called off. True when it held or called off anything. */
async function callOffAutoHandoff($: EngineInterface): Promise<boolean> {
  const ask = autoAsk
  const begun = !ask && handoffAuto !== undefined && handoffPhase !== 'clearing' ? { chat: handoffChat, percent: handoffAuto } : undefined
  const held = ask ?? begun
  if (held) {
    const hold = autoHold.get(held.chat) ?? { quietBelow: 0, misses: 0 }
    hold.quietBelow = Math.max(hold.quietBelow, held.percent + AUTO_REGROW)
    hold.misses = 0
    autoHold.set(held.chat, hold)
  }
  autoAsk = undefined
  autoIdle = undefined
  if (begun) {
    // Set aside first, so it is not counted as a miss on top; the reset moves the handoff on at once.
    handoffAuto = undefined
    resetHandoff()
  }
  await update($, autoHandoffAsk, () => null)
  if (begun) {
    await update($, handoffStage, () => null)
    await update($, handoffCard, () => null)
    $.ui.toast('effortless: auto handoff called off, so nothing was cleared')
  }
  $.ui.invalidate('ui.render')
  return held !== undefined
}

/** Runs from the session's timer each second: counts the quiet, asks on the band, and begins the auto handoff once
 * the countdown ends with the chat as it was. */
export async function checkAutoHandoff($: EngineInterface) {
  if (config.autoHandoff === 'off' && !autoAsk) return
  if (autoChecking) return
  autoChecking = true
  try {
    const now = await $.clock.now().catch(() => Date.now())
    // A gap since the last check ended (the computer slept, the app paused): nobody saw the band or the quiet, so
    // both start over.
    const gap = autoLastCheck === undefined ? 0 : now - autoLastCheck
    const shown = autoAsk !== undefined || (await read($, autoHandoffAsk)) !== null
    if (gap > AUTO_GAP_MS || (await autoHeld($))) {
      autoIdle = undefined
      if (shown) await dropAutoAsk($)
      return
    }
    const chat = await $.session.id().catch(() => '')
    if (autoAsk) {
      // Another chat (/clear, /resume) or anything begun since the band was shown: it goes, and nothing follows.
      if (!chat || chat !== autoAsk.chat || chatMoves !== autoAsk.moves) {
        autoIdle = undefined
        await dropAutoAsk($)
        return
      }
      if (now < autoAsk.until) {
        // The band's seconds count down.
        $.ui.invalidate('ui.render')
        return
      }
      // Taken off the band and begun with nothing awaited between: a Not now pressed before this is seen here, one
      // pressed after calls the handoff off (callOffAutoHandoff).
      const ask = autoAsk
      autoAsk = undefined
      autoIdle = undefined
      try {
        // Held to the band's chat and moves: anything begun from here on calls it off rather than being waited for.
        await startHandoff($, false, 'continue', { percent: ask.percent, chat: ask.chat, moves: ask.moves })
      } finally {
        await update($, autoHandoffAsk, () => null)
        $.ui.invalidate('ui.render')
      }
      return
    }
    // A band with nothing behind it (left from before a reload) goes.
    if (shown) await dropAutoAsk($)
    if (!chat) {
      autoIdle = undefined
      return
    }
    if (!autoIdle || autoIdle.chat !== chat || autoIdle.moves !== chatMoves) {
      autoIdle = { since: now, chat, moves: chatMoves }
      return
    }
    if (now - autoIdle.since < AUTO_IDLE_MS) return
    // The quiet has lasted: read this chat's context afresh. Not again until the chat has been quiet as long once
    // more: the context does not grow while nothing runs.
    autoIdle.since = now
    const moves = chatMoves
    const percent = await autoShare($)
    if (percent === undefined || percent < Number(config.autoHandoff) || percent < (autoHold.get(chat)?.quietBelow ?? 0)) return
    if (chatMoves !== moves || (await autoHeld($)) || (await $.session.id().catch(() => '')) !== chat) return
    // The countdown runs from after the reads, so the band has its full time.
    const shownAt = await $.clock.now().catch(() => Date.now())
    autoAsk = { chat, moves, until: shownAt + AUTO_ASK_MS, percent }
    try {
      await update($, autoHandoffAsk, () => ({ percent, until: shownAt + AUTO_ASK_MS }))
    } catch (error) {
      // No band stored, so none is drawn: nothing may go on behind it.
      autoAsk = undefined
      throw error
    }
    $.ui.invalidate('ui.render')
  } finally {
    // Measured from the end of a check: a slow read is not taken for a sleep.
    autoLastCheck = await $.clock.now().catch(() => Date.now())
    autoChecking = false
  }
}

/** The ready band's button (or /effortless handoff go): the person has read the handoff's start. Marks it to go on;
 * the timer does the rest within the second. Says what came of the press. */
function goReadyHandoff($: EngineInterface): string {
  if (handoffPhase === 'clearing') return CLEARING_SAID
  if (handoffPhase !== 'ready') return 'No written handoff is waiting.'
  if (turnRunsOrWaits()) return 'Claude is still answering. Press it again once the answer has ended.'
  handoffGoAsked = handoffGen
  $.ui.invalidate('ui.render')
  return handoffThen === 'copy' ? 'Copying the handoff.' : 'Clearing the chat and sending the handoff.'
}

/** A handoff that did not go where it was meant to: added to the prompt box (after any draft there), else copied. Says
 * where it went, or that it went nowhere. `isUnsure`: this may still be the old chat, so Enter is not simply advised.
 * Never throws. */
async function keepHandoff($: EngineInterface, message: string, why: string, isUnsure = false) {
  const filled = await $.prompt.fill({ text: message, mode: 'append' }).catch(() => ({ isFilled: false }))
  if (filled.isFilled) {
    $.ui.toast(`effortless: handoff put in the prompt box. ${isUnsure ? 'Press Enter only if this chat is empty, else cut it' : 'Press Enter to go on'} (${toastWhy(why)})`, WHERE_TOAST)
    return
  }
  const copied = await $.ui.copy({ text: message }).catch(() => ({ isCopied: false as const }))
  $.ui.toast(copied.isCopied ? `effortless: handoff copied. Paste it to go on (${toastWhy(why)})` : `effortless: handoff lost: neither the prompt box nor the clipboard took it (${toastWhy(why)})`, WHERE_TOAST)
}

// A toast that says where a handoff went is the only word of it: up longer than the app's 4 seconds.
const WHERE_TOAST = { timeoutMs: 15_000 }

/** A reason at the end of a toast, without the app's own "HooksError: effortless: $.session.load: " before it. A terminal
 * cuts a toast at its width, so where the handoff went comes first and the reason last. */
function toastWhy(why: string): string {
  return why.replace(/^(?:HooksError: )?(?:effortless: )?\$\.[\w.]+: /, '').slice(0, 140)
}

/** Keeps a handoff whose chat stays, to paste into another: on the clipboard, else in the prompt box, to cut from
 * there. Says which took it. Never throws. */
async function copyHandoff($: EngineInterface, message: string): Promise<'copied' | 'box' | 'lost'> {
  const copied = await $.ui.copy({ text: message }).catch(() => ({ isCopied: false as const }))
  if (copied.isCopied) return 'copied'
  // The prompt box takes nothing under an open dialog.
  for (let waited = 0; waited < HANDOFF_CLEAR_WAIT_MS && (await dialogOpen($)); waited += 1000) await $.clock.sleep(1000).catch(() => undefined)
  const filled = await $.prompt.fill({ text: message, mode: 'append' }).catch(() => ({ isFilled: false }))
  return filled.isFilled ? 'box' : 'lost'
}

/** Where a handoff whose chat stays went (copyHandoff), as the start of a toast. */
function keptWhere(kept: 'copied' | 'box' | 'lost'): string {
  return {
    copied: 'handoff copied, not sent. Paste it into a new chat',
    box: 'handoff not sent. Cut it from the prompt box into a new chat',
    lost: 'handoff lost: neither the clipboard nor the prompt box took it',
  }[kept]
}

/** Clears the chat for the handoff: undefined once it ran, else why not.
 * In a terminal $.session.load swaps the chat at once or refuses with nothing changed (under a turn, an open dialog, a
 * hook's veto), so nothing is left queued to clear a chat the person moves to. Refused under an open dialog, it is tried
 * again each second for HANDOFF_CLEAR_WAIT_MS, as long as this is still the chat and nothing began. Elsewhere, on a
 * Claude Code without it, and in a terminal joined to a chat on another machine (which it refuses), /clear: it waits its
 * turn, and another mod's hook can answer it without running it. `isRefused`: by $.session.load. */
async function clearForHandoff($: EngineInterface, moves: number): Promise<{ why?: string; isRefused?: true }> {
  const asCommand = () =>
    $.command.run({ command: 'clear', args: '' }).then(
      () => ({}),
      (error: unknown) => ({ why: error instanceof Error ? error.message : String(error) }),
    )
  const isRemote = async () => {
    try {
      return (await $.session.info()).isWorkspaceRemote === true
    } catch {
      return false
    }
  }
  if (chatSurface !== 'terminal') return asCommand()
  // Refusals in a row with no dialog open.
  let refusedIdle = 0
  const clock = () => $.clock.now().catch(() => Date.now())
  const startedAt = await clock()
  let waited = 0
  for (let tries = 0; ; tries++) {
    let why: string
    try {
      const swapped = await $.session.load({ messages: [] })
      if (swapped?.skip !== undefined) return { why: swapped.skip, isRefused: true }
      // The app's own answer: cleared, whether or not the old chat's end was heard.
      handoffClearHeard = true
      return {}
    } catch (error) {
      const isMissing = error instanceof TypeError
      // Not queued under an open dialog, where it would wait and then clear the chat picked there.
      if ((isMissing || (await isRemote())) && !(await dialogOpen($))) return asCommand()
      why = isMissing ? 'a dialog stayed open' : error instanceof Error ? error.message : String(error)
    }
    // Any other refusal is not waited out, but for one more try: the dialog may have been closed right after it.
    const isOpen = await dialogOpen($)
    refusedIdle = isOpen ? 0 : refusedIdle + 1
    if (handoffClearHeard || waited >= HANDOFF_CLEAR_WAIT_MS || refusedIdle > 1) return { why, isRefused: true }
    if (isOpen && tries === 0 && !handoffChatLeft) $.ui.toast('effortless: the handoff is written. The chat is cleared once the open dialog is closed.')
    await $.clock.sleep(1000)
    // Nothing was cleared, so whatever chat this is now is not the handoff's to go into.
    if (!(await sameChat($)) || handoffChatLeft) {
      handoffChatLeft = true
      return { why, isRefused: true }
    }
    if (chatMoves !== moves || turnRunsOrWaits()) return { why: 'something began before it', isRefused: true }
    // By the clock: a computer that slept meanwhile has kept the person waiting too long for a clear.
    waited = (await clock()) - startedAt
    if (waited > HANDOFF_CLEAR_WAIT_MS) return { why, isRefused: true }
  }
}

/** Clears the chat and puts the written handoff into it, or copies it. Called off, rather than clearing, if anything
 * began since `moves` was read or this is no longer the chat it was asked in. Should the prompt after the clear fail,
 * the handoff goes in the prompt box (or the clipboard). */
async function deliverHandoff($: EngineInterface, gen: number, moves: number) {
  const text = handoffText ?? ''
  const skill = handoffFull ? handoffSkillUsed || undefined : undefined
  handoffPhase = 'clearing'
  // From here on the end of a chat is noted rather than calling the handoff off (session.end).
  handoffClearHeard = false
  handoffChatLeft = false
  handoffOtherCleared = false
  let cleared = false
  let isUnsure = false
  const message = handoffMessage(text, handoffThen === 'copy' ? 'continue' : handoffThen, skill, handoffAutoWritten)
  try {
    if (handoffThen === 'copy') {
      // The chat stays: the handoff goes to the clipboard, ready to paste into another chat. Should the clipboard
      // refuse, it goes in the prompt box instead, to cut from there.
      const kept = await copyHandoff($, message)
      // Under the reply already there, so the next reply takes it away.
      await setHandoffCard($, 'copied', handoffFull, true).catch(() => undefined)
      $.ui.toast(kept === 'copied' ? 'effortless: handoff copied. Paste it into a new chat.' : `effortless: ${keptWhere(kept)}`, WHERE_TOAST)
      return
    }
    await update($, handoffStage, () => 'clearing')
    // The last look before the clear: the same handoff, the same chat, and nothing begun meanwhile.
    const here = (await sameChat($)) && !handoffClearHeard && !handoffChatLeft
    if (gen !== handoffGen || !here || chatMoves !== moves || turnRunsOrWaits()) {
      if (gen === handoffGen) {
        // Written already (a turn's, read by the person, or a fork's): kept on the clipboard rather than thrown away.
        const kept = keptWhere(await copyHandoff($, message))
        $.ui.toast(`effortless: ${kept} (nothing was cleared: ${here ? 'something began just before it' : 'this is not the chat it was written in'})`, WHERE_TOAST)
      }
      await update($, handoffCard, () => null)
      return
    }
    const turnsSeen = turnsBegun
    const endsSeen = turnsEnded
    const { why: ran, isRefused } = await clearForHandoff($, moves)
    // Cleared when the old chat's end by a clear was heard, which comes before the clear returns (seen on 2.1.354).
    const nowIn = await $.session.id().catch(() => '')
    const notSent = async (why: string) => {
      await update($, handoffCard, () => null).catch(() => undefined)
      $.ui.toast(`effortless: ${keptWhere(await copyHandoff($, message))} (${toastWhy(why)})`, WHERE_TOAST)
    }
    // The person opened another chat before the clear (or right after it): nothing is sent into that one.
    const left = () =>
      notSent(nowIn === '' ? 'this may no longer be the chat it was written in' : `another chat was opened first${handoffOtherCleared ? ' and then cleared; /resume opens it again' : ''}`)
    if (handoffChatLeft || (isRefused && !handoffClearHeard && nowIn !== handoffChat)) return await left()
    // Not cleared: refused (a Stop, a host's limit, a hook's veto), or answered by another mod's hook without running. The
    // handoff is then not sent, and goes in this chat's prompt box, where Enter would send it into the old chat, only
    // where the clipboard refuses it.
    if (!handoffClearHeard && nowIn === handoffChat) return await notSent(`the chat was not cleared: ${toastWhy(ran ?? '/clear returned, but this is still the same chat')}`)
    // It may be cleared: from here on the handoff is kept where it can be.
    cleared = true
    // Another id (or none read) with no end heard: this may be a chat the person opened, so it is not sent into.
    isUnsure = !handoffClearHeard
    if (ran !== undefined) throw new Error(ran)
    // /clear waits for the session to be idle: a turn that ran or ended before it (a message on its way at the last
    // look, a turn whose start went unheard) is not in the handoff. It is not carried on from by itself: the person
    // reads it first.
    const hadTurn = turnsBegun !== turnsSeen || turnsEnded !== endsSeen
    if (hadTurn || isUnsure) {
      await update($, handoffCard, () => null).catch(() => undefined)
      await keepHandoff($, message, hadTurn ? 'a turn ran before the chat was cleared and the handoff does not cover it' : 'whether the chat was cleared could not be told', isUnsure)
      return
    }
    // Under the first reply of the cleared chat, gone with the one after it. Its failure must not lose the handoff.
    await setHandoffCard($, 'done', handoffFull).catch(() => undefined)
    // A prompt sent under a dialog opened since (the /resume list) would be held back and run in the chat picked there.
    const isUnderDialog = await dialogOpen($)
    if (handoffChatLeft) return await notSent('the chat was cleared, and another was then opened')
    if (isUnderDialog) return await notSent('the chat was cleared, and a dialog was then opened')
    const entered = await $.prompt.submit({ text: message }).catch((error: unknown) => ({ drop: error instanceof Error ? error.message : String(error) }))
    if ('drop' in entered && entered.drop !== undefined) {
      // The chat is cleared already: the handoff must not be lost.
      await update($, handoffCard, () => null).catch(() => undefined)
      await keepHandoff($, message, `the handoff did not go in (${String(entered.drop).slice(0, 80)})`)
    }
  } catch (error) {
    await update($, handoffCard, () => null).catch(() => undefined)
    const said = `handoff failed: ${toastWhy(error instanceof Error ? error.message : String(error))}`
    // Past the clear (or its attempt) the chat may be gone: the handoff is kept where it can be.
    if (cleared) await keepHandoff($, message, said, isUnsure)
    // Before it, the chat stays: copied, as wherever nothing was cleared.
    else $.ui.toast(`effortless: ${keptWhere(await copyHandoff($, message))} (${toastWhy(said)})`, WHERE_TOAST)
  } finally {
    if (gen === handoffGen) {
      resetHandoff()
      await update($, handoffStage, () => null)
    }
  }
}

/** The user and plugin skills, for the handoff picker in the settings and the setup guide. */
async function loadInstalledSkills($: EngineInterface) {
  // Read here, once, not while drawing: a slow or refused lookup must not cost the panel.
  const installed = await $.command.list().catch(() => [])
  // At most 25, handoff-like ones first: a picker with hundreds of options is more than the slot takes.
  const names = [...new Set(installed.filter(c => c.source === 'user' || c.source === 'plugin').map(c => c.name))]
    .filter(name => !name.startsWith('effortless'))
    .sort((a, b) => Number(!/handoff/i.test(a)) - Number(!/handoff/i.test(b)) || a.localeCompare(b))
    .slice(0, 25)
  await update($, installedSkills, () => names)
}

/** Opens the panel in this load: the panel first, as the list of skills may take seconds; its write to the state draws
 *  the panel again once it is in. */
async function openPluginSettingsHere($: EngineInterface) {
  await update($, settingsOpen, () => true)
  $.ui.invalidate('ui.render')
  void loadInstalledSkills($).catch(() => undefined)
}

/** Opens the effortless settings panel above the prompt: the app does not let a plugin open its /plugin dialog. */
async function openPluginSettings($: EngineInterface) {
  await openPluginSettingsHere($)
  // Before a chat's first message the app may start the mod's session afresh for each command, and the state with
  // it: the request also goes to the store, which outlives that, and the next drawing picks it up.
  // The store is shared by every chat, so the request names this one: another chat must not open its panel too.
  await $.store.set('openSettingsAt', { at: Date.now(), session: await $.session.id().catch(() => '') })
  settingsAskPending = true
  $.ui.invalidate('ui.render')
}
// Whether the next draw asks the store for a settings request, and when it last did (performance.now()).
let settingsAskPending = true
let settingsAskedAt = Number.NEGATIVE_INFINITY
const SETTINGS_ASK_MS = 15_000
// When the read of the settings request under way began (performance.now()): one at a time, and one left unanswered
// for STORE_READ_STALE_MS no longer holds the next.
let settingsAskingSince: number | undefined
const STORE_READ_STALE_MS = 30_000
// A draw that was due to read came while a read was under way: what that read says may be from before, so one more read
// follows it. Read, not drawn again: a draw asked for here could be turned away in its turn, and so on without end.
let settingsAskTurnedAway = false

/**
 * Looks in the store for a settings request for this chat, when one is due, without holding the draw that asks: the
 * store is one file every chat shares, and a draw waited seconds for it. A request found opens the panel right after;
 * a read that fails is made again at the next draw.
 */
function askSettingsRequest($: EngineInterface) {
  const now = performance.now()
  if (!(!chatBegun || settingsAskPending || now - settingsAskedAt >= SETTINGS_ASK_MS)) return
  if (settingsAskingSince !== undefined && now - settingsAskingSince < STORE_READ_STALE_MS) {
    settingsAskTurnedAway = true
    return
  }
  readSettingsRequest($)
}

/** One read of the settings request (askSettingsRequest), and one more after it where a draw was turned away meanwhile. */
function readSettingsRequest($: EngineInterface) {
  const now = performance.now()
  settingsAskPending = false
  settingsAskedAt = now
  settingsAskingSince = now
  settingsAskTurnedAway = false
  void (async () => {
    let asked: unknown
    try {
      asked = await $.store.get('openSettingsAt')
    } catch {
      settingsAskPending = true
      return
    }
    if (!asked || typeof asked !== 'object') return
    const { session, at } = asked as { session?: string; at?: number }
    if (typeof at !== 'number' || session !== (await $.session.id().catch(() => ''))) return
    await $.store.set('openSettingsAt', null)
    // Opened by a timer, as the command opens it: no draw is on in this call, and the panel's write draws it.
    if (Date.now() - at < 60_000 && !(await read($, settingsOpen))) $.clock.after(0, () => void openPluginSettingsHere($).catch(() => undefined))
  })()
    .catch(() => undefined)
    .finally(() => {
      if (settingsAskingSince !== now) return
      settingsAskingSince = undefined
      if (settingsAskTurnedAway) readSettingsRequest($)
    })
}
// Whether this load has seen a prompt or a request of the chat. Before a chat's first message the app may run each
// command in a session of its own, so a request another load wrote is looked for at every draw until then.
let chatBegun = false
// When this load saved the settings (Date.now()), for the card that says so.
let savedHereAt = 0
// The "Settings saved" card is looked for in the store this long after a load or a save: the save reloads the plugin.
const SAVED_ASK_MS = 10_000
// When the settings were last saved, the latest the store or this load said; which card says so (0 for none: each card
// has its number, so an earlier card's timer does not take a later one away); and when the read of it under way began
// (performance.now(); one at a time, as the settings request's).
let savedAtSeen: number | null = null
let savedCard = 0
let savedCards = 0
let savedAskingSince: number | undefined
let savedAskTurnedAway = false

/** The card for settings saved at `savedAt`, `since` ms ago by the host's clock: shown for what is left of SAVED_CARD_MS,
 * and drawn away when that is over. */
function showSavedCard($: EngineInterface, savedAt: number, since: number) {
  savedAtSeen = savedAt
  if (since < 0 || since >= SAVED_CARD_MS) return
  const card = (savedCards += 1)
  savedCard = card
  $.clock.after(SAVED_CARD_MS - since, () => {
    if (savedCard !== card) return
    savedCard = 0
    $.ui.invalidate('ui.render')
  })
  $.ui.invalidate('ui.render')
}

/** Reads when the settings were saved without holding the draw (the store is one file every chat shares); a time recent
 * enough shows the card a draw later. An answer no later than one known here changes nothing. A draw that comes while a
 * read is under way makes one more read follow it, as for the settings request. */
function askSavedAt($: EngineInterface) {
  const now = performance.now()
  if (savedAskingSince !== undefined && now - savedAskingSince < STORE_READ_STALE_MS) {
    savedAskTurnedAway = true
    return
  }
  savedAskingSince = now
  savedAskTurnedAway = false
  void (async () => {
    const value = await $.store.get('settingsSavedAt')
    if (typeof value !== 'number' || (savedAtSeen !== null && value <= savedAtSeen)) return
    showSavedCard($, value, (await $.clock.now().catch(() => Date.now())) - value)
  })()
    .catch(() => undefined)
    .finally(() => {
      if (savedAskingSince !== now) return
      savedAskingSince = undefined
      if (savedAskTurnedAway) askSavedAt($)
    })
}

/** The settings rows the panel changes, by field: saved as the plugin's own setting and used at once. */
// Small purple marks beside the settings rows' titles: text glyphs, which draw wherever text does (an Svg there did not).
const ICON_EFFORT = '◔'
const ICON_JUDGE = '⚖︎'
const ICON_HANDOFF = '⇥'
const ICON_SHOW = '◉'
const SETTING_FIELDS = {
  judge: 'judge',
  bias: 'effortBias',
  floor: 'effortFloor',
  ceiling: 'effortCeiling',
  fableCeiling: 'fableEffortCeiling',
  handoffAfter: 'handoffAfter',
  handoffSkill: 'handoffSkill',
  hide: 'hide',
  swampAt: 'swampAt',
  layout: 'layout',
  compactWith: 'compactWith',
  handoffButton: 'handoffButton',
  autoHandoff: 'autoHandoff',
  modelAuto: 'modelAuto',
  helpers: 'helpers',
  theme: 'theme',
  appearance: 'appearance',
} as const

async function saveSetting($: EngineInterface, field: keyof typeof SETTING_FIELDS, value: string) {
  // Haiku alone from now on: a Jev failure is no longer news. Cleared before the write, which reloads the plugin and
  // cuts off what comes after it here; afterLoad clears it too, for a judge set to Haiku elsewhere.
  if (field === 'judge' && value === 'haiku') {
    // Where the write reloads nothing, a Jev failure from before would still count when Jev is picked again.
    jevFailedInRow = 0
    await update($, judgeDown, () => null).catch(() => undefined)
  }
  // Some Claude Code builds have no /config row for a plugin's settings and refuse the write: the choice kept in the mod's
  // own store is used then (keptSettings). Kept before the write, which reloads the plugin and cuts off what comes after
  // it here; a write that lands changes the app's value, and with it the kept one is over.
  const name = SETTING_FIELDS[field]
  const stored = await $.store.set(keptKey(name), { value, over: appSetting(name) } satisfies KeptSetting).then(() => true, () => false)
  const { deny } = await $.config
    .set({ key: `effortless.${name}`, value })
    .catch((error: unknown) => ({ deny: error instanceof Error ? error.message : String(error) }))
  if (!deny) pluginOptions = { ...pluginOptions, [name]: value }
  if (deny && !stored) $.ui.toast(`effortless: could not save ${field}: ${String(deny).slice(0, 120)}`)
  const raw: Record<string, unknown> = {
    judge: config.judge,
    effortBias: String(config.bias),
    effortFloor: config.floor,
    effortCeiling: config.ceiling,
    fableEffortCeiling: config.fableCeiling,
    handoffAfter: config.handoffAfter,
    handoffSkill: config.handoffSkill,
    hide: config.hide.join(','),
    swampAt: String(config.swampAt),
    layout: config.layout,
    compactWith: config.compactWith,
    handoffButton: config.handoffButton,
    autoHandoff: config.autoHandoff,
    modelAuto: config.modelAuto,
    helpers: config.helpers,
    theme: config.theme,
    appearance: config.appearance,
    [SETTING_FIELDS[field]]: value,
  }
  config = { ...readConfig(raw), typesafeKey: config.typesafeKey }
  applyTheme()
  $.ui.invalidate('ui.render')
}

/** What the app passed in for a setting, as text; empty when it passed none. */
const appSetting = (name: string): string => String(pluginOptions[name] ?? '')

/** A setting kept in the mod's store, and the app's own value of it at that time. Each has a key of its own, so two chats
 * saving different ones do not undo each other. `false` under the key: one that is over. */
type KeptSetting = { value: string; over: string }
const keptKey = (name: string) => `setting.${name}`
const asKept = (raw: unknown): KeptSetting | null => {
  const { value, over } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  return typeof value === 'string' && typeof over === 'string' ? { value, over } : null
}

/**
 * The settings kept in the mod's store, to lay over the app's. Where the app's value is no longer the one noted beside a
 * kept setting, it was changed there later (/config, settings.json): the app's wins, now and from then on. Before 1.72.39
 * they were kept together in `savedSettings`, with no such note: those stay, noted from now on. A store that cannot be
 * read gives none and is not written to.
 */
async function keptSettings($: EngineInterface): Promise<Record<string, string>> {
  const held: Record<string, string> = {}
  try {
    const keys = await $.store.keys()
    const older = keys.includes('savedSettings') ? ((await $.store.get('savedSettings')) as Record<string, unknown> | null) : null
    await Promise.all(
      Object.values(SETTING_FIELDS).map(async name => {
        const key = keptKey(name)
        if (!keys.includes(key)) {
          const value = older?.[name]
          if (typeof value !== 'string') return
          held[name] = value
          // Read again, here and below: another chat may have kept a new choice meanwhile.
          if (((await $.store.get(key)) ?? null) === null) await $.store.set(key, { value, over: appSetting(name) } satisfies KeptSetting)
          return
        }
        const kept = asKept(await $.store.get(key))
        if (!kept) return
        if (kept.over === appSetting(name)) held[name] = kept.value
        else if (asKept(await $.store.get(key))?.over === kept.over) await $.store.set(key, false)
      }).map(one => one.catch(() => undefined)),
    )
  } catch {
    // The app's own settings stand.
  }
  return held
}

/** How long the "Settings saved" card stays above the prompt. */
const SAVED_CARD_MS = 2500
/** The card after Save: the bar's own colours, one line, nothing moving. */
function savedCardTree($: EngineInterface, e: RenderInput<'AbovePrompt'>) {
  const { Box, Text } = themedEls($.ui.resolve(e))
  return (
    <Box key="saved" flexDirection="row" alignItems="center" gap={1} paddingX={1} backgroundColor={DASH_BG} borderStyle="round" borderColor={DASH_EDGE}>
      <Text color={ACCENT}>✓</Text>
      <Text bold>Settings saved</Text>
    </Box>
  )
}

/** Saves every change in the panel's draft, then closes the panel. Nothing changed applies before this. */
async function saveDraft($: EngineInterface) {
  const draft = await read($, settingsDraft)
  const { key, ...rest } = draft
  // The key goes to its file first; the settings then go through the store queue, since each one reloads the plugin.
  if (key?.trim()) await saveJevKey($, key, false)
  const changes: Record<string, string> = {}
  for (const field of Object.keys(SETTING_FIELDS) as (keyof typeof SETTING_FIELDS)[]) {
    const value = rest[field]
    if (value !== undefined) changes[field] = value
  }
  if (key?.trim() && (changes.judge ?? config.judge) !== 'jev') changes.judge = 'jev'
  await update($, settingsDraft, () => ({}))
  await update($, settingsOpen, () => false)
  // Said by a card above the prompt, not a toast. Kept in the store: each setting written reloads the plugin.
  const savedAt = await $.clock.now().catch(() => Date.now())
  // The card shows once the time is kept: a store that refused it shows no card here.
  await $.store.set('settingsSavedAt', savedAt)
  savedHereAt = Date.now()
  showSavedCard($, savedAt, 0)
  await $.store.set('setupSave', changes)
  await drainSetupSave($, true)
}

/** A TYPESAFE_API_KEY line set in an .env file's text: replaced where it is, added where it is not. */
export function withJevKey(text: string, key: string): string {
  const line = `TYPESAFE_API_KEY=${key}`
  if (/^\s*TYPESAFE_API_KEY\s*=.*$/m.test(text)) return text.replace(/^\s*TYPESAFE_API_KEY\s*=.*$/m, line)
  return `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`
}

/**
 * A key pasted in the panel goes to ~/.config/jev/.env, the file the jev skills read: a plugin cannot write the
 * app's secret settings. From then on that file wins over an older key in the settings.
 */
async function saveJevKey($: EngineInterface, key: string, setJudge = true) {
  // A pasted .env line is read the way the Test reads it, so what is saved is what was tested.
  const clean = parseJevKey(key) ?? key.trim()
  if (!clean) return
  const home = (await envUserProfile($)) ?? (await envHome($))
  if (!home) {
    $.ui.toast('effortless: no home folder found to save the key in.')
    return
  }
  const path = `${home}/.config/jev/.env`
  const before = await $.fs.read(path).catch(() => '')
  try {
    await $.fs.write(path, withJevKey(typeof before === 'string' ? before : '', clean))
  } catch (error) {
    $.ui.toast(`effortless: could not save the key: ${(error instanceof Error ? error.message : String(error)).slice(0, 120)}`)
    return
  }
  await $.store.set('keyFromFile', true)
  keyFromFile = true
  askJevFile = undefined
  if (setJudge && config.judge !== 'jev') await saveSetting($, 'judge', 'jev')
  // TYPESAFE_API_KEY comes before the file: then the judge goes on with that key, and its failure band stays.
  const env = await envJevKey($).catch(() => undefined)
  if (env && env !== clean) {
    $.ui.toast('effortless: key saved, but the judge uses TYPESAFE_API_KEY while it is set.')
    $.ui.invalidate('ui.render')
    return
  }
  await update($, judgeDown, () => null)
  warned.clear()
  jevFailedInRow = 0
  $.ui.toast('effortless: key saved. Jev judges from the next message.')
  $.ui.invalidate('ui.render')
}

/** A TypeSafe key the jev judge would use: the settings, TYPESAFE_API_KEY, or ~/.config/jev/.env (Jev was picked). */
async function findTypesafeKey($: EngineInterface): Promise<boolean> {
  return Boolean(await typesafeKeyAnywhere($))
}

/** The TypeSafe key from the settings, TYPESAFE_API_KEY or ~/.config/jev/.env, for a step the person asked for. */
async function typesafeKeyAnywhere($: EngineInterface): Promise<string | undefined> {
  const known = config.typesafeKey || (await envJevKey($))
  if (known) return known
  const home = (await envUserProfile($)) ?? (await envHome($))
  if (!home) return undefined
  const text = await $.fs.read(`${home}/.config/jev/.env`).catch(() => '')
  return parseJevKey(typeof text === 'string' ? text : '')
}

export type SetupStep = 'pick' | 'jev' | 'lean' | 'handoff' | 'look' | 'done'

/** The lean's five stops, cheaper to smarter: a name, and what it does to the judge's pick (see tipped). */
export const LEAN_STOPS = [
  ['Cheapest', 'more picks go lower'],
  ['Cheaper', 'unsure picks go lower'],
  ['Balanced', 'the judge decides'],
  ['Smarter', 'unsure picks go higher'],
  ['Smartest', 'more picks go higher'],
] as const

/** The guide's step after this one: the judge (with its key or URL), the lean, the handoff, then done. */
export function setupNext(step: SetupStep): SetupStep | null {
  if (step === 'pick' || step === 'jev') return 'lean'
  if (step === 'lean') return 'handoff'
  if (step === 'handoff') return 'look'
  if (step === 'look') return 'done'
  return null
}

/** The step Back goes to: the judge's key or URL goes back to the pick, as does the lean. */
export function setupBack(step: SetupStep): SetupStep | null {
  if (step === 'jev' || step === 'lean') return 'pick'
  if (step === 'handoff') return 'lean'
  if (step === 'look') return 'handoff'
  if (step === 'done') return 'look'
  return null
}

/** "2/3" for the step shown; the closing step has no number. */
export function setupCounter(step: SetupStep): string {
  const n = { pick: 1, jev: 1, lean: 2, handoff: 3, look: 4, done: 0 }[step]
  return n ? `${n}/4` : ''
}

/** Shows a step of the guide; the handoff step needs the installed skills to pick from. */
async function goSetup($: EngineInterface, step: SetupStep | null) {
  if (step === 'handoff') await loadInstalledSkills($)
  await update($, setupStep, () => step)
}

/** The guide's choices over the saved settings: what each step shows. */
export function setupShown(draft: SettingsDraft, saved: JudgeConfig) {
  return {
    judge: (draft.judge ?? saved.judge) as JudgeConfig['judge'],
    bias: draft.bias !== undefined ? Number(draft.bias) : saved.bias,
    handoffSkill: draft.handoffSkill ?? saved.handoffSkill,
    hide: (draft.hide ?? saved.hide.join(',')).split(',').filter(Boolean) as Hideable[],
    appearance: (draft.appearance ?? saved.appearance) as JudgeConfig['appearance'],
  }
}

/** Saves what the guide changed, only the fields that differ, then empties its draft. */
async function flushSetup($: EngineInterface) {
  const draft = await read($, setupDraft)
  await update($, setupDraft, () => ({}))
  const saved: Record<string, string> = {
    judge: config.judge,
    bias: String(config.bias),
    handoffSkill: config.handoffSkill,
    hide: config.hide.join(','),
    appearance: config.appearance,
  }
  const changes: Record<string, string> = {}
  for (const field of ['hide', 'judge', 'bias', 'handoffSkill', 'appearance'] as const) {
    const value = draft[field]
    if (value !== undefined && value.trim() !== saved[field]) changes[field] = value.trim()
  }
  await $.store.set('setupSave', changes)
  await drainSetupSave($, true)
}

let drainingSetup = false
// A save here wrote the queue while a drain ran: what it read may be from before the write, so it reads once more
// before it ends. A draw that finds a drain running leaves it alone, so a slow store does not keep one going.
let drainAgain = false
// This load has read the queue of setup changes once: the draws stop looking. A save made here drains it itself.
let setupQueueRead = false

/**
 * Saves the setup's changes one at a time from the store. Each saved setting reloads the plugin, which cuts off a loop
 * here, so a field leaves the store before it is saved and the reloaded plugin carries on with the rest.
 */
async function drainSetupSave($: EngineInterface, wrote = false) {
  if (drainingSetup) {
    if (wrote) drainAgain = true
    return
  }
  drainingSetup = true
  drainAgain = false
  // Read through again before the draws stop looking: what this drain was called for may fail on its way.
  setupQueueRead = false
  try {
    for (;;) {
      let held: unknown
      try {
        held = await $.store.get('setupSave')
      } catch {
        // Unread: the draws look again.
        return
      }
      const queue = (held ?? {}) as Record<string, string>
      const [field] = Object.keys(queue)
      if (!field) {
        if (!drainAgain) {
          // Read through to the end: the draws stop looking. A drain cut short (a write or a save that failed) leaves this
          // false, so the next draw carries on with the rest.
          setupQueueRead = true
          return
        }
        drainAgain = false
        continue
      }
      const { [field]: value, ...rest } = queue
      await $.store.set('setupSave', Object.keys(rest).length ? rest : null)
      if (field in SETTING_FIELDS) await saveSetting($, field as keyof typeof SETTING_FIELDS, value)
    }
  } finally {
    drainingSetup = false
  }
}

/** The judge is settled (picked or skipped): the guide does not open by itself again, and the footer shows ⚙. */
async function markSetupDone($: EngineInterface) {
  await Promise.all([update($, setupPending, () => false), $.store.set('setupDone', true)])
}

/** Closes the guide at its last step, saving what was picked. */
async function finishSetup($: EngineInterface) {
  await markSetupDone($)
  await goSetup($, null)
  await flushSetup($)
}

/** The ✕: closes the guide; what was picked so far is kept. */
async function closeSetup($: EngineInterface) {
  await goSetup($, null)
  await flushSetup($)
}

/** The person picked a judge in the guide: then the judge's key or URL, or the next step. Saved at the end. */
async function pickJudge($: EngineInterface, choice: 'haiku' | 'jev') {
  // Haiku is saved as Auto: Jev whenever a TypeSafe key is there, Haiku otherwise and whenever Jev does not answer.
  await update($, setupDraft, d => ({ ...d, judge: choice === 'haiku' ? 'auto' : choice }))
  await markSetupDone($)
  if (choice === 'haiku') {
    $.ui.toast('effortless: Haiku 5.5 judges, no key needed. Add a Jev key later for faster answers.')
    return goSetup($, 'lean')
  }
  if (choice === 'jev' && (await findTypesafeKey($))) {
    $.ui.toast('effortless: Jev judges with the TypeSafe key it found.')
    return goSetup($, 'lean')
  }
  await goSetup($, choice)
}

/** 1234 -> "1.2k", 87 -> "87". */
function tokens(n: number): string {
  const v = Math.abs(n)
  const text = v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v)
  return n < 0 ? `-${text}` : text
}

const share = (part: number, whole: number) => `${Math.round((part / whole) * 100)} %`

/**
 * What /effortless stats answers: what the prompts Auto steered cost, measured, split by kind and by effort,
 * and what the judge took. No "saved" figure: what a prompt would have cost at another effort is not known,
 * since effort mostly changes how many tool calls it makes. Cost is in tokens weighted as priced (WEIGHT).
 */
export function savedText(raw: Spent): string {
  const t = asSpent(raw)
  const judged = t.judge.jev + t.judge.haiku
  const helperRuns = EFFORTS.reduce((n, e) => n + (t.helpers.runs[e] ?? 0), 0)
  if (t.prompts === 0 && judged === 0 && t.moved === 0 && helperRuns === 0) return 'nothing measured yet'
  const input = t.input * WEIGHT.input
  const write = t.write * WEIGHT.write
  const cached = t.read * WEIGHT.read
  const out = t.out * WEIGHT.out
  const total = input + write + cached + out
  const lines = [
    `${t.prompts} prompts, ${t.requests} requests, cost about ${tokens(Math.round(total))} tokens weighted by price` +
      (total > 0 ? ` (cache reads ${share(cached, total)}, cache writes ${share(write, total)}, output ${share(out, total)})` : ''),
  ]
  const per = EFFORTS.filter(e => t.byEffort[e]?.prompts).map(e => {
    const b = t.byEffort[e]!
    return `${EFFORT_LABELS[e]} ${b.prompts}, average ${tokens(Math.round(b.cost / b.prompts))}`
  })
  if (per.length) lines.push(`Per prompt: ${per.join('; ')}`)
  if (t.moved) {
    lines.push(`Cheaper model: ${t.moved} prompt${t.moved === 1 ? '' : 's'} moved down, ${t.redone} redone (${share(t.redone, t.moved)})`)
  }
  if (helperRuns) {
    const per = EFFORTS.filter(e => t.helpers.runs[e]).map(e => `${EFFORT_LABELS[e]} ${t.helpers.runs[e]}`)
    lines.push(`Helpers: ${helperRuns} subagent${helperRuns === 1 ? '' : 's'} (${per.join(', ')}), ${t.helpers.requests} requests, cost about ${tokens(Math.round(t.helpers.cost))} tokens`)
  }
  if (judged) {
    lines.push(`Judge: Jev ${t.judge.jev}, Haiku ${t.judge.haiku}, average ${Math.round(t.judge.ms / judged)} ms, ${tokens(t.judge.tokens)} tokens in all`)
  }
  return lines.join('\n')
}

/** You picked an effort (terminal rows): Auto for effort goes off and the requests follow; Enter on /effort moves the app. */
async function pickEffort($: EngineInterface, level: Effort) {
  const t0 = Date.now()
  const inUse = (await read($, model)) ?? (await sessionModel($))
  const t1 = Date.now()
  // Together, so the app redraws once for the click and not once per write.
  await Promise.all([
    update($, isAuto, () => false),
    $.store.set('isAuto', false),
    choose($, { model: inUse, effort: level, why: 'your pick', by: 'manual' }),
  ])
  const t2 = Date.now()
  await typeCommand($, `/effort ${level}`)
  const t3 = Date.now()
  void proof($, `click ${level}: ${t3 - t0} ms (read ${t1 - t0}, state ${t2 - t1}, typed command ${t3 - t2})`)
}

async function toggleAutoEffort($: EngineInterface) {
  const turnOn = !(await read($, isAuto))
  await update($, isAuto, () => turnOn)
  await $.store.set('isAuto', turnOn)
}

async function choose($: EngineInterface, next: Pick | null) {
  pickCarried = false
  const before = await read($, pick)
  await Promise.all([update($, pick, () => next), $.store.set('pick', next)])
  // A change Auto made is shown as "Low → High" for a moment, so the switch is seen.
  if (next && next.by !== 'manual' && before && before.model !== 'haiku' && before.effort !== next.effort) {
    const change = { from: before.effort, to: next.effort, fromAuto: isAutoPick(before), toAuto: isAutoPick(next) }
    await update($, switched, () => change)
    $.clock.after(SWITCHED_MS, () => void update($, switched, () => null))
  }
}

/** Everything a redraw needs, read together: the reads go out at once instead of one after the other. */
// The context figures from the last usage check, for the cache tooltip.
let lastContext: { tokens: number; window: number; percent: number } | null = null

/** A small ring filled to `percent`, for the context in the swamp band. */
export function ringSvg(percent: number, color: string): string {
  const p = Math.max(0, Math.min(100, percent))
  const c = 2 * Math.PI * 6
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="none" stroke="${color}" stroke-opacity=".25" stroke-width="2.2"/><circle cx="8" cy="8" r="6" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="${((c * p) / 100).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 8 8)"/></svg>`
}

/** The dashboard's settings icon: an outlined cog of eight teeth, drawn rather than a glyph, since the gear character
 * is a different shape in every font. */
export function settingsSvg(color: string): string {
  const step = (2 * Math.PI) / 8
  const pts: string[] = []
  for (let i = 0; i < 8; i++) {
    const a = i * step
    const at = (f: number, r: number) => `${(7 + r * Math.cos(a + f * step)).toFixed(2)},${(7 + r * Math.sin(a + f * step)).toFixed(2)}`
    pts.push(at(-0.42, 4.6), at(-0.27, 4.6), at(-0.2, 6.1), at(0.2, 6.1), at(0.27, 4.6), at(0.42, 4.6))
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><g fill="none" stroke="${color}" stroke-width="1.3" stroke-linejoin="round" shape-rendering="geometricPrecision"><path d="M${pts.join('L')}Z"/><circle cx="7" cy="7" r="2"/></g></svg>`
}

/** The settings rows' icons, drawn in the cog's outline style (14 px, 1.3 stroke) rather than font glyphs, which
 * differ per font. */
export function rowIconSvg(kind: 'effort' | 'model' | 'judge' | 'handoff' | 'show' | 'quick' | 'full', color: string): string {
  const shapes = {
    // A gauge: an open arc with a needle.
    effort: '<path d="M2.6 10.4A5 5 0 1 1 11.4 10.4"/><path d="M7 8.2L9.6 5.2"/><circle cx="7" cy="8.6" r=".9"/>',
    // Layers: the models, stacked.
    model: '<path d="M7 2 12.2 4.7 7 7.4 1.8 4.7Z"/><path d="M1.8 7.3 7 10 12.2 7.3"/><path d="M1.8 9.9 7 12.6 12.2 9.9"/>',
    // Scales: a beam on a post, two pans.
    judge: '<path d="M7 2.4V11.6M4.4 11.6H9.6M2.6 4.2H11.4"/><path d="M2.6 4.2L1.2 7.6A1.5 1.5 0 0 0 4 7.6Z"/><path d="M11.4 4.2L10 7.6A1.5 1.5 0 0 0 12.8 7.6Z"/>',
    // An arrow into a bar: hand off.
    handoff: '<path d="M1.8 7H9.4M6.6 4.2L9.4 7L6.6 9.8"/><path d="M11.8 2.6V11.4"/>',
    // A pencil: customize. The tip down left, a line across the ferrule.
    show: '<path d="M9.6 2.1 11.9 4.4 4.9 11.4 2.1 11.9 2.6 9.1Z"/><path d="M8.1 3.6 10.4 5.9"/>',
    // Quick and Full are drawn solid below: an outline at 14 px was too thin to read.
    quick: '',
    full: '',
  }[kind]
  if (kind === 'quick' || kind === 'full') {
    const solid = kind === 'quick'
      // A bolt: the quick handoff, done in seconds.
      ? 'M8.6 1 2.8 8.2H6.6L5.4 13 11.2 5.8H7.4Z'
      // A pen: the full handoff, written out by your skill.
      : 'M10.2 1.5 12.5 3.8 5.3 11 2.3 11.7 3 8.7ZM9 2.7 11.3 5'
    return `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><path d="${solid}" fill="${color}" stroke="${color}" stroke-width="0.6" stroke-linejoin="round"/></svg>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><g fill="none" stroke="${color}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" shape-rendering="geometricPrecision">${shapes}</g></svg>`
}

/** A band's entrance: a soft violet wash that fades and a light sweep passing left to right, once, as the band
 * appears. The app has no transitions for a band (its tree is swapped at once), but a plain Svg's CSS animation starts
 * when the image is first drawn and is not restarted by a redraw with the same source. Stretched to the band
 * (preserveAspectRatio none: the app scales a Svg down to its box's width but keeps its height), behind the content. */
export const INTRO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="240" viewBox="0 0 1600 240" preserveAspectRatio="none"><style>.w{opacity:0;animation:w .7s ease-out}.s{opacity:0;animation:s 1.1s cubic-bezier(.2,.7,.2,1)}@keyframes w{from{opacity:.16}to{opacity:0}}@keyframes s{from{transform:translateX(-520px);opacity:1}80%{opacity:1}to{transform:translateX(1700px);opacity:0}}</style><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".55" stop-color="#b9a7ff" stop-opacity=".16"/><stop offset=".7" stop-color="#fff" stop-opacity=".1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect class="w" width="1600" height="240" fill="#8b6cff"/><rect class="s" width="480" height="240" fill="url(#g)"/></svg>`

/** k/M for token counts: 420000 -> "420k", 1000000 -> "1.0M". */
function kTokens(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`
}

async function snap($: EngineInterface) {
  const [auto, autoModel, current, judging, wanted, shownByApp, modelNow, switchedNow, pausedNow, cacheNow, compacting] = await Promise.all([
    read($, isAuto),
    read($, isAutoModel),
    read($, pick),
    read($, isJudging),
    read($, suggestion),
    read($, appEffort),
    read($, model),
    read($, switched),
    read($, paused),
    read($, cacheLeft),
    read($, isCompacting),
  ])
  return { auto, autoModel, ...heldToModel(current, switchedNow, (auto && routed) || modelNow), judging, wanted, shownByApp, modelNow, pausedNow, cacheNow, compacting }
}

/** What the band shows: Auto's pick as it goes out on the chat's model, held to that model's Max (Fable/Mythos max on Fable and Mythos).
 * The pick itself keeps the judged level, so a later model or setting gets it back; each request is held as it goes. */
export function heldToModel(current: Pick | null, switchedNow: { from: Effort; to: Effort; fromAuto?: boolean; toAuto?: boolean } | null, modelNow: ModelKey | null, cfg: { floor: Effort; ceiling: Effort; fableCeiling: Effort | 'same' } = config) {
  const id = MODELS.find(m => m.key === (modelNow ?? current?.model))?.id
  if (!id) return { current, switchedNow }
  // Each end as it went out: Auto's held to the model's Max, yours (or a level you named) as it is.
  const out = (effort: Effort, auto: boolean) => (auto ? modelCapped(effort, id, cfg) : effort)
  const effort = current && out(current.effort, isAutoPick(current))
  const shown = !current || effort === current.effort ? current : { ...current, effort: effort!, why: 'your settings' }
  const moved = switchedNow && { from: out(switchedNow.from, switchedNow.fromAuto ?? true), to: out(switchedNow.to, switchedNow.toAuto ?? true) }
  return { current: shown, switchedNow: moved && moved.from !== moved.to ? moved : null }
}

/** Auto's pick, as against yours or a level you named: only Auto's is held to a model's Max. */
export function isAutoPick(p: Pick): boolean {
  return p.by !== 'manual' && p.by !== 'named'
}

/** The effort a pick runs at on this model: Auto's held to the model's range, yours (or a named level) as it is. */
export function goesOut(p: Pick, modelId: string, cfg: { floor: Effort; ceiling: Effort; fableCeiling: Effort | 'same' } = config): Effort {
  return isAutoPick(p) ? modelCapped(p.effort, modelId, cfg) : p.effort
}
type Snap = Awaited<ReturnType<typeof snap>>

/** The hover cards' text: what Auto did and why, and what the cache countdown means with the context it guards. */
function hoverTips(v: Snap): { effort: string; cache: string } {
  const effortTip = !v.auto
    ? 'Auto is off: the effort stays as you set it. The power button turns Auto on.'
    : v.pausedNow
      ? 'Auto waits on this model: an effort change may rewrite its prompt cache.'
      : !effortOf(v, v.modelNow ?? 'sonnet')
        ? 'This model runs without an effort level, so Auto has nothing to set.'
      : [
          v.current ? `Auto picked ${EFFORT_LABELS[v.current.effort]}${v.current.by !== 'manual' ? ` (${v.current.by})` : ''}` : 'Auto picks the effort for each message',
          v.current?.why ? `Why: ${v.current.why}` : '',
          `Lean: ${['much cheaper', 'cheaper', 'as the judge says', 'smarter', 'much smarter'][config.bias + 2]} · range ${config.floor} to ${EFFORTS[Math.max(EFFORTS.indexOf(config.floor), EFFORTS.indexOf(ceilingFor((v.auto && routed) || v.modelNow || undefined)))]}`,
        ]
          .filter(Boolean)
          .join(' · ')
  const ctx = lastContext && lastContext.window ? ` · Context ${Math.round(lastContext.percent)}% · ${kTokens(lastContext.tokens)}/${kTokens(lastContext.window)}` : ''
  const cacheTip =
    v.cacheNow === 0
      ? `Prompt cache cold: the next message reads the whole chat again at full price. Compact first to save.${ctx}`
      : `Prompt cache warm for ${cacheLabel(v.cacheNow ?? 0)} more: the next message reads the chat from cache, cheap and fast.${ctx}`
  return { effort: effortTip, cache: cacheTip }
}

/** The effort to show: yours or the judge's, else what the app itself runs with; not shown on Haiku. */
function effortOf(v: Snap, inUse: ModelKey): Effort | undefined {
  if (inUse === 'haiku') return undefined
  if (v.current) return v.current.effort
  return EFFORTS.includes(v.shownByApp as Effort) ? (v.shownByApp as Effort) : undefined
}

// For /effortless debug: how often the app asked for the band, when, and the last error drawing it.
// /effortless probe N: 1 a bare box, 2 the panel's frame and header only, 3 the panel without pickers or fields.
let probeLevel = 0
let renderCalls = 0
let lastRenderProps = ''
let lastRenderBranch = ''
// Every time the app asked for the band, with what it sent, written (only while the proof log is on: EFFORTLESS_LOG, or a
// dev-mods load; else one file a chat piled up for good) to ~/.claude/mod-logs/effortless-render-<chat>.log each second
// (the last 300): how often the band is really redrawn in the app, which the render rig cannot see (hover flicker).
const renderLog: string[] = []
// Where the saved lines end, counted from the first line of the load (the lines cut from the front included, so a cut
// while a write is on its way moves nothing), and whether a write is on its way: one write at a time, and a line counts
// as saved only after the write went through (a failed one is written again the next second).
let renderLogDropped = 0
let renderLogSaved = 0
let renderLogWriting = false
// No folder to write to (no CLAUDE_CONFIG_DIR and no home): the environment does not change within a load, so ask once.
let renderLogNoDir = false
// The one ask for the chat's id, where the load has no session start: render log and timing log share it.
let sessionAsk: Promise<void> | undefined
/** The folder whose mod-logs the logs go in: CLAUDE_CONFIG_DIR when set, else <home>/.claude. Trailing separators go, a root's own
 * one stays (`\`, `C:\`), and a drive alone (`C:`) stays as given. */
export function logDirOf(configured: string | undefined, home: string | undefined): string | undefined {
  const raw = String(configured ?? '').trim()
  if (raw) {
    const stripped = raw.replace(/[\\/]+$/, '')
    const isRoot = stripped === '' || /^[A-Za-z]:$/.test(stripped)
    return isRoot && stripped !== raw ? stripped + raw.charAt(raw.length - 1) : stripped
  }
  return home ? `${home}/.claude` : undefined
}
/** A file of that name in that folder: no separator added after one, nor after a drive alone. */
export function logFileOf(dir: string, fileName: string): string {
  return /[\\/:]$/.test(dir) ? `${dir}${fileName}` : `${dir}/${fileName}`
}
export const renderLogName = (session: string) => `effortless-render-${session}.log`
/** The timing log's part `part` (from 1) of this load of the chat: a part is never written over by another load or chat. */
export const timingLogName = (session: string, load: string, part: number) => `effortless-timing-${session}-${load}-${String(part).padStart(3, '0')}.log`
export const TIMING_PART_LINES = 500
export const TIMING_KEEP_PARTS = 5
export type TimingPart = { no: number; lines: string[]; saved: number; session?: string }
export type TimingBuffer = { parts: TimingPart[]; nextNo: number; dropped: number }
export const newTimingBuffer = (): TimingBuffer => ({ parts: [], nextNo: 1, dropped: 0 })
/** Adds a line to the current part. A full part makes the next one; of the parts not yet written, at most five are kept:
 * the oldest goes, and the new part opens with `dropped parts=<all dropped so far>`. */
export function pushTiming(buf: TimingBuffer, line: string, iso: string, session: string): void {
  let part = buf.parts[buf.parts.length - 1]
  if (!part || part.lines.length >= TIMING_PART_LINES) {
    // A written part is out of the memory; one not written yet stays.
    buf.parts = buf.parts.filter(p => p.saved < p.lines.length)
    let isCut = false
    while (buf.parts.length >= TIMING_KEEP_PARTS) {
      buf.parts.shift()
      buf.dropped++
      isCut = true
    }
    part = { no: buf.nextNo++, lines: [], saved: 0 }
    if (isCut) part.lines.push(`${iso} ${session} dropped parts=${buf.dropped}`)
    buf.parts.push(part)
  }
  part.lines.push(line)
}
// Timing lines of this load (draws, update checks), apart from the render log whose last 300 lines hold them for minutes
// only: written part by part, one write at a time, each part marked saved only by its own write going through.
let timing = newTimingBuffer()
let timingWriting = false
let loadId = '00000000'
const timingAdd = (line: string) => pushTiming(timing, line, new Date().toISOString(), loadedSession)
/** The chat's 8 characters once known: from the session start, else asked for once; undefined where there is none. */
async function knownSession($: EngineInterface): Promise<string | undefined> {
  if (loadedSession === '-' || loadedSession === '?') {
    sessionAsk = sessionAsk ?? $.session.id().then(
      sid => {
        if (sid && (loadedSession === '-' || loadedSession === '?')) loadedSession = String(sid).slice(0, 8)
      },
      () => undefined,
    )
    await sessionAsk
  }
  return loadedSession !== '-' && loadedSession !== '?' && /^[\w-]+$/.test(loadedSession) ? loadedSession : undefined
}
/** Writes the parts not yet saved, oldest first, each whole to its own file; stops at the first write that fails. */
async function writeTimingLog($: EngineInterface) {
  if (timingWriting || renderLogNoDir || !timing.parts.some(p => p.saved < p.lines.length)) return
  timingWriting = true
  try {
    const session = await knownSession($)
    if (!session) return
    const dir = await renderLogDir($)
    if (!dir) {
      renderLogNoDir = true
      return
    }
    for (let guard = 0; guard < TIMING_KEEP_PARTS + 1; guard++) {
      const part = timing.parts.find(p => p.saved < p.lines.length)
      if (!part) return
      // The chat a part is named for is fixed at its first write; a later write of it goes to the same file.
      part.session = part.session ?? session
      const upto = part.lines.length
      await $.fs.write(logFileOf(dir, timingLogName(part.session, loadId, part.no)), namedLines(part.lines.slice(0, upto), part.session).join('\n') + '\n')
      // Only this part's own count: a part that went on meanwhile has more lines past `upto`, still to write.
      part.saved = Math.max(part.saved, upto)
    }
  } catch {
    // Not marked as saved: the next second writes it again.
  } finally {
    timingWriting = false
  }
}
async function renderLogDir($: EngineInterface): Promise<string | undefined> {
  const configured = await envConfigDir($).catch(() => undefined)
  const isSet = String(configured ?? '').trim() !== ''
  const base = logDirOf(configured, isSet ? undefined : ((await envUserProfile($)) ?? (await envHome($))))
  // A folder of their own: every open chat looks through all the files right under ~/.claude each time one of them
  // changes, so thousands of logs there kept the PC busy (2026-12-22). A write makes the folder where it is missing.
  return base === undefined ? undefined : logFileOf(base, 'mod-logs')
}
/** The file's lines: those made before the chat was known carry `-` (or `?`, where its id could not be read at start)
 * for it, which the known one takes. */
export function namedLines(lines: readonly string[], session: string): string[] {
  return lines.map(line => line.replace(/^(\S+) [-?] /, `$1 ${session} `))
}
async function writeRenderLog($: EngineInterface) {
  // Kept to the last 300 whether or not a write can go: a load that cannot write still holds no more than that.
  if (renderLog.length > 600) {
    const dropped = renderLog.length - 300
    renderLog.splice(0, dropped)
    renderLogDropped += dropped
  }
  if (renderLogWriting || renderLogNoDir || renderLogDropped + renderLog.length <= renderLogSaved) return
  renderLogWriting = true
  try {
    if (!(await proofPath($))) return
    // A reload with no session start (an older Claude Code) leaves the chat unknown: ask once; without it there is no file to name.
    const session = await knownSession($)
    if (!session) return
    const dir = await renderLogDir($)
    if (!dir) {
      renderLogNoDir = true
      return
    }
    const upto = renderLogDropped + renderLog.length
    // One file per chat: a shared file was overwritten whole by whichever chat drew last.
    await $.fs.write(logFileOf(dir, renderLogName(session)), namedLines(renderLog.slice(-300), session).join('\n') + '\n')
    renderLogSaved = Math.max(renderLogSaved, upto)
  } catch {
    // Not marked as saved: the next second writes it again.
  } finally {
    renderLogWriting = false
  }
}
// Per surface: when its last draw was asked (performance.now) and how many it has had in this load.
const drawAskedAt = new Map<string, number>()
const drawsBySurface = new Map<string, number>()
// The draws of this load under way, and how many have begun: a slow draw's line says how many ran beside it.
let drawsInFlight = 0
let drawSerial = 0
/** Whether a draw goes in the timing log: a failed one, the first five of its surface, a slow one (200 ms), or one after a
 * long quiet (5000 ms). */
export function drawLogged(drawsSoFar: number, tookMs: number, gapMs: number, failed = false): boolean {
  return failed || drawsSoFar <= 5 || tookMs >= 200 || gapMs >= 5000
}
/** One timing-log line for a draw: how long it took, how long after the previous ask (-1 for the first), how it ended. */
export function drawLine(iso: string, session: string, tookMs: number, gapMs: number, failed: boolean, steps?: DrawSteps): string {
  const where = steps
    ? ` steps restore=${Math.round(steps.restore)} ask=${Math.round(steps.ask)} build=${Math.round(steps.build)} app=${Math.round(steps.app)} ping=${Math.round(steps.ping)}` +
      (steps.bands === undefined ? '' : ` bands=${Math.round(steps.bands)}`) +
      (steps.first === undefined ? '' : ` first=${Math.round(steps.first)}`) +
      (steps.slowest === undefined ? '' : ` slowest=${steps.slowest.name}:${Math.round(steps.slowest.ms)} fastest=${Math.round(steps.slowest.fastest)}`) +
      (steps.overlap === undefined ? '' : ` overlap=${steps.overlap}`)
    : ''
  return `${iso} ${session} draw took ${Math.round(tookMs)} ms gap ${Math.round(gapMs)} ms ${failed ? 'failed' : 'ok'}${where}`
}
/** Where a slow draw's time went, in ms: restoring the cache, starting the read of the settings request, the build (all
 * the rest before the hand-on), the app's own draw, and one round trip to the host's clock (`$.clock.now()`). Of the
 * build, `bands` is the part before the rows at rest (the bands and cards looked for), where the draw got that far, and
 * `first` the draw's first awaited read of the host's state (whether the settings panel is open).
 * `slowest` is the read that took longest of those the bands ask for at once and had answered by then, by its name, with
 * the time of the quickest: about the same, and all of them waited on the host, not on the one named.
 * `overlap` counts the other draws of this load that ran during this one (begun before it or during it). */
export type DrawSteps = { restore: number; ask: number; build: number; app: number; ping: number; bands?: number; first?: number; slowest?: { name: string; ms: number; fastest: number }; overlap?: number }
/** One timing-log line for an update check: how long, and which way the version was found. */
export function updateLine(iso: string, session: string, ms: number, via: UpdateVia, ok: boolean): string {
  return `${iso} ${session} update check ${Math.round(ms)} ms via ${via} ${ok ? 'ok' : 'failed'}`
}
let lastRenderAt = 0
let loadedSession = '-'
// When this module loaded, for the render log's "first draw" line.
let loadedAt = Date.now()
let firstDrawLogged = false
let lastRenderError = ''
let sessionStarted = 0
// When the app's SessionStart came and what it said, for /effortless debug: a cold band that shows late is either a
// late signal or a redraw the app did not take.
let classicStart: { at: number; said: string } | null = null
// /effortless cold shows the band whatever the chat's size, until the next response (a test of the band itself).
let coldForced = false
let handoffTimer: { cancel: () => void } | undefined
const HANDOFF_POLL_MS = 1000
// The model this prompt's requests run on when the judge picked a cheaper one than the chat's, else null. The chat's
// own model stays as it is: each request is sent to the cheaper model in turn.step, so the chat model's cache stays warm
// for the next prompt that needs it.
let routed: ModelKey | null = null
// Prompts left that stay on the chat's model, after a cheaper answer was redone.
let stayUp = 0
const MODEL_RANK: ModelKey[] = ['haiku', 'sonnet', 'opus', 'fable', 'mythos']
/** The model a verdict sends this prompt to: a cheaper one than the chat's, or null for the chat's own. Never Fable or Mythos. */
export function routeTo(verdict: ModelKey, inUse: ModelKey): ModelKey | null {
  if (verdict === 'fable' || verdict === 'mythos') return null
  return MODEL_RANK.indexOf(verdict) < MODEL_RANK.indexOf(inUse) ? verdict : null
}
/** The model a verdict suggests switching to. Mythos 5.2 is Fable 5.2 for organizations Anthropic has verified: a
 *  verdict for either means the chat's own when the chat is on one of them, and Fable otherwise. */
export function asOffered(verdict: ModelKey, inUse: ModelKey): ModelKey {
  if (verdict !== 'fable' && verdict !== 'mythos') return verdict
  return inUse === 'fable' || inUse === 'mythos' ? inUse : 'fable'
}

// What one input token costs on each model, in Sonnet's price: Opus about 2x (measured: the same prompt cost 1.97x on Opus), Haiku a twentieth ($0.10 against $2 a million input tokens, for a prompt of up to 100k tokens), Fable and Mythos 4x ($8). These are the ratios
// the savings estimate uses; they only have to be right enough to tell which side of a switch is cheaper.
export const MODEL_PRICE: Record<ModelKey, number> = { haiku: 0.05, sonnet: 1, opus: 2, fable: 4, mythos: 4 }
// What reading the chat's context from a warm cache costs on each model, in Sonnet's input price. Not one share of the
// input price everywhere: a cache read is $0.10 a million tokens on Sonnet 5.6 and 5.5, $0.20 on Opus 5.6 and 5.5,
// Fable 5.2 and Mythos 5.2 alike, and $0.01 on Haiku 5.5 (for a prompt of up to 100k tokens).
export const MODEL_READ: Record<ModelKey, number> = { haiku: 0.005, sonnet: 0.05, opus: 0.1, fable: 0.1, mythos: 0.1 }
// Haiku 5.5 charges a prompt over 100k tokens (cache reads and writes counted in) five times its every price.
const HAIKU_LONG_PROMPT = 100_000
/** How much more every token costs on this model than MODEL_PRICE and MODEL_READ say, for a chat of this many tokens.
 *  The prompt sent is the chat with the new message (and maybe the last answer) on top, so a chat within a tenth of
 *  100k tokens is taken for one over it: a switch that misjudges this pays five times for writing the whole chat. */
export function longPromptFactor(key: ModelKey, contextTokens: number): number {
  return key === 'haiku' && contextTokens >= HAIKU_LONG_PROMPT * 0.9 ? 5 : 1
}
/**
 * Whether sending this one prompt to a cheaper model pays. The chat's context is read from the cache (MODEL_READ) where
 * that model's cache is warm, and written to it where it is cold. A switch to a cold model writes the whole context
 * first, which can cost more than staying on the chat's own warm one at a low effort. Where the context costs the same
 * on both (a warm Mythos or Fable and a warm Opus read at $0.20 alike), the switch still pays: the model routed to is
 * always the cheaper one, so the prompt's new input and the answer cost less there.
 */
export function routeWorth(to: ModelKey, inUse: ModelKey, contextTokens: number, warm: { to: boolean; inUse: boolean }): boolean {
  if (!(contextTokens > 0)) return true
  // Claude Code writes the 1-hour cache, which costs twice the input price (measured), not the 5-minute 1.25.
  const write = 2
  const stay = contextTokens * longPromptFactor(inUse, contextTokens) * (warm.inUse ? MODEL_READ[inUse] : MODEL_PRICE[inUse] * write)
  const move = contextTokens * longPromptFactor(to, contextTokens) * (warm.to ? MODEL_READ[to] : MODEL_PRICE[to] * write)
  return move <= stay
}
/** A model id without its date or [1m]: Opus 5.5 and 5.6 are two models, each with its own cache and app effort. */
const bareId = (id: string) => id.replace(/\[1m\]$/i, '').replace(/-\d{8}$/, '')
// Until when each model's prompt cache is warm for this chat, by bare id: set by every main response on it.
const warmUntil: Record<string, number> = {}
// On the mod's clock, the same one the cache countdown runs on.
function markWarm(modelId: string, usage: unknown, now: number) {
  warmUntil[bareId(modelId)] = now + CACHE_TTL[cacheTtlOf(usage) ?? '5m']
}
const isWarm = (key: ModelKey, now: number) => (warmUntil[MODELS.find(m => m.key === key)!.id] ?? 0) > now

// When Haiku last wrote a compaction (for /effortless debug).
let lastHaikuCompact = 0

// The moving art's timer: one at a time, blitting the next frame to the band that drew it. A blit the surface refuses
// (the band went away, another drew instead) ends it, so nothing has to stop it from outside.
let artTimer: { cancel(): void } | null = null
let artShown: { requestId: string; kind: ArtKind } | null = null
let artFrameCount = 0

/** A band's art on the terminal: a Raster on the right, moving for alert kinds; null where it has no room. */
function bandArt($: EngineInterface, e: RenderInput<'AbovePrompt'>, kind: ArtKind) {
  const els = themedEls($.ui.resolve(e))
  const columns = typeof e.props.bodyColumns === 'number' ? e.props.bodyColumns : 0
  if (e.surface !== 'terminal' || !('Raster' in els) || columns < ART_MIN_WIDTH) return null
  // The still sparkles (the resting dashboard, the guide) are 16 by 4 pixels: in a terminal they read as noise, not
  // art. Only the art that says something stays: the alerts, compacting and the done tick.
  if (kind === 'calm' || kind === 'brand') return null
  const { Box, Raster } = els
  artShown = { requestId: e.requestId, kind }
  if (MOVING.has(kind) && !artTimer) {
    artTimer = $.clock.every(ART_FRAME_MS, () => {
      const shown = artShown
      if (!shown || !MOVING.has(shown.kind)) {
        artTimer?.cancel()
        artTimer = null
        return
      }
      artFrameCount++
      void $.ui
        .blit({ requestId: shown.requestId, key: 'art', cells: artFrame(shown.kind, artFrameCount) })
        .then(r => {
          if ('deny' in r && r.deny) {
            artTimer?.cancel()
            artTimer = null
          }
        })
        .catch(() => undefined)
    })
  }
  return (
    <Box key="art-box" flexShrink={0}>
      <Raster key="art" columns={ART_COLUMNS} rows={ART_ROWS} cells={artFrame(kind, artFrameCount)} />
    </Box>
  )
}

/** A bar on the terminal (setup, handoff): the title and words on the left with the brand's still art beside them,
 * the controls on a row of their own that wraps, so nothing is cut at 80 columns. */
function terminalPanel($: EngineInterface, e: RenderInput<'AbovePrompt'>, key: string, title: string, words: unknown, controls: unknown[]) {
  const { Box, Text } = themedEls($.ui.resolve(e))
  return (
    <Box key={key} flexDirection="column" paddingX={1} backgroundColor={BRAND_BG} borderStyle="round" borderColor={BRAND_EDGE}>
      <Box flexDirection="row" gap={1} alignItems="center">
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text color={ACCENT} bold wrap="truncate">{title}</Text>
          {typeof words === 'string' ? <Text key={`${key}-what`} dimColor wrap="truncate">{words}</Text> : words}
        </Box>
        {bandArt($, e, 'brand')}
      </Box>
      <Box key={`${key}-actions`} flexDirection="row" flexWrap="wrap" justifyContent="flex-end" columnGap={1} alignItems="center">
        {controls}
      </Box>
    </Box>
  )
}

type TerminalBand = { key: string; kind: ArtKind; color: string; bg: string; edge: string; title: string; detail: string; buttons: unknown[]; autoInBar?: boolean; word?: { text: string; color: string; rest: string } }

/** An alert band on the terminal: title and buttons, the detail on a line of its own, art on the right, and the effort
 * row under it, so effort stays in sight while a band shows. */
async function terminalBand($: EngineInterface, e: RenderInput<'AbovePrompt'>, b: TerminalBand) {
  const { Box, Text } = themedEls($.ui.resolve(e))
  const { rows } = await effortRows($, e, { auto: !b.autoInBar })
  return (
    <Box key={`${b.key}-col`} flexDirection="column">
      <Box key={b.key} flexDirection="row" gap={1} alignItems="center" paddingX={1} backgroundColor={b.bg} borderStyle="round" borderColor={b.edge}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Box flexShrink={0}>
              {b.word ? (
                <Box flexDirection="row">
                  <Text color={b.color} bold>{'✦ '}</Text>
                  <Text key={`${b.key}-word`} color={b.word.color} bold>{b.word.text}</Text>
                  <Text color={b.color} bold>{b.word.rest}</Text>
                </Box>
              ) : (
                <Text color={b.color} bold>{`✦ ${b.title}`}</Text>
              )}
            </Box>
            <Box flexGrow={1} />
            {b.buttons}
          </Box>
          <Text dimColor wrap="truncate">{b.detail}</Text>
        </Box>
        {bandArt($, e, b.kind)}
      </Box>
      {rows}
    </Box>
  )
}

/** The dashboard's two lines: the effort with the cache and the context, then the judge's reason and the last reply. */
export function dashboardLines(d: {
  auto: boolean
  paused: boolean
  judging: boolean
  effort: Effort | undefined
  cacheNow: number | null
  contextPercent: number | null
  reason: string
  last: { cost: number; ms: number } | null
}): { head: string; what: string; rest: string; detail: string } {
  const level = d.effort ? EFFORT_LABELS[d.effort] : 'Auto'
  // Auto on or off is the button's to say (and the terminal's effort row's), not the text's.
  const what = d.judging ? 'Deciding…' : !d.auto ? 'Off' : d.paused ? `${level} · Auto paused` : level
  const head = [
    `✦ ${what}`,
    d.cacheNow === null ? null : `cache ${cacheLabel(d.cacheNow)}`,
    d.contextPercent === null ? null : `${Math.round(d.contextPercent)}% context`,
  ]
  const last = d.last ? `last reply ≈${tokens(Math.round(d.last.cost))} tokens · ${Math.max(1, Math.round(d.last.ms / 1000))}s` : null
  const shown = head.filter(Boolean) as string[]
  return {
    head: shown.join(' · '),
    what,
    rest: shown.slice(1).map(part => ` · ${part}`).join(''),
    detail: [d.reason, last].filter(Boolean).join(' · '),
  }
}

/** How long the effort word glows after it changes: held at full colour, then faded out; and the step of the fade. */
const FLASH_HOLD_MS = 1000
const FLASH_MS = 1800
/** The fade's steps, [ms, share of the way to white]: five, so it reads as a fade without a tick. Each step is a redraw,
 * and every redraw rebuilds the band (images restart, buttons under a pointer are swapped), so keep them few. */
const FLASH_STEPS: readonly (readonly [number, number])[] = [[1000, 0.15], [1160, 0.35], [1320, 0.55], [1480, 0.75], [1640, 0.9]]
/** The glow: a stronger violet than the accent, so a switch is seen at a glance. */
let FLASH_COLOR = '#9b7bff'
/** The effort word's colour `ms` after it changed: the glow, held, then easing out to the band's white. */
export function flashColor(ms: number | null): string {
  if (ms === null || ms >= FLASH_MS) return DASH_TEXT
  if (ms < FLASH_HOLD_MS) return FLASH_COLOR
  const k = [...FLASH_STEPS].reverse().find(([at]) => ms >= at)?.[1] ?? 0
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  return `#${[0, 1, 2].map(i => Math.round(ch(FLASH_COLOR, i) + (ch(DASH_TEXT, i) - ch(FLASH_COLOR, i)) * k).toString(16).padStart(2, '0')).join('')}`
}
// The word the dashboard last showed and when it last changed, so a new effort glows and fades. Not while the judge
// decides: the word it lands on is compared with the one before.
let flashWord: string | null = null
let flashAt: number | null = null

async function effortFlash($: EngineInterface, what: string, judging: boolean, entering = false): Promise<string> {
  const now = await $.clock.now()
  // The dashboard coming back (after Handoff, settings or an alert) takes the word as it is: a change made while it was
  // away is not a switch to point at.
  if (entering && !judging) {
    flashWord = what
    flashAt = null
  }
  if (!judging) {
    // Auto switched off or on is not a new verdict: the switch says it, so the word changes without the flash.
    if (flashWord !== null && flashWord !== what) flashAt = what === 'Off' || flashWord === 'Off' ? null : now
    flashWord = what
  }
  const since = flashAt === null ? null : now - flashAt
  if (since === 0) {
    // One redraw at each step of the fade and one at its end, not a tick: see FLASH_STEPS.
    for (const at of [...FLASH_STEPS.map(([t]) => t), FLASH_MS]) $.clock.after(at + 20, () => $.ui.invalidate('ui.render'))
  }
  return flashColor(since)
}


// Uninstall's first press arms it; a second within UNINSTALL_ARM_MS uninstalls. Then the plugins reload and the mod is
// gone from this chat; its settings stay in settings.json, so a reinstall picks them up.
const UNINSTALL_ARM_MS = 4000
let uninstallArmedAt = 0
let uninstalling = false
const UNINSTALL_RED = '#ff6b6b'
/** A bin: the lid and its handle, the can with two ribs. */
function binSvg(color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><g fill="none" stroke="${color}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 3.8H11.8M5.4 3.8V2.4H8.6V3.8M3.4 3.8L4 12H10L10.6 3.8M5.9 6V9.8M8.1 6V9.8"/></g></svg>`
}
const GITHUB_MARK = 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z'
const GITHUB_MARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path fill="#ffffff" d="${GITHUB_MARK}"/></svg>`
// This fork's repository and the branch its marketplace installs from: updates are looked for here, not upstream.
const REPO_OWNER = 'AyumuIshihara'
const REPO_URL = `https://github.com/${REPO_OWNER}/effortless`
const RELEASE_BRANCH = 'main'
// This fork's marketplace: the install's id is effortless@effortless-ayumu. Used when the path does not name one.
const MARKETPLACE = 'effortless-ayumu'
// GitHub's own dark ground, and the width of the panel that carries the star link on the Updated card.
const GITHUB_BLACK = '#000000'
const STAR_PANEL = 32
function uninstallButton($: EngineInterface, els: ReturnType<EngineInterface['ui']['resolve']>) {
  const { Box, Text, Button, Svg } = els
  const armed = Date.now() - uninstallArmedAt < UNINSTALL_ARM_MS
  const press = async () => {
    if (uninstalling) return
    if (!armed) {
      uninstallArmedAt = Date.now()
      $.ui.invalidate('ui.render')
      $.clock.after(UNINSTALL_ARM_MS + 50, () => $.ui.invalidate('ui.render'))
      return
    }
    uninstalling = true
    $.ui.invalidate('ui.render')
    // This chat's scope, as for an update: without one the CLI uninstalls the user scope's, which may not be this chat's.
    // Not told, nothing runs. A managed install is the administrator's (the CLI does not uninstall it), and a project
    // scope's is in the project's shared settings, so both are left to a terminal.
    const own = await chatEntry($)
    const refusal = !own
      ? noOwnEntry('uninstall')
      : own.scope === 'managed'
        ? 'it was installed by your administrator (managed), so it cannot be uninstalled here.'
        : own.scope === 'project'
          ? `it is installed for this project in the project's shared settings, so others may use it: uninstall it in a terminal in ${String(own.projectPath)} with claude plugin uninstall --scope project.`
          : undefined
    if (refusal) {
      uninstalling = false
      $.ui.toast(`effortless: did not uninstall: ${refusal}`)
      $.ui.invalidate('ui.render')
      return
    }
    const scope = scopeArgs(own)
    const r = await runClaude($, ['plugin', 'uninstall', pluginId($), ...scope.args], { timeoutMs: 120_000, ...(scope.cwd ? { cwd: scope.cwd } : {}) }).catch(error => ({ exitCode: 1, stdout: '', stderr: String(error) }))
    uninstalling = false
    if (r.exitCode !== 0) {
      const why = (r.stderr || r.stdout).trim().split('\n').pop() ?? ''
      $.ui.toast(`effortless: uninstall failed: ${noClaudeHint(why, await homeDir($)) ?? why}`)
      $.ui.invalidate('ui.render')
      return
    }
    $.ui.toast('effortless is uninstalled. Thanks for trying it.')
    const reloaded = await $.command.run({ command: 'reload-plugins', args: RELOAD_ARGS } as never).then(() => true, () => false)
    // A reload that ran takes this code away and its timers with it (seen on 2.1.354). Still here some seconds later, it
    // did not run (the app has none in this session, another mod's hook answered it), or another install is loaded.
    if (reloaded || !(await typeCommand($, `/reload-plugins ${RELOAD_ARGS}`))) uninstalledTicks = UNINSTALL_GONE_TICKS
  }
  const label = uninstalling ? 'Uninstalling…' : armed ? 'Press again to uninstall' : 'Uninstall'
  if (!Svg) return <Button key="settings-uninstall" plain dimColor={!armed} label={label} onPress={press} />
  // A bin and the word, grey; red under the pointer, and red while armed (the red bin is laid over the grey one, since
  // a hover can only reveal). A blank button over both takes the press.
  const red = armed || uninstalling
  return (
    <Box key="settings-uninstall-box" position="relative" flexDirection="row" alignItems="center" flexShrink={0}>
      <Box position="relative" width={2} height={1} alignItems="center">
        <Box position="absolute" top={0} left={0}>
          <Svg source={binSvg(DASH_DIM)} alt="bin" width={14} height={14} />
        </Box>
        <Box position="absolute" top={0} left={0} display={red ? 'flex' : 'none'} hover={red ? undefined : { scope: 'uninstall', display: 'flex' }}>
          <Svg source={binSvg(UNINSTALL_RED)} alt="bin" width={14} height={14} />
        </Box>
      </Box>
      <Text color={red ? UNINSTALL_RED : DASH_DIM} hover={{ scope: 'uninstall', color: UNINSTALL_RED }}>{label}</Text>
      <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center">
        <Button key="settings-uninstall" plain hover={{ scope: 'uninstall', backgroundColor: '#00000000' }} label={' '.repeat(label.length + 3)} onPress={press} />
      </Box>
    </Box>
  )
}

/** The handoff or compact card: words, the moving art while it runs, green with a check once it has landed. `above` is
 * what sits over it (the reply it hangs under), or nothing for the band above the prompt. */
function handoffCardTree($: EngineInterface, e: RenderInput<'AssistantMessage'> | RenderInput<'AbovePrompt'>, fresh: HandoffCard, above: unknown, onDismiss?: () => unknown) {
  const { Box, Text, Svg, Button } = themedEls($.ui.resolve(e))
  const by = fresh.full ? 'Full' : 'Quick'
  const words = {
    writing: ['✦ Handing off…', `${by} handoff being written. ${fresh.full ? 'Your skill takes a little while.' : 'A few seconds.'}`],
    done: ['✦ Handoff complete', 'Carried on from the last chat. The old one is cleared.'],
    copied: ['✦ Handoff copied', 'Paste it into a new chat. This one stays.'],
    compacting: ['✦ Compacting…', 'The chat is being summed up. Takes a minute or so.'],
    compacted: ['✦ Compact complete', 'The chat is summed up; the next message reads far less.'],
  }[fresh.kind]
  // Compacting is a wait in the background, not a result: one quiet line over the band's calm art, not the loud glow.
  const quiet = fresh.kind === 'compacting'
  const card = (
    <Box key="reply-handoff" position="relative" flexDirection="row" alignItems="center" paddingX={1} overflow="hidden"
      backgroundColor={cardLanded(fresh.kind) ? DONE_BG : BRAND_BG} borderStyle="round" borderColor={cardLanded(fresh.kind) ? DONE_EDGE : BRAND_EDGE}>
      <Box key="reply-handoff-art" position="absolute" top={-1} right={0} bottom={-1}>
        {quiet ? (
          <Svg source={DASH_SVG} alt="compacting" width={FROST_WIDTH * 2} height={FROST_HEIGHT * 2} />
        ) : cardRunning(fresh.kind) ? (
          <Svg source={HANDOFF_SVG} alt="handing off" width={FROST_WIDTH * 2} height={FROST_HEIGHT * 2} />
        ) : (
          <Svg source={cardLanded(fresh.kind) ? DONE_SVG : BRAND_SVG} alt="effortless" width={FROST_WIDTH * 2} height={FROST_HEIGHT * 2} />
        )}
      </Box>
      <Box key="reply-handoff-words" position="relative" flexDirection={quiet ? 'row' : 'column'} gap={quiet ? 1 : 0} flexShrink={1} minWidth={0}>
        {markTitle({ Box, Text, Svg }, 'reply-handoff-title', cardLanded(fresh.kind) ? DONE_ACCENT : ACCENT, words[0], cardLanded(fresh.kind) ? DONE_MARK_SVG : MARK_SVG)}
        <Text wrap="truncate">{words[1]}</Text>
      </Box>
      {onDismiss ? (
        <Box key="reply-handoff-close" position="relative" flexGrow={1} flexDirection="row" justifyContent="flex-end">
          <Box position="absolute" top={0} left={0} />
          {/* A box just the ✕'s size: in the wide one its hover lit up anywhere on the card's right half. */}
          <Box key="card-close-box" position="relative" flexShrink={0}>
            <Box position="absolute" top={0} left={0} />
            <Button key="card-close" plain role="dismiss" label="✕" hover={{ backgroundColor: CARD_CLOSE_HOVER }} onPress={onDismiss} />
          </Box>
        </Box>
      ) : null}
    </Box>
  )
  if (above === undefined) return card
  return (
    <Box key="reply" flexDirection="column" gap={1}>
      {above as never}
      {card}
    </Box>
  )
}

/** Where the mod learns of a new version: the newest entry of public.json on main, written only by tools/publish.sh.
 * Releases between publishes (releases.json) reach the dev channel, never this card. In this fork public.json is
 * written by hand (README, Publishing this fork). */
// The API, not raw.githubusercontent.com: the raw file sits behind a cache that lagged two releases behind.
const RELEASES_URL = `https://api.github.com/repos/${REPO_OWNER}/effortless/contents/public.json?ref=${RELEASE_BRANCH}`
const WHATS_NEW_URL = `${REPO_URL}/blob/${RELEASE_BRANCH}/public.json`
/** The site, the link Share copies for a friend. */
const SITE_URL = 'https://heycubit.github.io/effortless/'
/** Where a bug is reported: a page on the site that opens a prefilled GitHub issue. */
const REPORT_BUG_URL = 'https://heycubit.github.io/effortless/report/'
/** This install's version, read from its plugin.json at session start: the report page fills it in. */
let ownVersion = ''
/** How often a session looks for a new version, and how long ✕ on the offer keeps it away. */
const UPDATE_CHECK_MS = 6 * 3600_000
const UPDATE_SNOOZE_MS = 24 * 3600_000
/** How long "Updated" stays above the prompt when nothing else clears it. */
const UPDATED_CARD_MS = 30_000
type UpdateCard = { stage: 'offer' | 'updating' | 'done' | 'failed'; version: string; note: string; at: number; detail?: string }

/** Whether version `a` is newer than `b`, both `major.minor.patch`. */
export function isNewer(a: string, b: string): boolean {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0)
  return false
}
/** The newest release in releases.json's text (newest first), or nothing when it does not parse. */
export function latestRelease(text: string): { version: string; note: string } | undefined {
  try {
    const list = JSON.parse(text) as { version?: unknown; note?: unknown }[]
    const top = Array.isArray(list) ? list[0] : undefined
    if (!top || typeof top.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(top.version)) return undefined
    return { version: top.version, note: typeof top.note === 'string' ? top.note : '' }
  } catch {
    return undefined
  }
}
/** Whether ✕ still keeps `version` away at `now`: the same version, put away less than UPDATE_SNOOZE_MS ago. */
export function updateSnoozed(hidden: { version: string; at: number } | null, version: string, now: number): boolean {
  return !!hidden && hidden.version === version && now - hidden.at < UPDATE_SNOOZE_MS
}
/** The version in plugin.json under `root`, or nothing when it cannot be read or is not `major.minor.patch`. */
async function versionAt($: EngineInterface, root: string): Promise<string | undefined> {
  const text = await $.fs.read(`${root}/.claude-plugin/plugin.json`).catch(() => '')
  try {
    const v = (JSON.parse((typeof text === 'string' ? text : '').replace(/^﻿/, '')) as { version?: unknown }).version
    return typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) ? v : undefined
  } catch {
    return undefined
  }
}
const installedVersion = ($: EngineInterface) => versionAt($, $.plugin.root)
// What the last check found, for /effortless update to say (installed, git, web, marketplace).
let lastUpdateCheck = 'not checked yet'
// The version the last look took as installed, and the one this chat runs: they differ where an update for this chat
// was held back from its folder.
let lastLook: { installed?: string; running?: string } = {}
/** public.json as it is on RELEASE_BRANCH, read with git: a depth-1 fetch without large files into a small repo of its own, then
 * the one file. Git has no cache in the way, unlike the host's web fetch, and works on the dev channel too. */
async function latestFromGit($: EngineInterface): Promise<{ release?: { version: string; note: string }; why: string }> {
  // Its own folder: the upstream build's folder has upstream as origin, and git init runs only on a new folder.
  const dir = `${$.plugin.root.replace(/[\\/]cache[\\/].*$/, '')}/data/effortless-${REPO_OWNER}-release-check`
  const git = (...args: string[]) => $.process.run(['git', '-C', dir, ...args], { timeoutMs: 60_000 })
  // Which step failed and git's own line, for /effortless update to say (the address is the public repo's).
  const failed = (step: string, r: { exitCode: number; stderr: string; stdout: string }) => ({ why: `git ${step} ${r.exitCode}: ${updateFailure(r.stderr || r.stdout).slice(0, 100)}` })
  try {
    if ((await git('rev-parse', '--git-dir').catch(() => null))?.exitCode !== 0) {
      await $.process.run(['git', 'init', '-q', dir], { timeoutMs: 30_000 })
      await git('remote', 'add', 'origin', `${REPO_URL}.git`)
    }
    // Small files come with the fetch. A file left out (blob:none, as before 1.72.11) is not fetched later by
    // `git show` where git runs with GIT_NO_LAZY_FETCH=1, which the Claude Code CLI sets for the git it runs.
    const fetch = (...extra: string[]) => git('fetch', '-q', ...extra, '--depth', '1', '--filter=blob:limit=256k', 'origin', RELEASE_BRANCH)
    // A folder fetched without files before (blob:none) has commits whose files it lacks. The server may send a newer
    // file as a change to one of those, which git may not fetch here ("could not fetch … from promisor remote"), so a
    // fetch failed that way is refetched once: a refetch asks for everything again and sends no changes. Not one that
    // failed otherwise (offline), which would only wait twice.
    let refetched = false
    let fetched = await fetch()
    if (fetched.exitCode !== 0 && /promisor|index-pack|lazy fetching/i.test(fetched.stderr)) {
      refetched = true
      fetched = await fetch('--refetch')
    } else if (fetched.exitCode !== 0 && /shallow file has changed/i.test(fetched.stderr)) {
      // Two looks at once in this folder (two chats open): the other one rewrote the shallow file while this fetch ran.
      // Waited half a second and fetched once more; a second failure is reported as it is.
      await $.clock.sleep(500)
      fetched = await fetch()
    }
    if (fetched.exitCode !== 0) return failed(refetched ? 'refetch' : 'fetch', fetched)
    let shown = await git('show', 'FETCH_HEAD:public.json')
    if (shown.exitCode !== 0 && !refetched && /bad object|missing|could not read/i.test(shown.stderr)) {
      // The newest commit came earlier without its files (blob:none): fetching it again sends nothing, so refetch it once.
      // Only for a file missing here, not for a public.json gone. One of 256 KiB or more is never fetched (the filter
      // leaves it out), so it would be refetched on every look: the look then goes the web way as before.
      const again = await fetch('--refetch')
      if (again.exitCode !== 0) return failed('refetch', again)
      shown = await git('show', 'FETCH_HEAD:public.json')
    }
    if (shown.exitCode !== 0) return failed('show', shown)
    const release = latestRelease(shown.stdout)
    return release ? { release, why: `git ${release.version}` } : { why: 'git: public.json unreadable' }
  } catch (error) {
    return { why: `git did not run: ${String(error).slice(0, 100)}` }
  }
}
/** The newest public release: from git first; where git is missing or offline, public.json on main over the web and the
 * marketplace's own copy after `claude plugin marketplace update`, whichever is newer. */
async function latestAvailable($: EngineInterface): Promise<{ latest?: { version: string; note: string }; how: string; via?: 'git' | 'web' | 'marketplace'; fresh: boolean }> {
  const git = await latestFromGit($)
  if (git.release) return { latest: git.release, how: git.why, via: 'git', fresh: true }
  const res = await $.http.fetch(`${RELEASES_URL}&t=${Date.now()}`, { headers: { accept: 'application/vnd.github.raw', 'user-agent': 'effortless' } }).catch((error: unknown) => ({ ok: false, status: 0, text: String(error) }))
  const fromWeb = res.ok ? latestRelease(res.text) : undefined
  const web = res.ok ? (fromWeb ? `web ${fromWeb.version}` : 'web: unreadable') : `web refused (${res.status || res.text.slice(0, 80)})`
  const marketplace = `${$.plugin.root.replace(/[\\/]cache[\\/].*$/, '')}/marketplaces/${marketplaceOf($)}/public.json`
  const readLocal = async () => {
    const text = await $.fs.read(marketplace).catch(() => '')
    return latestRelease(typeof text === 'string' ? text : '')
  }
  // Always refreshed: the host's web fetch can answer from its own cache, git does not.
  const refreshed = (await runClaude($, ['plugin', 'marketplace', 'update', marketplaceOf($)], { timeoutMs: 120_000, env: GITHUB_OVER_HTTPS }).catch(() => null))?.exitCode === 0
  const local = await readLocal()
  const best = fromWeb && (!local || !isNewer(local.version, fromWeb.version)) ? fromWeb : local
  const via = best ? (best === fromWeb ? 'web' : 'marketplace') : undefined
  // A marketplace copy the refresh did not reach may be old: it can show a newer version, never that there is none.
  const fresh = via === 'web' || (via === 'marketplace' && refreshed)
  return { latest: best, how: `${git.why}; ${web}; marketplace ${local?.version ?? 'unreadable'}${refreshed ? '' : ' (not refreshed)'}`, via, fresh }
}
/** The session's timers. A reload starts the module over, on an older Claude Code with no session start (the countdown froze on "Cold"),
 * so the band's first draw starts them too. A session start always starts them: a timer started inside a request may
 * end with it. */
let timersFrom: 'start' | 'draw' | null = null
function startTimers($: EngineInterface, from: 'start' | 'draw') {
  if (timersFrom === 'start' || (timersFrom === 'draw' && from === 'draw')) return
  timersFrom = from
  $.clock.every(UPDATE_CHECK_MS, () => void checkUpdate($).catch(() => undefined))
  // The cache countdown's clock. A timer started inside a request ends with that request, so it lives here.
  $.clock.every(CACHE_TICK_MS, () => void showCache($).catch(() => undefined))
  $.clock.every(CACHE_TICK_MS, () => void checkSwamp($).catch(() => undefined))
  // Read the usage at once too, so the context ring is there from the start rather than a tick later.
  void checkSwamp($).then(() => $.ui.invalidate('ui.render')).catch(() => undefined)
  // A written handoff is cleared and resent from here: a hook the turn waits on may not run commands.
  handoffTimer?.cancel()
  handoffTimer = $.clock.every(HANDOFF_POLL_MS, () => {
    void checkAgentsLive($).catch(() => undefined)
    void agentWaits($).catch(() => undefined)
    if (redrawsOwed > 0) {
      // Drawn since the ask: the band is up to date, so a redraw would only restart its animations.
      if (lastRenderAt > redrawAskedAt + REDRAW_SETTLE_MS) redrawsOwed = 0
      else {
        redrawsOwed--
        $.ui.invalidate('ui.render')
      }
    }
    // Right after a start the app may not have the usage yet: ask each second until it has, so the ring shows.
    if (!lastContext || !lastContext.window) void checkSwamp($).then(() => lastContext?.window && $.ui.invalidate('ui.render')).catch(() => undefined)
    // The dashboard's countdown ticks inside its own image; the band is redrawn once a minute to start the next one.
    if (cacheExpires > 0 && !config.hide.includes('timer'))
      void $.clock.now().then(now => {
        const minute = Math.floor((cacheExpires - now) / 60_000)
        if (now < cacheExpires + HANDOFF_POLL_MS && minute !== clockMinute) {
          clockMinute = minute
          $.ui.invalidate('ui.render')
        }
      })
    void writeRenderLog($).catch(() => undefined)
    void writeTimingLog($).catch(() => undefined)
    // A submission's wait for its turn (see sentAt) ends: the bands it held are drawn again.
    if (sentClockAt !== undefined && sentTicksLeft > 0 && --sentTicksLeft === 0) $.ui.invalidate('ui.render')
    if (updateLoadTicks > 0 && --updateLoadTicks === 0)
      void update($, updateCard, c => (c && c.detail === UPDATE_LOADING ? { ...c, detail: NEW_CHAT } : c)).catch(() => undefined)
    if (uninstalledTicks > 0 && --uninstalledTicks === 0) $.ui.toast('effortless is uninstalled but still runs in this chat. Open a new chat; if it runs there too, it is installed elsewhere as well (see /plugin).')
    void finishHandoff($).catch(() => undefined)
    void checkAutoHandoff($).catch(() => undefined)
  })
}

// /reload-plugins loads the module again, on an older Claude Code without a session start, so the band's first draw runs afterLoad too.
let loadChecked = false
/** Once per load: "Updated" when this load is the version the card installed, then a look for a newer one. */
async function afterLoad($: EngineInterface) {
  if (loadChecked) return
  loadChecked = true
  // The judge is Haiku alone (set here or in /config): a judge-down band left from before is no longer news.
  if (config.judge === 'haiku') void update($, judgeDown, () => null).catch(() => undefined)
  // A key saved in the panel goes on winning after a reload, which may have no session start to read this back.
  void $.store
    .get('keyFromFile')
    .then(v => {
      if (v === true && !keyFromFile) {
        keyFromFile = true
        askJevFile = undefined
      }
    })
    .catch(() => undefined)
  // A reload may have no session start, so this load reads its own version here too.
  ownVersion = (await installedVersion($)) ?? ownVersion
  // The version plugin.json names in the folder this load runs from: a chat can run from an older version's folder after
  // an update. Kept in the timing log, which each load writes to files of its own.
  timingAdd(`${new Date().toISOString()} ${loadedSession} loaded with plugin.json v${ownVersion || '?'} in folder ${$.plugin.root.replace(/[\\/]+$/, '').split(/[\\/]/).pop()}`)
  startTimers($, 'draw')
  const updatedTo = (await $.store.get('updatedTo').catch(() => null)) as { version: string; note: string; at: number; copy?: string } | null
  if (typeof updatedTo?.copy === 'string') timingAdd(updatedTo.copy)
  // A "Loading it…" left by the copy before this load is over either way.
  await update($, updateCard, c => (c && c.detail === UPDATE_LOADING ? { ...c, detail: NEW_CHAT } : c))
  if (updatedTo) {
    await $.store.set('updatedTo', null)
    // The reload brought back older code (the chat's folder was not refreshed): the old code's timer died with the
    // reload, so the card would say "Loading it…" for good. Say what to do instead.
    const loaded = (await installedVersion($)) === updatedTo.version
    await update($, updateCard, () => ({ stage: 'done', version: updatedTo.version, note: updatedTo.note, at: Date.now(), ...(loaded ? {} : { detail: NEW_CHAT }) }))
  }
  await checkUpdate($)
}
/** Which way an update check found the version; `none` when it failed before any way was tried. */
type UpdateVia = 'git' | 'web' | 'marketplace' | 'skipped' | 'none'
/** What a look found: a newer version (offered or put away), that this is the newest, or that it could not tell. */
type UpdateFound = 'found' | 'newest' | 'unknown'
type UpdateOutcome = { via: UpdateVia; ok: boolean; found: UpdateFound }
/** The look for a newer version, timed in the timing log: how long, and which way the version was found. It counts as
 * ok only where a version was found and the look then ran to its end. */
async function checkUpdate($: EngineInterface): Promise<UpdateFound> {
  const startedAt = performance.now()
  const outcome: UpdateOutcome = { via: 'none', ok: false, found: 'unknown' }
  let isDone = false
  try {
    await checkUpdateLook($, outcome)
    isDone = true
  } finally {
    timingAdd(updateLine(new Date().toISOString(), loadedSession, performance.now() - startedAt, outcome.via, outcome.ok && isDone))
  }
  return outcome.found
}
/** Looks for a newer version and offers it, unless ✕ put that version away less than UPDATE_SNOOZE_MS ago. */
async function checkUpdateLook($: EngineInterface, outcome: UpdateOutcome) {
  const shown = await read($, updateCard)
  if (shown && shown.stage !== 'offer') {
    lastUpdateCheck = `skipped while the ${shown.stage} card shows`
    outcome.via = 'skipped'
    outcome.ok = true
    return
  }
  lastLook = {}
  const { latest, how, via, fresh } = await latestAvailable($)
  // No way gave a version: the marketplace copy is the last one tried.
  outcome.via = via ?? 'marketplace'
  outcome.ok = latest !== undefined
  // A chat whose new version was installed but not copied into its folder still runs the old one: the version installed
  // for it is the one that counts, so it is not offered again.
  const running = await installedVersion($)
  const kept = updatedFor(await keptUpdated($), $.plugin.root, await chatRoot($))
  const mine = kept && (!running || isNewer(kept.version, running)) ? kept.version : running
  lastLook = { installed: mine, running }
  lastUpdateCheck = `installed ${mine ?? 'unreadable'}${mine !== running ? `; this chat runs ${running ?? 'an unreadable version'}: open a new chat` : ''}; ${how}`
  if (!latest || !mine || !isNewer(latest.version, mine)) {
    // Up to date only when both versions were read and the newest came from a source just reached.
    outcome.found = latest && mine && fresh ? 'newest' : 'unknown'
    if (outcome.found === 'unknown') {
      // A look that could not tell leaves an offer made earlier as it is: it is not news that there is nothing newer.
      outcome.ok = false
      return
    }
    // Only an offer is taken back: an update started while this look ran keeps its card.
    if (shown) await update($, updateCard, c => (c && c.stage !== 'offer' ? c : null))
    // A version found earlier is stale once this one is as new (installed some other way): the button looks again.
    await update($, updateCheck, cur => (cur.startsWith('found ') ? 'idle' : cur))
    return
  }
  outcome.found = 'found'
  const now = await $.clock.now()
  const hidden = (await $.store.get('updateHidden').catch(() => null)) as { version: string; at: number } | null
  if (updateSnoozed(hidden, latest.version, now)) return
  if (shown?.version !== latest.version) await update($, updateCard, c => (c && c.stage !== 'offer' ? c : { stage: 'offer', version: latest.version, note: latest.note, at: now }))
}
// The Settings header's "Check for updates": idle, checking, up to date, or the version found (then the button installs it).
const updateCheck = atom({ plugin: 'effortless', key: 'updateCheck' } as const, 'idle')
/** After a look that cleared the cards: where the version installed for this chat was held back from its folder, the card
 * that says to open a new chat comes back. */
async function showHeldBack($: EngineInterface, found: UpdateFound) {
  const installed = lastLook.installed
  if (found !== 'newest' || !installed || installed === lastLook.running) return
  const now = await $.clock.now()
  await update($, updateCard, c => c ?? { stage: 'done', version: installed, note: '', at: now, detail: NEW_CHAT })
}
/** Looks now, ignoring a Later pressed earlier (asking is a decision to look), and says what it found in the button. */
async function checkUpdateNow($: EngineInterface) {
  await update($, updateCheck, () => 'checking')
  await $.store.set('updateHidden', null).catch(() => undefined)
  // An Updated or failed card left from earlier made checkUpdate skip the look and the button said Up to date; so does
  // an updating card no update runs behind (left by a reload mid-update).
  await update($, updateCard, c => (c && (c.stage === 'done' || c.stage === 'failed' || (c.stage === 'updating' && !updateRunning)) ? null : c))
  const found = await checkUpdate($).catch((error: unknown): UpdateFound => {
    lastUpdateCheck = `check failed: ${String(error).slice(0, 120)}`
    return 'unknown'
  })
  await showHeldBack($, found)
  const card = await read($, updateCard)
  // An update on its way, or one that ended while this looked (a done card, cleared before the look): the card above the
  // prompt says so, and the button goes back to itself.
  const said = card && card.stage === 'offer' ? `found ${card.version}` : updateRunning || card?.stage === 'done' ? 'idle' : found === 'newest' ? 'newest' : 'failed'
  await update($, updateCheck, () => said)
  // "Up to date" or the failure goes back to the button after a few seconds; a found version stays until it is
  // installed or put away.
  if (said === 'newest' || said === 'failed') $.clock.after(said === 'failed' ? 8000 : 5000, () => void update($, updateCheck, cur => (cur === said ? 'idle' : cur)))
}
// The repo is public, so HTTPS needs no key (only this repo's address is rewritten). Without it, git reaches GitHub
// over SSH and fails for anyone with no SSH key there ("make sure you have the correct access rights").
const GITHUB_OVER_HTTPS = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.https://github.com/${REPO_OWNER}/.insteadOf`, GIT_CONFIG_VALUE_0: `git@github.com:${REPO_OWNER}/` }
/** The line of a failed `claude plugin` run that says what went wrong: git's own `fatal:`/`error:` line, else the
 * CLI's ✘ line, else the last line. The last line alone was often the tail of a wrapped sentence. */
export function updateFailure(output: string): string {
  const lines = output.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const line = lines.find(l => /^(fatal|error):/i.test(l)) ?? lines.find(l => l.startsWith('✘')) ?? lines.at(-1) ?? ''
  const why = line.replace(/^(fatal|error):\s*/i, '').replace(/^✘\s*/, '')
  return why.length > 160 ? `${why.slice(0, 159)}…` : why
}
/**
 * Where `claude` may be: on PATH, then where the official installers put it. The desktop app starts with the PATH it
 * had at login, so a CLI installed since is not on it until the next sign-in.
 */
export function claudeCandidates(home: string | undefined): string[] {
  if (!home) return ['claude']
  const win = /^[A-Za-z]:/.test(home)
  const sep = home.includes('\\') ? '\\' : '/'
  return ['claude', [home.replace(/[\\/]+$/, ''), '.local', 'bin', win ? 'claude.exe' : 'claude'].join(sep)]
}
// What the engine says when a command cannot be started at all, as opposed to one that ran and failed.
const NOT_STARTED = /ENOENT|not found or is in an unsafe location|failed to start/i
/** For a `claude` that would not start: what to install, in the person's own shell; undefined for any other error. */
export function noClaudeHint(error: string, home: string | undefined): string | undefined {
  if (!NOT_STARTED.test(error)) return undefined
  const install = home && /^[A-Za-z]:/.test(home) ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash'
  return `This needs the Claude Code CLI. Install it with ${install}, then reopen the app.`
}
const homeDir = async ($: EngineInterface) => ((await envUserProfile($)) ?? (await envHome($))) || undefined
/** `claude <args>`, from the next place it may be when one will not start. */
async function runClaude($: EngineInterface, args: string[], opts: Parameters<EngineInterface['process']['run']>[1]) {
  let last: unknown
  for (const bin of claudeCandidates(await homeDir($))) {
    try {
      return await $.process.run([bin, ...args], opts)
    } catch (error) {
      last = error
      if (!NOT_STARTED.test(String(error))) throw error
    }
  }
  throw last
}
/** Whether an update runs in this module: a second press, command or look while one runs starts nothing. */
let updateRunning = false
/** Update pressed: the marketplace and the plugin are updated as `claude plugin` does, then the plugins reloaded so
 * the new version runs in this chat (the new module shows "Updated", see afterLoad). Where the new files are held back
 * from the folder this chat runs from (another install uses it), nothing is reloaded and the card says to open a new
 * chat. */
async function runUpdate($: EngineInterface, card: UpdateCard) {
  if (updateRunning) return
  updateRunning = true
  try {
    await runUpdateOnce($, card)
  } finally {
    updateRunning = false
  }
}
async function runUpdateOnce($: EngineInterface, card: UpdateCard) {
  await update($, updateCard, () => ({ ...card, stage: 'updating' }))
  const step = async (args: string[], cwd?: string) => {
    const r = await runClaude($, args, { timeoutMs: 180_000, env: GITHUB_OVER_HTTPS, ...(cwd ? { cwd } : {}) })
    if (r.exitCode !== 0) throw new Error(updateFailure(r.stderr || r.stdout) || `claude ${args.join(' ')} failed`)
  }
  let installed: string | undefined
  let got: string | undefined
  let mayCopy = false
  // The store write below is not waited for before the copy: the store can be slow, and the copy should be done before
  // the app reloads the plugin by itself. It is waited for before this code reloads it.
  let kept: Promise<unknown> = Promise.resolve()
  try {
    // This chat's install, before the update moves it: the CLI updates one scope (and project), and other scopes keep
    // their own folders and versions. Its scope is named, and a project's own scope updated from that project, so the
    // CLI does not pick one by the folder it happens to run in.
    const own = await chatEntry($)
    // Not told: the CLI would pick a scope by itself, maybe another project's, so nothing runs.
    if (!own) throw new Error(noOwnEntry('update'))
    const scope = scopeArgs(own)
    // This install's own marketplace: effortless for users, effortless-dev on the dev channel.
    await step(['plugin', 'marketplace', 'update', pluginId($).split('@')[1]])
    await step(['plugin', 'update', pluginId($), ...scope.args], scope.cwd)
    // The CLI also ends with 0 when it installed nothing (already up to date by its own look): only the version now in
    // the folder of this chat's entry says the update happened. Another scope already on it does not count.
    const after = await installEntries($)
    const folders = after ? [folderOf(after, entryKey(own))].filter((x): x is string => x !== undefined) : []
    // The version offered or a newer one (released since the offer: the marketplace was just refreshed) counts.
    for (const folder of folders) {
      got = await versionAt($, folder)
      if (got && !isNewer(card.version, got)) {
        installed = folder
        break
      }
    }
    if (!installed)
      throw new Error(folders.length ? `claude plugin update finished, but ${got ?? 'an unreadable version'} is installed, not ${card.version}.` : `claude plugin update finished, but which install it updated could not be read.`)
    mayCopy = mayCopyIntoRunning(after ?? [], entryKey(own), $.plugin.root)
    // The next Update or Uninstall in a chat of this project runs from the same folder, which this entry no longer
    // names: it is kept for that one, with the version it put in.
    const version = got
    kept = (async () => {
      const root = await chatRoot($)
      if (!root || !version) return
      const entry: UpdatedEntry = { running: $.plugin.root, root, key: entryKey(own), version }
      await $.store.set('updatedEntries', withUpdated(await keptUpdated($), entry))
    })().catch(() => undefined)
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error)
    // No CLI anywhere (a desktop-only install): say what to install, not the engine's ENOENT.
    const home = await homeDir($)
    await update($, updateCard, () => ({ ...card, stage: 'failed', detail: noClaudeHint(message, home) ?? message }))
    return
  }
  // The desktop app keeps this chat on the folder it started with, and a reload reads that folder again: so the new
  // version's files go into it, or the reload would bring back the old code. Not where another install still uses that
  // folder: then nothing is reloaded, and the card says to open a new chat.
  // How the copy went, for the timing log: kept with the version for the next load to write, as the reload below drops
  // this load's unwritten lines. A failure still goes on to the reload.
  let copyLine: string | undefined
  if (mayCopy) {
    const copyStarted = performance.now()
    const copied = await syncRunningCopy($, installed).then(
      did => (did ? 'ok' : 'skipped'),
      (error: unknown) => `failed: ${String(error instanceof Error ? error.message : error).slice(0, 80)}`,
    )
    copyLine = `${new Date().toISOString()} ${loadedSession} update copy ${Math.round(performance.now() - copyStarted)} ms ${copied}`
  }
  await kept
  const now = await $.clock.now()
  // The version that went in, which may be newer than the one offered.
  const done = { ...card, version: got ?? card.version }
  // Not copied into the running folder of a cache install: a reload would only load the old code again. Nor is the
  // version left for the next load to call Updated: that load may be a chat of the other install, which did not change.
  if (skipsReload(mayCopy, $.plugin.root, installed)) {
    await update($, updateCard, () => ({ ...done, stage: 'done', at: now, detail: NEW_CHAT }))
    return
  }
  await $.store.set('updatedTo', { version: done.version, note: done.note, at: now, ...(copyLine ? { copy: copyLine } : {}) })
  // Installed, not yet running: only the new code, once loaded, says "Loaded in this chat" (afterLoad).
  await update($, updateCard, () => ({ ...done, stage: 'done', at: now, detail: UPDATE_LOADING }))
  // The reload loads the new version here; where the app takes no command from a plugin, it is typed for Enter.
  const reloaded = await $.command.run({ command: 'reload-plugins', args: RELOAD_ARGS } as never).then(() => true, () => false)
  if (!reloaded && (await typeCommand($, `/reload-plugins ${RELOAD_ARGS}`)))
    await update($, updateCard, c => (c ? { ...c, detail: 'Press Enter to load it' } : c))
  // Still this code's words after a while: the reload did not load the new version, so a new chat has to.
  // Counted by the session's timer: one started in the press may end with it.
  updateLoadTicks = UPDATE_LOAD_TICKS
}
/** Whether a done update skips the reload: its files were held back from the running folder, a cache folder they would
 * have been copied into, so the reload would bring back the old code. */
export function skipsReload(mayCopy: boolean, running: string, installed: string | undefined): boolean {
  return !mayCopy && syncPlan(running, installed) !== undefined
}
/** A Windows path: a drive letter, or a backslash anywhere. */
const isWindowsPath = (x: string) => /^[A-Za-z]:|\\/.test(x)
/** What the copy into the running folder leaves out: the host's in-use marks (each names the folder a chat really loaded,
 * and copied they named one it did not) and the large folders the running code never reads (about 925 of 1000 files),
 * so the copy is a few dozen files and over quickly. */
const COPY_SKIPS = ['.in_use', 'docs', 'site', 'textless', 'tests']
/** The command that puts the installed version's files over the running copy, or nothing when they are the same folder or
 * either is not a plugin cache folder (a working copy is never written over). `names`: the installed folder's entries,
 * which cp names one by one (robocopy leaves COPY_SKIPS out by itself); without plugin.json's folder among them, the
 * command is empty. */
export function syncPlan(running: string, installed: string | undefined, names: readonly string[] = []): string[] | undefined {
  const norm = (x: string) => x.replace(/[\\/]+$/, '').replaceAll('\\', '/')
  const cached = (x: string) => /\/cache\//.test(norm(x))
  if (!installed || sameFolder(installed, running) || !cached(installed) || !cached(running)) return undefined
  if (isWindowsPath(running)) {
    // One kind of separator, none at the end, so the left-out folders match robocopy's own names for them.
    const from = installed.replaceAll('/', '\\').replace(/\\+$/, '')
    return ['robocopy', from, running.replace(/[\\/]+$/, ''), '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/XD', ...COPY_SKIPS.map(n => `${from}\\${n}`)]
  }
  const from = installed.replace(/\/+$/, '')
  const copied = names.filter(n => !COPY_SKIPS.includes(n))
  // No plugin.json among them: the list is not the folder's whole content, so nothing is copied.
  return copied.includes('.claude-plugin') ? ['cp', '-R', ...copied.map(n => `${from}/${n}`), running] : []
}
type InstallEntry = { installPath?: unknown; scope?: unknown; projectPath?: unknown }
/** This plugin's entries in installed_plugins.json (one per scope and project), or nothing when it cannot be read. */
async function installEntries($: EngineInterface): Promise<InstallEntry[] | undefined> {
  const home = $.plugin.root.replace(/[\\/]cache[\\/].*$/, '')
  try {
    const text = String(await $.fs.read(`${home}/installed_plugins.json`)).replace(/^﻿/, '')
    const list = (JSON.parse(text) as { plugins?: Record<string, unknown> }).plugins?.[pluginId($)]
    return Array.isArray(list) ? list.filter((x): x is InstallEntry => !!x && typeof x === 'object') : undefined
  } catch {
    return undefined
  }
}
/** Whether two folders are the same, written with either slash or a trailing one; a Windows path (a drive or a
 * backslash in either) in any case, as Windows folders are. */
export function sameFolder(a: string, b: string): boolean {
  const win = [a, b].some(isWindowsPath)
  const norm = (x: string) => {
    const y = x.replaceAll('\\', '/').replace(/\/+$/, '')
    return win ? y.toLowerCase() : y
  }
  return norm(a) === norm(b)
}
/** The order the CLI looks through scopes for a project when no scope is given (the first one installed wins). */
const SCOPE_ORDER = ['local', 'project', 'user', 'managed']
/** A folder written one way, each path on its own: one slash, none at the end, and a Windows path in lower case. */
const folderKey = (x: string) => {
  const y = x.replaceAll('\\', '/').replace(/\/+$/, '')
  return isWindowsPath(x) ? y.toLowerCase() : y
}
/** An entry's scope and project, the project written as `sameFolder` compares it. */
const entryKey = (e: InstallEntry) => `${String(e.scope ?? '')}|${typeof e.projectPath === 'string' ? folderKey(e.projectPath) : String(e.projectPath ?? '')}`
/** This chat's entry: the first in the CLI's order that applies to the chat's project (local and project scopes only to
 * their own project). Not the one naming the folder this code runs from: a second update in one chat runs from the old
 * folder, which another scope may still name. None when that scope has two entries or nothing applies. */
export function ownEntry(entries: readonly InstallEntry[], project: string | undefined): InstallEntry | undefined {
  const applies = (e: InstallEntry) =>
    e.scope === 'user' || e.scope === 'managed' || ((e.scope === 'local' || e.scope === 'project') && typeof e.projectPath === 'string' && !!project && sameFolder(e.projectPath, project))
  for (const scope of SCOPE_ORDER) {
    const found = entries.filter(e => e.scope === scope && applies(e))
    if (found.length) return found.length === 1 ? found[0] : undefined
  }
  return undefined
}
/** An entry an Update updated, for the next Update or Uninstall in a chat of the same project running from the same
 * folder (chats go on running from the folder they started with, which the entry no longer names), and the version it
 * put in. Chats of one project and folder run the same install, so it does not matter which of them updated. */
export type UpdatedEntry = { running: string; root: string; key: string; version: string }
/** At most this many are kept, newest first: one per project and running folder. */
const UPDATED_KEEP = 20
/** The one kept for this project and running folder, or nothing. */
export function updatedFor(kept: readonly UpdatedEntry[], running: string, root: string | undefined): UpdatedEntry | undefined {
  return root ? kept.find(k => sameFolder(k.running, running) && sameFolder(k.root, root)) : undefined
}
/** `kept` with `entry` first, in place of the one for the same project and running folder, at most UPDATED_KEEP. */
export function withUpdated(kept: readonly UpdatedEntry[], entry: UpdatedEntry): UpdatedEntry[] {
  return [entry, ...kept.filter(k => !(sameFolder(k.running, entry.running) && sameFolder(k.root, entry.root)))].slice(0, UPDATED_KEEP)
}
/** This chat's entry for Update and Uninstall, `root` being the project the chat started in:
 * - `ownEntry`, when it names the folder this code runs from;
 * - otherwise, after an Update in a chat of this project from the same folder, the entry it updated, when it is there
 *   once and has moved on from that folder;
 * - otherwise `ownEntry`, when no other entry names that folder;
 * - none when another entry names it: the chat may run that one (a second update with no record of the first, made in a
 *   terminal), so neither is guessed. */
export function chatEntryOf(entries: readonly InstallEntry[], root: string | undefined, running: string, kept: readonly UpdatedEntry[]): InstallEntry | undefined {
  const onRunning = (e: InstallEntry) => typeof e.installPath === 'string' && sameFolder(e.installPath, running)
  const own = ownEntry(entries, root)
  if (own && onRunning(own)) return own
  const updated = updatedFor(kept, running, root)
  if (updated) {
    const found = entries.filter(e => entryKey(e) === updated.key)
    if (found.length === 1 && !onRunning(found[0]!)) return found[0]
  }
  if (!own) return undefined
  if (entries.some(e => e !== own && onRunning(e))) return undefined
  return own
}
/** The project the chat started in (kept at the session start), or its root now where that was not kept. */
const chatRoot = async ($: EngineInterface) => (await read($, startRoot).catch(() => null)) ?? (await $.session.root().catch(() => undefined))
const keptUpdated = async ($: EngineInterface) => asUpdatedEntries(await $.store.get('updatedEntries').catch(() => null))
const chatEntry = async ($: EngineInterface) => chatEntryOf((await installEntries($)) ?? [], await chatRoot($), $.plugin.root, await keptUpdated($))
/** The kept `UpdatedEntry` list, leaving out anything else. */
export function asUpdatedEntries(x: unknown): UpdatedEntry[] {
  if (!Array.isArray(x)) return []
  return x.filter((o): o is UpdatedEntry => !!o && typeof o === 'object' && ['running', 'root', 'key', 'version'].every(k => typeof (o as Record<string, unknown>)[k] === 'string'))
}
/** Whether the new version's files may go into the folder this chat runs from: not when another entry (another scope or
 * project) still names it, as that install's files would change under it. */
export function mayCopyIntoRunning(after: readonly InstallEntry[], key: string, running: string): boolean {
  return !after.some(e => entryKey(e) !== key && typeof e.installPath === 'string' && sameFolder(e.installPath, running))
}
/** Said when this chat's entry cannot be told, and so nothing is run. */
const noOwnEntry = (what: 'update' | 'uninstall') => {
  const text = `which install this chat runs from could not be told (from installed_plugins.json, or this chat loads effortless from a folder), so nothing was run: ${what} it in a terminal with claude plugin ${what} --scope <scope>, in the project's folder for a project or local scope.`
  return what === 'update' ? text[0]!.toUpperCase() + text.slice(1) : text
}
/** `--scope` for the CLI, and the folder to run it in for a project's own scope, for `entry`; nothing for none. */
export function scopeArgs(entry: InstallEntry | undefined): { args: string[]; cwd?: string } {
  if (!entry || typeof entry.scope !== 'string' || !SCOPE_ORDER.includes(entry.scope)) return { args: [] }
  const cwd = (entry.scope === 'local' || entry.scope === 'project') && typeof entry.projectPath === 'string' ? entry.projectPath : undefined
  return { args: ['--scope', entry.scope], ...(cwd ? { cwd } : {}) }
}
/** The folder of the entry with `key` now, or nothing. */
export function folderOf(entries: readonly InstallEntry[], key: string): string | undefined {
  const found = entries.filter(e => entryKey(e) === key)
  return found.length === 1 && typeof found[0]!.installPath === 'string' ? found[0]!.installPath : undefined
}
/** Copies the installed version into the folder this chat runs from. False, with nothing copied, where it is that same
 * folder or either is outside the plugin cache. */
async function syncRunningCopy($: EngineInterface, installed: string | undefined): Promise<boolean> {
  if (!syncPlan($.plugin.root, installed)) return false
  // cp is given the entries by name; robocopy needs no list.
  const names = installed && !isWindowsPath($.plugin.root) ? (await $.fs.list(installed)).map(e => e.name) : []
  const argv = syncPlan($.plugin.root, installed, names)
  if (!argv) return false
  if (!argv.length) throw new Error('folder list incomplete')
  const r = await $.process.run(argv, { timeoutMs: 120_000 })
  // robocopy answers below 8 when it copied (1 = files copied).
  if (argv[0] === 'robocopy' ? r.exitCode >= 8 : r.exitCode !== 0) throw new Error(`copy failed (${r.exitCode})`)
  return true
}
// The reload is queued until Claude is idle: pressed mid-reply, it waits for the reply to finish.
const UPDATE_LOADING = 'Installed. Loads as soon as Claude is idle.'
const NEW_CHAT = 'Installed. Open a new chat to load it.'
/** A plain /reload-plugins holds back a change that would make the next message re-read the chat without the cache
 * (new commands do), says "installed but not applied" and keeps the old code running. Update was pressed: apply it. */
export const RELOAD_ARGS = '--force'
const UPDATE_LOAD_TICKS = 15
let updateLoadTicks = 0
/** The session timer's seconds after an uninstall's reload past which this code is still loaded; counted down there, as
 * a timer started in the button's press may end with it. */
const UNINSTALL_GONE_TICKS = 5
let uninstalledTicks = 0
/** The update card above the prompt: the offer, the moving art while it updates, green once done. */
function updateCardTree($: EngineInterface, e: RenderInput<'AbovePrompt'>, card: UpdateCard) {
  const { Box, Text, Svg, Button, Link } = themedEls($.ui.resolve(e))
  const landed = card.stage === 'done'
  const words = {
    offer: [`✦ effortless ${card.version} is out`, card.note || 'A new version is ready.'],
    updating: ['✦ Updating…', `Getting ${card.version}. Takes a few seconds.`],
    done: [`✦ Updated to ${card.version}`, card.detail ?? 'Loaded in this chat.'],
    failed: ['✦ Update failed', card.detail ?? `Try again, or run claude plugin update ${pluginId($)}.`],
  }[card.stage]
  const share = async () => {
    const r = await $.ui.copy({ text: SITE_URL, surface: e.surface }).catch(() => ({ isCopied: false as const }))
    $.ui.toast(r.isCopied ? 'Link copied. Send it to a friend.' : 'effortless: could not copy the link')
  }
  const hide = async () => {
    if (card.stage === 'offer') await $.store.set('updateHidden', { version: card.version, at: await $.clock.now() })
    await update($, updateCard, () => null)
  }
  const divider = (key: string) => (
    <Box key={key} flexShrink={0} marginX={1}>
      <Svg source={DIVIDER_SVG} alt="divider" width={1} height={18} />
    </Box>
  )
  // Each control in a box of its own: under one shared box, hovering one lit the other too.
  const own = (key: string, el: unknown) => (
    <Box key={key} position="relative" flexShrink={0}>
      <Box position="absolute" top={0} left={0} />
      {el as never}
    </Box>
  )
  const installLine = card.stage === 'failed' ? card.detail?.match(/(irm \S+ \| iex|curl -fsSL \S+ \| bash)/)?.[1] : undefined
  // The offer is Update or Later (Later puts this version away for a day); "Updated" has the link and a ✕; a failed
  // update has Try again and ✕. Nothing while it runs.
  const controls =
    card.stage === 'offer'
      ? [
          own('update-go-box', <Button key="update-go" variant="primary" label="Update" onPress={() => runUpdate($, card)} />),
          own('update-later-box', <Button key="update-later" variant="secondary" label="Later" onPress={hide} />),
        ]
      : card.stage === 'failed'
        ? [
            // No CLI: the install line can be cut off on a narrow card, so it is a press away whole.
            ...(installLine
              ? [own('update-copy-box', <Button key="update-copy" variant="secondary" label="Copy install command" onPress={async () => {
                  const r = await $.ui.copy({ text: installLine, surface: e.surface }).catch(() => ({ isCopied: false as const }))
                  $.ui.toast(r.isCopied ? 'Install command copied. Paste it in PowerShell or Terminal, then reopen the app.' : `effortless: run ${installLine}`)
                }} />)]
              : []),
            own('update-go-box', <Button key="update-go" variant="primary" label="Try again" onPress={() => runUpdate($, card)} />),
            own('update-close-box', <Button key="update-close" plain label="✕" hover={{ backgroundColor: CARD_CLOSE_HOVER }} onPress={hide} />),
          ]
        : landed
          ? [
              // White and bold: the app's blue link was hard to see on the green and the check.
              own('update-link-box', <Text color="#ffffff" bold><Link href={WHATS_NEW_URL} label="What's new →" /></Text>),
              divider('update-div-1'),
              own('update-share-box', (
                // The icon and the word, with a blank button laid over both: its hover veil covers the icon too.
                <Box key="update-share" position="relative" flexDirection="row" alignItems="center" gap={1} paddingX={1} flexShrink={0}>
                  <Svg source={SHARE_MARK_SVG} alt="Share" width={14} height={14} />
                  <Text>Share</Text>
                  <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center">
                    <Button key="update-share-go" plain hover={{ backgroundColor: UPDATED_HOVER }} label={' '.repeat(23)} onPress={share} />
                  </Box>
                </Box>
              )),
              divider('update-div-2'),
              own('update-star-box', (
                <Box key="update-star" flexDirection="row" alignItems="center" gap={1}>
                  <Svg source={GITHUB_MARK_SVG} alt="GitHub" width={14} height={14} />
                  <Link href={REPO_URL} label="Star on GitHub" />
                </Box>
              )),
              own('update-close-box', <Button key="update-close" plain label="✕" hover={{ backgroundColor: UPDATED_HOVER }} onPress={hide} />),
            ]
          : []
  return (
    <Box key="update-card" position="relative" flexDirection="row" alignItems="center" paddingX={1} overflow="hidden"
      backgroundColor={landed ? UPDATED_BG : BRAND_BG} borderStyle="round" borderColor={landed ? UPDATED_EDGE : BRAND_EDGE}>
      {landed ? (
        <Box key="update-glow" position="absolute" top={-1} left={0} bottom={-1}>
          <Svg source={UPDATED_GLOW_SVG} alt="effortless" width={FROST_WIDTH * 2} height={FROST_HEIGHT * 2} />
        </Box>
      ) : (
        <Box key="update-art" position="absolute" top={-1} right={0} bottom={-1}>
          <Svg source={card.stage === 'updating' ? HANDOFF_SVG : BRAND_SVG} alt={card.stage === 'updating' ? 'updating' : 'effortless'} width={FROST_WIDTH * 2} height={FROST_HEIGHT * 2} />
        </Box>
      )}
      <Box key="update-words" position="relative" flexDirection="column" flexShrink={1} minWidth={0}>
        {markTitle({ Box, Text, Svg }, 'update-title', landed ? DONE_ACCENT : ACCENT, words[0], landed ? DONE_MARK_SVG : MARK_SVG)}
        <Text wrap="truncate">{words[1]}</Text>
      </Box>
      <Box key="update-controls" position="relative" flexGrow={1} flexDirection="row" justifyContent="flex-end" alignItems="center" gap={1}>
        {/* Positioned by an empty absolute child, so it paints over the art and takes the clicks. */}
        <Box position="absolute" top={0} left={0} />
        {controls}
      </Box>
    </Box>
  )
}

/** How long "Compact complete" stays above the prompt when nothing else clears it. */
const COMPACT_CARD_MS = 20_000
/** A settings part's body on desktop is as tall as the overview's row of cards, so the panel keeps its height going in
 * and out of a part. In lines (a Box height is a number of lines or a percentage) at the app's 19 px line: 56 px makes
 * the band 121.5 px tall in every part, as with the cards, measured on tools/render-band. */
const SETTINGS_BODY_H = 56 / 19
/** The card ✕'s hover: the app's ghost fill is lost on the green and violet cards, so a darker wash of the card itself. */
const CARD_CLOSE_HOVER = '#00000040'
/** A handoff's or compact's card for the band above the prompt: while it runs, and once landed until the next message
 * is sent, the ✕ is pressed or its time has passed (COMPACT_CARD_MS, HANDOFF_CARD_MS). */
async function compactCard($: EngineInterface, working = false, held = read($, handoffCard)) {
  const card = await held
  if (!card || cardRunning(card.kind)) return card
  const keep = card.kind === 'compacted' ? COMPACT_CARD_MS : HANDOFF_CARD_MS
  if (working || (card.kind === 'compacted' && card.seen) || (await $.clock.now()) - card.at >= keep) return null
  return card
}

/** The glow behind the white Handoff button. Check a change on tools/render-band before shipping: an earlier glow looked
 * tight in a preview but far bigger and blurrier in the app. */
const HANDOFF_GLOW = true
/** Context share from which the dashboard's Handoff button turns white: below it a handoff saves little. */
const HANDOFF_LOUD_AT = 30
// Handoff is calm until Haiku says a fresh chat would suit now (handoffAdvice); then it is the white box with a glow.
// What the band last read from handoffAdvice, so the drawing helpers need no await.
let adviceNow: string | null = null
const HANDOFF_ADVICE_LEVEL = 50
// "Always" (the Handoff button setting) keeps the slot as Handoff, calm in a grey box, and loud only once advised.
const handoffLevel = () => (adviceNow ? HANDOFF_ADVICE_LEVEL : config.handoffButton === 'always' ? HANDOFF_BOX_AT : 0)
const handoffLoud = () => adviceNow !== null
const handoffSlot = () => handoffLoud() || config.handoffButton === 'always'
/** Handoff's box: it fades in, grey, up to HANDOFF_BOX_AT, then lightens to white by HANDOFF_LOUD_AT, where the glow
 * takes over (it grows to 80%). A glow only ever sits around the white box. */
const HANDOFF_BOX_AT = 15
const HANDOFF_PILL_W = 66
const HANDOFF_PILL_H = 19
/** Handoff's look at `percent` of context, a step each percent: no box at 0, the grey box by HANDOFF_BOX_AT, white by
 * HANDOFF_LOUD_AT. The label goes from dim to white, and dark once the box is light enough to need it. */
export function handoffLook(percent: number, hovered = false): { fill: string; opacity: number; edge: string; label: string } {
  // Hovered, the box is there even on a fresh chat and a few steps lighter.
  const p = Math.max(hovered ? HANDOFF_BOX_AT : 0, Math.min(HANDOFF_LOUD_AT, Math.round(percent) + (hovered ? 5 : 0)))
  const mix = (a: string, b: string, k: number) => {
    const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
    return `#${[0, 1, 2].map(i => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * k).toString(16).padStart(2, '0')).join('')}`
  }
  if (p <= HANDOFF_BOX_AT) {
    const k = p / HANDOFF_BOX_AT
    return { fill: HOVER_BOX, opacity: k, edge: mix(DASH_BG, '#3a3a40', k), label: mix(DASH_DIM, '#ececf0', k) }
  }
  const k = (p - HANDOFF_BOX_AT) / (HANDOFF_LOUD_AT - HANDOFF_BOX_AT)
  return { fill: mix(HOVER_BOX, '#ececf0', k), opacity: 1, edge: mix('#3a3a40', '#ffffff', k), label: k > 0.45 ? '#141416' : '#ececf0' }
}
/** Handoff's box as drawn (see handoffLook). */
export function handoffPillSvg(percent: number, hovered = false): string {
  const l = handoffLook(percent, hovered)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${HANDOFF_PILL_W}" height="${HANDOFF_PILL_H}" viewBox="0 0 ${HANDOFF_PILL_W} ${HANDOFF_PILL_H}"><rect x=".5" y=".5" width="${HANDOFF_PILL_W - 1}" height="${HANDOFF_PILL_H - 1}" rx="6" fill="${l.fill}" fill-opacity="${l.opacity.toFixed(3)}" stroke="${l.edge}" stroke-opacity="${l.opacity.toFixed(3)}"/></svg>`
}
/** How hard the glow behind Handoff pulls: 0 below HANDOFF_LOUD_AT, then 1 to 5, one step per 10% of context. */
export function handoffGlowStep(percent: number): number {
  return percent < HANDOFF_LOUD_AT ? 0 : Math.min(5, 1 + Math.floor((percent - HANDOFF_LOUD_AT) / 10))
}
/** The glow behind the Handoff button, one design per step, drawn on a screenshot of the real bar: a tight violet rim
 * just past the button (about 121 by 32 px there), wider, softer and brighter each step, pulsing between a low and a
 * peak. Centred on the button by the layer the dashboard puts it in. */
const GLOW_LEVELS: ReadonlyArray<{ spread: number; blur: number; peak: number; low: number; period: number }> = [
  { spread: 0, blur: 0, peak: 0, low: 0, period: 0 },
  { spread: 1.5, blur: 1.2, peak: 0.55, low: 0.2, period: 3.4 },
  { spread: 2, blur: 1.5, peak: 0.65, low: 0.25, period: 2.8 },
  { spread: 2.5, blur: 1.8, peak: 0.75, low: 0.3, period: 2.3 },
  { spread: 3, blur: 2.1, peak: 0.85, low: 0.35, period: 1.9 },
  { spread: 3.5, blur: 2.4, peak: 0.95, low: 0.4, period: 1.5 },
]
/** The glow's drawing in CSS px, measured on a faithful render of the desktop band (tools/render-band): the primary
 * Handoff button is 77 by 20 with a 6 px radius, and the band leaves 8 px above and below it. The drawing is no wider
 * than the layer it sits in, so the app never scales it (a Svg is at most as wide as its box). */
const GLOW_W = HANDOFF_PILL_W + 16
const GLOW_H = HANDOFF_PILL_H + 16
const GLOW_BUTTON = { w: HANDOFF_PILL_W, h: HANDOFF_PILL_H, r: 6 }
export function handoffGlowSvg(step: number, nowMs = 0): string {
  const { spread: e, blur, peak, low, period } = GLOW_LEVELS[step]
  // The pulse's place from the clock, so a redraw does not restart it from the low point.
  const lock = (svg: string) => inPhase(svg, nowMs % (period * 1000))
  const x = (GLOW_W - GLOW_BUTTON.w) / 2 - e
  const y = (GLOW_H - GLOW_BUTTON.h) / 2 - e
  return lock(`<svg xmlns="http://www.w3.org/2000/svg" width="${GLOW_W}" height="${GLOW_H}" viewBox="0 0 ${GLOW_W} ${GLOW_H}"><style>.g{animation:p ${period}s ease-in-out infinite}@keyframes p{0%,100%{opacity:${low}}50%{opacity:${peak}}}</style><defs><filter id="b" x="-30%" y="-80%" width="160%" height="260%"><feGaussianBlur stdDeviation="${blur}"/></filter></defs><g class="g" filter="url(#b)"><rect x="${x}" y="${y}" width="${GLOW_BUTTON.w + 2 * e}" height="${GLOW_BUTTON.h + 2 * e}" rx="${GLOW_BUTTON.r + e}" fill="${ACCENT}"/></g></svg>`)
}

/** How long the switch's knob takes to slide after a click. */
const AUTO_SLIDE_MS = 260
/** Auto as a switch: a pill with its knob right and violet when on, left and grey when off. `slide` draws the move from
 * the other side, for the redraw right after a click only (every redraw replays an image's animation). */
export function autoSwitchSvg(on: boolean, slideMs: number | null = null): string {
  const slide = slideMs !== null && slideMs < AUTO_SLIDE_MS
  const t = `${AUTO_SLIDE_MS / 1000}s cubic-bezier(.3,.7,.2,1)`
  const css = slide
    ? `<style>.k{animation:k ${t}}.p{animation:p ${t}}@keyframes k{from{transform:translateX(${on ? -11 : 11}px);fill:${on ? '#8b8b93' : '#ffffff'}}}@keyframes p{from{fill:${on ? '#2c2c31' : ACCENT};stroke:${on ? '#4a4a52' : ACCENT}}}</style>`
    : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="15" viewBox="0 0 26 15">${css}<rect class="p" x=".5" y=".5" width="25" height="14" rx="7" fill="${on ? ACCENT : '#2c2c31'}" stroke="${on ? ACCENT : '#4a4a52'}"/><circle class="k" data-keep="1" cx="${on ? 18.5 : 7.5}" cy="7.5" r="5" fill="${on ? '#ffffff' : '#8b8b93'}"/></svg>`
  return slide ? inPhase(svg, slideMs) : svg
}
/** The handoff bar's Quick | Full switch: a dark track with both words in it and a light knob under the picked one,
 * as tall as Go (20 px, 5 px radius, measured on tools/render-band) so the row's controls line up,
 * KIND_CELLS wide each half (the words are app Text laid over it; an image would draw them in another font). */
const KIND_CELLS = 9
/** One cell of the desktop band in CSS px (`1ch` of its font, measured on tools/render-band). */
const CELL_PX = 7.9
const KIND_W = Math.round(KIND_CELLS * 2 * CELL_PX)
const KIND_H = 20
/** The track and the knob under `kind`; `slideMs` slides the knob over from the other half, for the redraw right
 * after a click only (every redraw replays an image's animation). */
export function kindSwitchSvg(kind: 'quick' | 'full', slideMs: number | null = null): string {
  const half = KIND_W / 2
  const at = (k: 'quick' | 'full') => (k === 'full' ? half + 0.5 : 2)
  const slide = slideMs !== null && slideMs < KIND_SLIDE_DELAY_MS + KIND_SLIDE_MS
  // It starts a beat after the click: the click redraws the whole bar, its large art included, and a slide in those
  // same frames stuttered. SMIL, not CSS: it moves the knob's own x, held at the old side until it begins.
  const from = at(kind === 'full' ? 'quick' : 'full')
  const begin = slideMs === null ? 0 : KIND_SLIDE_DELAY_MS - slideMs
  const move = slide
    ? `<animate attributeName="x" from="${from}" to="${at(kind)}" begin="${(begin / 1000).toFixed(3)}s" dur="${KIND_SLIDE_MS / 1000}s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".3 .7 .2 1"/>`
    : ''
  // The track is the app's Select (white at 5%, a 1 px inset edge of white at 10%, 6 px corners), so the row reads as
  // one set; the knob sits 2 px inside it.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${KIND_W}" height="${KIND_H}" viewBox="0 0 ${KIND_W} ${KIND_H}"><rect x=".5" y=".5" width="${KIND_W - 1}" height="${KIND_H - 1}" rx="5.5" fill="#ffffff" fill-opacity=".05" stroke="#ffffff" stroke-opacity=".1"/><rect x="${slide ? from : at(kind)}" y="2" width="${half - 2.5}" height="${KIND_H - 4}" rx="4" data-keep="1" fill="#ececf0">${move}</rect>${slide ? `<!--${kindFlipAt}-->` : ''}</svg>`
}
const KIND_SLIDE_MS = 300
const KIND_SLIDE_DELAY_MS = 70
// When the handoff bar's Quick | Full last changed, for the knob's slide. Stamped into the slide's image too: going
// back and forth drew the same image twice, and the app reused it without playing the slide again.
let kindFlipAt = 0
/** How long the bar's edges glow after Auto is switched on. */
const AUTO_GLOW_MS = 2600
const AUTO_GLOW_W = 1100
const AUTO_GLOW_H = 37
/** The image starts inside the band's side borders but over its top and bottom ones (the layer's top and bottom are the
 * band's outer edge, its sides the inner), so the line is inset 0.75 px at the sides and 1.75 px at top and bottom: 1 px
 * inside the border all round.
 * The glow inside the bar's edges as Auto comes on: a violet light that rises along the rim, holds, and fades once. Drawn
 * for AUTO_GLOW_MS only (every redraw would replay it). Stretched across the band's width (preserveAspectRatio none: the
 * app scales a Svg to its box's width and keeps its height); drawn at about the band's real width so the sides stay
 * as thick as the top and bottom. Clipped to the bar's inside, so the light falls inward. */
/** The cold band's rim: the Auto glow's light in ice, breathing slowly for as long as the band shows, so a cold chat
 * looks alive rather than parked. Placed by the clock (inPhase), so a redraw picks up where the breath was. */
const COLD_GLOW_MS = 4200
/** This install's id: effortless@effortless for users, effortless@effortless-dev on the dev channel. Read off the
 * cache path (…/plugins/cache/<marketplace>/effortless/<version>). */
const pluginId = ($: EngineInterface) => `effortless@${marketplaceOf($)}`
/** The marketplace an install came from, read off the same cache path; this fork's when the path is not a cache one. */
export const marketplaceFromRoot = (root: string) =>
  root.match(/[\\/]plugins[\\/]cache[\\/]([^\\/]+)[\\/]effortless[\\/][^\\/]+[\\/]?$/)?.[1] ?? MARKETPLACE
const marketplaceOf = ($: EngineInterface) => marketplaceFromRoot($.plugin.root)

/** The rim in the brand's violet while the judge decides: it lights up and stays at full while it thinks, then fades from
 * full once the verdict is in. Two images, each placed by the clock on every draw (inPhase): the app swaps the whole
 * band on every redraw and a new image starts its animation over, so nothing here may depend on an image surviving.
 * The rise ends at full and holds there (forwards); the fade starts at full. The fade waits for the rise to finish, so
 * a quick verdict never fades from half-way. */
export const JUDGE_RISE_MS = 500
export const JUDGE_FADE_MS = 450
const JUDGE_GLOW_MAX = 0.85
/** CSS's ease-in-out, cubic-bezier(.42,0,.58,1): the progress at time t (0 to 1), by bisection on the curve's x. */
export function easeInOut(t: number): number {
  const at = (a: number, b: number, u: number) => 3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u
  let lo = 0, hi = 1
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (at(0.42, 0.58, mid) < t) lo = mid
    else hi = mid
  }
  return at(0, 1, (lo + hi) / 2)
}
/** The rim's brightness `elapsedMs` into its rise or fade, read off the same curve the browser draws. */
export function judgeBrightnessAt(kind: 'rise' | 'fade', elapsedMs: number): number {
  const p = Math.min(1, Math.max(0, elapsedMs / (kind === 'rise' ? JUDGE_RISE_MS : JUDGE_FADE_MS)))
  return kind === 'rise' ? JUDGE_GLOW_MAX * easeInOut(p) : JUDGE_GLOW_MAX * (1 - easeInOut(p))
}
/** The rim as one short piece: from its brightness now to its brightness JUDGE_STEP_MS later, in a straight line, then held.
 * The app draws old copies of the band again at moments the mod does not see (measured on a screen recording: a copy
 * from 130 ms into a fade came back 570 ms in, and the fade started over from full). A long animation replayed from a
 * stale copy jumps far; a piece this short is wrong for at most one step, and the schedule draws the next one. The rim
 * at full is a still image with no animation, so a replay changes nothing. */
export const JUDGE_STEP_MS = 50
/** How far each piece runs: longer than the gap between the app's redraws (measured 100 to 120 ms, however often the mod
 * asks), so a piece never ends and stands still before the next one is drawn. A piece of 50 ms did, in visible steps. */
export const JUDGE_PIECE_MS = 150
export function judgeGlowSvg(kind: 'rise' | 'fade', elapsedMs = 0): string {
  const W = AUTO_GLOW_W, H = AUTO_GLOW_H
  const dur = kind === 'rise' ? JUDGE_RISE_MS : JUDGE_FADE_MS
  const from = judgeBrightnessAt(kind, elapsedMs)
  // Five points along the true curve, so the piece is where the curve is at every moment and the next one starts on it.
  const span = Math.max(1, Math.min(JUDGE_PIECE_MS, dur - elapsedMs))
  const points = [0, 0.25, 0.5, 0.75, 1].map(k => `${(k * 100).toFixed(0)}%{opacity:${judgeBrightnessAt(kind, elapsedMs + k * span).toFixed(3)}}`).join('')
  const still = kind === 'rise' && elapsedMs >= dur
  const css = still
    ? `.r{opacity:${JUDGE_GLOW_MAX}}`
    : `.r{opacity:${from.toFixed(3)};animation:r ${(span / 1000).toFixed(3)}s linear forwards}@keyframes r{${points}}`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><style>${css}</style><defs><filter id="b" x="-10%" y="-60%" width="120%" height="220%"><feGaussianBlur stdDeviation="1.5"/></filter></defs><g class="r"><rect x="0" y="0" width="${W}" height="${H}" rx="8" fill="none" stroke="${ACCENT}" stroke-width="4" opacity=".16" filter="url(#b)"/><rect x=".75" y="1.75" width="${W - 1.5}" height="${H - 3.5}" rx="8.25" fill="none" stroke="#b9a7ff" stroke-width="1.5" vector-effect="non-scaling-stroke"/></g></svg>`
}
/** What the glow is at `now`: nothing, rising or holding, or fading. `endedAt` is null while the judge decides. */
export function judgeGlowAt(startedAt: number, endedAt: number | null, now: number): string | null {
  if (now < startedAt) return null
  const fadeFrom = endedAt === null ? Infinity : Math.max(endedAt, startedAt + JUDGE_RISE_MS)
  if (now < fadeFrom) return judgeGlowSvg('rise', now - startedAt)
  if (now < fadeFrom + JUDGE_FADE_MS) return judgeGlowSvg('fade', now - fadeFrom)
  return null
}
/** Redraws the band every JUDGE_STEP_MS from `from` ms over `span` ms, so each piece of the rise or fade is drawn in turn. */
function drawGlowSteps($: EngineInterface, from: number, span: number) {
  for (let at = Math.max(0, from); at <= from + span + JUDGE_STEP_MS; at += JUDGE_STEP_MS) $.clock.after(at + 5, () => $.ui.invalidate('ui.render'))
}
// The glow's clock is read as late as the draw allows, and set ahead by how long the rest of a draw takes (measured,
// smoothed): a fade placed where it was when the draw began showed up that much behind, a little brighter at every
// redraw, which read as lag and as a second glow.
let glowReadAt: number | null = null
let drawLead = 20
// When the judge started, and when it gave its verdict (null while it decides).
let judgeStartedAt = 0
let judgeEndedAt: number | null = 0
/** The verdict is in: the rim starts fading now, together with the effort word's flash, not after the effort and model
 * are applied (that came a beat later and read as a second glow). Redraws when the fade swaps in and once it is over. */
async function endJudgeGlow($: EngineInterface, why: string) {
  if (judgeEndedAt !== null) return
  judgeEndedAt = await $.clock.now().catch(() => Date.now())
  const fadeAt = Math.max(judgeEndedAt, judgeStartedAt + JUDGE_RISE_MS) - judgeEndedAt
  renderLog.push(`${new Date().toISOString()} ${loadedSession} glow: ${why} ${judgeEndedAt - judgeStartedAt} ms after start, fade in ${fadeAt} ms`)
  drawGlowSteps($, fadeAt, JUDGE_FADE_MS)
  $.ui.invalidate('ui.render')
}

export function coldGlowSvg(): string {
  const W = AUTO_GLOW_W, H = AUTO_GLOW_H
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><style>.r{opacity:.15;animation:r ${COLD_GLOW_MS / 1000}s ease-in-out infinite}@keyframes r{0%,100%{opacity:.15}50%{opacity:.6}}</style><defs><filter id="b" x="-10%" y="-60%" width="120%" height="220%"><feGaussianBlur stdDeviation="1.5"/></filter></defs><g class="r"><rect x="0" y="0" width="${W}" height="${H}" rx="8" fill="none" stroke="${ICE}" stroke-width="4" opacity=".16" filter="url(#b)"/><rect x=".75" y="1.75" width="${W - 1.5}" height="${H - 3.5}" rx="8.25" fill="none" stroke="#cfeeff" stroke-width="1.5" vector-effect="non-scaling-stroke"/></g></svg>`
}
export function autoGlowSvg(on: boolean): string {
  const W = AUTO_GLOW_W, H = AUTO_GLOW_H
  const rim = `x="0" y="0" width="${W}" height="${H}" rx="8"`
  const [wash, line, strength] = on ? [ACCENT, '#b9a7ff', 0.9] : ['#8b8b93', '#c8c8d0', 0.6]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><style>.r{opacity:0;animation:r ${AUTO_GLOW_MS / 1000}s ease-in-out}@keyframes r{0%{opacity:0}15%{opacity:${strength}}45%{opacity:${(strength * 0.85).toFixed(2)}}100%{opacity:0}}</style><defs><filter id="b" x="-10%" y="-60%" width="120%" height="220%"><feGaussianBlur stdDeviation="1.5"/></filter><filter id="s" x="-10%" y="-60%" width="120%" height="220%"><feGaussianBlur stdDeviation=".8"/></filter></defs><g class="r"><rect ${rim} fill="none" stroke="${wash}" stroke-width="4" opacity=".14" filter="url(#b)"/><rect x=".75" y="1.75" width="${W - 1.5}" height="${H - 3.5}" rx="8.25" fill="none" stroke="${line}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></g></svg>`
}
// When the bar last saw Auto off or on, when Auto came on (for the edge glow), and when it last changed (for the slide).
let autoSeen: boolean | undefined
let autoOnAt = -Infinity
let autoFlipAt = 0
let helpersSeen: string | undefined
let helpersFlipAt = 0

/** The dashboard: what effortless is doing, and Auto, Handoff and settings. The slot above the prompt at rest. */
async function dashboardBand($: EngineInterface, e: RenderInput<'AbovePrompt'>) {
  const els = themedEls($.ui.resolve(e))
  const { Box, Text, Button } = els
  const v = await snap($)
  adviceNow = await adviceShown($)
  await introShows($, 'dash')
  // The first draw since another band stood here.
  const entering = introFresh
  introFresh = false
  const nowMs = await $.clock.now()
  if (autoSeen !== undefined && autoSeen !== v.auto) {
    autoFlipAt = nowMs
    // No redraw to end the slide or the glow: both finish inside their images (the glow fades to nothing), and every
    // redraw rebuilds the buttons under a resting pointer, which flickers their hover.
    autoOnAt = nowMs
  }
  autoSeen = v.auto
  const effortNow = effortOf(v, v.modelNow ?? (await sessionModel($)))
  const by = v.current?.by
  const reason = v.current
    ? `${by === 'manual' || by === 'named' ? 'You' : by === 'jev' ? 'Jev' : 'Haiku'}: ${v.current.why}`
    : v.auto
      ? 'Auto picks the effort at the next prompt'
      : 'You pick the effort'
  // Desktop draws the cache after the context ring, grey, with a hover that explains both; the terminal says it inline.
  const drawn = e.surface !== 'terminal' && 'Svg' in els
  // A cold cache is the cold band's to say; the resting bar shows the countdown only while there is one.
  const cacheShown = config.hide.includes('timer') || (v.cacheNow !== null && v.cacheNow <= 0) ? null : v.cacheNow
  const { head, what, rest, detail } = dashboardLines({
    auto: v.auto,
    paused: Boolean(v.pausedNow),
    judging: Boolean(v.judging),
    effort: effortNow,
    cacheNow: drawn ? null : cacheShown,
    // Desktop draws the context as a ring and a figure (as the swamp band does); the terminal says it in words.
    contextPercent: e.surface === 'terminal' && lastContext && lastContext.window ? lastContext.percent : null,
    // A prompt on a cheaper model names it in the judge's line ("On Sonnet · Haiku: a small fix"), not beside the effort word.
    reason: adviceNow ? `Handoff would suit: ${adviceNow}` : config.hide.includes('reason') ? '' : reason,
    // The last reply's cost is left out of the bar: it was noise there. lastTurn still records it.
    last: null,
  })
  const toggleSettings = async () => {
    if (await read($, settingsOpen)) {
      await update($, settingsDraft, () => ({}))
      await update($, settingsOpen, () => false)
      $.ui.invalidate('ui.render')
    } else await openPluginSettings($)
  }
  const buttons = [
    // Auto sits in the bar on both: in the terminal the effort row under the band drops its own (autoInBar), since
    // there it was cut off at the window's foot. The hotkey only in the terminal; the app draws it faint on grey.
    e.surface === 'terminal' ? (
      <Button key="dash-auto" hotkey="a" variant={v.auto ? 'primary' : undefined} label={v.auto ? 'Auto on' : 'Auto off'} onPress={() => toggleAutoEffort($)} />
    ) : (
      <Button key="dash-auto" variant="secondary" dimColor={!v.auto} label={v.auto ? 'Auto on' : 'Auto off'} onPress={() => toggleAutoEffort($)} />
    ),
    // Once the slot is Handoff (advised, or the setting says always), Compact stays beside it as quiet text, so both are
    // a press away. Desktop only, where there is room for it; the terminal compacts in one press from its own rows.
    ...(e.surface !== 'terminal' && 'Svg' in els && !config.hide.includes('handoff') && handoffSlot() && (typeof e.props.bodyColumns !== 'number' || e.props.bodyColumns >= COMPACT_BUTTON_MIN_COLUMNS)
      ? [<Button key="dash-compact" plain dimColor label="Compact" onPress={() => openCompact($, e)} />]
      : []),
    ...(config.hide.includes('handoff')
      ? []
      : [
          // One button in one place: Compact until Haiku says a fresh chat would suit, then Handoff, loud. Pressing it opens
          // the matching card, which can switch to the other. Desktop draws it: no box on a fresh chat, then a
          // step a percent of context to a white box at HANDOFF_FULL_AT (handoffLook), the label as Text over the box and
          // a blank button over both to take the click. The terminal keeps the plain buttons: grey, white from
          // HANDOFF_LOUD_AT.
          'Svg' in els && e.surface !== 'terminal' ? (
            <Box key="dash-handoff-wrap" flexShrink={0} flexDirection="row">
              {/* No glow while a reply runs: the band redraws then, and each redraw restarted the glow, so it flickered. */}
              {HANDOFF_GLOW && handoffLoud() && !e.props.isWorking ? (
                <Box key="dash-glow" position="absolute" top={0} bottom={0} left={-2} right={-2} alignItems="center" justifyContent="center">
                  <els.Svg source={handoffGlowSvg(handoffGlowStep(handoffLevel()), nowMs)} alt="handoff glow" width={GLOW_W} height={GLOW_H} />
                </Box>
              ) : null}
              {/* The H key, once Handoff is loud: on a button of its own, clipped away, since a blank button with a
                  hotkey draws its letter over the label. */}
              {handoffLoud() ? (
                <Box key="dash-handoff-key" width={0} height={1} overflow="hidden">
                  <Button key="dash-handoff-h" plain hotkey="h" label="Handoff" onPress={() => openHandoffBar($)} />
                </Box>
              ) : null}
              {/* Its width is a spacer in the flow, not the image: the app can lay an image out at no width, and the
                  label (centred over it) then ran into Auto. */}
              <Box key="dash-handoff-box" flexShrink={0} flexDirection="row" alignItems="center">
                <Box width={9} height={1} flexShrink={0} />
                <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center">
                  <els.Svg source={handoffPillSvg(handoffLevel())} alt="Handoff box" width={HANDOFF_PILL_W} height={HANDOFF_PILL_H} />
                </Box>
                {/* Its hover: a lighter pill shown over the box, not the app's ghost fill, which is sized to the blank
                    label and sat off the drawn box. */}
                <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center"
                  display="none" hover={{ scope: 'handoff', display: 'flex' }}>
                  <els.Svg source={handoffPillSvg(handoffLevel(), true)} alt="Handoff box" width={HANDOFF_PILL_W} height={HANDOFF_PILL_H} />
                </Box>
                <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center">
                  <Text color={handoffLook(handoffLevel()).label} hover={{ scope: 'handoff', color: handoffLook(handoffLevel(), true).label }}>{handoffSlot() ? 'Handoff' : 'Compact'}</Text>
                </Box>
                {/* The cover that takes the click, as the settings cards' is: in a box that clips it and does not shrink
                    it. Shrunk, the app cuts its blank label to an ellipsis, white dots on the word. */}
                <Box position="absolute" top={0} bottom={0} left={0} right={0} flexDirection="row" alignItems="center" justifyContent="center" overflow="hidden">
                  <Box flexShrink={0}>
                    <Button key="dash-handoff" plain label={' '.repeat(14)} hover={{ scope: 'handoff', backgroundColor: '#00000000' }} onPress={() => (handoffSlot() ? openHandoffBar($) : openCompact($, e))} />
                  </Box>
                </Box>
              </Box>
            </Box>
          ) : handoffLoud() ? (
            <Button key="dash-handoff" variant="primary" hotkey="h" label="Handoff" onPress={() => openHandoffBar($)} />
          ) : (
            <Button key="dash-handoff" variant="secondary" label="Handoff" onPress={() => openHandoffBar($)} />
          ),
        ]),
    // The terminal says it in a word; the desktop draws an icon, with this button laid blank over it to take the click.
    // No-break spaces, not braille blanks: some fonts draw U+2800 as a dot.
    <Button key="dash-settings" plain label={'Svg' in els && e.surface !== 'terminal' ? '   ' : 'Settings'} onPress={toggleSettings} />,
  ].filter(Boolean)
  // The terminal flashes the effort word as the desktop does: violet on a change, fading back to white.
  if (e.surface === 'terminal')
    return terminalBand($, e, { key: 'dash', kind: 'calm', color: DASH_TEXT, bg: DASH_BG, edge: DASH_EDGE, title: head.replace(/^✦ /, ''), detail, buttons, autoInBar: true,
      word: { text: what, color: await effortFlash($, what, Boolean(v.judging), entering), rest } })
  const Svg = 'Svg' in els ? els.Svg : undefined
  const wordColor = await effortFlash($, what, Boolean(v.judging), entering)
  glowReadAt = Date.now()
  const glowNow = (await $.clock.now().catch(() => nowMs)) + drawLead
  const glowSource = Svg ? judgeGlowAt(judgeStartedAt, judgeEndedAt, glowNow) : null
  if (glowSource && judgeEndedAt !== null) renderLog.push(`${new Date().toISOString()} ${loadedSession} glow: fade drawn at +${Math.round(glowNow - Math.max(judgeEndedAt, judgeStartedAt + JUDGE_RISE_MS))} ms, lead ${Math.round(drawLead)} ms, ${Math.round(glowNow - drawLead - nowMs)} ms after the draw began`)
  return (
    <Box key="dash" position="relative" flexDirection="row" alignItems="center" paddingX={1} overflow="hidden"
      backgroundColor={DASH_BG} borderStyle="round" borderColor={DASH_EDGE}>
      {Svg ? (
        // Auto off: the art goes, so the bar reads as resting, not working.
        v.auto ? (
          <Box key="dash-art" position="absolute" top={-1} right={0} bottom={-1}>
            <Svg source={DASH_SVG} alt="effortless" width={FROST_WIDTH * 2} height={FROST_HEIGHT * 2} />
          </Box>
        ) : null
      ) : null}
      {Svg && v.auto && nowMs - autoOnAt < AUTO_GLOW_MS && renderLog.push(`glow ${v.auto ? 'on' : 'off'} at ${nowMs - autoOnAt} ms`) ? (
        <Box key="dash-auto-glow" position="absolute" top={0} left={0} right={0} bottom={0}>
          <Svg source={inPhase(autoGlowSvg(v.auto), nowMs - autoOnAt)} alt="auto glow" width={AUTO_GLOW_W} height={AUTO_GLOW_H} />
        </Box>
      ) : null}
      {/* The judge decides: the violet rim lights up, holds, and fades from full once the verdict is in. */}
      {Svg && glowSource ? (
        <Box key="dash-judge-glow" position="absolute" top={0} left={0} right={0} bottom={0}>
          <Svg source={glowSource} alt="deciding glow" width={AUTO_GLOW_W} height={AUTO_GLOW_H} />
        </Box>
      ) : null}
      {/* One row: the effort word, the context ring, the cache, then the reason and the last reply, dim. The word never shrinks;
          when room runs out the reason goes first (it shrinks a hundred times faster), then the cache, and the row clips
          rather than run under the buttons. Siblings, not nested: a shrunk parent let the word spill under the ring. */}
      <Box key="dash-words" position="relative" flexDirection="row" flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden">
        <Box flexShrink={0} flexDirection="row">
          {Svg ? (
            // The mark, as it is, where the ✦ stood; faded while Auto is off.
            <Box key="dash-mark" flexShrink={0} marginRight={1} alignItems="center">
              <Svg source={v.auto ? MARK_SVG : DASH_MARK_OFF} alt="effortless" width={DASH_MARK_SIZE} height={DASH_MARK_SIZE} />
            </Box>
          ) : <Text color={v.auto ? ACCENT : DASH_DIM} bold>✦ </Text>}
          {/* A new effort shows in violet, then white (effortFlash): plain text in the app's font. An animated image of the
              word looked cheap: another font, a late start and a jump back to the text. */}
          <Text key="dash-level" color={wordColor} bold>{v.judging && Svg ? 'Deciding' : what}</Text>
          {/* The model this prompt runs on, dim, after the effort: the judge's routing to a cheaper model shows as it happens. */}
          {!v.judging && v.auto && MODELS.find(m => m.key === (routed ?? v.modelNow)) ? (
            <Text key="dash-model" color={DASH_DIM}>{` · ${MODELS.find(m => m.key === (routed ?? v.modelNow))!.label}`}</Text>
          ) : null}
          {/* While the judge decides: the progress bar's thinking dots, as a plain image (its CSS still runs, and a
              redraw does not restart it the way an interactive frame does). */}
          {v.judging && Svg ? (
            <Box key="dash-thinking" flexShrink={0} marginLeft={1} alignItems="center">
              <Svg source={thinkingSvg('planning')} alt="deciding" width={THINK_W} height={PILL_H} />
            </Box>
          ) : null}
        </Box>
        {rest ? (
          <Box flexShrink={detail ? 0 : 1} minWidth={0}>
            <Text color={DASH_TEXT} bold wrap="truncate">{rest}</Text>
          </Box>
        ) : null}
        {/* What shows when room runs out, most needed first: the effort and the context never shrink; the cache shrinks
            next and goes; the reason (dim, after it) goes first of all. Hovering the ring or the cache swaps the reason
            for what they mean. */}
        {Svg && lastContext && lastContext.window ? (
          <Box key="dash-ring" flexShrink={0} marginLeft={2} flexDirection="row" gap={1} alignItems="center"
            hover={{ scope: 'dash-cache', backgroundColor: HOVER_BOX }}>
            <Svg source={ringSvg(lastContext.percent, DASH_TEXT)} alt={`${Math.round(lastContext.percent)}% of context`} width={16} height={16} />
            <Text color={DASH_TEXT}>{`${Math.round(lastContext.percent)}%`}</Text>
          </Box>
        ) : null}
        {/* The tail: the cache, then the judge's reason, on one wrapping row one line high. The reason has no width of
            its own (it only takes what is left, truncated), so it always fits the first row and goes first; the cache
            keeps its fixed width (the ticking seconds never shift the row) and, once it no longer fits, wraps to the
            hidden second row whole, taking the reason with it. */}
        {Svg && (cacheShown !== null || detail) ? (
          <Box key="dash-tail" flexGrow={1} flexShrink={1} minWidth={0} height={1} overflow="hidden" flexDirection="row" flexWrap="wrap" marginLeft={2}>
            <Box width={0} height={1} />
            {cacheShown !== null ? (
              <Box key="dash-cache-time" width={11} flexShrink={0} hover={{ scope: 'dash-cache', backgroundColor: HOVER_BOX }}>
                <Svg source={cacheClockSvg(cacheExpires - (await $.clock.now()), cacheShown === 0 ? ICE : (cacheColor(cacheShown) ?? DASH_DIM))}
                  alt={`cache ${cacheClock(cacheExpires - (await $.clock.now()))}`} width={84} height={17} />
              </Box>
            ) : null}
            {detail ? (
              // Over the reason, shown only while the ring or cache is hovered, what they mean: a hover can only
              // reveal, so the tip is a layer on the band's colour that covers the reason.
              <Box key="dash-detail" position="relative" width={0} flexGrow={1} flexShrink={1} minWidth={10} marginLeft={cacheShown !== null ? 2 : 0}>
                <Text dimColor wrap="truncate">{detail}</Text>
                <Box key="dash-cache-tip" position="absolute" top={0} left={0} right={0} bottom={0} backgroundColor={DASH_BG}
                  display="none" hover={{ scope: 'dash-cache', display: 'flex' }}>
                  <Text dimColor wrap="truncate">{hoverTips(v).cache.replace(/^Prompt cache/, 'Cache')}</Text>
                </Box>
              </Box>
            ) : null}
          </Box>
        ) : detail ? (
          <Box key="dash-detail" flexShrink={1000} minWidth={0} marginLeft={2}>
            <Text dimColor wrap="truncate">{detail}</Text>
          </Box>
        ) : null}
      </Box>
      {/* The buttons in the flow, their real width and no more, so the words get all the rest. An empty absolute child
          makes the box positioned, which paints it over the art (a plain flow box sits under it and loses clicks). */}
      <Box minWidth={1} />
      <Box key="dash-actions" flexShrink={0} flexDirection="row" gap={1} alignItems="center" marginLeft={1}>
        <Box position="absolute" top={0} left={0} />
        {Svg ? (
          // Auto as a switch, drawn, with a blank button laid over it to take the click (the cog's pattern).
          <Box key="dash-auto-switch" position="relative" flexDirection="row" alignItems="center" gap={1} paddingX={1}>
            <Svg source={autoSwitchSvg(v.auto, nowMs - autoFlipAt)} alt={v.auto ? 'Auto on' : 'Auto off'} width={26} height={15} />
            <Text color={v.auto ? DASH_TEXT : DASH_DIM}>Auto</Text>
            <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center">
              <Button key="dash-auto" plain label={' '.repeat(24)} onPress={() => toggleAutoEffort($)} />
            </Box>
          </Box>
        ) : null}
        {Svg ? buttons.slice(1, -1) : buttons}
        {Svg ? (
          // The cog sits in the flow and the button in an absolute layer after it: an absolute layer paints over plain
          // ones, and the desktop ignores position="relative" on a Box without absolute children. A Button is at most as
          // wide as its box, so the box keeps a cell of padding each side of the cog for the hover box.
          <Box key="dash-settings-icon" position="relative" alignItems="center" justifyContent="center" paddingX={1}>
            <Svg source={settingsSvg(DASH_TEXT)} alt="Settings" width={14} height={14} />
            <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center">
              {buttons[buttons.length - 1]}
            </Box>
          </Box>
        ) : null}
      </Box>
    </Box>
  )
}

/** The terminal's rows above the prompt (Effort steps, Auto, the model row when switched on) and, on any surface, the
 * judge's question when it suggests another model. The rows also sit under an alert band, so effort never goes away. */
async function effortRows($: EngineInterface, e: RenderInput<'AbovePrompt'>, opts: { auto?: boolean } = {}) {
  const { Box, Text, Button } = themedEls($.ui.resolve(e))
  const v = await snap($)
  const { auto, autoModel, current, judging, wanted, shownByApp } = v
  const inUse = v.modelNow ?? (await sessionModel($))
  const effortNow = effortOf(v, inUse)
  // The model row is paused: effort first. EFFORTLESS_MODEL_UI=1 brings it back.
  const showModel = (await envModelUi($)) === '1'

  const setEffort = (level: Effort) => () => pickEffort($, level)
  // Picking a model yourself turns off Auto for model alone; accepting a suggestion leaves it on.
  const setModel = (model: ModelKey) => async () => {
    await update($, isAutoModel, () => false)
    await $.store.set('isAutoModel', false)
    await changeModel(model)
  }
  // The person sends /model, so the app's own control moves too; with a draft in the box the mod runs it.
  const changeModel = async (model: ModelKey) => {
    if (await typeCommand($, `/model ${modelArg(model)}`)) return
    await switchModel($, model)
  }
  const acceptSuggestion = (model: ModelKey) => () => changeModel(model)
  const toggleAutoModel = async () => {
    const turnOn = !(await read($, isAutoModel))
    await update($, isAutoModel, () => turnOn)
    await $.store.set('isAutoModel', turnOn)
    if (!turnOn) await update($, suggestion, () => null)
  }
  const dismiss = async () => {
    declined = wanted
    await update($, suggestion, () => null)
  }

  const question = wanted ? (
    <Box flexDirection="column">
      <Box flexDirection="row" gap={1} alignItems="center">
        <Text>Switch to {MODELS.find(m => m.key === wanted)?.label}? The context reloads.</Text>
        <Button key="accept" variant="primary" label="Switch" onPress={acceptSuggestion(wanted)} />
        <Button key="decline" label="Keep" onPress={dismiss} />
      </Box>
    </Box>
  ) : null
  if (e.surface !== 'terminal') return { question, rows: null }

  const notAligned = current && inUse !== 'haiku' && shownByApp && shownByApp !== current.effort
  const note = judging
    ? 'Deciding…'
    : notAligned
      ? `/effort shows ${EFFORT_LABELS[shownByApp as Effort] ?? shownByApp}`
      : current
        ? `${current.by === 'manual' ? 'You' : current.by === 'jev' ? 'Jev' : 'Haiku'}: ${current.why}`
        : auto
          ? 'Picks the effort at the next prompt'
          : 'Pick an effort'
  const modelRow = (
    <Box flexDirection="row" alignItems="center" gap={1}>
      {/* Mythos only on a Mythos chat: it is open to verified organizations alone, so a button elsewhere could not switch. */}
      {MODELS.filter(m => m.key !== 'mythos' || inUse === 'mythos').map(m =>
        m.key === inUse ? (
          <Button key={`m-${m.key}`} variant="primary" label={m.label} onPress={setModel(m.key)} />
        ) : (
          <Button key={`m-${m.key}`} plain dimColor label={m.label} onPress={setModel(m.key)} />
        ),
      )}
      <Box flexGrow={1} />
      <Button
        key="auto-model"
        hotkey="m"
        variant={autoModel ? 'primary' : undefined}
        label={autoModel ? 'Auto on' : 'Auto off'}
        onPress={toggleAutoModel}
      />
    </Box>
  )
  const rows = (
    <Box flexDirection="column">
      {question}
      {showModel ? modelRow : null}
      <Box flexDirection="row" gap={1} alignItems="center">
        {/* The word never breaks: the note at the end gives way first. */}
        <Box flexShrink={0}>
          <Text dimColor>Effort</Text>
        </Box>
        {EFFORTS.map(level =>
          level === effortNow ? (
            <Button key={`e-${level}`} variant="primary" label={level} onPress={setEffort(level)} />
          ) : (
            <Button key={`e-${level}`} plain dimColor label={level} onPress={setEffort(level)} />
          ),
        )}
        <Box flexGrow={1} />
        {opts.auto === false ? null : (
          <Button
            key="auto"
            hotkey="a"
            variant={auto ? 'primary' : undefined}
            label={auto ? 'Auto on' : 'Auto off'}
            onPress={() => toggleAutoEffort($)}
          />
        )}
        <Box flexShrink={1} minWidth={0}>
          <Text dimColor wrap="truncate-end">
            {note}
          </Text>
        </Box>
      </Box>
    </Box>
  )
  return { question, rows }
}

// --- The agent panel (hooks/agents.tsx): the $ side, kept short ------------------------------------------------------

/** Changes one agent's record, if the panel knows it. */
async function agentSet($: EngineInterface, id: string, fn: (a: AgentRec) => AgentRec) {
  await update($, agentsState, list => (list.some(a => a.id === id) ? list.map(a => (a.id === id ? fn(a) : a)) : list))
}

/** The tool an agent was in has ended: it no longer waits on it. */
async function agentToolEnded($: EngineInterface, id: string) {
  if (!(await read($, agentsState)).some(a => a.id === id && a.toolSince !== undefined)) return
  await agentSet($, id, a => ({ ...a, toolSince: undefined, file: undefined, state: a.state === 'waiting' ? 'running' : a.state }))
}

/** An agent's loop ended: done when it answered, failed otherwise. */
async function agentEnded($: EngineInterface, id: string, reason: string) {
  const now = await $.clock.now()
  await agentSet($, id, a => ({ ...a, state: reason === 'answer' ? 'done' : 'failed', endedAt: now, toolSince: undefined, now: undefined }))
}

/** Adds a request's weighted tokens to its agent. */
async function agentCost($: EngineInterface, id: string, cost: number) {
  await agentSet($, id, a => ({ ...a, cost: (a.cost ?? 0) + cost }))
}

// Effort for helpers: the effort the judge picked for each subagent, by its id. A subagent's first request can come
// before its spawn resolves with the id (seen 2026-10-10), so a pick waits under the spawn's description and type
// until a request from an unknown subagent claims it through $.agent.list().
const helperPicks = new Map<string, Effort>()
let helperWaiting: { description: string; type: string; parentId?: string; effort: Effort }[] = []

/** What the judge reads for a subagent: its task, said to be one, so it judges the subagent's work. */
export function helperQuestion(prompt: string, type: string): string {
  return `[This is the task Claude gave a ${type} subagent, not a message from the person. Judge the effort that subagent needs to do it well.]

${prompt}`
}

/** The lowest effort a helper gets: medium, or the person's Min when higher, never above their Max. A helper's answer
 * goes back to the chat unchecked, and at low it miscounted where medium did not (bench/results/helpers-2026-10-10.md). */
export function helperFloor(floor: Effort, ceiling: Effort): Effort {
  const i = Math.min(Math.max(EFFORTS.indexOf(floor), EFFORTS.indexOf('medium')), EFFORTS.indexOf(ceiling))
  return EFFORTS[i]
}

/** The judge's effort for a subagent's task, within the person's slider, Min and Max and save mode; null without a verdict. */
async function helperEffort($: EngineInterface, prompt: string, type: string): Promise<Pick | null> {
  const { verdict } = await judge($, helperQuestion(prompt, type), null)
  if (!verdict || verdict.why === UNSURE) return null
  const saving = (await read($, saveUntil)) !== null
  const leaned = tipped(verdict.effort, verdict.sure, config.bias)
  // The helper's model is not known yet: judged within the loosest Max, then held to its own model's at its spawn and requests.
  const loose = loosestCeiling()
  const effort = capped(bounded(leaned, helperFloor(config.floor, loose), loose), saving)
  return { ...verdict, effort, why: effort !== leaned && EFFORTS.indexOf(leaned) < EFFORTS.indexOf(effort) ? `${verdict.why} (helpers start at medium)` : verdict.why }
}

/** The effort picked for this subagent, claiming a waiting pick the first time its id is seen. */
async function helperEffortOf($: EngineInterface, id: string): Promise<Effort | undefined> {
  const known = helperPicks.get(id)
  if (known || helperWaiting.length === 0) return known
  const info = (await $.agent.list().catch(() => [])).find(a => a.id === id)
  if (!info) return undefined
  const match = helperWaiting.find(w => w.description === info.description && w.type === info.type && w.parentId === info.parentId)
  if (!match) return undefined
  helperWaiting = helperWaiting.filter(w => w !== match)
  helperPicks.set(id, match.effort)
  return match.effort
}

// The effort each subagent was given of its own, as $.agent.list() reports it (null: it takes the session's); kept once known.
const ownEffort = new Map<string, string | null>()
/** The effort set for this subagent (the Agent call's or its definition's), null when it takes the session's, or
 *  undefined while it is not listed yet (steered as before, and asked again on its next request). */
async function ownEffortOf($: EngineInterface, id: string): Promise<string | null | undefined> {
  const known = ownEffort.get(id)
  if (known !== undefined) return known
  const info = (await $.agent.list().catch(() => [])).find(a => a.id === id)
  if (!info) return undefined
  const own = info.effort === undefined ? null : String(info.effort)
  ownEffort.set(id, own)
  return own
}
/** Whether this subagent runs at an effort set for it, not the session's. */
async function setsOwnEffort($: EngineInterface, id: string): Promise<boolean> {
  return typeof (await ownEffortOf($, id)) === 'string'
}

/** Counts one request of a helper the judge steered, for /effortless stats. */
async function helperTally($: EngineInterface, usage: Parameters<typeof weighted>[0]) {
  await update($, saved, old => {
    const t = asSpent(old)
    return { ...t, helpers: { ...t.helpers, requests: t.helpers.requests + 1, cost: t.helpers.cost + weighted(usage) } }
  })
}

/** A file read or changed by the main chat or an agent: added to the map, its imports read the first time. */
async function fileTouched($: EngineInterface, path: string, edited: boolean, by: string) {
  const rel = relPath(path, await $.session.root())
  if (!rel) return
  const now = await $.clock.now()
  const known = (await read($, agentFiles)).find(f => f.path === rel)
  let imports: string[] | undefined
  if (!known || edited) imports = importsOf(rel, await $.fs.read(path).then(t => t.slice(0, 512_000), () => ''))
  await update($, agentFiles, list => withTouch(list, rel, edited, by, now, imports))
}

/** From the 1 s timer: an agent long in one tool call turns to waiting. Writes only when one changes. */
async function agentWaits($: EngineInterface) {
  const list = await read($, agentsState)
  if (!list.length) return
  const now = await $.clock.now()
  // Worked out again from the list as it is at the write: a tool that ended meanwhile stays ended.
  if (withWaits(list, now)) await update($, agentsState, cur => withWaits(cur, now) ?? cur)
}

// A compaction written by Haiku 5.5: Anthropic names compaction among the jobs it is built for, at a fraction of the
// chat model's price. Claude Code compacts with the chat's own model and has no setting for another, and the
// summarizer's request does not pass through turn.step, so the mod answers session.compact itself: the transcript as
// text, Haiku's summary back as the conversation. Anything that fails falls through to Claude Code's own compaction.
const COMPACT_MODEL = 'claude-haiku-5-5'
/** The most tokens, as tokensAbout counts them, sent to Haiku: inside its 1M window, with room for the reply. */
const COMPACT_MAX_INPUT = 900_000
/** About how many tokens a text takes on Haiku 5.5: half a token for an ASCII character, one for any other. Measured
 * 2026-12-22, tokens a character: English 0.38, code 0.46, Japanese letters 0.96. Hex takes 0.66, so a chat full of it
 * is counted short. */
function tokensAbout(text: string): number {
  let wide = 0
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) wide++
  return wide + (text.length - wide) / 2
}
const COMPACT_SYSTEM = `You compact a conversation between a user and Claude Code, an AI coding agent, so the work can continue
in a fresh context that holds only your summary. Whoever reads it next knows nothing else about the conversation.

Write a detailed summary with these sections:
1. Primary request and intent: everything the user asked for, in detail, including changes of mind.
2. Key technical concepts: technologies, frameworks, constraints and decisions.
3. Files and code: every file read, created or edited, why it matters, and the important snippets or signatures.
4. Errors and fixes: what went wrong, how it was fixed, and any feedback the user gave about it.
5. Problem solving: what was solved and what is still being worked out.
6. All user messages: every message the user wrote that is not a tool result, briefly and in order.
7. Pending tasks: what the user asked for that is not done.
8. Current work: exactly what was being done right before this summary, with file names and code. The last few
messages come nearly uncut: carry the code and errors from them over in full, since the next step builds on them.
9. Next step: the next step, only if it follows directly from the user's latest request, quoting that request.

Be precise: keep names, paths, numbers, commands and error messages exact. Leave out pleasantries.
Reply with the summary only.`

/** The transcript as plain text for the summarizer: each message, its tool calls and their results, the long ones cut. */
// The last messages go to Haiku nearly whole: the work in progress (the code just written, the error just seen) lives
// in their tool calls and results, and a 400-character cut lost it mid-task.
export const COMPACT_TAIL = 6
const COMPACT_TAIL_CHARS = 20_000
export function compactTranscript(messages: readonly { role: string; text: string; toolUses?: readonly { tool: string; input: unknown; text?: string }[]; toolResults?: readonly { text?: string }[] }[], toolChars = 2000, tailChars = COMPACT_TAIL_CHARS): string {
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)} …[${s.length - n} more characters]` : s)
  const tailFrom = messages.length - COMPACT_TAIL
  return messages
    .map((m, i) => {
      const inTail = i >= tailFrom
      const inputChars = inTail ? tailChars : 400
      const resultChars = inTail ? tailChars : toolChars
      const lines = [`${m.role === 'user' ? 'USER' : 'CLAUDE'}: ${m.text}`.trimEnd()]
      for (const t of m.toolUses ?? []) {
        lines.push(`  [${t.tool} ${cut(JSON.stringify(t.input ?? {}), inputChars)}]`)
        if (t.text) lines.push(`  → ${cut(t.text, resultChars)}`)
      }
      if (!m.toolUses?.length) for (const r of m.toolResults ?? []) if (r.text) lines.push(`  → ${cut(r.text, resultChars)}`)
      return lines.join('\n')
    })
    .join('\n\n')
}

/** The transcript for Haiku, its long parts cut shorter if it would not fit; undefined when it still does not. */
function transcriptForHaiku(messages: Parameters<typeof compactTranscript>[0]): string | undefined {
  const whole = compactTranscript(messages)
  if (tokensAbout(whole) <= COMPACT_MAX_INPUT) return whole
  const shorter = compactTranscript(messages, 300, 4000)
  return tokensAbout(shorter) <= COMPACT_MAX_INPUT ? shorter : undefined
}

/** The caps sent for a summary and for a handoff. Real chats took up to 10,938 tokens for a summary of 14,000
 * characters, and past summaries ran to 31,000 characters; the three handoffs measured took up to 6,660 (2026-12-22, on
 * 2.1.354, thinking included). */
const SUMMARY_MAX_TOKENS = 32_000
const HANDOFF_MAX_TOKENS = 16_000
/** Whether a reply may have been cut off at its cap: it comes back as answered, with nothing that says so. Its end holds
 * the next steps, and what comes next has only this text, so it is not used. Claude Code adds room for thinking to the
 * cap (2,048 tokens, measured at caps of 300 and 1,000), so a reply just past the cap may be whole: it is turned down as
 * well. A reply cut short for another reason (the context window) is not seen here. */
const mayBeCut = (usage: { output_tokens: number }, cap: number) => usage.output_tokens >= cap

/** Haiku's summary of the transcript, or why there is none. */
async function haikuCompaction($: EngineInterface, messages: Parameters<typeof compactTranscript>[0], instructions?: string): Promise<{ text: string } | { fail: string }> {
  const transcript = transcriptForHaiku(messages)
  if (transcript === undefined) return { fail: 'the chat is too long for Haiku' }
  const r = await $.model.complete({
    model: COMPACT_MODEL,
    system: COMPACT_SYSTEM,
    prompt: `${transcript}\n\n---\nWrite the summary now.${instructions?.trim() ? `\nThe user asked the summary to keep or stress: ${instructions.trim()}` : ''}`,
    maxTokens: SUMMARY_MAX_TOKENS,
    effort: 'medium',
    timeoutMs: 240_000,
  })
  if (!r.isAnswered) return { fail: 'reason' in r ? String(r.reason) : 'no answer' }
  if (mayBeCut(r.usage, SUMMARY_MAX_TOKENS)) return { fail: 'its summary reached the token cap and may be cut off' }
  return r.text.trim().length > 200 ? { text: r.text.trim() } : { fail: 'the summary came back empty' }
}

/** The quick handoff written by Haiku from the transcript, for a chat whose cache went cold, or why there is none. */
async function haikuHandoff($: EngineInterface, messages: Parameters<typeof compactTranscript>[0]): Promise<{ text: string } | { fail: string }> {
  const transcript = transcriptForHaiku(messages)
  if (transcript === undefined) return { fail: 'the chat is too long for Haiku' }
  const r = await $.model.complete({
    model: COMPACT_MODEL,
    system: 'You read a conversation between a user and Claude Code, an AI coding agent, and write the handoff the user asks for.',
    prompt: `${transcript}\n\n---\n${HANDOFF_PROMPT}`,
    maxTokens: HANDOFF_MAX_TOKENS,
    effort: 'medium',
    // Someone waits on it: a reply at the cap takes some 90 seconds at the speed measured (about 200 tokens a second).
    timeoutMs: 120_000,
  })
  if (!r.isAnswered) return { fail: 'reason' in r ? String(r.reason) : 'no answer' }
  if (mayBeCut(r.usage, HANDOFF_MAX_TOKENS)) return { fail: 'its handoff reached the token cap and may be cut off' }
  return r.text.trim().length > 100 ? { text: r.text.trim() } : { fail: 'the handoff came back empty' }
}

export const register: Register = (on, options) => {
  loadedAt = Date.now()
  firstDrawLogged = false
  settingsAskPending = true
  settingsAskedAt = Number.NEGATIVE_INFINITY
  chatBegun = false
  savedHereAt = 0
  // Reads under way from an earlier load hold nothing here; the card and the setup queue start over with this load.
  settingsAskingSince = undefined
  settingsAskTurnedAway = false
  savedAtSeen = null
  savedCard = 0
  savedAskingSince = undefined
  savedAskTurnedAway = false
  setupQueueRead = false
  // A load starts its logs over: the chat is not known until a session start or the id is asked for.
  loadedSession = '-'
  sessionAsk = undefined
  renderLog.length = 0
  renderLogDropped = 0
  renderLogSaved = 0
  renderLogWriting = false
  renderLogNoDir = false
  timing = newTimingBuffer()
  timingWriting = false
  // Tells this load's timing files from another load's of the same chat (a reload keeps the chat, not the module).
  loadId = globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 8)
  drawAskedAt.clear()
  drawsBySurface.clear()
  config = readConfig(options)
  applyTheme()
  pluginOptions = options
  on('session.compact', async ($, e, next) => {
    if (compactAskedIn !== '' && e.agentId === undefined && e.trigger === 'manual') {
      const now = await $.session.id().catch(() => '')
      if (now !== '' && now !== compactAskedIn) {
        compactAskedIn = ''
        compactTurnedDown = true
        return { skip: 'Compact was pressed in another chat' }
      }
    }
    // The chat is compacted (typed, automatic, or the mod's own): the app's reading of the cache is not taken again till
    // the next response.
    if (e.agentId === undefined && e.trigger !== 'precompute') {
      cacheFromResponse = false
      cacheGen++
    }
    // A subagent's own compaction, the session's model by choice: Claude Code's own.
    const isMain = e.agentId === undefined && e.trigger !== 'precompute'
    const passOn = async () => {
      const result = await next(e)
      if (isMain && result.skip === undefined) compactsHeard++
      return result
    }
    if (e.agentId !== undefined || config.compactWith !== 'haiku') return passOn()
    // Ahead-of-time summaries would be written by the chat's model and then not used: none.
    if (e.trigger === 'precompute') return { skip: 'effortless compacts with Haiku when it is time' }
    // The transcript comes with the event; read it if not (a test's engine hands none).
    const messages = Array.isArray(e.messages) && e.messages.length ? e.messages : await $.session.messages().catch(() => [])
    const got = await haikuCompaction($, messages, e.instructions).catch((error: unknown) => ({ fail: String(error).slice(0, 80) }))
    if ('fail' in got) {
      $.ui.toast(`effortless: Haiku could not compact (${got.fail}). The chat's own model does it.`)
      return passOn()
    }
    lastHaikuCompact = Date.now()
    compactsHeard++
    return {
      messages: [
        {
          role: 'user' as const,
          text: `This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation, written by Haiku 5.5 for effortless.\n\n${got.text}\n\nContinue the conversation from where it left off without asking the user any further questions.`,
          toolUses: [],
        },
      ],
    }
  })
  on('session.start', async ($, e, next) => {
    sessionStarted = Date.now()
    chatSurface = e.surface
    // A band left from before a reload has nothing behind it: the quiet and the ask start over.
    autoAsk = undefined
    autoIdle = undefined
    autoLastCheck = undefined
    // Not awaited: the start and the band are not held up for it (the timer drops a band left over in any case).
    void update($, autoHandoffAsk, () => null).catch(() => undefined)
    // Another chat may compact at another size: its window is read afresh.
    compactWindow = undefined
    // A new session has no turn running yet: one whose end was never heard is not waited on. Its subagents are read
    // afresh within the second.
    openTurns.clear()
    endSentWait()
    agentsLive = 0
    // A reload loses the handoff under way (its state lives in this module): what the band kept of it goes too, or it
    // would say a handoff runs that nothing drives.
    if (handoffPhase === 'idle') {
      await update($, handoffStage, () => null)
      await update($, handoffCard, card => (card?.kind === 'writing' ? null : card))
    }
    // A start may come for each command before a chat's first message: the request it left is read at the next draw.
    settingsAskPending = true
    // Everything the first draw needs, asked for at once: one after the other they held the start (and with it the
    // band) for a second or more. What the draw does not need runs after, unawaited.
    const [sid, held, kff, storedAuto, storedAutoModel, storedPick, setupDone] = await Promise.all([
      $.session.id().catch(() => '?'),
      keptSettings($),
      $.store.get('keyFromFile').catch(() => null),
      $.store.get('isAuto').catch(() => null),
      $.store.get('isAutoModel').catch(() => null),
      $.store.get('pick').catch(() => null) as Promise<Pick | null>,
      $.store.get('setupDone').catch(() => null),
    ])
    // Which chat this load serves, and when it started: each chat has its own render log.
    loadedSession = String(sid).slice(0, 8)
    // Settings the app had no /config row for (see saveSetting), over the ones it passed in.
    config = readConfig({ ...pluginOptions, ...held })
    applyTheme()
    keyFromFile = kff === true
    await Promise.all([
      typeof storedAuto === 'boolean' ? update($, isAuto, () => storedAuto) : null,
      typeof storedAutoModel === 'boolean' ? update($, isAutoModel, () => storedAutoModel) : null,
      // Auto off means the effort you chose should still be the one in force.
      storedAuto === false && storedPick && EFFORTS.includes(storedPick.effort) ? update($, pick, () => storedPick).then(() => { pickCarried = true }) : null,
      // The first time the mod runs, the setup guide opens above the prompt.
      setupDone !== true ? update($, setupStep, () => 'pick').then(() => update($, setupPending, () => true)) : null,
    ])
    // The command file lists /effortless before the session starts; registering it here makes plain /effortless the
    // mod's own command afterwards, instead of the file run as a skill.
    void $.command.register({ name: 'effortless', description: 'effortless: settings, debug, handoff, setup, bench, auto, stats.' }).catch(() => undefined)
    void $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`).then(t => { ownVersion = String(JSON.parse(String(t)).version ?? '') }).catch(() => undefined)
    void afterLoad($).catch(() => undefined)
    void drainSetupSave($).catch(() => undefined)
    // Where the chat started, for Update and Uninstall after a /cd: kept once, as the host keeps it for the session.
    void (async () => {
      if (await read($, startRoot)) return
      const root = await $.session.root()
      await update($, startRoot, held => held ?? root)
    })().catch(() => undefined)
    startTimers($, 'start')
    // Clear the status entry older versions set.
    $.ui.status(undefined)
    void $.session.model().then(m => modelIs($, m)).catch(() => undefined)
    renderLog.push(`${new Date().toISOString()} ${loadedSession} session.start (${e.surface ?? '?'}), ready in ${Date.now() - sessionStarted} ms`)
    void writeRenderLog($).catch(() => undefined)
    return next(e)
  })

  // The chat a handoff was asked in is left (/clear, /resume): the module and the handoff's state go on in the next
  // chat, where nothing must be written or cleared for it. The handoff's own /clear is past this ('clearing').
  on('session.end', async ($, e, next) => {
    if (e.reason !== 'unload') {
      if (e.reason === 'clear' && e.sessionId === handoffChat) handoffClearHeard = true
      else {
        handoffChatLeft = true
        if (e.reason === 'clear' && !handoffClearHeard) handoffOtherCleared = true
      }
    }
    if (e.reason !== 'unload' && e.sessionId === handoffChat && handoffPhase !== 'idle' && handoffPhase !== 'clearing')
      await callOffHandoff($, `called off: its chat was left, so nothing was ${handoffPhase === 'ready' ? '' : 'written or '}cleared`).catch(() => undefined)
    return next(e)
  })

  // A chat opened again later (resume, fork): the mod starts afresh and has seen no response, so the countdown would
  // stay blank on a cache long cold. The app says how long ago the last response was, and whether the cache has
  // likely lapsed: the countdown starts from there.
  on('classic.SessionStart', async ($, e, next) => {
    const result = await next(e)
    const r = e as { source?: string; seconds_since_last_response?: number; prompt_cache_likely_expired?: boolean }
    classicStart = { at: Date.now(), said: `${r.source ?? '?'}, ${r.seconds_since_last_response ?? '?'}s since reply, expired ${r.prompt_cache_likely_expired ?? '?'}` }
    if ((r.source === 'resume' || r.source === 'fork') && typeof r.seconds_since_last_response === 'number' && cacheExpires === 0) {
      const now = await $.clock.now()
      lastResponseAt = now - r.seconds_since_last_response * 1000
      const left = lastResponseAt + CACHE_TTL[cacheTtl]
      cacheExpires = r.prompt_cache_likely_expired || left <= now ? now - 1 : left
      cacheGen++
      await rememberCache($)
      await checkSwamp($).catch(() => undefined)
      await showCache($).catch(() => undefined)
      // The app opens the chat and draws its band while this runs; a redraw asked now can land before the band is
      // there, and the next came only with the 15 s cache tick. Ask again over the next seconds.
      $.ui.invalidate('ui.render')
      redrawSoon()
    }
    return result
  })

  // A main turn began: counted open till its turn.complete. While the handoff awaits its own turn's answer, the first
  // one begun is taken for it (the person checks its start before anything is cleared); a second calls it off, and so
  // does one begun while the written handoff waits for the press.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      openTurns.add(e.turnId)
      // Busy from its start (not only from its first request): the bands and Compact wait for it.
      await setTurnBusy($, true)
      // The submission waited for has its turn now (or went into this one).
      endSentWait()
      turnsBegun++
      chatMoves++
      if (handoffPhase === 'turn') {
        if (handoffTurnId === undefined) handoffTurnId = e.turnId
        else if (e.turnId !== handoffTurnId) void callOffHandoff($, 'called off: another turn began, so its answer cannot be told apart. Nothing was cleared').catch(() => undefined)
      }
      // Written and waiting for the press: the chat went on past it, so it no longer covers all of the work.
      else if (handoffPhase === 'ready') void callOffHandoff($, 'called off: the chat went on after it was written. Nothing was cleared').catch(() => undefined)
    }
    try {
      return await next(e)
    } catch (error) {
      // A start that did not go through has no end to come: it must not hold the handoff for good.
      if (e.agentId === undefined) openTurns.delete(e.turnId)
      throw error
    }
  })

  // The handoff's own turn ended: its answer is kept and shown on the ready band, which waits for the person's press.
  on('turn.complete', async ($, e, next) => {
    // Taken at once, before anything here waits: only the handoff's own turn's answer is the handoff.
    if (!e.agentId) {
      openTurns.delete(e.turnId)
      turnsEnded++
      // A turn whose start went unheard (a reload mid-turn) moves the chat on as well when it ends.
      chatMoves++
    }
    const handoffTurn = !e.agentId && handoffPhase === 'turn' && handoffTurnId !== undefined && e.turnId === handoffTurnId
    // The handoff this turn answered: what is done below, after the waits, is done to it only.
    const turnGen = handoffGen
    const handoffAnswer = handoffTurn && e.reason === 'answer' && e.answer.trim() ? e.answer : undefined
    // Written: the ready band shows its start and waits for the person.
    if (handoffAnswer !== undefined) {
      handoffText = handoffAnswer
      handoffPhase = 'ready'
    }
    let result: Awaited<ReturnType<typeof next>>
    try {
      result = await next(e)
    } finally {
      // The turn is over even when a hook after this one failed: a handoff must not wait on it for good.
      if (!e.agentId) {
        // A message sent during this turn may begin one of its own next: it is given SENT_TURN_WAIT_MS from here, once
        // the hooks beneath have passed the end on.
        if (openTurnsLive() === 0) startSentClock()
        await setTurnBusy($, false)
      }
    }
    if (e.agentId) await agentEnded($, e.agentId, e.reason)
    // A lower verdict for a message typed during the turn takes over now, if Auto is still on.
    if (!e.agentId && heldPick) {
      const held = heldPick
      heldPick = null
      if (await read($, isAuto)) await choose($, held)
    }
    // The newest reply's text: its last block carries the warning card (see AssistantMessage).
    if (!e.agentId && e.reason === 'answer') await update($, lastAnswer, () => e.answer.trim())
    if (!e.agentId && turnCost > 0) await update($, lastTurn, () => ({ cost: turnCost, ms: e.durationMs ?? 0 }))
    // A landed handoff card stays under the first reply after it, and goes with the next.
    if (!e.agentId) {
      await update($, handoffCard, card => (!card || cardRunning(card.kind) ? card : card.seen ? null : { ...card, seen: true }))
    }
    if (handoffAnswer !== undefined && turnGen === handoffGen && handoffPhase === 'ready') {
      await update($, handoffCard, () => null)
      $.ui.invalidate('ui.render')
    }
    // Its own turn ended with no answer: nothing to send, nothing cleared.
    if (handoffTurn && handoffAnswer === undefined && turnGen === handoffGen && handoffPhase === 'turn') {
      resetHandoff()
      await update($, handoffStage, () => null)
      await update($, handoffCard, () => null)
      $.ui.toast('effortless: the handoff was not written, nothing was cleared')
    }
    return result
  })

  // /effortless is a command file in the plugin (commands/effortless.md), so the app lists it before the session has
  // started; this hook answers it, and the file's text never reaches the model. Both spellings the app may use.
  on('command.run', async ($, e, next) => {
    if (e.command !== 'effortless' && e.command !== 'effortless:effortless') return next(e)
    const wanted = await read($, suggestion)
    const arg = e.args.trim().toLowerCase()
    // /effortless card offer|updating|done|failed: draws that update card with made-up text, to look at it before a publish.
    if (arg.startsWith('card')) {
      const stage = arg.slice(4).trim() || 'done'
      const stages = ['offer', 'updating', 'done', 'failed']
      if (stage === 'off') {
        await update($, updateCard, () => null)
        return { text: 'The preview card is gone.' }
      }
      if (!stages.includes(stage)) return { text: 'Use /effortless card offer, updating, done, failed or off.' }
      const version = (await installedVersion($)) ?? '1.0.0'
      await update($, updateCard, () => ({
        stage: stage as UpdateCard['stage'], version, note: 'A short release note, as users see it.', at: Date.now(),
        ...(stage === 'failed' ? { detail: 'A made-up failure, for the look of the card.' } : {}),
      }))
      $.ui.invalidate('ui.render')
      return { text: `The update card shows its "${stage}" look (a preview). /effortless card off clears it.` }
    }
    if (arg === 'update') {
      // Asking is a decision to look, past a Later pressed earlier (as Check for updates in Settings).
      await $.store.set('updateHidden', null).catch(() => undefined)
      // An Updated or failed card left from earlier would make the look skip itself; so would an updating card no
      // update runs behind (left by a reload mid-update).
      if (updateRunning) {
        const running = await read($, updateCard)
        return { text: `Already updating${running ? ` to ${running.version}` : ''}.` }
      }
      await update($, updateCard, c => (c && (c.stage === 'done' || c.stage === 'failed' || c.stage === 'updating') ? null : c))
      const found = await checkUpdate($).catch((error: unknown): UpdateFound => {
        lastUpdateCheck = `check failed: ${String(error).slice(0, 120)}`
        return 'unknown'
      })
      await showHeldBack($, found)
      const card = await read($, updateCard)
      if (!card || card.stage === 'done')
        return { text: found === 'newest' ? `effortless ${lastLook.installed ?? (await installedVersion($)) ?? ''} is the newest (${lastUpdateCheck}).` : `Could not tell whether a newer effortless is out (${lastUpdateCheck}).` }
      void runUpdate($, card)
      return { text: `Updating to ${card.version}…` }
    }
    if (arg === 'agents' || arg === 'agents demo') {
      if (arg === 'agents demo') {
        const now = await $.clock.now()
        await update($, agentsState, () => demoAgents(now))
        await update($, agentFiles, () => demoFiles(now))
        await update($, agentSteps, () => demoSteps())
      }
      await $.ui.open({ id: 'effortless-agents', title: 'Agents' })
      return { text: arg === 'agents demo' ? 'The agent panel shows sample agents (a preview).' : 'The agent panel is open.' }
    }
    if (arg === 'auto') {
      await toggleAutoEffort($)
      return { text: (await read($, isAuto)) ? 'Auto on: effort is picked for every prompt.' : 'Auto off: the effort is yours.' }
    }
    // A test aid: marks the cache cold now, so the Compact button can be tried without waiting out the hour.
    if (arg === 'hot') {
      // Shows the running-hot band now, to try it: the next check puts back the real figures.
      await update($, hotHidden, () => null)
      await $.store.set('hotClosed', null).catch(() => undefined)
      await update($, hot, () => ({ kind: 'five_hour', percent: 82, resetsAt: new Date(Date.now() + 2 * 3600_000).toISOString() }))
      $.ui.invalidate('ui.render')
      return { text: 'The running-hot band is showing now (a test). It goes away at the next check unless a limit really is close.' }
    }
    if (arg === 'down') {
      await update($, judgeDownHidden, () => null)
      await update($, judgeDown, () => 'Jev is out of credits (402)')
      $.ui.invalidate('ui.render')
      return { text: 'The judge-down band is showing now (a test). It goes away once the judge answers again.' }
    }
    if (arg === 'swamp') {
      // Shows the swamp band now, to try it: the next check puts back the real figure.
      await update($, swampHiddenAt, () => null)
      await update($, swamped, () => SWAMP_TOKENS)
      $.ui.invalidate('ui.render')
      return { text: 'The swamp band is showing now (a test). It goes away at the next check unless the chat really is swamped.' }
    }
    if (arg === 'save') return { text: await toggleSave($) }
    if (arg === 'handoff off') {
      if (handoffPhase === 'clearing') return { text: CLEARING_SAID }
      // An auto handoff asked or being written is held off in this chat, as Not now does.
      if (autoAsk || handoffAuto !== undefined) {
        await callOffAutoHandoff($)
        return { text: 'The auto handoff is called off.' }
      }
      if (await callOffHandoff($)) return { text: 'The handoff is called off.' }
      // Typed while the band counted down, the band went as the box filled: this chat is held off all the same.
      if (config.autoHandoff !== 'off') {
        const chat = await $.session.id().catch(() => '')
        const percent = await autoShare($)
        if (chat && percent !== undefined) {
          const quietBelow = Math.max(autoHold.get(chat)?.quietBelow ?? 0, percent + AUTO_REGROW)
          autoHold.set(chat, { quietBelow, misses: 0 })
          return { text: `No handoff is waiting. No auto handoff in this chat until its context reaches ${Math.min(100, quietBelow)}%.` }
        }
      }
      return { text: 'No handoff is waiting to be called off.' }
    }
    if (arg === 'handoff go') return { text: goReadyHandoff($) }
    if (arg === 'handoff' || arg === 'handoff full') {
      const full = arg === 'handoff full'
      const { after } = await lastHandoffChoice($)
      if (!(await startHandoff($, full, after)))
        return {
          text: handoffPhase === 'ready'
            ? 'A written handoff waits on the band. Run /effortless handoff go to clear the chat and send it, or /effortless handoff off to call it off.'
            : handoffPhase === 'clearing'
              ? CLEARING_SAID
              : handoffPhase === 'idle'
                ? 'The handoff did not start: the note above says why.'
                : 'A handoff is already under way. Run /effortless handoff off to call it off.',
        }
      const what = handoffWhat({ kind: full ? 'full' : 'quick', after }, config.handoffSkill)
      return { text: `Writing the ${full ? 'full' : 'quick'} handoff. ${what.by}. ${what.then}` }
    }
    if (arg.startsWith('probe')) {
      probeLevel = Number(arg.slice(5).trim()) || 0
      await update($, settingsOpen, () => true)
      $.ui.invalidate('ui.render')
      return { text: `Probe ${probeLevel} drawn above the prompt (0 is the real panel). Tell me if you see it.` }
    }
    if (arg === 'debug') {
      const ago = (t: number) => (t ? `${Math.round((Date.now() - t) / 1000)}s ago` : 'never')
      const lastFork = (await $.store.get('lastFork').catch(() => null)) as { at: number; outcome: string } | null
      return {
        text: [
          `session.start ${ago(sessionStarted)}`,
          `app SessionStart: ${classicStart ? `${ago(classicStart.at)} (${classicStart.said})` : 'never'}`,
          `cache: ${cacheExpires === 0 ? 'not started' : `${await cacheMinutes($)} min left`}, shown ${await read($, cacheLeft)}, ttl ${cacheTtl}, last reply ${lastResponseAt ? ago(lastResponseAt) : 'none seen'}, replies seen ${repliesSeen}, forced ${coldForced}`,
          `band asked for ${renderCalls} times, last ${ago(lastRenderAt)}`,
          `band error: ${lastRenderError || 'none'}`,
          `last draw: ${lastRenderBranch || 'none'}`,
          `app sent: ${lastRenderProps || 'nothing'}`,
          `settings open: ${await read($, settingsOpen)}`,
          `setup step: ${await read($, setupStep)}`,
          `handoff: ${await read($, handoffStage)}`,
          `last fork: ${lastFork ? `${lastFork.outcome}, ${ago(lastFork.at)}` : 'none'}`,
          `hidden: ${config.hide.join(',') || 'nothing'}`,
          `model: ${config.modelAuto === 'on' ? `cheaper when it can, now ${routed ?? 'the chat\'s'}` : 'always the chat\'s'}`,
          lastRequest
            ? `last request: app asked ${lastRequest.appModel} at ${lastRequest.appEffort ?? 'none'}, sent ${lastRequest.model} at ${lastRequest.effort ?? 'none'}${lastRequest.model === lastRequest.appModel && lastRequest.effort === lastRequest.appEffort ? ' (unchanged)' : ' (changed by effortless)'}, ${ago(lastRequest.at)}`
            : 'last request: none yet',
          `compact with: ${config.compactWith}${lastHaikuCompact ? `, last by Haiku ${ago(lastHaikuCompact)}` : ''}`,
          // Why an auto handoff would not be written now, and the share this chat is held below.
          `auto handoff: ${config.autoHandoff}, held by ${(await autoHeld($)) || 'nothing'}, chat held below ${autoHold.get(await $.session.id().catch(() => ''))?.quietBelow ?? 0}%`,
        ].join(' | ') +
          // On its own line, easy to find: the model and effort the last request actually ran on.
          `
model used: ${lastRequest ? `${lastRequest.model} at ${lastRequest.effort ?? 'none'}` : 'none yet'}`,
      }
    }
    if (arg === 'settings' || arg === '') {
      await openPluginSettings($)
      return { text: 'The effortless settings are open above the prompt.' }
    }
    if (arg === 'setup') {
      await update($, setupStep, () => 'pick')
      $.ui.invalidate('ui.render')
      return { text: 'The effortless setup is open above the prompt.' }
    }
    if (arg === 'bench') {
      const cases = (JSON.parse(await $.fs.read(`${$.plugin.root}/bench/judge-cases.json`)) as { cases: BenchCase[] }).cases
      const answers = await runBench($, cases)
      const report = benchReport(cases, answers)
      const stamp = new Date(await $.clock.now()).toISOString().slice(0, 16).replace(/[:T]/g, '-')
      const out = `effortless-bench-${stamp}`
      await $.fs.write(`${out}.json`, JSON.stringify({ cases: cases.length, answers }, null, 2))
      await $.fs.write(`${out}.md`, report)
      return { text: `${report}

Saved to ${out}.md and .json` }
    }
    if (arg === 'cold') {
      coldForced = true
      cacheExpires = await $.clock.now()
      cacheFromResponse = false
      cacheGen++
      await update($, cacheLeft, () => 0)
      $.ui.invalidate('ui.render')
      return { text: 'The cache shows as cold now (a test). Compact is in the footer. The next response restarts the countdown.' }
    }
    if (arg === 'stats' || arg === 'saved') return { text: `Auto, this session:\n${savedText(await read($, saved))}` }
    if (!wanted) return { text: 'No model suggestion right now.' }
    if (arg === 'switch') {
      $.clock.after(0, () => void switchModel($, wanted))
      return { text: `Switching to ${wanted}. The context reloads.` }
    }
    declined = wanted
    await update($, suggestion, () => null)
    return { text: `Keeping the current model.` }
  })

  on('prompt.submit', async ($, e, nextRaw) => {
    // effortless's own command, typed: it answers in place and starts no turn, so it is no message that a turn would
    // follow. Counted as one, the handoff (and the bands) waited for a turn that never came.
    if (ownCommand(e.command?.name, userText(e.text))) return nextRaw(e)
    // A message from elsewhere (the person, a notification): a handoff written meanwhile is called off.
    chatMoves++
    chatBegun = true
    // Waited for till its turn begins (see sentAt), from now: the judge below may take seconds before it is passed on.
    endSentWait()
    sentAt = Date.now()
    const sent = sentAt
    $.ui.invalidate('ui.render')
    // Every way on below goes through here: what came of the submission settles the wait.
    const next = async (x: typeof e) => {
      let entered: Awaited<ReturnType<typeof nextRaw>> | undefined
      try {
        entered = await nextRaw(x)
        return entered
      } finally {
        if (sentAt === sent) {
          const dropped = entered !== null && typeof entered === 'object' && 'drop' in entered && entered.drop !== undefined
          if (dropped) endSentWait()
          // Entered with no turn running (or failed): it begins one at once, or none at all.
          else if (openTurnsLive() === 0) startSentClock()
          $.ui.invalidate('ui.render')
        }
      }
    }
    turnCost = 0
    // A landed handoff's card goes once the next message is sent.
    const card = await read($, handoffCard)
    if (card && (card.kind === 'done' || card.kind === 'copied')) await update($, handoffCard, () => null)
    // The desktop app puts <system-reminder> blocks in front of what the person typed: every check below reads their words
    // only. next(e) still sends the whole message, reminders and all.
    const text = userText(e.text)
    const byPerson = e.origin.kind === 'composer' || e.origin.kind === 'bridge' || e.origin.kind === 'sdk'
    // The handoff check runs for every message the person types, whatever the effort judge is doing (or whether Auto is on).
    if (byPerson && (text || e.attachments?.length) && !text.startsWith('/') && !isFollowUp(text)) void checkHandoff($, text).catch(() => undefined)
    const wantsEffort = await read($, isAuto)
    const wantsModel = await read($, isAutoModel)
    // A typed slash command is judged only when it is a skill or a custom command (what the person added); the app's own
    // (/compact, /clear, /model) and effortless's never are. The judge is told what the command is, since its name alone says little.
    const slash = text.trim().startsWith('/')
    const skill = slash && byPerson ? await typedSkill($, text) : undefined
    if (!byPerson || (slash && !skill) || (!wantsEffort && !wantsModel)) return next(e)
    // Only the app's reminders, nothing the person wrote: the effort in force stays rather than the judge guessing.
    if (!text && !e.attachments?.length) return next(e)
    // On a model where an effort change rewrites the cache, Auto waits instead of judging.
    const modelId = await $.session.model()
    await modelIs($, modelId)
    if (!cacheSafe(modelId) && keyOf(modelId) !== 'haiku') return next(e)
    // "go" or "続けて" between two steps of work keeps the effort Auto already chose; no judge is asked.
    const before = await read($, pick)
    // A message with an image is never a bare follow-up: "fix this" plus a screenshot is new work.
    // Typed while a turn ran (e.turnId), it often steers that task: the judge is told, so it can keep the effort.
    const midTurn = e.turnId !== undefined && before !== null
    // The model the running turn's requests go to (a routed one while Auto routes): efforts compare as they go out there.
    const runsOn = (wantsEffort && routed && MODELS.find(m => m.key === routed)?.id) || modelId
    const said = skill ? `[This is a slash command that runs a skill: ${(skill.description || skill.name).slice(0, 300)}. Judge the work the skill will do.]

${text}` : text
    const shown = midTurn ? withMidTurn(withAttachments(said, e.attachments), goesOut(before, runsOn)) : withAttachments(said, e.attachments)
    if (wantsEffort && before && before.by !== 'manual' && !e.attachments?.length && !slash && isFollowUp(text) && keepsEffort(text, await recentContext($).catch(() => ''))) {
      await countPrompt($, before.effort, undefined, 0, 0)
      void proof($, `follow-up "${text.trim()}": keeping ${before.effort}`)
      return next(e)
    }
    // "max effort", "effort: low": the person said the level, so it runs, past Min, Max and save mode, and no judge is asked.
    const named = wantsEffort && !slash ? namedEffort(text) : undefined
    if (named) {
      const inUse = await sessionModel($)
      const applied: Pick = { model: inUse, effort: named, why: 'you asked for it', by: 'named' }
      const running = await read($, pick)
      if (midTurn && running && EFFORTS.indexOf(named) < EFFORTS.indexOf(goesOut(running, runsOn))) heldPick = applied
      else {
        heldPick = null
        await choose($, applied)
      }
      if (!midTurn && routed) routed = null
      await countPrompt($, inUse !== 'haiku' ? named : undefined, 'named', 0, 0)
      void proof($, `named level ${named} in "${text.slice(0, 50)}": no judge`)
      $.ui.invalidate('ui.render')
      return next(e)
    }

    judgeStartedAt = await $.clock.now().catch(() => Date.now())
    judgeEndedAt = null
    renderLog.push(`${new Date().toISOString()} ${loadedSession} glow: start`)
    drawGlowSteps($, 0, JUDGE_RISE_MS)
    // The band is drawn again as the judge starts, so the rise is placed by the clock from the first frame.
    $.ui.invalidate('ui.render')
    await update($, isJudging, () => true)
    try {
      const inUse = await sessionModel($)
      const startedAt = Date.now()
      const now = await read($, pick)
      const { verdict, tokens: judgeTokens } = await judge($, shown, {
        model: inUse,
        // What runs now on the model the requests go to, as the mid-turn note says it.
        effort: now ? goesOut(now, runsOn) : 'medium',
        why: '',
        by: 'manual',
      })
      await endJudgeGlow($, 'verdict')
      const ms = Date.now() - startedAt
      await countPrompt($, wantsEffort && inUse !== 'haiku' ? verdict?.effort : undefined, verdict?.by, ms, judgeTokens)
      void proof(
        $,
        verdict
          ? `judged by ${verdict.by} in ${ms} ms: ${verdict.model}/${verdict.effort} (${verdict.why}) for "${text.slice(0, 50)}"`
          : `no verdict after ${ms} ms for "${text.slice(0, 50)}"`,
      )
      $.ui.invalidate('ui.render')
      // No verdict: the effort in force stays. One named for the prompt before ran past Min and Max for that prompt alone.
      if (!verdict && wantsEffort && !midTurn && now?.by === 'named')
        await choose($, { ...now, effort: bounded(now.effort, config.floor, loosestCeiling()), why: 'kept: no verdict', by: 'haiku' })
      if (verdict) {
        // Effort follows the verdict at once, when Auto is on for effort. The model stays: switching it
        // reloads the context, so with Auto on for model it is only suggested.
        if (wantsEffort) {
          const saving = (await read($, saveUntil)) !== null
          // Within Min and the loosest Max: the pick keeps the judged level, and each request (and the band) holds it to the
          // Max of the model it runs on, so a request routed or handed to a model with a higher Max still gets it.
          const leaned = bounded(tipped(verdict.effort, verdict.sure, config.bias), config.floor, loosestCeiling())
          const effort = capped(leaned, saving)
          const why = judgedWhy(verdict, leaned, saving, modelId)
          const applied: Pick = { ...verdict, model: inUse, effort, why }
          // Mid-turn, a lower verdict would cut the running task's effort for its remaining steps: it waits for the
          // turn to end (the queued message may run as a turn of its own). A higher one helps the task, so it applies.
          const running = await read($, pick)
          if (midTurn && running && EFFORTS.indexOf(goesOut(applied, runsOn)) < EFFORTS.indexOf(goesOut(running, runsOn))) {
            heldPick = applied
            void proof($, `typed mid-turn: ${effort} waits, the running turn keeps ${goesOut(running, runsOn)}`)
          } else {
            heldPick = null
            await choose($, applied)
          }
        }
        // A prompt the judge calls simple runs on a cheaper model; a message typed mid-turn leaves the running choice.
        if (!midTurn) {
          let to = wantsEffort && config.modelAuto === 'on' ? routeTo(verdict.model, inUse) : null
          // The last prompt ran on a cheaper model and this one says it was wrong: that is a miss. The retry runs on the
          // chat's own model, and so do the next few prompts.
          if (routed && looksLikeRedo(text)) {
            stayUp = REDO_STAY_PROMPTS
            await update($, saved, old => ({ ...asSpent(old), redone: asSpent(old).redone + 1 }))
            void proof($, `redo after ${routed}: the next ${REDO_STAY_PROMPTS} prompts stay on ${inUse}`)
          }
          if (stayUp > 0) {
            stayUp--
            if (to) void proof($, `stays on ${inUse}: a cheaper answer was just redone (${stayUp} more)`)
            to = null
          }
          // A switch to a model whose cache is cold writes the whole chat to it: stay when that costs more than it saves.
          const now = await $.clock.now().catch(() => Date.now())
          if (to && !routeWorth(to, inUse, lastContext?.tokens ?? 0, { to: isWarm(to, now), inUse: !(cacheExpires > 0 && now >= cacheExpires) })) {
            void proof($, `stays on ${inUse}: ${to} has a cold cache, switching would cost more`)
            to = null
          }
          if (to) await update($, saved, old => ({ ...asSpent(old), moved: asSpent(old).moved + 1 }))
          if (to !== routed) {
            routed = to
            void proof($, to ? `this prompt runs on ${to} (the chat is on ${inUse})` : `back on ${inUse}`)
            $.ui.invalidate('ui.render')
          }
        }
        const offered = asOffered(verdict.model, inUse)
        if (wantsModel && offered !== inUse && offered !== declined) {
          await update($, suggestion, () => offered)
          $.ui.toast(`Suggestion: switch to ${offered}? /effortless switch or /effortless keep`)
        } else if (offered === inUse) {
          await update($, suggestion, () => null)
        }
      }
    } finally {
      // A judge that failed or threw ends the glow here.
      await endJudgeGlow($, 'end')
      await update($, isJudging, () => false)
    }
    return next(e)
  })

  // A switch from anywhere (the app's picker, /model, a fallback) moves the pick at once.
  on('classic.PostModelSwitch', async ($, e, next) => {
    switchedTo = e.to_model
    switchedBy = e.source
    const result = await next(e)
    await modelIs($, e.to_model)
    return result
  })

  on('turn.step', async function* ($, e, next) {
    // Every main-conversation response, whatever its effort, keeps the cache warm for its lifetime from now.
    const send = async function* (request: typeof e) {
      if (e.agentId === undefined) lastRequest = { index: e.index, appModel: e.model, appEffort: e.effort, model: request.model, effort: request.effort, at: Date.now() }
      // The app's reading of the cache counts from its last request: while one on a cheaper model runs, and after it, it is
      // not the chat's.
      if (e.agentId === undefined) lastReplyOnChatModel = request.model === e.model
      const answer = yield* next(request)
      // Inside the hook ($ calls after it returns are refused), and never allowed to break the request.
      if (e.agentId === undefined && answer?.usage) markWarm(request.model, answer.usage, await $.clock.now().catch(() => Date.now()))
      // A prompt run on a cheaper model leaves the chat's own cache as it was: only the chat's model restarts the countdown.
      if (e.agentId === undefined && answer?.usage && request.model === e.model) await cacheTouched($, answer.usage).catch(() => undefined)
      if (e.agentId === undefined && answer?.usage) turnCost += weighted(answer.usage)
      if (e.agentId !== undefined && answer?.usage) await agentCost($, e.agentId, weighted(answer.usage)).catch(() => undefined)
      return answer
    }
    // A subagent's next request: the tool it was in, where only the check named it (web, MCP), has ended.
    if (e.agentId !== undefined) await agentToolEnded($, e.agentId).catch(() => undefined)
    if (e.agentId === undefined) await setTurnBusy($, true)
    if (e.agentId === undefined) await modelIs($, e.model)
    if (e.agentId === undefined && typeof e.effort === 'string') {
      const seen = e.effort
      // The app keeps an effort per model id: from Opus 5.5 to 5.6 (one key, so modelIs sees no switch) it may differ too,
      // and that is not the person's doing.
      if (lastRequest && bareId(lastRequest.appModel) !== bareId(e.model)) engineEffort = undefined
      const isFirst = engineEffort === undefined
      const isByPerson = !isFirst && seen !== engineEffort
      engineEffort = seen
      // The first effort seen is the app's setting; a change the mod did not make is the person's.
      if (isFirst || isByPerson) await update($, appEffort, () => seen)
      // A new chat with Auto off starts from the pick kept from the last chat; the effort the app is on now is the
      // person's (they may have set it before this first prompt), so it wins. A pick made in this chat stays.
      const takesApp = isFirst && pickCarried && !(await read($, isAuto)) && (await read($, pick))?.effort !== seen
      if (isByPerson || takesApp) {
        await update($, isAuto, () => false)
        await $.store.set('isAuto', false)
        await choose($, { model: await sessionModel($), effort: seen, why: 'your pick in the app', by: 'manual' })
        void proof($, `request ${e.index}: you set effort ${seen} yourself, Auto off`)
        // The app has no event for its effort picker: this is the first request after the pick, so say it plainly.
        $.ui.toast(`effortless: Auto is off. You picked ${EFFORT_LABELS[seen as Effort] ?? seen}; turn Auto on to hand it back.`)
        return yield* send(e)
      }
    }
    // The judge put this prompt on a cheaper model: each of its requests goes there, at the picked effort.
    if (e.agentId === undefined && routed && (await read($, isAuto))) {
      const to = MODELS.find(m => m.key === routed)!.id
      const picked = await read($, pick)
      // The cheaper model keeps to its own Max: the pick may have been judged within Fable's higher one.
      const effort = picked && picked.by !== 'manual' && picked.by !== 'named' ? modelCapped(picked.effort, to) : picked?.effort ?? e.effort
      void proof($, `request ${e.index}: ${e.model} -> ${to} at ${effort}`)
      const result = yield* send({ ...e, model: to, effort })
      if (picked && picked.by !== 'manual' && result.usage) await tally($, picked.effort, result.usage)
      return result
    }
    // A helper the judge picked an effort for at its spawn runs every request at it. Haiku's effort is
    // left as the app sent it.
    // A subagent given its own effort (the Agent call's or its definition's) keeps it: a level asked for on purpose, such
    // as a review's, is not Auto's to change.
    if (e.agentId !== undefined && (await setsOwnEffort($, e.agentId))) {
      if (e.index === 0) void proof($, `subagent ${e.agentId} (${e.model}): effort ${e.effort ?? 'none'}, its own`)
      return yield* send(e)
    }
    // Not on a model where an effort change may rewrite the cache (cacheSafe): there a helper goes out at the app's effort.
    if (e.agentId !== undefined && config.helpers === 'on' && typeof e.effort === 'string' && keyOf(e.model) !== 'haiku' && cacheSafe(e.model)) {
      const chosen = await helperEffortOf($, e.agentId)
      const effort = chosen && helperCapped(chosen, e.model)
      if (effort) {
        if (e.index === 0) void proof($, `helper ${e.agentId} request 0 (${e.model}): effort ${e.effort} -> ${effort}`)
        const result = yield* send({ ...e, effort })
        if (result.usage) await helperTally($, result.usage).catch(() => undefined)
        return result
      }
    }
    const p = await read($, pick)
    // Haiku's effort is left as the app sent it: decided by the model this request names, never by a stored pick.
    if (!p || keyOf(e.model) === 'haiku' || !cacheSafe(e.model)) return yield* send(e)
    // Auto off: the app's own effort goes out. A pick the judge made while Auto was on is not the person's choice, and
    // with the app already on the effort they want, the mod would never see a change to give way to.
    if (p.by !== 'manual' && !(await read($, isAuto))) return yield* send(e)
    // A subagent of a turn Auto picked for (Helpers off, or no verdict for it) runs at that turn's effort, no extra
    // judge call, but never below medium: a helper's answer goes back unchecked (see helperFloor). One with an effort of
    // its own was sent as it is above.
    if (e.agentId !== undefined) {
      if (p.by === 'manual') return yield* send(e)
      const floor = helperFloor(config.floor, ceilingFor(keyOf(e.model)))
      const raised = EFFORTS.indexOf(p.effort) < EFFORTS.indexOf(floor) ? floor : p.effort
      // A named level runs past Max on helpers too; Auto's pick stays within the helper's own model's range. This follows
      // the turn, so Min wins over a lower Max here as it does for the turn (only a helper judged on its own keeps Max).
      const effort = p.by === 'named' ? raised : modelCapped(raised, e.model)
      if (e.index === 0) void proof($, `subagent ${e.agentId} (${e.model}): effort ${e.effort ?? 'none'} -> ${effort}, the turn's`)
      return yield* send({ ...e, effort })
    }
    // The pick was judged for the chat's model; a request on another model keeps to that model's Max (manual and named pass).
    const effort = p.by === 'manual' || p.by === 'named' ? p.effort : modelCapped(p.effort, e.model)
    if (e.agentId === undefined) void proof($, `request ${e.index} (${e.model}): effort ${e.effort ?? 'none'} -> ${effort}`)
    const result = yield* send({ ...e, effort })
    // Only requests Auto steered count.
    if (e.agentId === undefined && p.by !== 'manual' && result.usage) {
      // Counted under the pick, as the prompt is (countPrompt): cost and count stay in one row of the stats.
      await tally($, p.effort, result.usage)
      void proof(
        $,
        `response ${e.index} at ${effort}: ${result.usage.output_tokens} out, ${result.usage.cache_read_input_tokens ?? 0} cache read, ${result.usage.cache_creation_input_tokens ?? 0} cache write`,
      )
    }
    return result
  })

  // The only desktop UI: the effort in use, as purple text in the prompt footer, under the chat box, and a small
  // button that switches Auto off and on. A Button cannot be coloured and the footer draws no outline or tint, so
  // plain Text is what is purple. While the judge decides it says "Deciding…", for a moment after Auto switches the level it says
  // "Low → High", and while Auto is off it says "Off" in the dim colour. Auto is switched with /effortless auto.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    // The dashboard look keeps all of this in the band above the prompt; the app's own footer shows.
    if (e.surface !== 'desktop' || config.layout === 'default') return next(e)
    const { Box, Text, Button } = themedEls($.ui.resolve(e))
    const v = await snap($)
    const handoffNow = (await read($, handoffStage)) !== null
    // Haiku's handoff advice, shown on ⇥ the way the dashboard lights its Handoff: not while a handoff runs.
    const advised = !handoffNow && (await adviceShown($)) !== null
    const needsSetup = await read($, setupPending)
    const effortNow = effortOf(v, v.modelNow ?? 'sonnet')
    // Save mode paints the level in the running-hot band's ember until the limit resets.
    const saving = (await read($, saveUntil)) !== null
    const label = v.judging
      ? 'Deciding…'
      : v.switchedNow
        ? `${EFFORT_LABELS[v.switchedNow.from]} → ${EFFORT_LABELS[v.switchedNow.to]}`
        : effortNow
          ? EFFORT_LABELS[effortNow]
          : 'Auto'
    return (
      <Box flexDirection="row" gap={1} alignItems="center">
        {e.props.modes.length > 0 ? <Text dimColor>{e.props.modes.join(' & ')}</Text> : null}
        {/* Hovering the level puts a box behind it, like the app's own effort pill. The spaces are its padding:
            Text has no padding of its own. */}
        {v.auto && v.pausedNow ? (
          // Models not listed in cacheSafe (such as Fable 5.1 and older): Auto waits, as an effort change may rewrite the cache.
          <Text dimColor hover={{ scope: 'effort', backgroundColor: HOVER_BOX }}>
            {' Paused '}
          </Text>
        ) : v.auto ? (
          <Text color={saving ? EMBER : ACCENT} bold hover={{ scope: 'effort', backgroundColor: HOVER_BOX }}>
            {` ${label} `}
          </Text>
        ) : (
          <Text dimColor hover={{ scope: 'effort', backgroundColor: HOVER_BOX }}>
            {' Off '}
          </Text>
        )}
        {/* The one thing to click: it switches Auto off and on. Text cannot be clicked, so it is a small button. */}
        <Button key="auto" plain dimColor label=" ⏻ " hover={{ scope: 'power', backgroundColor: HOVER_BOX }} onPress={() => toggleAutoEffort($)} />
        {/* Until a judge is picked the footer offers the setup; after that the same place opens the settings panel. */}
        {needsSetup ? (
          <Button
            key="setup"
            plain
            label=" Setup "
            hover={{ scope: 'setup', backgroundColor: HOVER_BOX }}
            onPress={async () => {
              await update($, setupStep, () => 'pick')
              $.ui.invalidate('ui.render')
            }}
          />
        ) : (
          <Button
            key="settings"
            plain
            dimColor
            label=" ⚙︎ "
            hover={{ scope: 'settings', backgroundColor: HOVER_BOX }}
            onPress={async () => {
              if (await read($, settingsOpen)) {
                await update($, settingsDraft, () => ({}))
                await update($, settingsOpen, () => false)
                $.ui.invalidate('ui.render')
              } else await openPluginSettings($)
            }}
          />
        )}
        {/* Hand off: opens the handoff bar above the prompt (quick or full, then what follows). One symbol, so it takes
            little room; pressed again it closes the bar. When Haiku advises a fresh chat it is no longer dim and names
            itself; the bar it opens says why. */}
        {config.hide.includes('handoff') ? null : (
          <Button
            key="handoff"
            plain
            dimColor={!advised}
            label={handoffNow ? ' … ' : advised ? ' ⇥ Handoff ' : ' ⇥ '}
            hover={{ scope: 'handoff', backgroundColor: HOVER_BOX }}
            onPress={async () => ((await read($, handoffPick)) ? closeHandoffBar($) : openHandoffBar($))}
          />
        )}
        {/* How long the prompt cache stays warm: grey, yellow from 20 minutes, red from 5, then "cold" (the next message
            writes the whole context again). Nothing before the first response. */}
        {/* Cold: the band above the prompt says it and holds Compact; the footer only shows the state, in ice blue. */}
        {/* Hovering it reveals a card above the prompt (the cache scope); see the hover cards in AbovePrompt. */}
        {config.hide.includes('timer') ? null : v.cacheNow === 0 ? (
          <Text color={ICE} hover={{ scope: 'cache', backgroundColor: HOVER_BOX }}>{cacheLabel(0)}</Text>
        ) : v.cacheNow === null ? null : cacheColor(v.cacheNow) ? (
          <Text color={cacheColor(v.cacheNow)} hover={{ scope: 'cache', backgroundColor: HOVER_BOX }}>{cacheLabel(v.cacheNow)}</Text>
        ) : (
          <Text dimColor hover={{ scope: 'cache', backgroundColor: HOVER_BOX }}>{cacheLabel(v.cacheNow)}</Text>
        )}
      </Box>
    )
  })

  // The terminal's line under each reply ("Baked 3s") in the brand's colours, with the effort and the cache. The
  // desktop draws no such line; the bands above the prompt warn there (a card under the reply repeated them, removed).
  // The agent panel. Each subagent the chat sends off gets a record: spawned, what it does now, its own steps, how it
  // ended. Teammates and workflow agents are left out for now.
  on('agent.spawn', async ($, e, next) => {
    // Effort for helpers: the judge reads the subagent's task before it starts (a fork shares the chat's context and
    // keeps its effort). Without a verdict it runs at the chat's effort, as with the setting off.
    // On a chat whose model is not cacheSafe (a Bedrock id, say), the judged level would not be sent: no judge is asked.
    const chatModel = await $.session.model().catch(() => undefined)
    const judgeable = !(typeof chatModel === 'string' && chatModel !== '' && !cacheSafe(chatModel))
    const helper = config.helpers === 'on' && !e.fork && !e.isTeammate && !e.workflow && judgeable
      ? await helperEffort($, e.prompt, e.subagentType).catch(() => null)
      : null
    const waiting = helper ? { description: e.description, type: e.subagentType, parentId: e.parentAgentId, effort: helper.effort } : null
    if (waiting) helperWaiting = [...helperWaiting, waiting].slice(-20)
    const result = await next(e)
    // One given an effort of its own keeps it (see turn.step): the judged level is neither counted nor shown for it.
    const own = 'agentId' in result && result.agentId ? await ownEffortOf($, result.agentId) : undefined
    // On Haiku and on a model not cacheSafe, turn.step sends the app's effort: the judged one is not used.
    const steered = !('model' in result) || typeof result.model !== 'string' || (keyOf(result.model) !== 'haiku' && cacheSafe(result.model))
    let shownHelper: Effort | undefined
    if (waiting && typeof own === 'string') {
      helperWaiting = helperWaiting.filter(w => w !== waiting)
      void proof($, `helper ${e.subagentType} "${e.description}": its own effort ${own}`)
    } else if (waiting && !steered) {
      helperWaiting = helperWaiting.filter(w => w !== waiting)
      void proof($, `helper ${e.subagentType} "${e.description}": not steered on ${'model' in result ? result.model : '?'}`)
    } else if (waiting) {
      helperWaiting = helperWaiting.filter(w => w !== waiting)
      // helperPicks keeps the judged level, whichever way the first request came; each request is held to its model's Max
      // as it goes out. Counted and shown here at the Max of the model the helper starts on.
      if ('agentId' in result && result.agentId && !helperPicks.has(result.agentId)) helperPicks.set(result.agentId, waiting.effort)
      const shown = 'model' in result && typeof result.model === 'string' ? helperCapped(waiting.effort, result.model) : waiting.effort
      shownHelper = shown
      if ('agentId' in result && result.agentId) {
        await update($, saved, old => {
          const t = asSpent(old)
          return { ...t, helpers: { ...t.helpers, runs: { ...t.helpers.runs, [shown]: (t.helpers.runs[shown] ?? 0) + 1 } } }
        }).catch(() => undefined)
        void proof($, `helper ${e.subagentType} "${e.description}": ${shown} (${helper?.why})`)
      }
    }
    if (e.isTeammate || e.workflow || !('agentId' in result) || !result.agentId) return result
    const id = result.agentId
    const now = await $.clock.now()
    const rec: AgentRec = { id, type: e.fork ? 'fork' : e.subagentType, task: e.description, state: 'running', startedAt: now, model: result.model }
    if (typeof own === 'string') {
      rec.effort = (EFFORT_LABELS as Record<string, string>)[own] ?? own
      rec.why = 'its own effort'
    } else if (helper && !steered) {
      rec.why = "the app's effort on this model"
    } else if (helper) {
      rec.effort = EFFORT_LABELS[shownHelper ?? helper.effort]
      // Held below the judged level by its model's Max: the reason says so, not that helpers start at medium.
      rec.why = shownHelper && shownHelper !== helper.effort ? `${helper.why.replace(' (helpers start at medium)', '')} (this model's Max)` : helper.why
    }
    if (e.parentAgentId) rec.parentId = e.parentAgentId
    await update($, agentsState, list => [...list.filter(a => a.id !== id), rec].slice(-40))
    return result
  })

  // Not the web tools nor a served (MCP) one: a hook that may match a tool, even one that only passes the call on, turns
  // off that tool's move to the background and its live output (Claude Code's types, at tool.run). A subagent's card
  // names those from the permission check below instead. Their end is not seen: the card drops the name at the
  // subagent's next request, so beside a longer tool in the same reply it can go on saying it waits on a web tool.
  on('tool.check', { tool: /^(?:WebFetch|WebSearch)$|^mcp__/ }, async ($, e, next) => {
    const id = e.agentId
    if (id !== undefined) {
      await (async () => {
        const now = await $.clock.now()
        await agentSet($, id, a => ({ ...a, now: toolLine(e.tool, (e.input ?? {}) as Record<string, unknown>), toolSince: now, file: undefined }))
      })().catch(() => undefined)
    }
    return next(e)
  })

  on('tool.call', { tool: /^(?!(?:WebFetch|WebSearch)$|mcp__)/ }, async ($, e, next) => {
    const id = e.agentId
    const input = e as unknown as Record<string, unknown>
    const touch = touchOf(e.tool, input)
    const isList = e.tool === 'TodoWrite' || e.tool === 'TaskCreate' || e.tool === 'TaskUpdate'
    const known = id !== undefined && (await read($, agentsState)).some(a => a.id === id)
    if (!touch && !known && !(id === undefined && isList)) return next(e)
    if (known && id !== undefined) {
      const now = await $.clock.now()
      const file = touch ? (relPath(touch.path, await $.session.root()) ?? undefined) : undefined
      await agentSet($, id, a => ({ ...a, now: toolLine(e.tool, input), toolSince: now, file }))
    }
    const result = await next(e)
    const ok = !('deny' in result && result.deny) && !result.isError
    if (ok && touch) await fileTouched($, touch.path, touch.edited, id ?? 'main').catch(() => undefined)
    if (ok && id === undefined && isList) {
      if (e.tool === 'TodoWrite') await update($, agentSteps, () => stepsFromTodos(e.todos))
      else if (e.tool === 'TaskCreate') {
        const taskId = (result.result as { task?: { id?: string } } | undefined)?.task?.id
        if (taskId) await update($, agentSteps, steps => withTaskCreated(steps ?? [], taskId, e))
      } else await update($, agentSteps, steps => (steps ? withTaskUpdated(steps, e) : steps))
    }
    if (known && id !== undefined) {
      const steps = ok && e.tool === 'TodoWrite' ? stepsFromTodos(e.todos) : undefined
      await agentSet($, id, a => ({ ...a, toolSince: undefined, file: undefined, state: a.state === 'waiting' ? 'running' : a.state, ...(steps ? { steps } : {}) }))
    }
    return result
  })

  on('ui.render', { component: 'Pane', requestId: 'effortless-agents' }, async ($, e) => {
    const els = themedEls($.ui.resolve(e))
    const agents = await read($, agentsState)
    const open = await read($, agentsOpen)
    const rows = Math.max(12, e.props.scroll.bodyRows)
    return agentsPane(
      {
        ...els,
        rows,
        nowMs: await $.clock.now(),
        title: 'This chat',
        open,
        ringSvg,
        cardArt: { source: DASH_SVG, width: FROST_WIDTH * 2, height: FROST_HEIGHT * 2 },
        onOpen: (id: string) => update($, agentsOpen, cur => (cur === id ? null : id)),
        files: await read($, agentFiles),
        steps: await read($, agentSteps),
        module: await read($, agentsModule),
        onModule: (key: string) => update($, agentsModule, cur => (cur === key ? null : key)),
      },
      agents,
    )
  })

  on('ui.render', { component: 'TurnDuration' }, async ($, e, next) => {
    if (config.hide.includes('line')) return next(e)
    const { Box, Text } = themedEls($.ui.resolve(e))
    const v = await snap($)
    const effortNow = effortOf(v, v.modelNow ?? 'sonnet')
    const took = Math.max(1, Math.round(e.props.durationMs / 1000))
    return (
      <Box key="turn-line" flexDirection="row" gap={1}>
        <Text dimColor>{`${e.props.word} ${took < 60 ? `${took}s` : `${Math.floor(took / 60)}m ${took % 60}s`}`}</Text>
        <Text color={ACCENT}>{`✦ ${effortNow ? EFFORT_LABELS[effortNow] : 'Auto'}`}</Text>
        {v.cacheNow === null ? null : (
          <Text dimColor={cacheColor(v.cacheNow) === undefined} color={cacheColor(v.cacheNow)}>{`· ${v.cacheNow <= 0 ? 'cache cold' : `cache ${cacheLabel(v.cacheNow)}`}`}</Text>
        )}
      </Box>
    )
  })

  // Above the prompt: the terminal's rows (effort steps, Auto, and the model row when it is switched on).
  // On desktop nothing is drawn here, except the question when the judge suggests another model.
  // Draws the bands and the settings panel. Counted and guarded so /effortless debug can say whether the app asks
  // for it at all and whether drawing failed: an error here otherwise only leaves the slot empty.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, nextBeneath) => {
    // After a reload with no session start (an older Claude Code), the drawing tells the terminal.
    if (chatSurface === undefined && e.surface === 'terminal') chatSurface = 'terminal'
    // Every mod shares this spot: a band drawn without next(e) hid what the mods beneath draw here. Where the band
    // hands on to them, that is all it draws; where it draws its own tree, theirs goes under it.
    let handedOn = false
    const pass: typeof nextBeneath = x => {
      handedOn = true
      return nextBeneath(x)
    }
    const own = await (async (next: typeof nextBeneath) => {
    // Setup changes a reload cut off are saved from here: the reloaded plugin draws before anything else runs.
    // Timed from the first line, on this call's own clock: draws overlap, and a shared start was overwritten by the next.
    // Per surface: the terminal and the desktop draw on their own beats.
    const drawStartedAt = performance.now()
    const surface = String(e.surface ?? '?')
    const lastAskedAt = drawAskedAt.get(surface)
    const sinceLastAsk = lastAskedAt === undefined ? -1 : drawStartedAt - lastAskedAt
    drawAskedAt.set(surface, drawStartedAt)
    // Its place among the draws of its surface, taken as it is asked for: a draw that ends after later ones is still the first.
    const drawsSoFar = (drawsBySurface.get(surface) ?? 0) + 1
    drawsBySurface.set(surface, drawsSoFar)
    let drawFailed = false
    // The app's own draw, where this call hands on to it: awaited only in the timing, the call returns it as it did.
    let handed: Promise<unknown> | undefined
    // Where the time of this draw goes, on this call's own variables (draws overlap): shown in the timing log for a slow draw.
    let restoreMs = 0
    let askMs = 0
    // The draw's first awaited read of the host's state (whether the settings panel is open), before the bands' reads
    // are asked for: a wait for the host at the start of a draw shows here.
    let firstMs: number | undefined
    // The slowest of the bands' reads asked for at once.
    let slowest: DrawSteps['slowest']
    const overlapAtStart = drawsInFlight
    const serialAtStart = drawSerial
    drawsInFlight += 1
    drawSerial += 1
    // Where the rows at rest began (performance.now()): the build before it went on the bands and cards.
    let restAt: number | undefined
    try {
    // The store is one file every chat shares, and a draw waited seconds for it: the queue is looked at until it is read.
    if (!setupQueueRead) void drainSetupSave($).catch(() => undefined)
    void afterLoad($).catch(() => undefined)
    const restoreStartedAt = performance.now()
    await restoreCache($).catch(() => undefined)
    restoreMs = performance.now() - restoreStartedAt
    renderCalls++
    lastRenderAt = Date.now()
    void refreshAppearance($).catch(() => undefined)
    lastRenderProps = JSON.stringify(e.props).slice(0, 200)
    renderLog.push(`${new Date(lastRenderAt).toISOString()} ${loadedSession} ${lastRenderProps}`)
    if (!firstDrawLogged) {
      firstDrawLogged = true
      renderLog.push(`${new Date().toISOString()} ${loadedSession} first draw asked ${lastRenderAt - loadedAt} ms after load`)
      void writeRenderLog($).catch(() => undefined)
    }
    try {
    if (e.props.hasSurvey) {
      lastRenderBranch = 'stepped aside: the app has a survey in this spot'
      // An auto handoff's band cannot be seen under it: the countdown waits (autoHeld).
      surveyAt = Date.now()
      return (handed = next(e))
    }
    const askStartedAt = performance.now()
    // The store is looked at every draw until the chat begins; after that only where a request may be waiting: one this
    // load made, the first draw of a load, and else every SETTINGS_ASK_MS. Not waited for (askSettingsRequest).
    askSettingsRequest($)
    askMs = performance.now() - askStartedAt
    const firstStartedAt = performance.now()
    const panelOpen = await read($, settingsOpen)
    firstMs = performance.now() - firstStartedAt
    lastRenderBranch = panelOpen ? 'drew the settings panel' : 'drew a band or nothing'
    const { Box, Text, Button, Svg, Link } = themedEls($.ui.resolve(e))
    // The settings panel: a branded header bar, then one compact row per setting, a dim hint at the end of each row.
    if (panelOpen) {
      // The app gives this slot maxRows rows and drops a taller tree whole, without a word. With gaps the panel is 12
      // rows (2 border, 2 header, 4 settings, 4 gaps); without, 7.
      const roomy = (typeof e.props.maxRows === 'number' ? e.props.maxRows : 12) >= 12
      const { Input, Select } = themedEls($.ui.resolve(e))
      const opts = (values: readonly string[]) => values.map(value => ({ value, label: value }))
      // The skills and commands installed here, to pick the handoff writer from: no typing, no file paths. A plugin
      // cannot open a file dialog, and a skill is run by its name anyway.
      const skillNames = await read($, installedSkills)
      const hasKey = Boolean(await jevKey($).catch(() => undefined)) || Boolean(await typesafeKeyAnywhere($).catch(() => undefined))
      // A plain button with its own handler: a dismiss-role button may be taken by the app before onPress runs.
      const checking = await read($, updateCheck)
      const close = async () => {
        await update($, settingsDraft, () => ({}))
        judgeTestRun++
        await update($, judgeTest, () => null)
        await update($, settingsCard, () => null)
        await update($, settingsOpen, () => false)
        $.ui.invalidate('ui.render')
      }
      // The panel shows the draft over the saved settings; every control writes to the draft only.
      const draft = await read($, settingsDraft)
      const tested = await read($, judgeTest)
      const card = await read($, settingsCard)
      const openCard = (to: SettingsCard | null) => async () => {
        await update($, settingsCard, () => to)
        $.ui.invalidate('ui.render')
      }
      const set = (field: keyof SettingsDraft) => async (value: string) => {
        await update($, settingsDraft, d => ({ ...d, [field]: value }))
        $.ui.invalidate('ui.render')
      }
      const shown = {
        bias: draft.bias !== undefined ? Number(draft.bias) : config.bias,
        floor: (draft.floor ?? config.floor) as Effort,
        ceiling: (draft.ceiling ?? config.ceiling) as Effort,
        fableCeiling: (draft.fableCeiling ?? config.fableCeiling) as JudgeConfig['fableCeiling'],
        judge: (draft.judge ?? config.judge) as JudgeConfig['judge'],
        handoffAfter: draft.handoffAfter ?? config.handoffAfter,
        handoffSkill: draft.handoffSkill ?? config.handoffSkill,
        swampAt: draft.swampAt ?? String(config.swampAt),
        layout: draft.layout ?? config.layout,
        compactWith: draft.compactWith ?? config.compactWith,
        handoffButton: draft.handoffButton ?? config.handoffButton,
        autoHandoff: draft.autoHandoff ?? config.autoHandoff,
        modelAuto: draft.modelAuto ?? config.modelAuto,
        helpers: draft.helpers ?? config.helpers,
        theme: draft.theme ?? config.theme,
        appearance: draft.appearance ?? config.appearance,
      }
      // The Helpers switch slides like Auto's: the time it flipped, seen by the draw after the click.
      const helpersNow = await $.clock.now()
      if (helpersSeen !== undefined && helpersSeen !== shown.helpers) helpersFlipAt = helpersNow
      helpersSeen = shown.helpers
      // Dirty only while the draft differs from what is saved: a control set back to its saved value is no change.
      const sameSet = (a: string, b: string) => a.split(',').filter(Boolean).sort().join() === b.split(',').filter(Boolean).sort().join()
      const dirty = Object.entries(draft).some(([field, value]) =>
        value === undefined ? false
        : field === 'key' ? Boolean(value.trim())
        : field === 'hide' ? !sameSet(value, config.hide.join(','))
        : value !== String(config[field as Exclude<keyof SettingsDraft, 'key' | 'hide'>] ?? ''))
      const hidden = (draft.hide ?? config.hide.join(',')).split(',').filter(Boolean)
      const judgeName = shown.judge === 'haiku' ? 'Haiku' : hasKey || shown.judge === 'jev' ? 'Haiku + Jev' : 'Haiku'
      const summaries: Record<SettingsCard, string> = {
        effort: `${BIAS_WORDS[shown.bias + 2]} · ${shown.floor} to ${shown.ceiling}${shown.fableCeiling !== 'same' ? ` · Fable/Mythos to ${EFFORTS[Math.max(EFFORTS.indexOf(shown.floor), EFFORTS.indexOf(shown.fableCeiling))]}` : ''}${shown.helpers === 'on' ? ' · helpers' : ''}`,
        model: shown.modelAuto === 'on' ? 'Cheaper when it can' : "Always the chat's",
        judge: tested && tested.ok !== null ? `${judgeName} · ${tested.ok ? 'working' : 'failing'}` : judgeName,
        handoff: `${shown.handoffSkill ? `/${shown.handoffSkill}` : 'Built in'} · compact alert at ${shown.swampAt}%`,
        show: `${shown.layout === 'minimal' ? 'Minimal' : 'Dashboard'} · ${2 - ['timer', 'reason'].filter(h => hidden.includes(h)).length} of 2 on`,
      }
      // The cache timer, the judge's line (who picked and how sure) and the three alerts can be switched off here (an
      // alert's ✕ only closes it for now); the rest is the mod itself. A ticked box in plain text, dim when off: lighter than a row of white buttons.
      const box = ([part, label]: readonly [Hideable, string]) => {
        const off = hidden.includes(part)
        const after = off ? hidden.filter(h => h !== part) : [...hidden, part]
        return (
          <Button key={`show-box-${part}`} plain dimColor={off} label={`${off ? '☐' : '☑'}︎ ${label}`}
            onPress={() => set('hide')(after.join(','))} />
        )
      }
      const toggles = ([['timer', 'Cache timer'], ['reason', 'Judge line']] as const).map(box)
      // The alerts sit in the Handoff card, next to the share of context the context alert waits for.
      const alertToggles = ([['swamp', 'Context alert'], ['hot', 'Running low alert'], ['cold', 'Cold cache alert']] as const).map(box)
      // The slider: five stops, the marker on the one in force. No animation, a click moves it.
      const track: unknown[] = []
      for (const n of [-2, -1, 0, 1, 2]) {
        if (n > -2) track.push(<Text key={`t${n}`} dimColor>─</Text>)
        track.push(<Button key={`bias${n + 2}`} plain label={n === shown.bias ? '◉' : '○'} onPress={() => set('bias')(String(n))} />)
      }
      // The terminal has no art and few rows: no gaps, one row under the title.
      const term = e.surface === 'terminal'
      const iconKind = { [ICON_EFFORT]: 'effort', [ICON_JUDGE]: 'judge', [ICON_HANDOFF]: 'handoff', [ICON_SHOW]: 'show' } as const
      const row = (key: string, label: string, icon: string, children: unknown[]) => (
        <Box key={key} flexDirection="row" gap={1} alignItems="center">
          <Box width={13} flexShrink={0} flexDirection="row" gap={1} alignItems="center">
            <Box flexShrink={0} width={2} alignItems="center">
              {Svg && !term ? (
                <Svg source={rowIconSvg(iconKind[icon as keyof typeof iconKind], DASH_DIM)} alt={label} width={14} height={14} />
              ) : (
                <Text color={ACCENT}>{icon}</Text>
              )}
            </Box>
            <Text dimColor>{label}</Text>
          </Box>
          <Box flexDirection="row" flexWrap="wrap" gap={1} alignItems="center" flexShrink={1}>
            {children}
          </Box>
        </Box>
      )
      // The terminal's dropdown opens its list inside the wrapping row, which jumps the layout and is hard to click.
      // There a short list is a row of buttons, the picked one boxed; a long one (the skills) stays a dropdown.
      // row: a row of buttons in the terminal whatever its length (Fable max has six short choices).
      type Pick = { key: string; label?: string; value: string; options: { value: string; label: string }[]; onSelect: (v: string) => unknown; row?: boolean }
      const pick = (p: Pick) => term && (p.options.length <= 5 || p.row) ? (
        <Box key={p.key} width="100%" flexDirection="row" flexWrap="wrap" columnGap={1} alignItems="center">
          {p.label ? <Text key={`${p.key}-label`} dimColor>{p.label}</Text> : null}
          {p.options.map(o => o.value === p.value ? (
            <Button key={`${p.key}-${o.value}`} variant="secondary" label={o.label} onPress={() => p.onSelect(o.value)} />
          ) : (
            <Button key={`${p.key}-${o.value}`} plain dimColor label={o.label} onPress={() => p.onSelect(o.value)} />
          ))}
        </Box>
      ) : (
        <Select key={p.key} label={p.label} value={p.value} options={p.options} onSelect={p.onSelect} />
      )
      const field = (key: string, input: unknown, width: number) => (
        <Box key={key} width={width} flexShrink={1}>
          {input}
        </Box>
      )
      // One column, a row per setting, its hint at the end. The header is three absolute layers, drawn in order (bar and
      // art, then the title, then the buttons): an absolute layer covers whatever is in the flow, so nothing of the
      // header is in the flow but a spacer that keeps its row free.
      if (probeLevel === 1) {
        return (
          <Box key="probe" borderStyle="round" borderColor={BRAND_EDGE} paddingX={1}>
            <Text>effortless probe 1: a bare box</Text>
          </Box>
        )
      }
      // Probe 2 keeps only the frame and header; probe 3 keeps the rows of buttons and text, no pickers or fields.
      const frameOnly = probeLevel === 2
      const bare = probeLevel === 3
      // Desktop keeps title and buttons as absolute layers straight under the panel; the terminal gets a wrapping row.
      const headRow = (kids: unknown[]) => term
        ? <Box key="settings-head" flexDirection="row" flexWrap="wrap" justifyContent="space-between" columnGap={2}>{kids}</Box>
        : kids
      const bugUrl = ownVersion ? `${REPORT_BUG_URL}?effortless=${encodeURIComponent(ownVersion)}` : REPORT_BUG_URL
      return (
        // The dashboard's look: the neutral band and its quiet edge, purple only on the star, no art behind the rows (it
        // made them busy). The entrance
        // sweep plays once, behind everything, as the panel opens.
        <Box key="settings" position="relative" flexDirection="column" gap={roomy && !term ? 1 : 0} paddingX={term ? 1 : 2} overflow="hidden"
          backgroundColor={DASH_BG} borderStyle="round" borderColor={DASH_EDGE}>
          {term ? null : introLayer({ Box, Svg }, 'settings', await introShows($, 'settings'))}
          {/* The top bar: barely a shade lighter than the band, holding the title, Save and the cross. */}
          {!term ? (
            <Box key="settings-bar" position="absolute" top={-1} left={0} right={0} height={3.5} overflow="hidden" backgroundColor={DASH_HEAD}>
              {/* The mark, big, tilted and cut off by the bar's edges, behind the title and the buttons. */}
              <Box key="settings-bar-mark" position="absolute" top={-2} right={20} marginTop={1}>
                <Svg source={SETTINGS_MARK} alt="effortless mark" width={140} height={140} />
              </Box>
              {/* A hairline along the bar's bottom: a one-pixel image stretched across (a Box cannot draw one pixel). */}
              <Box key="settings-rule" position="absolute" bottom={0} left={0} right={0} height={1} alignItems="flex-end">
                <Svg source={`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1" viewBox="0 0 1600 1" preserveAspectRatio="none"><rect width="1600" height="1" fill="${DASH_EDGE}"/></svg>`} alt="rule" width={1600} height={1} />
              </Box>
            </Box>
          ) : null}
          {/* Title and buttons are centred in the whole bar (it reaches from the border to the line under it), so the
              space above them equals the space below. The terminal has no bar: both sit in the flow on one row that
              wraps, since two absolute layers drew over each other in a narrow window ("SettCheck for updates"). */}
          {headRow([
          <Box key="settings-title" {...(term ? { flexShrink: 0 } : { position: 'absolute', top: 0, left: 2, height: 2.5 })} flexDirection="row" alignItems="center" gap={1}>
            {term ? <Text color={ACCENT} bold>✦</Text> : null}
            {Svg && !term ? <Svg source={SETTINGS_TITLE} alt="effortless" width={92} height={28} /> : <Text color={DASH_TEXT} bold>effortless</Text>}
            {/* "fork": this build comes from the AyumuIshihara/effortless fork, not upstream. Shown with an unread version too. */}
            <Text color="#6b6b73">{ownVersion ? `v${ownVersion} fork` : 'fork'}</Text>
            {/* Inside a part: Back to the cards, then the part's name. */}
            {card === null ? (
              <Text dimColor>Settings</Text>
            ) : (
              <Box key="settings-trail" flexDirection="row" alignItems="center" gap={1}>
                {/* A real button: a dim "Settings" in a trail did not read as a way back. */}
                <Button key="settings-back" variant="secondary" label="← Back" onPress={openCard(null)} />
                <Text color={DASH_TEXT} bold>{CARDS.find(c => c.id === card)?.title}</Text>
              </Box>
            )}
            {dirty ? <Text dimColor> · unsaved changes</Text> : null}
          </Box>,
          <Box key="settings-actions" {...(term ? { flexShrink: 1, flexWrap: 'wrap', columnGap: 2 } : { position: 'absolute', top: 0, right: 2, height: 2.5, gap: 2 })} flexDirection="row" alignItems="center">
            {checking === 'checking' ? (
              <Text dimColor>Checking…</Text>
            ) : checking === 'newest' ? (
              <Text dimColor>✓ Up to date</Text>
            ) : checking === 'failed' ? (
              <Button key="settings-check-update" plain dimColor label="Could not check · Try again" onPress={() => void checkUpdateNow($)} />
            ) : checking.startsWith('found ') && (!ownVersion || isNewer(checking.slice(6), ownVersion)) ? (
              <Button key="settings-update" variant="primary" label={`Update to ${checking.slice(6)}`} onPress={async () => {
                const card = await read($, updateCard)
                await update($, updateCheck, () => 'idle')
                if (card) void runUpdate($, card)
                await close()
              }} />
            ) : (
              <Button key="settings-check-update" plain dimColor label="Check for updates" onPress={() => void checkUpdateNow($)} />
            )}
            {/* A terminal without link support prints the whole address after the label, so there it copies instead. */}
            {term ? (
              <Button key="settings-bug" plain dimColor label="Report a bug" onPress={async () => {
                const r = await $.ui.copy({ text: bugUrl, surface: e.surface }).catch(() => ({ isCopied: false as const }))
                $.ui.toast(r.isCopied ? `Bug report link copied: ${bugUrl}` : `effortless: report a bug at ${bugUrl}`)
              }} />
            ) : (
              <Text color="#9a9aa3"><Link href={bugUrl} label="Report a bug" /></Text>
            )}
            {/* Grey and inert until something changed: there is nothing to save. */}
            {dirty ? (
              <Button key="settings-save" variant="primary" hotkey="s" label="Save" onPress={() => saveDraft($)} />
            ) : (
              <Button key="settings-save" variant="secondary" dimColor label="Save" onPress={() => {}} />
            )}
            <Button key="settings-close" plain label="✕" onPress={close} />
          </Box>,
          ])}
          {term ? null : <Box key="settings-spacer" height={roomy ? 2 : 1} />}
          {frameOnly ? null : card === null ? (
            // The overview: a card per part, what it is set to in a few words. A card opens that part alone.
            <Box key="settings-cards" flexDirection="row" flexWrap="wrap" columnGap={1} rowGap={term ? 0 : 1}>
              <Box position="absolute" top={0} left={0} />
              {CARDS.map(c => (
                <Box key={`card-${c.id}`} position="relative" flexDirection="column" flexGrow={1} width={0} minWidth={18}
                  paddingX={1} borderStyle="round" borderColor={DASH_EDGE} hover={{ backgroundColor: CARD_HOVER, borderColor: CARD_HOVER_EDGE }}>
                  <Box flexDirection="row" gap={1} alignItems="center">
                    {Svg && !term ? <Svg source={rowIconSvg(c.id, DASH_TEXT)} alt={c.title} width={14} height={14} /> : null}
                    {/* The terminal draws the blank buttons below as real spaces over the card's text, so there the
                        title itself is the button. (Full-width padded buttons per row looked worse: a big lit block.) */}
                    {term ? (
                      <Button key={`settings-card-${c.id}`} plain label={`${c.title} ›`} onPress={openCard(c.id)} />
                    ) : (
                      <Text color={DASH_TEXT} bold hover={{ color: '#ffffff' }}>{c.title}</Text>
                    )}
                  </Box>
                  <Text dimColor wrap="truncate" hover={{ dimColor: false, color: DASH_TEXT }}>{summaries[c.id]}</Text>
                  {/* The click takes the whole card: a button is one line high and centred in its box, whatever the box,
                      so three blank ones are spread from the top edge to the bottom one and overlap. The card lights as a
                      whole (its own hover); two, spaced around, left its edges and a stripe between the lines dead. */}
                  {term ? null : <Box position="absolute" top={0} bottom={0} left={0} right={0} flexDirection="column" justifyContent="space-between">
                    {/* Each button sits in a clipping box and does not shrink: in a narrow card a shrunk button cut its
                        blank label to "\u2026", three stacked dots on the card. 800 no-break spaces (about 2,000 px: one is ~2.6 px, measured with
                        tools/render-band --hit) cover a card alone on its row edge to edge; the box clips the rest. */}
                    {['', '-2', '-3'].map(n => (
                      <Box key={`settings-card-box-${c.id}${n}`} flexDirection="row" justifyContent="center" overflow="hidden">
                        <Box flexShrink={0}>
                          <Button key={`settings-card-${c.id}${n}`} plain hover={{ backgroundColor: '#00000000' }} label={'\u00a0'.repeat(800)} onPress={openCard(c.id)} />
                        </Box>
                      </Box>
                    ))}
                  </Box>}
                </Box>
              ))}
            </Box>
          ) : (
            // One part: Back, its name and what it does, then its controls.
            <Box key={`settings-${card}`} flexDirection="column" gap={roomy && !term ? 1 : 0} minHeight={term ? undefined : SETTINGS_BODY_H}>
              {/* An empty absolute child makes the box positioned, so its rows paint, and take clicks, over the
                  entrance sweep and the art (absolute layers cover every plain box, and the sweep stays until the next
                  redraw). */}
              <Box position="absolute" top={0} left={0} />
              {/* What the part does; Back and its name are in the top bar's trail. */}
              <Text dimColor wrap="truncate">{CARDS.find(c => c.id === card)?.about}</Text>
              <Box flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
                {card === 'effort' ? [
            <Text key="cheap" dimColor>Cheaper</Text>,
            <Box key="track" flexDirection="row" alignItems="center">
              {track}
            </Box>,
            <Text key="smart" dimColor>Smarter</Text>,
            ...(bare
              ? []
              : [
                  <Box key="gap" width={2} />,
                  pick({ key: "settings-floor", label: "Min", value: shown.floor, options: opts(EFFORTS), onSelect: set('floor') }),
                  pick({ key: "settings-ceiling", label: "Max", value: shown.ceiling, options: opts(EFFORTS), onSelect: set('ceiling') }),
                  // Fable's own Max (Mythos is the same model): same follows the Max above; a level caps Auto on Fable and Mythos alone.
                  pick({ key: "settings-fable-ceiling", label: "Fable/Mythos max", value: shown.fableCeiling, options: [{ value: 'same', label: 'same as Max' }, ...opts(EFFORTS)], onSelect: set('fableCeiling'), row: true }),
                  // Effort for helpers on a row of its own: the dashboard's Auto switch exactly (switch, word, slide,
                  // one blank button laid over both), then what it does now.
                  <Box key="settings-helpers-row" width="100%" flexDirection="row" alignItems="center" gap={1}>
                    {Svg && !term ? (
                      <Box key="settings-helpers" position="relative" flexDirection="row" alignItems="center" gap={1} paddingX={1}>
                        <Svg source={autoSwitchSvg(shown.helpers === 'on', helpersNow - helpersFlipAt)} alt={shown.helpers === 'on' ? 'Helpers on' : 'Helpers off'} width={26} height={15} />
                        <Text color={shown.helpers === 'on' ? DASH_TEXT : DASH_DIM}>Helpers</Text>
                        {/* The cards' cover: no-break spaces (plain ones collapse to a dot), wider than the switch and its
                            word, clipped to them, so the click reaches both edges. */}
                        <Box position="absolute" top={0} bottom={0} left={0} right={0} flexDirection="row" alignItems="center" justifyContent="center" overflow="hidden">
                          <Box flexShrink={0}>
                            <Button key="settings-helpers-switch" plain hover={{ backgroundColor: '#00000000' }} label={'\u00a0'.repeat(40)} onPress={() => set('helpers')(shown.helpers === 'on' ? 'off' : 'on')} />
                          </Box>
                        </Box>
                      </Box>
                    ) : (
                      <Button key="settings-helpers-switch" plain label={`${shown.helpers === 'on' ? '◉' : '○'} Helpers`} onPress={() => set('helpers')(shown.helpers === 'on' ? 'off' : 'on')} />
                    )}
                    <Text dimColor wrap="truncate">{shown.helpers === 'on' ? "The judge picks each subagent's effort, medium or more" : "Subagents run at the chat's effort"}</Text>
                  </Box>,
                ]),
] : card === 'judge' ? (bare ? [] : [
            pick({ key: "settings-judge-pick", value: shown.judge, options: [{ value: 'auto', label: hasKey ? 'Haiku + Jev' : 'Haiku (Jev if added)' }, { value: 'haiku', label: 'Haiku only' }], onSelect: v => set('judge')(v === 'haiku' ? 'haiku' : 'auto') }),
            ...(shown.judge !== 'haiku'
              ? [field('key-field', <Input key="settings-key" placeholder={hasKey ? 'Key saved. Paste to replace' : 'Paste TypeSafe key'}
                  value={draft.key ?? ''} submitLabel="ok" onInput={set('key')} onSubmit={set('key')} />, 30)]
              : []),
            <Button key="settings-judge-test" variant="secondary" dimColor={tested?.ok === null} label={tested?.ok === null ? 'Testing…' : 'Test'}
              onPress={async () => {
                if (tested?.ok === null) return
                const run = ++judgeTestRun
                await update($, judgeTest, () => ({ ok: null, text: '' }))
                $.ui.invalidate('ui.render')
                const result = await testJudge($, shown.judge, draft.key ?? '')
                if (run !== judgeTestRun) return
                await update($, judgeTest, () => result)
                $.ui.invalidate('ui.render')
              }} />,
            ...(tested && tested.ok !== null
              ? [<Text key="settings-judge-result" color={tested.ok ? '#7fd49b' : '#ff8a80'}>{`${tested.ok ? '✓' : '✗'} ${tested.text}`}</Text>]
              : []),
]) : card === 'model' ? (bare ? [] : MODEL_CHOICES.map(c => (
            <Box key={`model-${c.value}`} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={26}>
              <Box flexDirection="row" gap={1} alignItems="center">
                <Button key={`settings-model-${c.value}`} plain label={`${shown.modelAuto === c.value ? '◉' : '○'} ${c.label}`} onPress={() => set('modelAuto')(c.value)} />
                {/* A warning in the cache countdown's yellow: this choice rarely pays. */}
                {c.tag ? <Text key={`model-tag-${c.value}`} color={YELLOW} bold>{`⚠ ${c.tag}`}</Text> : null}
              </Box>
              <Text dimColor wrap="wrap">{c.about}</Text>
            </Box>
          )).concat([
            // Which model writes a compaction's summary: a model choice, so it sits with the others.
            pick({ key: "settings-compact-with", label: "Compact with", value: shown.compactWith, options: [{ value: 'haiku', label: 'Haiku 5.5' }, { value: 'session', label: "Chat's model" }], onSelect: set('compactWith') }),
          ])) : card === 'handoff' ? (bare ? [] : [
            pick({ key: "settings-skill", label: "Handoff skill", value: shown.handoffSkill || '-', options: [
                { value: '-', label: 'effortless (built in)' },
                ...[...new Set([...(shown.handoffSkill ? [shown.handoffSkill] : []), ...skillNames])].map(name => ({ value: name, label: `/${name}` })),
              ], onSelect: v => set('handoffSkill')(v === '-' ? '' : v) }),
            pick({ key: "settings-swamp", label: "Compact alert at", value: shown.swampAt, options: SWAMP_STEPS.map(n => ({ value: String(n), label: `${n}%` })), onSelect: set('swampAt') }),
            pick({ key: "settings-handoff-button", label: "Handoff button", value: shown.handoffButton, options: [{ value: 'advised', label: 'When advised' }, { value: 'always', label: 'Always' }], onSelect: set('handoffButton') }),
            pick({ key: "settings-auto-handoff", label: "Auto handoff", value: shown.autoHandoff, options: AUTO_HANDOFF_STEPS.map(s => ({ value: s, label: s === 'off' ? 'Off' : `At ${s}%` })), onSelect: set('autoHandoff') }),
            ...alertToggles,
]) : [
            ...(bare
              ? []
              : [
                  pick({ key: "settings-layout", label: "Look", value: shown.layout, options: [{ value: 'default', label: 'Dashboard' }, { value: 'minimal', label: 'Minimal' }], onSelect: set('layout') }),
                  pick({ key: "settings-appearance", label: "Appearance", value: shown.appearance, options: [{ value: 'auto', label: 'Match Claude Code' }, { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }], onSelect: set('appearance') }),
                  pick({ key: "settings-theme", label: "Theme", value: shown.theme, options: [{ value: 'violet', label: 'Violet' }, { value: 'orange', label: 'Claude orange' }, { value: 'rose', label: 'Cherry blossom' }], onSelect: set('theme') }),
                ]),
            ...toggles,
            ...(bare ? [] : [uninstallButton($, themedEls($.ui.resolve(e)))]),
]}
              </Box>
            </Box>
          )}
        </Box>
      )
    }
    // A handoff written by a turn, or by an auto handoff, waiting for the person: its start, and the press that clears (or copies). Before
    // every band but the settings panel: hidden, nothing would go on with it.
    if (handoffPhase === 'ready') {
      const start = handoffStart(handoffText ?? '')
      const pressed = handoffGoAsked === handoffGen
      const goLabel = pressed ? 'Going on…' : handoffThen === 'copy' ? 'Copy' : handoffThen === 'confirm' ? 'Clear & wait' : 'Clear & carry on'
      const controls = [
        <Button key="handoff-ready-go" variant="primary" label={goLabel} onPress={() => { $.ui.toast(`effortless: ${goReadyHandoff($)}`) }} />,
        <Button key="handoff-ready-off" plain role="dismiss" label="✕" onPress={() => callOffHandoff($)} />,
      ]
      const words = `${handoffAutoWritten !== undefined ? 'Written while you were away' : 'Written'}. Check its start: ${start}`
      if (e.surface === 'terminal') return terminalPanel($, e, 'handoff-ready', '⇥ Handoff ready', words, controls)
      return (
        <Box key="handoff-ready" position="relative" flexDirection="row" alignItems="center" paddingX={1} overflow="hidden"
          backgroundColor={BRAND_BG} borderStyle="round" borderColor={BRAND_EDGE}>
          <Box key="handoff-ready-words" position="relative" flexDirection="row" gap={1} flexShrink={1} minWidth={0}>
            <Text color={ACCENT} bold wrap="truncate">
              ⇥ Handoff ready
            </Text>
            <Text key="handoff-ready-what" dimColor wrap="truncate">
              {words}
            </Text>
          </Box>
          <Box flexGrow={1} minWidth={28} />
          <Box key="handoff-ready-actions" position="absolute" top={0} right={1} bottom={0} flexDirection="row" gap={1} alignItems="center">
            {controls}
          </Box>
        </Box>
      )
    }
    // The handoff bar: quick or full, then what follows, and a line saying what that does. Opened by ⇥ or the swamp
    // band's Handoff; Go keeps the choice for next time. Enter presses Go once the bar holds the keyboard.
    // The compact bar: an optional note for the summary, then Compact (or Enter).
    // What the bands and cards below look at, asked for at once: each read is a round trip to the host, and asked one
    // after another they took most of a slow draw. Conditional reads stay where they are. A band shown higher up leaves
    // the rest unawaited, so their failures are caught here; the awaits below still see them.
    // The one that took longest by the time the draw ends goes in a slow draw's line.
    const early = <T,>(name: string, p: Promise<T>) => {
      const askedAt = performance.now()
      const settled = () => {
        const took = performance.now() - askedAt
        if (slowest === undefined) slowest = { name, ms: took, fastest: took }
        else slowest = { ...(took > slowest.ms ? { name, ms: took } : { name: slowest.name, ms: slowest.ms }), fastest: Math.min(slowest.fastest, took) }
      }
      p.then(settled, settled)
      return p
    }
    const desk = e.surface !== 'terminal'
    const at = {
      compactAsk: desk ? early('compactAsk', read($, compactAsk)) : null,
      autoHandoffAsk: early('autoHandoffAsk', read($, autoHandoffAsk)),
      handoffPick: early('handoffPick', read($, handoffPick)),
      setupStep: early('setupStep', read($, setupStep)),
      judgeDown: early('judgeDown', read($, judgeDown)),
      judgeDownHidden: early('judgeDownHidden', read($, judgeDownHidden)),
      hot: early('hot', read($, hot)),
      updateCard: desk ? early('updateCard', read($, updateCard)) : null,
      handoffCard: desk ? early('handoffCard', read($, handoffCard)) : null,
      isCompacting: early('isCompacting', read($, isCompacting)),
      cacheLeft: early('cacheLeft', read($, cacheLeft)),
      swamped: early('swamped', read($, swamped)),
      swampHiddenAt: early('swampHiddenAt', read($, swampHiddenAt)),
    }
    if (at.compactAsk && (await at.compactAsk)) {
      const { Input } = themedEls($.ui.resolve(e))
      const go = () => compactCold($, compactNote)
      const nowCompact = await $.clock.now()
      // One redraw once the fade is over, to drop its layer.
      if (nowCompact - compactOpenedAt < COMPACT_FADE_MS) $.clock.after(COMPACT_FADE_MS + 150 - (nowCompact - compactOpenedAt), () => $.ui.invalidate('ui.render'))
      return (
        <Box key="compact-bar" position="relative" flexDirection="row" alignItems="center" paddingX={1} overflow="hidden"
          backgroundColor={BRAND_BG} borderStyle="round" borderColor={BRAND_EDGE}>
          <Box key="compact-art" position="absolute" top={-1} right={0} bottom={-1}>
            <Svg source={BRAND_SVG} alt="effortless" width={FROST_WIDTH * 2} height={FROST_HEIGHT * 2} />
          </Box>
          {/* Opening from the swamped band: its green fades out over the violet, then the entrance sweep. */}
          {nowCompact - compactOpenedAt < COMPACT_FADE_MS + 100 ? (
            <Box key="compact-fade" position="absolute" top={-1} left={0} right={0} bottom={-1}>
              <Svg source={compactFadeSvg(nowCompact - compactOpenedAt)} alt="" width={1600} height={240} />
            </Box>
          ) : null}
          {introLayer({ Box, Svg }, 'compact', await introShows($, 'compact'))}
          {/* One line, as tall as the bands: the name, then the field and the buttons on the right. */}
          <Box key="compact-words" position="relative" flexShrink={0}>
            {markTitle({ Box, Text, Svg }, 'compact-title', ACCENT, '✦ Compact')}
            <Box key="compact-switch-box" position="relative" flexShrink={0} marginLeft={1}>
              <Box position="absolute" top={0} left={0} />
              <Button key="compact-to-handoff" plain dimColor label="Handoff instead" onPress={async () => { await update($, compactAsk, () => false); await openHandoffBar($) }} />
            </Box>
          </Box>
          <Box key="compact-controls" position="relative" flexGrow={1} flexShrink={1} minWidth={0} flexDirection="row" justifyContent="flex-end" alignItems="center" gap={1}>
            <Box position="absolute" top={0} left={0} />
            {/* The field shows through a window anchored right: its own Enter hint (a submit button 12 px wide, 6 px
                after the field) is pushed past the window's right edge and clipped, whatever width the app gives the
                field. Three cells out, one cell of padding back: the field ends 2 px inside, the hint starts 4 px out. */}
            {/* The window reaches a row above and below the field (absolutely, so the bar stays one line): one line tall,
                it cut the field's focus ring off at the top and bottom. */}
            {/* It gives way before the Compact button does: in a narrow pane the field shrinks, the button stays. */}
            <Box key="compact-field" position="relative" width={48} minWidth={6} height={1} flexShrink={1}>
              <Box position="absolute" top={-1} bottom={-1} left={0} right={0} overflow="hidden">
                <Box position="absolute" top={0} bottom={0} right={-3} width={60} flexDirection="row" alignItems="center" justifyContent="flex-end" paddingRight={1}>
                  <Input key="compact-note" placeholder="Summary (optional)" submitLabel={'​'}
                      onInput={v => { compactNote = v }} onSubmit={v => { compactNote = v; void go() }} />
                </Box>
              </Box>
            </Box>
            {/* Compact with the Enter mark in it: a white pill drawn, the word in the app's font, the mark as Claude's prompt
                box draws its own, and a blank button over all three. A Button's label is text only, and ↵ there was a
                hairline. */}
            <Box key="compact-go-box" position="relative" flexShrink={0} flexDirection="row" alignItems="center">
              <Box width={GO_CELLS} height={1} flexShrink={0} />
              <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center">
                <Svg source={goPillSvg()} alt="Compact" width={GO_W} height={20} />
              </Box>
              <Box position="absolute" top={0} bottom={0} left={0} right={0} flexDirection="row" alignItems="center" justifyContent="center" gap={1}>
                <Text color="#141416">Compact</Text>
                <Svg source={enterSvg('#141416')} alt="Enter" width={14} height={14} />
              </Box>
              <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center">
                <Button key="compact-go" plain hover={{ backgroundColor: '#00000000' }} label={' '.repeat(GO_CELLS)} onPress={go} />
              </Box>
            </Box>
            <Box key="compact-close-box" position="relative" flexShrink={0}>
              <Box position="absolute" top={0} left={0} />
              <Button key="compact-close" plain label="✕" hover={{ backgroundColor: CARD_CLOSE_HOVER }} onPress={() => update($, compactAsk, () => false)} />
            </Box>
          </Box>
        </Box>
      )
    }
    // An auto handoff about to begin: what it will do, and a button to call it off before the countdown ends.
    const autoNow = await at.autoHandoffAsk
    if (autoNow) {
      const secs = Math.max(0, Math.ceil((autoNow.until - (await $.clock.now().catch(() => Date.now()))) / 1000))
      const words = `At ${autoNow.percent}% and idle: a quick handoff is written${secs ? ` in ${secs}s` : ''}, to clear and carry on when you are back.`
      const cancel = <Button key="auto-handoff-cancel" variant="primary" hotkey="n" label="Not now" onPress={() => callOffAutoHandoff($)} />
      if (e.surface === 'terminal') return terminalPanel($, e, 'auto-handoff', '⇥ Auto handoff', words, [cancel])
      return (
        <Box key="auto-handoff" position="relative" flexDirection="row" gap={1} alignItems="center" paddingX={1} overflow="hidden"
          backgroundColor={BRAND_BG} borderStyle="round" borderColor={BRAND_EDGE}>
          <Box flexShrink={0}>
            <Text color={ACCENT} bold wrap="truncate">⇥ Auto handoff</Text>
          </Box>
          <Box flexShrink={1} minWidth={0}>
            <Text key="auto-handoff-what" wrap="truncate">{words}</Text>
          </Box>
          {/* Room for Not now, which sits over the band's right end. */}
          <Box flexGrow={1} minWidth={11} flexShrink={0} />
          <Box key="auto-handoff-actions" position="absolute" top={0} right={1} bottom={0} flexDirection="row" gap={1} alignItems="center">
            {cancel}
          </Box>
        </Box>
      )
    }
    const choice = await at.handoffPick
    if (choice) {
      const setBar = (change: Partial<HandoffChoice>) => async () => {
        if (change.kind && change.kind !== choice.kind) kindFlipAt = await $.clock.now()
        await update($, handoffPick, () => ({ ...choice, ...change }))
        // The write alone redraws the bar; a full invalidate redraws the art too, which flickers.
      }
      const { Select } = themedEls($.ui.resolve(e))
      const what = handoffWhat(choice, config.handoffSkill)
      // Go is the one lit button: the picked kind is a quiet box, the other plain text. The app draws a hotkey's
      // letter faint on a grey button, so only the terminal gets letters there.
      const term = e.surface === 'terminal'
      const kindNow = await $.clock.now()
      const controls = [
        // Desktop: one switch with both words, the knob under the picked one (like Auto), each half a blank button.
        !term && Svg ? (
          <Box key="handoff-kind" position="relative" flexShrink={0} flexDirection="row" alignItems="center">
            <Box width={KIND_CELLS * 2} height={1} flexShrink={0} />
            <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center">
              <Svg source={kindSwitchSvg(choice.kind, kindNow - kindFlipAt)} alt={choice.kind === 'full' ? 'Full handoff' : 'Quick handoff'} width={KIND_W} height={KIND_H} />
            </Box>
            <Box position="absolute" top={0} bottom={0} left={0} right={0} flexDirection="row" alignItems="center">
              {(['quick', 'full'] as const).map(k => (
                <Box key={`handoff-kind-${k}`} flexGrow={1} width={0} flexDirection="row" alignItems="center" justifyContent="center">
                  <Box flexShrink={0} width={2} alignItems="center"><Svg source={rowIconSvg(k, choice.kind === k ? '#141416' : DASH_DIM)} alt={k === 'quick' ? 'bolt' : 'pen'} width={14} height={14} /></Box>
                  <Text color={choice.kind === k ? '#141416' : DASH_DIM}>{k === 'quick' ? 'Quick' : 'Full'}</Text>
                </Box>
              ))}
            </Box>
            <Box position="absolute" top={0} bottom={0} left={0} right={0} flexDirection="row" alignItems="center">
              {(['quick', 'full'] as const).map(k => (
                <Box key={`handoff-kind-hit-${k}`} flexGrow={1} width={0} justifyContent="center">
                  <Button key={`handoff-${k}`} plain hover={{ backgroundColor: '#00000000' }} label={' '.repeat(KIND_CELLS)} onPress={setBar({ kind: k })} />
                </Box>
              ))}
            </Box>
          </Box>
        ) : null,
        term || !Svg ? (choice.kind === 'quick' ? (
          <Button key="handoff-quick" hotkey={term ? 'q' : undefined} variant="secondary" label="Quick" onPress={setBar({ kind: 'quick' })} />
        ) : (
          <Button key="handoff-quick" hotkey={term ? 'q' : undefined} plain dimColor label="Quick" onPress={setBar({ kind: 'quick' })} />
        )) : null,
        term || !Svg ? (choice.kind === 'full' ? (
          <Button key="handoff-full" hotkey={term ? 'f' : undefined} variant="secondary" label="Full" onPress={setBar({ kind: 'full' })} />
        ) : (
          <Button key="handoff-full" hotkey={term ? 'f' : undefined} plain dimColor label="Full" onPress={setBar({ kind: 'full' })} />
        )) : null,
        <Select key="handoff-after" value={choice.after}
          options={[
            { value: 'continue', label: 'Clear & carry on' },
            { value: 'confirm', label: 'Clear & wait' },
            { value: 'copy', label: 'Keep chat & copy' },
          ]}
          onSelect={v => setBar({ after: v as HandoffAfter })()} />,
        <Button key="handoff-go" variant="primary" autoFocus label="Go" onPress={() => goHandoff($, choice)} />,
        <Button key="handoff-close" plain role="dismiss" label="✕" onPress={() => closeHandoffBar($)} />,
      ]
      // The terminal says all of it; the desktop bar only what the picked kind does: the dropdown beside it already
      // says what happens after.
      // Haiku's reason for a fresh chat, when it gave one, goes first: the minimal footer has no room to say it.
      const advice = await adviceShown($)
      const said = e.surface === 'terminal' ? `${what.by}. ${what.then}` : choice.kind === 'full' ? (config.handoffSkill ? `/${config.handoffSkill}` : 'Saves HANDOFF.md') : 'A few seconds'
      const line = advice ? `Handoff would suit: ${advice.replace(/[.。\s]+$/, '')}. ${said}` : said
      if (e.surface === 'terminal') return terminalPanel($, e, 'handoff-bar', '⇥ Handoff', line, controls)
      return (
        // The art is a still image here: an animated one sits in a frame the app rebuilds on every redraw, and the bar
        // redraws on every choice. The title over the line on what happens, on the left; the controls on the right in
        // their own absolute layer, drawn last: the app draws anything in the flow under the absolute art, where it takes
        // no clicks.
        <Box key="handoff-bar" position="relative" flexDirection="row" alignItems="center" paddingX={1} overflow="hidden"
          backgroundColor={BRAND_BG} borderStyle="round" borderColor={BRAND_EDGE}>
          <Box key="handoff-art" position="absolute" top={-1} right={0} bottom={-1}>
            <Svg source={BRAND_SVG} alt="effortless" width={FROST_WIDTH * 2} height={FROST_HEIGHT * 2} />
          </Box>
          {/* The entrance as the bar opens, only then: a choice redraws the bar. */}
          {introLayer({ Box, Svg }, 'handoff', await introShows($, 'handoff'))}
          {/* One line: the name, then what the picked kind does, dim. */}
          <Box key="handoff-words" position="relative" flexDirection="row" gap={1} flexShrink={1} minWidth={0}>
            <Text color={ACCENT} bold wrap="truncate">
              ⇥ Handoff
            </Text>
            <Text key="handoff-what" dimColor wrap="truncate">
              {line}
            </Text>
          </Box>
          <Box flexGrow={1} minWidth={48} />
          <Box key="handoff-actions" position="absolute" top={0} right={1} bottom={0} flexDirection="row" gap={1} alignItems="center">
            {!term ? <Button key="handoff-to-compact" plain dimColor label="Compact instead" onPress={async () => { await closeHandoffBar($); await openCompact($, e) }} /> : null}
            {controls}
          </Box>
        </Box>
      )
    }
    // The setup guide, one step at a time: the judge (and only what that judge needs), the lean, the handoff, the
    // footer, then a word on what else is there. The choices are saved together at Done or ✕ (see setupDraft).
    const step = await at.setupStep
    if (step) {
      const { Input, Select } = themedEls($.ui.resolve(e))
      const draft = await read($, setupDraft)
      const shown = setupShown(draft, config)
      const pick = (field: keyof SettingsDraft, value: string) => update($, setupDraft, d => ({ ...d, [field]: value }))
      const go = (to: SetupStep | null) => () => goSetup($, to)
      const back = setupBack(step)
      const counter = setupCounter(step)
      // The ✕ closes the guide without picking: until a judge is picked the footer keeps offering "Setup".
      const nav = (forward: unknown) => [
        ...(back ? [<Button key="setup-back" plain dimColor label="Back" onPress={go(back)} />] : []),
        forward,
        <Button key="setup-close" plain role="dismiss" label="✕" onPress={() => closeSetup($)} />,
      ]
      const nextButton = <Button key="setup-next" variant="primary" label="Next" onPress={go(setupNext(step))} />
      // The title over one line of words on the left, the controls on the right. The controls are their own absolute
      // layer, drawn last: the app draws anything in the flow under the absolute art, where it takes no clicks
      // (position="relative" does not lift it). The spacer keeps the words clear of them; room is their width in
      // columns. The art is still: every click redraws the band.
      const band = (words: unknown, room: number, controls: unknown[]) => e.surface === 'terminal' ? (
        terminalPanel($, e, 'setup', counter ? `✦ effortless setup  ${counter}` : '✦ effortless setup', words, controls)
      ) : (
        <Box key="setup" position="relative" flexDirection="row" alignItems="center" paddingX={1} overflow="hidden"
          backgroundColor={BRAND_BG} borderStyle="round" borderColor={BRAND_EDGE}>
          <Box key="setup-art" position="absolute" top={-1} right={0} bottom={-1}>
            <Svg source={BRAND_SVG} alt="effortless" width={FROST_WIDTH * 2} height={FROST_HEIGHT * 2} />
          </Box>
          <Box key="setup-words" position="relative" flexDirection="column" flexShrink={1} minWidth={0}>
            <Text color={ACCENT} bold wrap="truncate">
              {counter ? `✦ effortless setup  ${counter}` : '✦ effortless setup'}
            </Text>
            {typeof words === 'string' ? <Text key="setup-what" wrap="truncate">{words}</Text> : words}
          </Box>
          <Box flexGrow={1} minWidth={room} />
          <Box key="setup-actions" position="absolute" top={0} right={1} bottom={0} flexDirection="row" gap={1} alignItems="center">
            {controls}
          </Box>
        </Box>
      )
      if (step === 'pick')
        return band('Haiku judges. Add Jev too?', 62, [
          // Haiku first and filled: it needs no key. Jev is the optional faster one; with a key, it is tried first and
          // Haiku stands in whenever it does not answer. Each mark sits tight against its own button.
          <Box key="pick-haiku" flexDirection="row" gap={1} alignItems="center">
            <Svg source={CLAUDE_MARK} alt="Claude" width={16} height={16} />
            <Button key="setup-haiku" variant="primary" label="Just Haiku (no key)" onPress={() => pickJudge($, 'haiku')} />
          </Box>,
          <Box key="pick-jev" flexDirection="row" gap={1} alignItems="center">
            <Svg source={TYPESAFE_MARK} alt="TypeSafe" width={12} height={18} />
            <Button key="setup-jev" variant="secondary" label="Add Jev (needs a key)" onPress={() => pickJudge($, 'jev')} />
          </Box>,
          ...nav(
            <Button key="setup-skip" plain dimColor label="Skip" onPress={async () => {
              await markSetupDone($)
              await goSetup($, 'lean')
            }} />,
          ),
        ])
      if (step === 'jev')
        return band('Key from typesafe.ai:', 52, [
          <Box key="key-field" width={30} flexShrink={1}>
            <Input key="setup-key" placeholder="TypeSafe key" value={draft.key ?? ''} submitLabel="Save"
              onInput={(v: string) => pick('key', v)}
              onSubmit={async (v: string) => {
                if (!v.trim()) return
                await update($, setupDraft, d => ({ ...d, key: undefined }))
                await saveJevKey($, v, false)
                await goSetup($, 'lean')
              }} />
          </Box>,
          ...nav(<Button key="setup-skip" plain label="Skip" onPress={go('lean')} />),
        ])
      if (step === 'lean') {
        // Five stops, the marker on the one picked. The track is lit in purple from the middle out to the marker, so it
        // shows which way it leans, and the words name the stop and say what it does.
        const lean = shown.bias
        const track: unknown[] = []
        for (const n of [-2, -1, 0, 1, 2]) {
          if (n > -2) {
            const lit = lean > 0 ? n > 0 && n <= lean : lean < 0 ? n <= 0 && n > lean : false
            track.push(lit ? <Text key={`t${n}`} color={ACCENT}>──</Text> : <Text key={`t${n}`} dimColor>──</Text>)
          }
          track.push(<Button key={`setup-bias${n + 2}`} plain label={n === lean ? '◉' : '○'} onPress={() => pick('bias', String(n))} />)
        }
        const [name, does] = LEAN_STOPS[lean + 2]
        const side = (label: string, lit: boolean) =>
          lit ? <Text key={label} color={ACCENT}>{label}</Text> : <Text key={label} dimColor>{label}</Text>
        return band(
          <Box key="setup-what" flexDirection="row" flexShrink={1} minWidth={0}>
            <Text color={ACCENT} bold wrap="truncate">{`${name}: `}</Text>
            <Text wrap="truncate">{does}</Text>
          </Box>,
          62,
          [
            side('Cheaper', lean < 0),
            <Box key="track" flexDirection="row" alignItems="center">
              {track}
            </Box>,
            side('Smarter', lean > 0),
            ...nav(nextButton),
          ],
        )
      }
      if (step === 'handoff') {
        const skillNames = await read($, installedSkills)
        return band('Who writes a Full ⇥ handoff?', 48, [
          <Select key="setup-skill" value={shown.handoffSkill || '-'}
            options={[
              { value: '-', label: 'effortless (built in)' },
              ...[...new Set([...(shown.handoffSkill ? [shown.handoffSkill] : []), ...skillNames])].map(name => ({ value: name, label: `/${name}` })),
            ]}
            onSelect={(v: string) => pick('handoffSkill', v === '-' ? '' : v)} />,
          ...nav(nextButton),
        ])
      }
      if (step === 'look') {
        // Match Claude Code is the default; the other two fix it. The choice shows at once.
        const mode = shown.appearance
        return band('Dark or light panels?', 56, [
          ...(['auto', 'dark', 'light'] as const).map(value => (
            <Button key={`setup-look-${value}`} plain label={`${mode === value ? '◉' : '○'} ${{ auto: 'Match Claude Code', dark: 'Dark', light: 'Light' }[value]}`} onPress={() => pick('appearance', value)} />
          )),
          ...nav(nextButton),
        ])
      }
      return band('⏻ Auto on or off. ⚙ all settings. Auto pauses on Fable 5.1.', 24, [
        ...nav(<Button key="setup-done" variant="primary" autoFocus label="Done" onPress={() => finishSetup($)} />),
      ])
    }
    // The judge the person picked is failing: Haiku stands in until it works again.
    const downReason = await at.judgeDown
    const closedFor = await at.judgeDownHidden
    if (downReason && !config.hide.includes('down') && (!closedFor || failureKind(downReason) !== failureKind(closedFor))) {
      if (e.surface === 'terminal')
        return terminalBand($, e, {
          key: 'down', kind: 'down', color: SLATE, bg: SLATE_BG, edge: SLATE_EDGE, title: 'Judge down',
          detail: `${downReason}. Haiku stands in.`,
          buttons: [
            <Button key="down-settings" variant="primary" hotkey="s" label="Settings" onPress={() => openPluginSettings($)} />,
            <Button key="down-close" plain role="dismiss" label="✕" onPress={() => update($, judgeDownHidden, () => downReason)} />,
          ],
        })
      return (
        <Box key="down" position="relative" flexDirection="row" gap={1} alignItems="center" paddingX={1} overflow="hidden"
          backgroundColor={SLATE_BG} borderStyle="round" borderColor={SLATE_EDGE}>
          <Box key="down-art" position="absolute" top={-1} right={0} bottom={-1}>
            <Svg source={DOWN_SVG} alt="judge down" width={FROST_WIDTH} height={FROST_HEIGHT} />
          </Box>
          {introLayer({ Box, Svg }, 'down', await introShows($, 'down'), '#7d8aa8', '#e6ecf8')}
          <Box flexShrink={0}>
            <Text color={SLATE} bold wrap="truncate">
              ✦ Judge down
            </Text>
          </Box>
          <Text wrap="truncate">{`${downReason}. Haiku stands in.`}</Text>
          <Box flexGrow={1} minWidth={30} />
          <Box key="down-actions" position="absolute" top={0} right={1} bottom={0} flexDirection="row" gap={1} alignItems="center">
            <Button key="down-settings" variant="primary" label="Open settings" onPress={() => openPluginSettings($)} />
            <Button key="down-close" plain role="dismiss" label="✕" onPress={() => update($, judgeDownHidden, () => downReason)} />
          </Box>
        </Box>
      )
    }
    // A usage limit is close: Save mode keeps Auto at medium or below until it resets.
    const heat = await at.hot
    if (heat && !config.hide.includes('hot') && hotVisible(heat, await hotClosedNow($))) {
      const saving = (await read($, saveUntil)) !== null
      const window = heat.kind === 'five_hour' ? '5h' : 'weekly'
      const resets = resetLabel(heat.resetsAt, await $.clock.now())
      if (e.surface === 'terminal')
        return terminalBand($, e, {
          key: 'hot', kind: 'hot', color: EMBER, bg: EMBER_BG, edge: EMBER_EDGE, title: 'Running hot',
          detail: `${Math.round(heat.percent)}% of your ${window} limit used${resets ? ` · resets ${resets}` : ''}`,
          buttons: [
            <Button key="hot-save" variant="primary" hotkey="s" label={saving ? 'Save mode on' : 'Save mode'}
              onPress={async () => { $.ui.toast(`effortless: ${await toggleSave($)}`) }} />,
            <Button key="hot-close" plain role="dismiss" label="✕" onPress={() => closeHot($, heat)} />,
          ],
        })
      return (
        <Box key="hot" position="relative" flexDirection="row" gap={1} alignItems="center" paddingX={1} overflow="hidden"
          backgroundColor={EMBER_BG} borderStyle="round" borderColor={EMBER_EDGE}>
          <Box key="ember" position="absolute" top={-1} right={0} bottom={-1}>
            <Svg source={EMBER_SVG} alt="embers" width={FROST_WIDTH} height={FROST_HEIGHT} />
          </Box>
          {introLayer({ Box, Svg }, 'hot', await introShows($, 'hot'), EMBER, '#ffd2a8')}
          <Box flexShrink={0}>
            <Text color={EMBER} bold wrap="truncate">
              ✦ Running hot
            </Text>
          </Box>
          <Text wrap="truncate">{`${Math.round(heat.percent)}% of your ${window} limit used${resets ? ` · resets ${resets}` : ''}`}</Text>
          <Box flexGrow={1} minWidth={30} />
          <Box key="hot-actions" position="absolute" top={0} right={1} bottom={0} flexDirection="row" gap={1} alignItems="center">
            <Button
              key="hot-save"
              variant="primary"
              label={saving ? 'Save mode on' : 'Save mode'}
              onPress={async () => {
                $.ui.toast(`effortless: ${await toggleSave($)}`)
              }}
            />
            <Button key="hot-close" plain role="dismiss" label="✕" onPress={() => closeHot($, heat)} />
          </Box>
        </Box>
      )
    }
    // A handoff or compact running or just done: said above the prompt, where it is seen at once.
    // A new version: offered, updating, or just updated (gone after UPDATED_CARD_MS or ✕). Desktop only; the terminal
    // has /effortless update.
    const mayBeSaved = Date.now() - loadedAt < SAVED_ASK_MS || Date.now() - savedHereAt < SAVED_ASK_MS
    // Read only shortly after a load or a save; an answer that comes later still shows the card (showSavedCard).
    if (mayBeSaved) askSavedAt($)
    if (savedCard !== 0) return savedCardTree($, e)
    const upd = at.updateCard ? await at.updateCard : null
    if (upd && !(upd.stage === 'done' && (await $.clock.now()) - upd.at >= UPDATED_CARD_MS)) return updateCardTree($, e, upd)
    const compactNow = at.handoffCard ? await compactCard($, !!e.props.isWorking, at.handoffCard) : null
    if (compactNow)
      return handoffCardTree($, e, compactNow, undefined,
        !cardRunning(compactNow.kind) ? () => update($, handoffCard, card => (card && !cardRunning(card.kind) ? null : card)) : undefined)
    // The cache went cold: the next message rereads the whole chat at full price. Only worth a band on a big chat.
    const compacting = await at.isCompacting
    const coldTokens = compacting ? null : await coldWorth($, at.cacheLeft)
    if (coldTokens !== null) {
      // The slot the app gives the band is narrower than it was (it has a frame of its own now): the long line ended in
      // an ellipsis in front of the buttons, so a narrow band says the same in fewer words.
      const narrow = typeof e.props.bodyColumns === 'number' && e.props.bodyColumns < 115
      const line = narrow ? `Rereads ${kTokens(coldTokens)} tokens at full price.` : `Next message rereads ${kTokens(coldTokens)} tokens at full price.`
      if (e.surface === 'terminal')
        return terminalBand($, e, {
          key: 'cold', kind: 'cold', color: ICE, bg: ICE_BG, edge: ICE_EDGE, title: 'Chat went cold',
          detail: `${line} Hand off or compact first.`,
          buttons: [
            <Button key="cold-hide" plain hotkey="n" label="Not now" onPress={() => update($, isColdHidden, () => true)} />,
            <Button key="cold-compact" hotkey="c" label="Compact" onPress={() => openCompact($, e)} />,
            <Button key="cold-handoff" variant="primary" hotkey="h" label="Handoff" onPress={() => openHandoffBar($)} />,
          ],
        })
      // The art is a backdrop: an absolutely placed layer behind the right side, so the words and buttons sit on it.
      return (
        <Box
          key="cold"
          position="relative"
          flexDirection="row"
          gap={1}
          alignItems="center"
          paddingX={1}
          overflow="hidden"
          backgroundColor={ICE_BG}
          borderStyle="round"
          borderColor={ICE_EDGE}
        >
          {/* Taller than the band and clipped by it, so the frost reaches every edge on the right. */}
          <Box key="frost" position="absolute" top={-1} right={0} bottom={-1}>
            <Svg source={FROST_SVG} alt="frost" width={FROST_WIDTH} height={FROST_HEIGHT} />
          </Box>
          <Box key="cold-glow" position="absolute" top={0} left={0} right={0} bottom={0}>
            <Svg source={inPhase(coldGlowSvg(), (await $.clock.now()) % COLD_GLOW_MS)} alt="cold glow" width={AUTO_GLOW_W} height={AUTO_GLOW_H} />
          </Box>
          {introLayer({ Box, Svg }, 'cold', await introShows($, 'cold'), ICE, '#cfeeff')}
          <Box flexShrink={0}>
            <Text color={ICE} bold wrap="truncate">
              ✦ Chat went cold
            </Text>
          </Box>
          <Text wrap="truncate">{line}</Text>
          {/* Room for the buttons, which sit in their own layer after the frost so they are drawn on top of it. */}
          <Box flexGrow={1} minWidth={34} />
          <Box key="cold-actions" position="absolute" top={0} right={1} bottom={0} flexDirection="row" gap={1} alignItems="center">
            <Button key="cold-hide" plain label="Not now" onPress={() => update($, isColdHidden, () => true)} />
            <Button key="cold-compact" variant="secondary" label="Compact" onPress={() => openCompact($, e)} />
            <Button key="cold-handoff" variant="primary" label="Handoff" onPress={() => openHandoffBar($)} />
          </Box>
        </Box>
      )
    }
    // The context is swamped: every message re-reads all of it. Compact or hand off, right here.
    const swampTokens = await at.swamped
    const hiddenAt = await at.swampHiddenAt
    if (swampTokens !== null && !config.hide.includes('swamp') && !chatBusy() && !compacting && (hiddenAt === null || swampTokens >= hiddenAt + SWAMP_REGROW)) {
      const handing = (await read($, handoffStage)) !== null
      if (e.surface === 'terminal')
        return terminalBand($, e, {
          key: 'swamp', kind: 'swamp', color: BOG, bg: BOG_BG, edge: BOG_EDGE, title: 'Chat is getting swamped',
          detail: `${Math.round(swampTokens / 1000)}k tokens${lastContext && lastContext.window ? ` (${Math.round(lastContext.percent)}% of context)` : ''} re-read every message.`,
          buttons: [
            <Button key="swamp-compact" variant="primary" label="Compact" onPress={() => openCompact($, e)} />,
            <Button key="swamp-handoff" label={handing ? 'Handing off…' : 'Handoff'} onPress={() => openHandoffBar($)} />,
            <Button key="swamp-close" plain role="dismiss" label="✕" onPress={() => update($, swampHiddenAt, () => swampTokens)} />,
          ],
        })
      return (
        <Box
          key="swamp"
          position="relative"
          flexDirection="row"
          gap={1}
          alignItems="center"
          paddingX={1}
          overflow="hidden"
          backgroundColor={BOG_BG}
          borderStyle="round"
          borderColor={BOG_EDGE}
        >
          <Box key="bog" position="absolute" top={-1} right={0} bottom={-1}>
            <Svg source={SWAMP_SVG} alt="swamp" width={FROST_WIDTH} height={FROST_HEIGHT} />
          </Box>
          {introLayer({ Box, Svg }, 'swamp', await introShows($, 'swamp'), '#6f9a4f', '#d6ecc2')}
          <Box flexShrink={0}>
            <Text color={BOG} bold wrap="truncate">
              ✦ Chat is getting swamped
            </Text>
          </Box>
          {/* How full the context is, as a ring and a figure: the tokens alone do not say how close the limit is. */}
          {lastContext && lastContext.window ? (
            <Box key="swamp-ring" flexShrink={0} flexDirection="row" gap={1} alignItems="center">
              <Svg source={ringSvg(lastContext.percent, BOG)} alt={`${Math.round(lastContext.percent)}% of context`} width={16} height={16} />
              <Text color={BOG}>{`${Math.round(lastContext.percent)}%`}</Text>
            </Box>
          ) : null}
          <Text wrap="truncate">
            {`${Math.round(swampTokens / 1000)}k tokens re-read every message.`}
          </Text>
          <Box flexGrow={1} minWidth={34} />
          <Box key="swamp-actions" position="absolute" top={0} right={1} bottom={0} flexDirection="row" gap={1} alignItems="center">
            <Button key="swamp-compact" variant="primary" label="Compact" onPress={() => openCompact($, e)} />
            <Button key="swamp-handoff" label={handing ? 'Handing off…' : 'Handoff'} onPress={() => openHandoffBar($)} />
            <Button key="swamp-close" plain role="dismiss" label="✕" onPress={() => update($, swampHiddenAt, () => swampTokens)} />
          </Box>
        </Box>
      )
    }
    // At rest: the dashboard, unless the person picked the minimal look (the footer's buttons, no band).
    restAt = performance.now()
    if (config.layout === 'default') {
      if (e.surface === 'terminal') return dashboardBand($, e)
      const { question } = await effortRows($, e)
      const dash = await dashboardBand($, e)
      return question ? (
        <Box key="dash-col" flexDirection="column">
          {question}
          {dash}
        </Box>
      ) : dash
    }
    // The minimal look draws no dashboard: mark the rest here, so the next band plays its entrance.
    introKind = 'rest'
    const { question, rows } = await effortRows($, e)
    if (e.surface !== 'terminal') return question ?? (handed = next(e))
    return rows
    } catch (error) {
      drawFailed = true
      lastRenderError = (error instanceof Error ? error.message : String(error)).slice(0, 300)
      return (handed = next(e))
    } finally {
      if (glowReadAt !== null) {
        drawLead = drawLead * 0.7 + Math.min(150, Date.now() - glowReadAt + 16) * 0.3
        glowReadAt = null
      }
    }
    } catch (error) {
      // Anything thrown before the inner try (or by it, past its catch) goes out as it did; it only marks the draw failed.
      drawFailed = true
      throw error
    } finally {
      // The time includes the app's own draw, where this call handed on to it; its failure is the app's, not rethrown here.
      const builtAt = performance.now()
      if (handed) await handed.catch(() => { drawFailed = true })
      drawsInFlight -= 1
      // How long the draws take, for the draws a load makes: the timing log says where a slow start goes.
      // Kept: a failed draw, the first five of a surface, any slow draw (200 ms), and any draw after a long quiet.
      const endedAt = performance.now()
      const tookMs = Math.round(endedAt - drawStartedAt)
      if (drawLogged(drawsSoFar, tookMs, Math.round(sinceLastAsk), drawFailed)) {
        const iso = new Date().toISOString()
        const session = loadedSession
        if (tookMs < 200) timingAdd(drawLine(iso, session, tookMs, sinceLastAsk, drawFailed))
        else {
          // A slow draw also says where its time went (DrawSteps). The ping is not awaited by the draw: a host that never
          // answers must not hold it, and the line is then not written.
          const steps = {
            restore: restoreMs,
            ask: askMs,
            build: Math.max(0, builtAt - drawStartedAt - restoreMs - askMs),
            app: endedAt - builtAt,
            ...(restAt === undefined ? {} : { bands: Math.max(0, restAt - drawStartedAt - restoreMs - askMs) }),
            ...(firstMs === undefined ? {} : { first: firstMs }),
            ...(slowest === undefined ? {} : { slowest }),
            overlap: overlapAtStart + (drawSerial - serialAtStart - 1),
          }
          const pingStartedAt = performance.now()
          void (async () => { await $.clock.now() })()
            .catch(() => undefined)
            .then(() => timingAdd(drawLine(iso, session, tookMs, sinceLastAsk, drawFailed, { ...steps, ping: performance.now() - pingStartedAt })))
            .catch(() => undefined)
        }
      }
    }
    })(pass)
    if (handedOn) return own
    if (own === null || own === undefined) return nextBeneath(e)
    // A failure beneath, thrown or refused, leaves the band as it is; so does one in putting the two together.
    try {
      const below = await Promise.resolve()
        .then(() => nextBeneath(e))
        .catch(() => null)
      if (below === null || below === undefined) return own
      const { Box } = $.ui.resolve(e)
      return (
        <Box key="effortless-stack" flexDirection="column">
          {own}
          {below}
        </Box>
      )
    } catch {
      return own
    }
  })
}
