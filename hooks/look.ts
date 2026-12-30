// How effortless looks: its colours, and every picture it draws. Plain functions with no engine in them; hooks/parts.tsx
// builds the bands of them, and tests/look.test.ts reads what they draw.
//
// One figure runs through all of it, the chart of dots: a row a model, the strongest on top, and a column an effort, the
// deepest on the right. The lit dot is where the chat runs, in the colour of its effort: blue where it is light, violet,
// and pink where it is deepest; with Claude Code's ultracode on, in every colour at once. Else a band at rest is grey with
// the one accent, for what is picked and for the way on.
// What opens over it (the settings, the guide, the bars) stands in a deep shade of the accent,
// and a band that tells something is whole in the colour of what it tells: its face, its border, its mark and its main
// button. In the desktop app, which lays each band on a card of its own, they go without a border, on the colour of that
// card: two cards, one in the other, read as one thick edge. One set to be light in a dark app, or dark in a light one,
// keeps both. No face is filled with a bright colour: a button has a thin wash of it, and the word on that carries the
// colour itself.
import type { Effort } from '../types'
import { EFFORTS } from './route'

/** The accents there are to pick; a fresh install has the first, the brand's own. */
export const THEMES = ['violet', 'orange', 'rose'] as const
export type ThemeName = (typeof THEMES)[number]

const DARK = {
  face: '#17161b', // the band
  card: '#252525', // the desktop app's own card, as it draws it (20.10767)
  edge: '#36343e', // its border
  line: '#3e3c47', // the short rules inside it
  lift: '#ffffff12', // the face of a button that is not the main one
  rim: '#ffffff1c', // its border
  trough: '#ffffff0a', // what the few there are to pick from lie in
  hi: '#f3f2f7', // values, and what is picked
  mid: '#aeabba', // labels, explanations, the quieter actions
  low: '#9b98a8', // what is not picked
  dot: '#8c8999', // a dot that is not lit
  off: '#43414d', // a tick past the reading, a dot out of reach
  tick: '#bfbccb', // a tick of the reading
  warn: '#ffb95a', // a reading that asks for attention
  fault: '#ff8775', // says something failed
}
const LIGHT: typeof DARK = {
  face: '#fcfbfe',
  card: '#f3f3f3',
  edge: '#d8d5e2',
  line: '#dedbe8',
  lift: '#ffffffb8',
  rim: '#231c3a26',
  trough: '#231c3a0c',
  hi: '#19171f',
  mid: '#5a5768',
  low: '#636071',
  dot: '#7c798a',
  off: '#cecbd9',
  tick: '#615e6f',
  warn: '#8a4e00',
  fault: '#ad2a1b',
}
/** A colour of its own a band can stand in: the word and the drawing, the face, the border. */
type Shade = readonly [on: string, face: string, edge: string]
/** What a band that tells something is whole in, for a dark band and for a light one. A cache gone cold is ice, a limit
 * close by an ember, a chat grown long jade, a failure coral. */
const TONES = {
  ice: [['#7fd6ff', '#0d1e29', '#29566e'], ['#05618d', '#eaf5fb', '#b2d7ea']],
  ember: [['#ffb95a', '#241809', '#6a4c1e'], ['#8a4e00', '#fdf3e3', '#ebcf9c']],
  jade: [['#72e2b4', '#0b211a', '#27624c'], ['#08674a', '#e8f6f0', '#acd8c6']],
  coral: [['#ff9382', '#281412', '#743a32'], ['#ad2a1b', '#fcedea', '#eebdb5']],
} as const
export type ToneName = keyof typeof TONES
export const TONE_NAMES = Object.keys(TONES) as ToneName[]
/** Each accent, for a dark band and for a light one. */
const ACCENTS: Record<ThemeName, readonly [dark: Shade, light: Shade]> = {
  violet: [['#a79cf7', '#211c38', '#4a3f80'], ['#5342d7', '#f4f1fe', '#cdc6f5']],
  orange: [['#f0a283', '#2a1b14', '#6a4231'], ['#9a4321', '#fcf2ed', '#eccdbf']],
  rose: [['#ffb3cc', '#2d1921', '#714151'], ['#a9285a', '#fdf0f4', '#f0c6d4']],
}

export const accentOf = (theme: ThemeName, isLight: boolean): string => ACCENTS[theme][isLight ? 1 : 0][0]

/** How deep each effort goes, as a colour, for a dark band and for a light one: the same in every accent, so that it can be
 * learnt. Beside each other they are told apart with either of the common kinds of colour blindness too. */
const LEVELS: Record<Effort, readonly [dark: string, light: string]> = {
  low: ['#5c98ac', '#387588'],
  medium: ['#418cf0', '#375fb2'],
  high: ['#b79dff', '#5f3fd8'],
  xhigh: ['#e681d4', '#8a209f'],
  max: ['#ff5496', '#ab0a5f'],
}
/** Every colour in turn: the effort in use while ultracode is on, whichever effort that is. On a light band the dots have
 * brighter ones than the letters, which must be read. */
const RAINBOW = {
  dark: ['#ff7c8a', '#ff9b52', '#eec743', '#5edb81', '#4cd1ee', '#82a8fe', '#d689f7'],
  light: ['#c61b46', '#ad4d04', '#8a6705', '#057d38', '#077291', '#305cd2', '#9236b5'],
  lightDots: ['#ee2356', '#d86102', '#ab8000', '#0c9d49', '#0392b9', '#4074fb', '#b143db'],
} as const

/** A colour as a band has it. `on`: words and drawings; `wash`: the face of its main button, and of what is picked; `rim`:
 * the border of that. */
export type Tone = { on: string; wash: string; rim: string; face: string; edge: string }
const toned = ([on, face, edge]: Shade, isLight: boolean): Tone => ({ on, wash: `${on}${isLight ? '1c' : '29'}`, rim: `${on}${isLight ? '59' : '57'}`, face, edge })
/** The greys of the band at rest, and `accent`: the colours of what opens over it, where it tells nothing in particular. */
export type Ink = typeof DARK & { on: string; isLight: boolean; accent: Tone }
export function inkOf(theme: ThemeName, isLight: boolean): Ink {
  const accent = toned(ACCENTS[theme][isLight ? 1 : 0], isLight)
  return { ...(isLight ? LIGHT : DARK), on: accent.on, isLight, accent }
}
let current = inkOf(THEMES[0], false)
/** The colours everything is drawn in now. */
export const ink = (): Ink => current
export const levelOn = (effort: Effort, isLight: boolean): string => LEVELS[effort][isLight ? 1 : 0]
export const levelColor = (effort: Effort): string => levelOn(effort, current.isLight)
/** The colour of a word's letter: the word goes through all of them, whatever its length. */
export const rainbowAt = (letter: number, letters: number, isLight = current.isLight): string => RAINBOW[isLight ? 'light' : 'dark'][Math.round((letter * 6) / Math.max(1, letters - 1))]!
export function setInk(theme: ThemeName, isLight: boolean): void {
  current = inkOf(theme, isLight)
}
/** The colours of a band that tells `name`; the accent's where it tells nothing. */
export function toneOf(name?: ToneName): Tone {
  return name ? toned(TONES[name][current.isLight ? 1 : 0], current.isLight) : current.accent
}

const n = (x: number) => +x.toFixed(2)
const svg = (width: number, height: number, body: string, css = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}">${css ? `<style>${css}</style>` : ''}${body}</svg>`
const disc = (x: number, y: number, r: number, fill: string, more = '') => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}"${more}/>`
const ring = (x: number, y: number, r: number, stroke: string, width: number, more = '') =>
  `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="none" stroke="${stroke}" stroke-width="${width}"${more}/>`
/** What is painted with this goes through every colour, from its upper left to its lower right; the picture holds allDef(). */
const ALL = 'url(#all)'
const allDef = () =>
  `<linearGradient id="all" x1=".12" y1=".12" x2=".88" y2=".88">${RAINBOW[current.isLight ? 'lightDots' : 'dark'].map((color, i) => `<stop offset="${n(i / 6)}" stop-color="${color}"/>`).join('')}</linearGradient>`
/** On a PC set to show less motion, the picture stands still; it says the same. */
const STILL = '@media (prefers-reduced-motion:reduce){*{animation:none !important}}'

/** A place on the chart. */
export type Spot = { row: number; col: number }
export type Chart = {
  /** How many models are in play: a row each. */
  rows: number
  /** Where the chat runs. None while nothing was picked yet, or on a model with no effort. */
  at?: Spot
  /** `hand`: the person's own pick, a ring. `judging`: a light runs over the dots. `moved`: it has just come from `from`. */
  state: 'auto' | 'hand' | 'judging' | 'moved'
  from?: Spot
  /** Seconds since the judging or the move began: a redraw goes on from there instead of starting over. */
  since?: number
  /** Ultracode is on: what is lit has every colour, not that of its effort. */
  isUltra?: boolean
}

const PITCH = 14
const LIT = 6
const DOT = 1.8
const TRAIL = 3
export const CHART_W = 4 * PITCH + 20
/** How long the light takes to get from one dot to the next one picked, and how long the old dot takes to go out. */
export const MOVE_S = 0.8
export const FADE_S = 2.4

export const chartHeight = (rows: number) => (rows - 1) * PITCH + (rows > 2 ? 16 : 20)

export function chartSvg({ rows, at, state, from, since = 0, isUltra = false }: Chart): string {
  const { dot } = current
  const colors = EFFORTS.map(levelColor)
  const left = 10
  const top = rows > 2 ? 8 : 10
  const X = (col: number) => left + col * PITCH
  const Y = (row: number) => top + row * PITCH
  const late = (s: number) => ` style="animation-delay:${n(s - since)}s"`
  const lit = at && (isUltra ? ALL : colors[at.col]!)
  let body = at && isUltra ? allDef() : ''
  let css = ''
  if (state === 'judging') {
    // The light runs from the left, a column 0.13 s after the one before it, once a second. The place the chat has until
    // the verdict is in keeps a ring.
    css = `.s{animation:s 1s linear infinite;transform-box:fill-box;transform-origin:center}@keyframes s{0%,100%{transform:scale(1);fill:${dot}}9%{transform:scale(2.9);fill:currentColor}48%{transform:scale(1);fill:${dot}}}${STILL}`
    for (let row = 0; row < rows; row++) for (let col = 0; col < 5; col++) body += disc(X(col), Y(row), DOT, dot, ` color="${colors[col]}" class="s"${late(col * 0.13)}`)
    if (at) body += ring(X(at.col), Y(at.row), LIT + 0.4, lit!, 1.1)
    return svg(CHART_W, chartHeight(rows), body, css)
  }
  const moved = state === 'moved' && at && from ? from : undefined
  // The dots before the lit one are lit small, each in its own colour, as a level meter's are.
  const isTrail = (row: number, col: number) => !!at && state !== 'hand' && row === at.row && col < at.col
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < 5; col++) {
      if (at && row === at.row && col === at.col) {
        // Till the light gets there, the place it goes to has the dot it had.
        if (moved) body += disc(X(col), Y(row), DOT, dot)
        continue
      }
      // The dot it came from is drawn as it ends up: only its going out makes it large.
      const goesOut = moved && row === moved.row && col === moved.col ? ` class="p"${late(0)}` : ''
      body += isTrail(row, col) ? disc(X(col), Y(row), TRAIL, colors[col]!, goesOut) : disc(X(col), Y(row), DOT, dot, goesOut)
    }
  if (!at) return svg(CHART_W, chartHeight(rows), body)
  const x = X(at.col)
  const y = Y(at.row)
  const on = lit!
  if (state === 'hand') body += ring(x, y, LIT - 1, on, 2)
  else if (moved) {
    // The light runs over from the old dot with a tail behind it and a ring goes out from where it lands. The old dot goes
    // out more slowly, so a glance a moment later still tells where the chat was.
    const x0 = X(moved.col)
    const y0 = Y(moved.row)
    const was = colors[moved.col]!
    const ease = 'cubic-bezier(.2,.8,.2,1)'
    css =
      `.g{animation:g ${MOVE_S}s ${ease} both}@keyframes g{0%{transform:translate(${n(x0 - x)}px,${n(y0 - y)}px)${isUltra ? '' : `;fill:${was}`}}45%,100%{transform:none}}` +
      `.l{animation:l ${MOVE_S}s ${ease} both;transform-origin:${n(x0)}px ${n(y0)}px}@keyframes l{0%{transform:scale(0);opacity:.55}45%{transform:none;opacity:.55}100%{transform:none;opacity:0}}` +
      `.o{animation:o ${MOVE_S}s ease-out both;transform-box:fill-box;transform-origin:center}@keyframes o{0%,38%{transform:scale(.8);opacity:0}46%{opacity:1}100%{transform:scale(${n((top - 0.6) / LIT)});opacity:0}}` +
      `.p{animation:p ${FADE_S}s ease-in both;transform-box:fill-box;transform-origin:center}@keyframes p{0%{fill:${was};transform:scale(${n(4 / (isTrail(moved.row, moved.col) ? TRAIL : DOT))})}100%{transform:none}}${STILL}`
    const angle = Math.atan2(y - y0, x - x0) + Math.PI / 2
    const dx = Math.cos(angle) * LIT * 0.8
    const dy = Math.sin(angle) * LIT * 0.8
    body +=
      `<path class="l"${late(0)} d="M${n(x0)} ${n(y0)}L${n(x + dx)} ${n(y + dy)}L${n(x - dx)} ${n(y - dy)}Z" fill="${on}" opacity="0"/>` +
      ring(x, y, LIT, on, 1.1, ` class="o"${late(0)} opacity="0"`) +
      disc(x, y, LIT, on, ` class="g"${late(0)}`)
  } else body += disc(x, y, LIT, on)
  return svg(CHART_W, chartHeight(rows), body, css)
}

/** What is left of a cache's lifetime when its countdown turns amber, and then red: 21 minutes and 6 of an hour. */
export const warnsAt = (lifetime: number) => (lifetime * 21) / 60
export const failsAt = (lifetime: number) => lifetime / 10
/** What `body` draws in currentColor turns amber and then red by itself, with no redraw. */
function warming(color: string, secondsLeft: number, lifetime: number, body: string): [body: string, css: string] {
  const t = current
  return [
    `<g color="${color}"><g class="a" style="animation-delay:${n(secondsLeft - warnsAt(lifetime))}s"><g class="b" style="animation-delay:${n(secondsLeft - failsAt(lifetime))}s">${body}</g></g></g>`,
    `.a{animation:a 1ms linear forwards}@keyframes a{to{color:${t.warn}}}.b{animation:b 1ms linear forwards}@keyframes b{to{color:${t.fault}}}`,
  ]
}

/** From one tick of a scale to the next: 6 whole dots of the screen at the zoom the app was measured at. */
const TICK = 3.8
export const scaleWidth = (ticks: number) => ticks * TICK - 1.9

/** A reading as a row of ticks, lit up to `share` (0 to 1). With `secondsLeft` of a `lifetime` it is a time running out: the
 * lit ones go out one by one, the last first, until none is left. */
export function scaleSvg(share: number, { ticks = 20, color, secondsLeft, lifetime = 0 }: { ticks?: number; color?: string; secondsLeft?: number; lifetime?: number } = {}): string {
  const t = current
  let lit = ''
  let rest = ''
  let css = ''
  for (let i = 0; i < ticks; i++) {
    const at = (i + 0.5) / ticks
    const bar = (more: string) => `<rect x="${n(i * TICK)}" y="1" width="1.9" height="6" rx=".6"${more}/>`
    if (at > share) rest += bar(` fill="${t.off}"`)
    else lit += bar(` fill="currentColor"${secondsLeft === undefined ? '' : ` class="t" style="animation-delay:${Math.round(secondsLeft - at * lifetime)}s"`}`)
  }
  if (secondsLeft === undefined) lit = `<g color="${color ?? t.tick}">${lit}</g>`
  else {
    ;[lit, css] = warming(t.tick, secondsLeft, lifetime, lit)
    css += `.t{animation:t 1ms linear forwards}@keyframes t{to{fill:${t.off}}}`
  }
  return svg(scaleWidth(ticks), 8, lit + rest, css)
}

// The countdown's digits, drawn: a picture cannot use the app's own typeface, and only a picture ticks without a redraw.
const DIGITS = [
  'M3 0C5 0 6 1.5 6 4.3S5 8.6 3 8.6 0 7.1 0 4.3 1 0 3 0Z',
  'M.9 2L3.4 0V8.6M1 8.6H5.7',
  'M.2 2.6C.3 .9 1.4 0 3 0S5.7 1 5.7 2.4C5.7 3.5 5.1 4.3 4 5.2L.2 8.6H6',
  'M.3 2C.6 .7 1.6 0 2.9 0 4.5 0 5.6 .9 5.6 2.2S4.6 4.1 3.1 4.1H2.1M3.1 4.1C4.9 4.1 6 5 6 6.3S4.8 8.6 3 8.6C1.4 8.6 .3 7.8 0 6.4',
  'M4.6 8.6V0L.1 6.4H6.4',
  'M5.4 0H1L.6 4.1C1.2 3.5 2 3.2 2.9 3.2 4.7 3.2 6 4.2 6 5.8S4.7 8.6 2.9 8.6C1.4 8.6 .4 7.9 0 6.8',
  'M5.4 1.5C5 .6 4.2 0 3.1 0 1 0 0 1.8 0 4.6 0 7.2 1.1 8.6 3 8.6S6 7.5 6 5.9 4.9 3.2 3.1 3.2C1.6 3.2 .5 4 .05 5.2',
  'M0 0H5.9L2.2 8.6',
  'M3 4C1.5 4 .4 3.2 .4 2S1.5 0 3 0 5.6 .8 5.6 2 4.5 4 3 4 0 4.9 0 6.3 1.3 8.6 3 8.6 6 7.7 6 6.3 4.7 4 3 4Z',
  'M.6 7.1C1 8 1.8 8.6 2.9 8.6 5 8.6 6 6.8 6 4 6 1.4 4.9 0 3 0S0 1.1 0 2.7 1.1 5.4 2.9 5.4C4.4 5.4 5.5 4.6 5.95 3.4',
]
const DIGIT_W = 8.25
const COLON_W = 4.1
export const CLOCK_W = n(4 * DIGIT_W + COLON_W)
export const CLOCK_H = 19
/** The time left as mm:ss, counting down to 00:00 by itself: each digit is a strip of figures that steps on. The band is
 * redrawn once a minute, not once a second: a redraw swaps the buttons under a resting pointer. */
export function clockSvg(secondsLeft: number, lifetime: number): string {
  const t = current
  const left = Math.max(0, Math.min(Math.floor(secondsLeft), 3599))
  // The figures on each strip, and the seconds one round of it takes.
  const strips = [[6, 3600], [10, 600], [6, 60], [10, 10]] as const
  let x = 0
  let body = ''
  let css = ''
  strips.forEach(([count, period], i) => {
    const figures = Array.from({ length: count }, (_, k) => `<path transform="translate(1.1 ${n(k * CLOCK_H + 5.6)})" d="${DIGITS[count - 1 - k]}"/>`).join('')
    const passed = period - 1 - (left % period)
    body += `<svg x="${n(x)}" y="0" width="${DIGIT_W}" height="${CLOCK_H}"><g class="w${i}">${figures}</g></svg>`
    css += `.w${i}{animation:w${i} ${period}s steps(${count}) ${+((passed + left + 0.5) / period).toFixed(5)} forwards;animation-delay:${-passed}s}@keyframes w${i}{to{transform:translateY(${-count * CLOCK_H}px)}}`
    x += DIGIT_W
    if (i === 1) {
      body += [7.2, 12.2].map(y => `<rect x="${n(x + 1.2)}" y="${y}" width="1.7" height="1.7" rx=".5" fill="currentColor" stroke="none"/>`).join('')
      x += COLON_W
    }
  })
  const [colored, colors] = warming(t.hi, left, lifetime, `<g fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round">${body}</g>`)
  return svg(CLOCK_W, CLOCK_H, colored, css + colors)
}

/** How far the guide has come: a dot a step, lit up to the one that is open. */
export function stepsSvg(count: number, now: number): string {
  const t = current
  let body = ''
  for (let i = 0; i < count; i++) body += disc(5 + i * 10, 4, i === now ? 3.4 : i < now ? 2.2 : DOT, i > now ? t.dot : t.on)
  return svg(count * 10, 8, body)
}
/** Off and on. */
export function toggleSvg(isOn: boolean): string {
  const t = current
  return svg(30, 18, `<rect x=".6" y=".6" width="28.8" height="16.8" rx="8.4" fill="${isOn ? t.accent.wash : t.trough}" stroke="${isOn ? t.on : t.dot}" stroke-width="1.2"/>${isOn ? disc(21, 9, 5.2, t.on) : disc(9, 9, 5.2, t.low)}`)
}
/** An accent to pick. */
export function swatchSvg(color: string, isPicked: boolean): string {
  return svg(20, 20, disc(10, 10, 5, color) + (isPicked ? ring(10, 10, 8.4, current.hi, 1.4) : ''))
}

const drawn = (size: number, stroke: string, width: number, d: string) =>
  svg(size, size, `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`)
/** The settings' cog, drawn: the character differs in every typeface. */
export function gearSvg(color: string): string {
  let d = ''
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    const at = (turn: number, r: number) => `${n(8 + r * Math.cos(a + turn))} ${n(8 + r * Math.sin(a + turn))}`
    d += `${i ? 'L' : 'M'}${at(-0.27, 5.3)}L${at(-0.17, 7)}L${at(0.17, 7)}L${at(0.27, 5.3)}`
  }
  return svg(16, 16, `<path d="${d}Z" fill="none" stroke="${color}" stroke-width="1.2" stroke-linejoin="round"/>${ring(8, 8, 2.1, color, 1.2)}`)
}
export const closeSvg = (color: string) => drawn(12, color, 1.3, 'M2 2L10 10M10 2L2 10')
/** What a band is about, at its left end. */
const ICONS = {
  // The cache went cold.
  snow: [0, 60, 120, 180, 240, 300].map(turn => {
    const at = (x: number, y: number) => {
      const a = (turn * Math.PI) / 180
      return `${n(10 + x * Math.cos(a) - y * Math.sin(a))} ${n(10 + x * Math.sin(a) + y * Math.cos(a))}`
    }
    return `M10 10L${at(0, -7.8)}M${at(-2.1, -6.4)}L${at(0, -4.4)}L${at(2.1, -6.4)}`
  }).join(''),
  // A gauge near its end.
  gauge: 'M4.1 15.4A7.4 7.4 0 1 1 15.9 15.4M10 11L13.9 7.1M10 11V11.01',
  // Layer on layer.
  layers: 'M10 2.8L17 6.6L10 10.4L3 6.6ZM3 10.1L10 13.9L17 10.1M3 13.6L10 17.4L17 13.6',
  alert: 'M10 3.1L17.7 16.4H2.3ZM10 8.2V11.8M10 14V14.01',
  // Out of one chat and on.
  handoff: 'M11 3H5.6A1.6 1.6 0 0 0 4 4.6V15.4A1.6 1.6 0 0 0 5.6 17H11M8.6 10H17M13.7 6.7L17 10L13.7 13.3',
  update: 'M10 3V12.2M6.2 8.6L10 12.4L13.8 8.6M4 16.6H16',
  clock: 'M10 4.6A6.7 6.7 0 1 1 9.99 4.6M10 7.8V11.3L12.3 12.8M8 2.2H12',
  check: 'M4.4 10.6L8.3 14.5L15.7 6',
} as const
export type IconName = keyof typeof ICONS
export const ICON_NAMES = Object.keys(ICONS) as IconName[]
export const iconSvg = (name: IconName, color: string) => drawn(20, color, 1.5, ICONS[name])
/** In its place while something is under way, `since` seconds of it: a light going round. */
export const spinSvg = (color: string, since: number) =>
  svg(20, 20, `${ring(10, 10, 7.2, color, 1.8, ' stroke-opacity=".25"')}<path class="s" style="animation-delay:${n(-since)}s" d="M10 2.8A7.2 7.2 0 0 1 17.2 10" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round"/>`,
    `.s{animation:s 1s linear infinite;transform-origin:10px 10px}@keyframes s{to{transform:rotate(360deg)}}${STILL}`)

/** A cell across, in the app's own font, px: a band 752 px wide is 89.5 of them. */
export const CELL = 8.4
/** What the parts of the dashboard take across, px, with what is empty beside them; the two readings with a scale, and as
 * a figure alone. */
const TAKES = { chart: 82, context: 92, contextFigure: 48, cache: 104, cacheFigure: 57, choices: 217, onOff: 125, compact: 56, handoff: 77, settings: 42 }
/** Under this the name's two words stand one over the other; under LEAST they no longer fit that way either. */
export const NAME_W = 144
const LEAST = 80
/** `hasScales`: a reading's scale over its figure. `hasChoices`: what Auto picks as three choices, else one button that
 * switches it off and on. */
export type Room = { hasChart: boolean; hasContext: boolean; hasCache: boolean; hasScales: boolean; hasChoices: boolean; hasCompact: boolean; name: number }
/** What the dashboard has room for in a band this many columns wide, and the px left for the name (`wish`: what it would
 * have). First what is only said in more room gives way: the three choices of the range, then the scales. Then whole parts
 * go, the ones that can be done without first. */
export function roomFor(columns: number, has: { context: boolean; cache: boolean; choices: boolean; compact: boolean; handoff: boolean }, wish = NAME_W): Room {
  const room: Room = { hasChart: true, hasContext: has.context, hasCache: has.cache, hasScales: true, hasChoices: has.choices, hasCompact: has.compact, name: 0 }
  const left = () =>
    (columns + 0.5) * CELL - 2 - TAKES.settings - (room.hasChoices ? TAKES.choices : TAKES.onOff) - (room.hasChart ? TAKES.chart : 0) -
    (room.hasContext ? TAKES[room.hasScales ? 'context' : 'contextFigure'] : 0) - (room.hasCache ? TAKES[room.hasScales ? 'cache' : 'cacheFigure'] : 0) -
    (room.hasCompact ? TAKES.compact : 0) - (has.handoff ? TAKES.handoff : 0)
  const gives: [least: number, give: () => void][] = [
    [wish, () => { room.hasChoices = false }],
    [wish, () => { room.hasScales = false }],
    [LEAST, () => { if (has.handoff) room.hasCompact = false }],
    [LEAST, () => { room.hasChart = false }],
    [LEAST, () => { room.hasCache = false }],
    [LEAST, () => { room.hasContext = false }],
  ]
  for (const [least, give] of gives) if (left() < least) give()
  return { ...room, name: left() }
}

/** A row of the settings' chart: the levels a model can be picked at, and the one the chat runs at now. */
export type PlanRow = { reach: readonly Effort[]; now?: Effort }
export const PLAN = { left: 60, step: 69, top: 9, row: 46 }
export const PLAN_W = PLAN.left + 4 * PLAN.step + 28
export const planHeight = (rows: number) => PLAN.top + (rows - 1) * PLAN.row + 9
/** The chart as the settings show it: larger, each model's levels in reach joined by a line. */
export function planSvg(rows: readonly PlanRow[], isUltra = false): string {
  const t = current
  const X = (col: number) => PLAN.left + col * PLAN.step
  let body = isUltra ? allDef() : ''
  rows.forEach(({ reach, now }, row) => {
    const y = PLAN.top + row * PLAN.row
    const cols = reach.map(effort => EFFORTS.indexOf(effort))
    if (cols.length > 1) body += `<path d="M${X(Math.min(...cols))} ${y}H${X(Math.max(...cols))}" stroke="${t.off}" stroke-width="1.5"/>`
    EFFORTS.forEach((effort, col) => {
      const color = isUltra && effort === now ? ALL : levelColor(effort)
      body += effort === now ? disc(X(col), y, LIT, color) + ring(X(col), y, LIT + 2.6, color, 1.2) : cols.includes(col) ? disc(X(col), y, 4, color) : disc(X(col), y, DOT, t.off)
    })
  })
  return svg(PLAN_W, planHeight(rows.length), body)
}
