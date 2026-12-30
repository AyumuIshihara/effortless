import { describe, expect, test } from 'claude-code/testing'
import {
  accentOf, CELL, chartHeight, chartSvg, CHART_W, CLOCK_H, clockSvg, CLOCK_W, closeSvg, failsAt, gearSvg, ICON_NAMES, iconSvg, ink, levelColor, MOVE_S, NAME_W,
  PLAN, planHeight, PLAN_W, planSvg, rainbowAt, roomFor, scaleSvg, scaleWidth, setInk, spinSvg, stepsSvg, swatchSvg, THEMES, toggleSvg, TONE_NAMES, toneOf, warnsAt,
} from '../hooks/look'
import * as look from '../hooks/look'
import { EFFORTS } from '../hooks/route'
import type { Effort } from '../types'

/** Runs `check` in every accent, on a dark band and on a light one. */
function everywhere(check: () => void) {
  try {
    for (const theme of THEMES) for (const isLight of [false, true]) {
      setInk(theme, isLight)
      check()
    }
  } finally {
    setInk(THEMES[0], false)
  }
}
const lum = (hex: string) => {
  const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!
}
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
/** What `top`, a colour with its share of opacity, comes to on what it lies on. */
const over = (top: string, under: string) => {
  const share = parseInt(top.slice(7), 16) / 255
  return `#${[1, 3, 5].map(i => Math.round(parseInt(top.slice(i, i + 2), 16) * share + parseInt(under.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, '0')).join('')}`
}
const times = (m: number[][], v: number[]) => m.map(row => row.reduce((sum, x, i) => sum + x * v[i]!, 0))
/** How a colour looks to whom `seen` is left of it: how far apart two look is the distance between them (OKLab). */
const looks = (hex: string, seen: number[][]) => {
  const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  const lms = times([[0.4122, 0.5363, 0.0514], [0.2119, 0.6807, 0.1074], [0.0883, 0.2817, 0.63]], times(seen, v).map(c => Math.min(1, Math.max(0, c)))).map(Math.cbrt)
  return times([[0.2105, 0.7936, -0.0041], [1.978, -2.4286, 0.4506], [0.0259, 0.7828, -0.8087]], lms)
}
/** Everybody's eyes, and the two common kinds of colour blindness (Machado et al. 2009). */
const EYES = {
  all: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.1523, 1.0526, -0.2049], [0.1145, 0.7863, 0.0992], [-0.0039, -0.0481, 1.052]],
  deutan: [[0.3673, 0.8606, -0.228], [0.2801, 0.6725, 0.0474], [-0.0118, 0.0429, 0.9689]],
}
/** The colours a band can be in: at rest, and one for each thing it tells. */
const tones = () => [undefined, ...TONE_NAMES].map(name => toneOf(name))
const attrs = (tag: string): Record<string, string> => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1]!, m[2]!]))
const all = (svg: string, tag: string) => [...svg.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'g'))].map(m => attrs(m[0]))
const delayOf = (a: Record<string, string>) => Number(/animation-delay:(-?[\d.]+)s/.exec(a.style ?? '')?.[1])
/** When what is timed turns amber, and when red: seconds after it was drawn. */
const turnsOf = (svg: string) => [...svg.matchAll(/class="[ab]" style="animation-delay:(-?[\d.]+)s/g)].map(m => Number(m[1]))

/** The rules of a style sheet, or of a rule that holds others: what each is for, and what is between its braces. */
function rulesIn(css: string): { name: string; body: string }[] {
  const rules: { name: string; body: string }[] = []
  let [start, open, depth] = [0, 0, 0]
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{' && depth++ === 0) open = i
    if (css[i] === '}' && --depth === 0) {
      rules.push({ name: css.slice(start, open).trim(), body: css.slice(open + 1, i) })
      start = i + 1
    }
  }
  return rules
}
const setIn = (body = ''): Record<string, string> =>
  Object.fromEntries(body.split(';').filter(one => one.includes(':')).map(one => [one.slice(0, one.indexOf(':')).trim(), one.slice(one.indexOf(':') + 1).replace('!important', '').trim()]))
/** A disc or a ring by its middle and how large it is, anything else by its line. `moves`: it is not at rest. */
type Shape = { x?: number; y?: number; r?: number; d?: string; fill?: string; stroke?: string; width?: string; moves?: boolean }
/** The shapes of a picture as a browser has them when its movement starts, once that is over, and where less motion is
 * asked for (`still`), in the order they are drawn. */
function shapesAt(svg: string, when: 'start' | 'end' | 'still'): Shape[] {
  const rules = rulesIn(/<style>(.*?)<\/style>/.exec(svg)?.[1] ?? '')
  const frames = Object.fromEntries(rules.filter(r => r.name.startsWith('@keyframes')).map(r => [r.name.slice(10).trim(), rulesIn(r.body)]))
  const less = rules.filter(r => /^@media.*prefers-reduced-motion:\s*reduce/.test(r.name)).flatMap(r => rulesIn(r.body))
  const inForce = [...rules.filter(r => !r.name.startsWith('@')), ...(when === 'still' ? less : [])]
  return [...svg.matchAll(/<(circle|path)\b[^>]*>/g)].flatMap(([tag, name]) => {
    const own = attrs(tag)
    const mine = inForce.filter(r => r.name.split(',').some(one => ['*', name, ...(own.class ?? '').split(' ').map(c => `.${c}`)].includes(one.trim())))
    const css = Object.assign({}, ...mine.map(r => setIn(r.body))) as Record<string, string>
    const running = frames[(css.animation ?? 'none').split(' ')[0]!]
    const names = when === 'start' ? ['0%', 'from'] : ['100%', 'to']
    const frame = when === 'still' ? undefined : running?.find(r => r.name.split(',').some(one => names.includes(one.trim())))
    const { d, cx, cy, r, fill, stroke, 'stroke-width': width, opacity = '1', display, transform = '' } = { ...own, ...css, ...setIn(frame?.body) }
    if (Number(opacity) === 0 || display === 'none') return []
    const [, dx = 0, dy = 0] = (/translate\((-?[\d.]+)px, ?(-?[\d.]+)px\)/.exec(transform) ?? []).map(Number)
    const scale = Number(/scale\(([\d.]+)\)/.exec(transform)?.[1] ?? 1)
    return [{ ...(d ? { d } : { x: Number(cx) + dx, y: Number(cy) + dy, r: +(parseFloat(r!) * scale).toFixed(1) }), fill, stroke, width, ...(when === 'still' && running ? { moves: true } : {}) }]
  })
}
/** What is seen of them: not what a disc drawn later lies over. From the top down, and from the left. */
const seenOf = (shapes: Shape[]) =>
  shapes.filter((shape, i) => !shapes.slice(i + 1).some(later => later.x !== undefined && later.x === shape.x && later.y === shape.y && later.fill !== 'none' && later.r! >= shape.r!))
    .sort((a, b) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0) || (a.r ?? 0) - (b.r ?? 0))
/** How large each shape at this place is, and its colour: the largest last. */
const placed = (shapes: Shape[], x: number, y: number) =>
  shapes.filter(shape => shape.x === x && shape.y === y).map(({ r, fill }): [number, string | undefined] => [r!, fill]).sort((a, b) => a[0] - b[0])
/** Every place on a chart of so many rows. */
const placesOn = (rows: number) => Array.from({ length: rows * 5 }, (_, i) => ({ row: Math.floor(i / 5), col: i % 5 }))

describe('the colours', () => {
  test('every word reads on what it stands on: 4.5 to 1 in each accent, dark and light', () => {
    everywhere(() => {
      const t = ink()
      // The name of the effort just picked is in the colour of it.
      // On the band's own face, and on the desktop app's card.
      const { card } = t
      for (const face of [t.face, card]) for (const word of [t.hi, t.mid, t.low, t.on, t.warn, t.fault, ...EFFORTS.map(levelColor)]) expect(contrast(word, face)).toBeGreaterThanOrEqual(4.5)
      for (const { on } of tones()) expect(contrast(on, card)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t.low, over(t.trough, card))).toBeGreaterThanOrEqual(4.5)
      for (const word of [t.hi, t.on]) expect(contrast(word, over(t.accent.wash, card))).toBeGreaterThanOrEqual(4.5)
      for (const tone of tones()) {
        for (const word of [tone.on, t.hi, t.mid]) expect(contrast(word, tone.face)).toBeGreaterThanOrEqual(4.5)
        // On the main button, and on another one.
        expect(contrast(tone.on, over(tone.wash, tone.face))).toBeGreaterThanOrEqual(4.5)
        for (const word of [t.hi, t.mid]) expect(contrast(word, over(t.lift, tone.face))).toBeGreaterThanOrEqual(4.5)
      }
      // On the band at rest and on what opens over it, among the few there are to pick from: what is not picked, and what
      // is, by Auto and by hand.
      for (const face of [t.face, t.accent.face]) {
        const trough = over(t.trough, face)
        for (const word of [t.low, t.warn, t.fault]) expect(contrast(word, face)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(t.low, trough)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(t.on, over(t.accent.wash, trough))).toBeGreaterThanOrEqual(4.5)
        expect(contrast(t.hi, over(t.lift, trough))).toBeGreaterThanOrEqual(4.5)
      }
      // The guide's two ways say what they do on their own faces.
      for (const word of [t.hi, t.mid]) expect(contrast(word, over(t.accent.wash, t.accent.face))).toBeGreaterThanOrEqual(4.5)
    })
  })

  test('no face stands out from the band as a block of its own: each is a tint of it', () => {
    everywhere(() => {
      const t = ink()
      for (const under of [t.face, ...tones().map(tone => tone.face)]) for (const face of [t.accent.wash, t.lift, t.trough]) expect(contrast(over(face, under), under)).toBeLessThan(1.6)
      for (const tone of tones()) expect(contrast(over(tone.wash, tone.face), tone.face)).toBeLessThan(1.6)
    })
  })

  test('a band that tells something is whole in the colour of it, one no other band has; what it tells is told by eye from whatever else a band tells', () => {
    everywhere(() => {
      const rest = toneOf()
      expect(rest).toBe(ink().accent)
      const told = TONE_NAMES.map(name => toneOf(name))
      for (const part of ['on', 'face', 'edge'] as const) expect(new Set([rest, ...told].map(tone => tone[part])).size).toBe(TONE_NAMES.length + 1)
      for (const { on, wash, rim } of [rest, ...told]) expect([wash.slice(0, 7), rim.slice(0, 7)]).toEqual([on, on])
      // As far apart as two efforts next to each other are.
      told.forEach((tone, i) => told.slice(i + 1).forEach(other => {
        const [a, b] = [looks(tone.on, EYES.all), looks(other.on, EYES.all)]
        expect(Math.hypot(...a.map((x, j) => x - b[j]!))).toBeGreaterThanOrEqual(0.095)
      }))
    })
  })

  test('the dots can be told from what they stand on: 3 to 1', () => {
    everywhere(() => {
      const t = ink()
      for (const face of [t.face, t.accent.face]) for (const under of [face, over(t.trough, face)]) for (const dot of [t.on, t.dot, ...EFFORTS.map(levelColor)]) expect(contrast(dot, under)).toBeGreaterThanOrEqual(3)
    })
  })

  test('each effort has a colour of its own, told from the one next to it with colour blindness too, and the same in every accent', () => {
    const seen = new Set<string>()
    everywhere(() => {
      const colors = EFFORTS.map(levelColor)
      seen.add(colors.join())
      for (const [eyes, least] of [['all', 0.095], ['protan', 0.06], ['deutan', 0.06]] as const) colors.slice(1).forEach((color, i) => {
        const [a, b] = [looks(color, EYES[eyes]), looks(colors[i]!, EYES[eyes])]
        expect(Math.hypot(...a.map((x, j) => x - b[j]!))).toBeGreaterThanOrEqual(least)
      })
    })
    expect(seen.size).toBe(2)
  })

  test('an accent is its own on a dark band and on a light one', () => {
    expect(new Set(THEMES.flatMap(theme => [accentOf(theme, false), accentOf(theme, true)])).size).toBe(THEMES.length * 2)
  })

  test('the colours of any face can be asked for, whichever one is drawn now: they are those drawn there, and what is drawn stays as it is', () => {
    const letters = (isLight?: boolean) => Array.from({ length: 7 }, (_, i) => rainbowAt(i, 7, isLight))
    const faces = THEMES.flatMap(theme => [false, true].map(isLight => {
      setInk(theme, isLight)
      return { theme, isLight, drawn: ink(), letters: letters() }
    }))
    everywhere(() => {
      const now = ink()
      for (const { theme, isLight, drawn, letters: own } of faces) {
        expect(look.inkOf(theme, isLight)).toEqual(drawn)
        expect(letters(isLight)).toEqual(own)
      }
      expect(ink()).toBe(now)
      expect(letters()).toEqual(letters(now.isLight))
    })
  })
})

describe('the pictures', () => {
  test('each is whole: its tags closed, its numbers numbers, and at its own size', () => {
    everywhere(() => {
      const c = ink().hi
      const pictures: [svg: string, width: number, height: number][] = [
        ...[1, 2, 3].flatMap(rows => (['auto', 'hand', 'judging', 'moved'] as const).flatMap(state => [undefined, { row: 0, col: 4 }].flatMap(at => [undefined, { row: rows - 1, col: 0 }].map((from): [string, number, number] =>
          [chartSvg({ rows, state, since: 0.4, isUltra: rows === 2, ...(at ? { at } : {}), ...(from ? { from } : {}) }), CHART_W, chartHeight(rows)])))),
        ...[0, 0.001, 0.45, 1].map((share): [string, number, number] => [scaleSvg(share), scaleWidth(20), 8]),
        // Only a cache with time left has a scale.
        ...[0.001, 0.45, 1].map((share): [string, number, number] => [scaleSvg(share, { ticks: 24, secondsLeft: share * 3600, lifetime: 3600 }), scaleWidth(24), 8]),
        ...[0, 59.4, 300, 3600, 4000].map((left): [string, number, number] => [clockSvg(left, 3600), CLOCK_W, CLOCK_H]),
        ...[false, true].map((isUltra): [string, number, number] => [planSvg([{ reach: [] }, { reach: ['low'], now: 'max' }, { reach: EFFORTS, now: 'medium' }], isUltra), PLAN_W, planHeight(3)]),
        [stepsSvg(5, 0), 50, 8], [stepsSvg(4, 3), 40, 8],
        [toggleSvg(true), 30, 18], [toggleSvg(false), 30, 18], [swatchSvg(c, true), 20, 20], [swatchSvg(c, false), 20, 20], [gearSvg(c), 16, 16], [closeSvg(c), 12, 12],
        ...ICON_NAMES.map((name): [string, number, number] => [iconSvg(name, c), 20, 20]), [spinSvg(c, 0), 20, 20], [spinSvg(c, 12.3), 20, 20],
      ]
      for (const [svg, width, height] of pictures) {
        expect(svg).not.toMatch(/NaN|undefined|Infinity|null/)
        const open: string[] = []
        for (const [tag, name] of svg.matchAll(/<\/?(\w+)[^>]*>/g)) {
          if (tag.startsWith('</')) expect(open.pop()).toBe(name)
          else if (!tag.endsWith('/>')) open.push(name!)
        }
        expect(open).toEqual([])
        expect((svg.match(/\{/g) ?? []).length).toBe((svg.match(/\}/g) ?? []).length)
        const { width: w, height: h } = attrs(svg.slice(0, svg.indexOf('>')))
        expect([w, h]).toEqual([String(+width.toFixed(2)), String(+height.toFixed(2))])
      }
    })
  })

  test('there is no picture that is drawn nowhere: no pips for the one button, no mark of a compaction', () => {
    expect(Object.keys(look)).not.toContain('pipsSvg')
    expect(ICON_NAMES).not.toContain('compact')
  })

  test('the chart lights the one place the chat runs at, on every row and column, in the colour of its effort', () => {
    const { dot } = ink()
    const colors = EFFORTS.map(levelColor)
    for (const rows of [1, 2, 3]) for (let row = 0; row < rows; row++) for (let col = 0; col < 5; col++) {
      const dots = all(chartSvg({ rows, at: { row, col }, state: 'auto' }), 'circle')
      expect(dots).toHaveLength(rows * 5)
      const lit = dots.filter(d => d.r === '6')
      expect(lit).toHaveLength(1)
      expect(lit[0]!.fill).toBe(colors[col])
      // Right for deeper, down for the weaker model.
      expect(Number(lit[0]!.cx)).toBe(10 + col * 14)
      expect(Number(lit[0]!.cy)).toBe((rows > 2 ? 8 : 10) + row * 14)
      // The dots before it on its row are lit small, each in its own colour, and no others.
      const small = dots.filter(d => d.fill !== dot && d.r !== '6')
      expect(small.map(d => [Number(d.cx), d.fill])).toEqual(Array.from({ length: col }, (_, i) => [10 + i * 14, colors[i]]))
      expect(small.every(d => d.cy === lit[0]!.cy)).toBe(true)
      expect(dots.filter(d => d.fill === dot)).toHaveLength(rows * 5 - 1 - col)
    }
  })

  test("the person's own pick is a ring, with nothing lit before it", () => {
    const dots = all(chartSvg({ rows: 1, at: { row: 0, col: 3 }, state: 'hand' }), 'circle')
    expect(dots.filter(d => d.fill === ink().dot)).toHaveLength(4)
    expect(dots.filter(d => d.fill !== ink().dot)).toEqual([{ cx: '52', cy: '10', r: '5', fill: 'none', stroke: levelColor('xhigh'), 'stroke-width': '2' }])
  })

  test('nothing is lit where nothing was picked: every dot is as small as the next, and grey', () => {
    for (const rows of [1, 2, 3]) for (const state of ['auto', 'hand', 'moved'] as const) {
      const dots = all(chartSvg({ rows, state }), 'circle')
      expect(dots).toHaveLength(rows * 5)
      expect([new Set(dots.map(d => d.fill)), new Set(dots.map(d => d.r)).size]).toEqual([new Set([ink().dot]), 1])
    }
  })

  test('while the judge is at work a light runs over every dot from the left, and the place the chat has till then keeps a ring', () => {
    const { dot } = ink()
    const judging = chartSvg({ rows: 2, at: { row: 1, col: 2 }, state: 'judging' })
    const dots = all(judging, 'circle')
    // The light runs over every dot from the left, each lighting up in its own colour, and the place the chat has keeps a ring.
    expect(dots.filter(d => d.class === 's').map(d => [d.fill, d.color])).toEqual([0, 1].flatMap(() => EFFORTS.map(effort => [dot, levelColor(effort)])))
    expect(judging).toContain('fill:currentColor')
    expect(dots.filter(d => d.class === 's').slice(0, 5).map(delayOf)).toEqual([0, 0.13, 0.26, 0.39, 0.52])
    expect(dots.filter(d => d.fill === 'none').map(d => [d.cx, d.cy, d.stroke])).toEqual([['38', '24', levelColor('high')]])
    // Before the first pick there is no place to keep one.
    expect(all(chartSvg({ rows: 2, state: 'judging' }), 'circle').filter(d => d.fill === 'none')).toEqual([])
  })

  test('the light goes over from the colour of the one effort to that of the other, and leaves behind a dot that is large as it goes', () => {
    const { dot } = ink()
    const svg = chartSvg({ rows: 2, at: { row: 0, col: 3 }, from: { row: 1, col: 1 }, state: 'moved' })
    const [was, is] = [levelColor('medium'), levelColor('xhigh')]
    // As it starts, the light is where the chat was, over the dot it leaves there: both in the colour of that effort.
    const start = shapesAt(svg, 'start')
    const [left, light] = placed(start, 24, 24).slice(-2)
    expect([left![1], light]).toEqual([was, [6, was]])
    expect(left![0]).toBeGreaterThan(3)
    expect(placed(start, 52, 10)).toEqual([[1.8, dot]])
    // Once it is over it is where the chat runs, in the colour of that, and the dot it left is as any other.
    const end = seenOf(shapesAt(svg, 'end'))
    expect([placed(end, 24, 24), placed(end, 52, 10)]).toEqual([[[1.8, dot]], [[6, is]]])
  })

  test('while ultracode is on, what is lit has every colour, whichever effort it is, and the rest is as it was', () => {
    everywhere(() => {
      const every = /<linearGradient id="all"[^>]*>(.*?)<\/linearGradient>/
      const plain = (svg: string, effort: Effort) => svg.replace(every, '').replaceAll('url(#all)', levelColor(effort))
      EFFORTS.forEach((effort, col) => {
        for (const state of ['auto', 'hand', 'judging'] as const) {
          const spot = { rows: 2, at: { row: 0, col }, state }
          const svg = chartSvg({ ...spot, isUltra: true })
          expect(all(svg, 'circle').filter(d => [d.fill, d.stroke].includes('url(#all)'))).toHaveLength(1)
          expect(plain(svg, effort)).toBe(chartSvg(spot))
        }
        // The light that goes over has them all from the start; the one it leaves behind keeps its own.
        const from = { row: 1, col: (col + 1) % 5 }
        const moved = chartSvg({ rows: 2, at: { row: 0, col }, from, state: 'moved', isUltra: true })
        const [left, light] = placed(shapesAt(moved, 'start'), 10 + from.col * 14, 24).slice(-2)
        expect([left![1], light]).toEqual([levelColor(EFFORTS[from.col]!), [6, 'url(#all)']])
        expect(shapesAt(moved, 'end').filter(shape => shape.fill === 'url(#all)')).toMatchObject([{ x: 10 + col * 14, y: 10, r: 6 }])
        const rows = [{ reach: EFFORTS, now: effort }]
        expect(plain(planSvg(rows, true), effort)).toBe(planSvg(rows))
      })
      expect([...every.exec(chartSvg({ rows: 1, at: { row: 0, col: 0 }, state: 'auto', isUltra: true }))![1]!.matchAll(/offset="([\d.]+)" stop-color="#[0-9a-f]{6}"/g)].map(m => Number(m[1]))).toEqual([0, 0.17, 0.33, 0.5, 0.67, 0.83, 1])
      // Nothing picked yet: nothing is lit.
      expect(chartSvg({ rows: 2, state: 'auto', isUltra: true })).toBe(chartSvg({ rows: 2, state: 'auto' }))
    })
  })

  test('every colour can be read as a letter, and told as a dot; a word of any length goes through them from the first to the last', () => {
    everywhere(() => {
      const t = ink()
      const letters = Array.from({ length: 7 }, (_, i) => rainbowAt(i, 7))
      expect(new Set(letters).size).toBe(7)
      const dots = [...chartSvg({ rows: 1, at: { row: 0, col: 0 }, state: 'auto', isUltra: true }).matchAll(/stop-color="(#\w+)"/g)].map(m => m[1]!)
      for (const face of [t.face, ...tones().map(tone => tone.face)]) {
        for (const letter of letters) expect(contrast(letter, face)).toBeGreaterThanOrEqual(4.5)
        for (const dot of dots) expect(contrast(dot, face)).toBeGreaterThanOrEqual(3)
      }
      for (const word of ['Low', 'Medium', 'High', 'XHigh', 'Max']) {
        const colors = [...word].map((_, i) => rainbowAt(i, word.length))
        expect([colors[0], colors.at(-1), new Set(colors).size]).toEqual([letters[0], letters[6], word.length])
      }
      expect(rainbowAt(0, 1)).toBe(letters[0]!)
    })
  })

  test('a redraw goes on with a movement from where it was, and one with no start stands still', () => {
    const move = { rows: 2, at: { row: 0, col: 2 }, from: { row: 1, col: 1 }, state: 'moved' } as const
    const delays = (svg: string) => [...svg.matchAll(/animation-delay:(-?[\d.]+)s/g)].map(m => Number(m[1]))
    expect(new Set(delays(chartSvg(move)))).toEqual(new Set([0]))
    expect(new Set(delays(chartSvg({ ...move, since: 0.5 })))).toEqual(new Set([-0.5]))
    expect(delays(chartSvg({ rows: 2, state: 'judging', since: 3 }))[0]).toBe(-3)
    const { from: _, ...still } = move
    expect(chartSvg(still)).toBe(chartSvg({ ...still, state: 'auto' }))
    // It lands within the time the effort stands out for, whatever the way it goes.
    expect(MOVE_S).toBeLessThan(2.5)
  })

  test('what moves stands still where less motion is asked for', () => {
    for (const state of ['judging', 'moved'] as const) expect(chartSvg({ rows: 2, at: { row: 0, col: 2 }, from: { row: 1, col: 0 }, state })).toContain('prefers-reduced-motion:reduce')
    expect(spinSvg('#ffffff', 2)).toContain('prefers-reduced-motion:reduce')
    // The judge at work: no dot is lit, and the ring alone says where the chat runs.
    const { dot } = ink()
    for (const at of [undefined, { row: 1, col: 2 }]) {
      const still = seenOf(shapesAt(chartSvg({ rows: 2, state: 'judging', since: 0.4, ...(at ? { at } : {}) }), 'still'))
      expect(still.filter(shape => shape.fill !== 'none')).toEqual(placesOn(2).map(({ row, col }) => ({ x: 10 + col * 14, y: 10 + row * 14, r: 1.8, fill: dot, stroke: undefined, width: undefined })))
      expect(still.filter(shape => shape.fill === 'none').map(({ x, y, stroke, ...more }) => [x, y, stroke, 'moves' in more])).toEqual(at ? [[38, 24, levelColor('high'), false]] : [])
    }
    // Something under way: the ring it goes round on, and its light, at rest.
    expect(shapesAt(spinSvg('#ffffff', 2), 'still').map(shape => [shape.stroke, 'moves' in shape])).toEqual([['#ffffff', false], ['#ffffff', false]])
  })

  for (const [when, says] of [['still', 'where less motion is asked for'], ['end', 'once the light has gone over']] as const)
    test(`${says}, the chart shows where the chat runs and no trace of where it was: the picture of a chat that has been there all along`, () => {
      for (const rows of [1, 2, 3]) for (const at of placesOn(rows)) for (const isUltra of [false, true]) {
        const rest = seenOf(shapesAt(chartSvg({ rows, at, state: 'auto', isUltra }), 'still'))
        expect(rest.filter(shape => shape.r === 6)).toHaveLength(1)
        for (const from of placesOn(rows).filter(({ row, col }) => row !== at.row || col !== at.col))
          expect(seenOf(shapesAt(chartSvg({ rows, at, from, state: 'moved', since: 0.3, isUltra }), when))).toEqual(rest)
      }
    })

  test('the light that goes round while something is under way goes on over a redraw', () => {
    expect(delayOf(all(spinSvg('#ffffff', 0), 'path')[0]!)).toBe(0)
    expect(delayOf(all(spinSvg('#ffffff', 12.3), 'path')[0]!)).toBe(-12.3)
  })

  test('the guide lights a dot for each step up to the one that is open, and that one larger', () => {
    const { on, dot } = ink()
    for (const count of [4, 5]) for (let now = 0; now < count; now++) {
      const dots = all(stepsSvg(count, now), 'circle')
      expect(dots.map(d => d.fill)).toEqual(Array.from({ length: count }, (_, i) => (i <= now ? on : dot)))
      expect(Math.max(...dots.map(d => Number(d.r)))).toBe(Number(dots[now]!.r))
    }
  })

  test('a scale lights its share of the ticks', () => {
    const { off, warn } = ink()
    const lit = (svg: string) => all(svg, 'rect').filter(r => r.fill === 'currentColor').length
    expect([0, 0.024, 0.026, 0.45, 0.5, 1, 1.2].map(share => lit(scaleSvg(share)))).toEqual([0, 0, 1, 9, 10, 20, 20])
    expect(all(scaleSvg(0.45), 'rect').filter(r => r.fill === off)).toHaveLength(11)
    expect(scaleSvg(0.8, { color: warn })).toContain(`<g color="${warn}">`)
  })

  test('the scale of a time running out: the last tick goes first, and none is lit once it is over', () => {
    const svg = scaleSvg(0.5, { ticks: 24, secondsLeft: 1800, lifetime: 3600 })
    const out = all(svg, 'rect').filter(r => r.class === 't').map(delayOf)
    expect(out).toHaveLength(12)
    expect([...out].sort((a, b) => b - a)).toEqual(out)
    expect(out[0]).toBeLessThanOrEqual(1800)
    expect(out.at(-1)).toBeGreaterThan(0)
    // Half of the hour is left: amber at 21 minutes, red at 6.
    expect(turnsOf(svg)).toEqual([1800 - 21 * 60, 1800 - 6 * 60])
  })

  test('it turns amber and red by the lifetime it is given, though its share is held at the most or the least there is', () => {
    for (const [share, secondsLeft, lifetime] of [[1, 4000, 3600], [1, 3600, 3600], [0.25, 900, 3600], [0, 1, 3600], [0, 0, 3600], [1, 320, 300], [0.5, 150, 300], [0, 0, 300]] as const) {
      const svg = scaleSvg(share, { ticks: 24, secondsLeft, lifetime })
      expect(svg).not.toMatch(/NaN|undefined|Infinity/)
      expect([share, turnsOf(svg)]).toEqual([share, [secondsLeft - warnsAt(lifetime), secondsLeft - failsAt(lifetime)]])
    }
  })

  test('the countdown turns amber and red at the same share of five minutes as of an hour', () => {
    expect([warnsAt(3600), failsAt(3600)]).toEqual([21 * 60, 6 * 60])
    expect([warnsAt(300), failsAt(300)]).toEqual([105, 30])
  })

  /** What the drawn clock shows this many seconds, and a bit, after it was drawn, its steps worked out as a browser does. */
  function shows(svg: string, seconds: number): string {
    const after = seconds + 0.2
    const digits = [0, 1, 2, 3].map(i => {
      const [, period, count, rounds, delay] = new RegExp(`\\.w${i}\\{animation:w${i} ([\\d.]+)s steps\\((\\d+)\\) ([\\d.]+) forwards;animation-delay:(-?[\\d.]+)s`).exec(svg)!.map(Number)
      const turned = Math.min((after - delay!) / period!, rounds!)
      // The strip starts at its highest figure and steps down to 0.
      return count! - 1 - Math.floor((turned % 1) * count!)
    })
    return `${digits[0]}${digits[1]}:${digits[2]}${digits[3]}`
  }
  test('the clock counts down by itself, and stops at zero', () => {
    const at = (left: number, after: number) => shows(clockSvg(left, 3600), after)
    expect(at(3521, 0)).toBe('58:41')
    expect(at(3521, 1)).toBe('58:40')
    expect(at(3521, 41)).toBe('58:00')
    expect(at(3521, 42)).toBe('57:59')
    expect(at(3521, 3521)).toBe('00:00')
    expect(at(3521, 9999)).toBe('00:00')
    expect(at(600, 1)).toBe('09:59')
    expect(at(59.4, 0)).toBe('00:59')
    expect(at(0, 0)).toBe('00:00')
    expect(at(-5, 100)).toBe('00:00')
    // Four digits: a whole hour starts at its last second under one.
    expect(at(3600, 0)).toBe('59:59')
    for (let left = 0; left < 3600; left += 173) for (const after of [0, 7, 60, 611]) {
      const s = Math.max(0, left - after)
      expect(at(left, after)).toBe(`${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`)
    }
  })

  test("the settings' chart: a row a model, its levels in reach joined and in their colours, the one in use larger, with a ring", () => {
    const { off } = ink()
    const svg = planSvg([{ reach: ['xhigh', 'max'] }, { reach: ['high', 'medium', 'max', 'xhigh'], now: 'high' }, { reach: ['low'] }])
    const dots = all(svg, 'circle').filter(d => d.fill !== 'none')
    expect(dots).toHaveLength(15)
    expect(all(svg, 'circle').filter(d => d.fill === 'none').map(d => [d.cx, d.cy, d.stroke])).toEqual([[String(PLAN.left + 2 * PLAN.step), String(PLAN.top + PLAN.row), levelColor('high')]])
    expect(dots.map((d, i) => (d.fill === off ? '-' : d.fill !== levelColor(EFFORTS[i % 5]!) ? '?' : d.r === '6' ? 'now' : 'reach'))).toEqual([
      '-', '-', '-', 'reach', 'reach',
      '-', 'reach', 'now', 'reach', 'reach',
      'reach', '-', '-', '-', '-',
    ])
    // A model with one level in reach has nothing to join.
    expect([...svg.matchAll(/<path d="M([\d.]+) ([\d.]+)H([\d.]+)"/g)].map(m => m.slice(1).map(Number))).toEqual([
      [PLAN.left + 3 * PLAN.step, PLAN.top, PLAN.left + 4 * PLAN.step],
      [PLAN.left + PLAN.step, PLAN.top + PLAN.row, PLAN.left + 4 * PLAN.step],
    ])
  })
})

describe("the dashboard's room", () => {
  // As the dashboard asks: with a cache to count or none, and with or without the handoff's button.
  const asks = [true, false].flatMap(context => [true, false].flatMap(cache => [true, false].flatMap(handoff => [NAME_W, 170, 230].map(wish => ({ has: { context, cache, choices: true, compact: true, handoff }, wish })))))

  test('at the width of the app everything is in it; where a handoff has a button too, that takes the room of the three choices alone', () => {
    const has = { context: true, cache: true, choices: true, compact: true, handoff: false }
    const { name, ...room } = roomFor(89, has)
    expect(room).toEqual({ hasChart: true, hasContext: true, hasCache: true, hasScales: true, hasChoices: true, hasCompact: true })
    expect(name).toBeGreaterThanOrEqual(NAME_W)
    const { name: beside, ...left } = roomFor(89, { ...has, handoff: true })
    expect(left).toEqual({ ...room, hasChoices: false })
    expect(beside).toBeGreaterThanOrEqual(NAME_W)
  })

  test('with no cache to count, the scale of the chat’s length goes as well before the name is short of room', () => {
    const has = { context: true, cache: false, choices: true, compact: true, handoff: false }
    expect(roomFor(60, has)).toMatchObject({ hasChart: true, hasContext: true, hasCache: false, hasScales: false, hasChoices: false, hasCompact: true })
    expect(roomFor(60, has).name).toBeGreaterThanOrEqual(NAME_W)
    expect(roomFor(100, has)).toMatchObject({ hasChart: true, hasContext: true, hasCache: false, hasScales: true, hasChoices: true, hasCompact: true })
  })

  test('from 40 columns up the name keeps the room for its two words, one over the other', () => {
    // "Medium" at its widest is 60 px, and there are 10 on either side of it.
    const tight = asks.flatMap(({ has, wish }) => Array.from({ length: 101 }, (_, i) => ({ columns: 40 + i, has, wish }))).filter(a => roomFor(a.columns, a.has, a.wish).name < 80)
    expect(tight).toEqual([])
  })

  test('a wider band never says less, and the parts that can be done without go first', () => {
    for (const { has, wish } of asks) {
      /** The parts there are to give up, the first to go first, each with whether there is room for it. */
      const says = (columns: number) => {
        const r = roomFor(columns, has, wish)
        return {
          choices: r.hasChoices,
          // There is a scale to draw where there is something to read.
          ...(has.context || has.cache ? { scales: r.hasScales } : {}),
          // It gives way to the button of a handoff, and to nothing else.
          ...(has.handoff ? { compact: r.hasCompact } : {}),
          chart: r.hasChart,
          ...(has.cache ? { cache: r.hasCache } : {}),
          ...(has.context ? { context: r.hasContext } : {}),
        }
      }
      const each = Array.from({ length: 101 }, (_, i) => says(40 + i))
      expect(each.filter((now, i) => i > 0 && Object.entries(each[i - 1]!).some(([part, was]) => was && !now[part as keyof typeof now]))).toEqual([])
      expect(Object.entries(each.at(-1)!).filter(([, isIn]) => !isIn)).toEqual([])
      // Nothing is gone while a part that is to go before it is still there.
      expect(each.filter(now => Object.values(now).some((isIn, i, parts) => isIn && parts.slice(i + 1).includes(false)))).toEqual([])
      for (let columns = 40; columns <= 140; columns++) {
        const r = roomFor(columns, has, wish)
        // What there is nothing to say of is never given room, and the button of a compaction stays where none of a handoff is.
        expect([!has.cache && r.hasCache, !has.context && r.hasContext, !has.handoff && !r.hasCompact]).toEqual([false, false, false])
        // The name has what it would, before anything is drawn that only looks well.
        if (r.name < wish) expect([r.hasChoices, (has.context || has.cache) && r.hasScales]).toEqual([false, false])
      }
    }
  })

  test('what is asked for alone is given room, in the app’s cells', () => {
    expect(roomFor(200, { context: false, cache: false, choices: false, compact: false, handoff: false }).name).toBeGreaterThan(200 * CELL - 300)
  })
})
