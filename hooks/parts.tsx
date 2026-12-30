// What effortless's bands are built of, in the colours of hooks/look.ts. Each part takes the elements of the surface it is
// drawn on, one with pictures; the terminal's rows are in hooks/register.tsx. Lengths here are CSS pixels, as the
// pictures' are.
//
// A band is one plain face, with nothing drawn behind what is on it. What can be pressed floats on that, clear of the
// band's edge; what is only read has no face of its own. The desktop app lays each band on a rounded card of its own, with
// 12 px or so around what is drawn: there that card is the face, as a second one in it leaves a thick rim.
import type { BoxProps, Elements, RenderChildren, TextProps, UiPressArgument } from 'claude-code'
import { CELL, CHART_W, type Chart, chartHeight, chartSvg, closeSvg, type IconName, iconSvg, ink, rainbowAt, scaleWidth, spinSvg, toggleSvg, type Tone, toneOf } from './look'

/** `hasCards`: a Button can hold a picture or a box here. Only the desktop app draws one; VS Code and the mobile apps
 * draw a Button's label alone. `isBare`: a band stands on the app's own card, in the app's light or dark: it is of that card's colour,
 * which shows only where the app is light and Claude Code's theme is not, and keeps the words readable there. */
export type Els = Pick<Elements['desktop'], 'Box' | 'Text' | 'Button' | 'Input' | 'Select' | 'Svg' | 'Link'> & { hasCards: boolean; isBare: boolean }
type Press = (e: UiPressArgument) => unknown
type Keyed = { key?: string }

const across = (px: number) => +(px / CELL).toFixed(3)
/** Down, a row of a height is 20 px, and a row of padding, margin or gap 10. */
export const down = (px: number) => +(px / 20).toFixed(3)
const space = (px: number) => +(px / 10).toFixed(3)
/** A band of one row with a border, that included, and what is inside the border. */
export const BAND_H = 46
export const ROW_H = BAND_H - 2
/** The one row on the app's card, which has the room above and below it. */
const BARE_H = 38
/** The app's card keeps about 14 px above and below what is drawn, too much for one row: the row reaches this far into it,
 * on each side. */
export const BARE_TRIM = 6
/** What can be pressed is this high. */
export const PRESS_H = 28

/** A band's frame: one row, its parts centred on it, or with a height a stack of them. `row`: what stands in its one row is this
 * high at most. In the accent's shade unless told, where it is not bare. */
export function frame({ Box, isBare }: Els, key: string, children: RenderChildren, { height, row = 0, tone = toneOf() }: { height?: number; row?: number; tone?: { face: string; edge: string } } = {}) {
  return (
    <Box key={key} flexDirection={height ? 'column' : 'row'} alignItems={height ? 'stretch' : 'center'} height={down(height ?? (isBare ? Math.max(BARE_H, row) : BAND_H))} padding={0} overflow="hidden" {...(isBare ? { backgroundColor: ink().card, ...(height ? {} : { marginY: space(-BARE_TRIM) }) } : { borderStyle: 'round' as const, borderColor: tone.edge, backgroundColor: tone.face })}>
      {children}
    </Box>
  )
}
/** A short line between two parts of a row. */
export const rule = ({ Box }: Els) => <Box width={across(1)} height={down(20)} flexShrink={0} backgroundColor={ink().line} />
/** The hairline under a head. */
export const line = ({ Box }: Els) => <Box height={down(1)} flexShrink={0} backgroundColor={ink().line} />

type Lay = { px?: number; py?: number; gap?: number; height?: number; width?: number } & Keyed & Omit<BoxProps, 'height' | 'width' | 'gap'>
/** A row, its parts centred on it unless told otherwise. */
export function row({ Box }: Els, { px = 0, py = 0, gap = 0, height, width, ...more }: Lay, ...children: RenderChildren[]) {
  return (
    <Box flexDirection="row" alignItems="center" flexShrink={0} paddingX={across(px)} paddingY={space(py)} columnGap={across(gap)} {...(height ? { height: down(height) } : {})} {...(width ? { width: across(width) } : {})} {...more}>
      {children}
    </Box>
  )
}
/** A stack. */
export function column({ Box }: Els, { px = 0, py = 0, gap = 0, height, width, ...more }: Lay, ...children: RenderChildren[]) {
  return (
    <Box flexDirection="column" flexShrink={0} paddingX={across(px)} paddingY={space(py)} rowGap={space(gap)} {...(height ? { height: down(height) } : {})} {...(width ? { width: across(width) } : {})} {...more}>
      {children}
    </Box>
  )
}

type Words = TextProps & Keyed
export const text = ({ Text }: Els, color: string, content: RenderChildren, more: Words = {}) => <Text color={color} {...more}>{content}</Text>
/** A label beside or under a value. */
export const small = (els: Els, color: string, content: RenderChildren, more: Words = {}) => text(els, color, content, { size: 'caption', ...more })
/** A word in every colour, a letter in each: the effort while ultracode is on. On any surface. `isLight`: what it stands on,
 * where that is not a band of effortless's own. */
export const rainbow = ({ Text }: Pick<Els, 'Text'>, word: string, more: Words = {}, isLight?: boolean) => (
  <Text {...more}>{[...word].map((letter, i) => <Text color={rainbowAt(i, word.length, isLight)}>{letter}</Text>)}</Text>
)

/** Where the mark at a band's left end begins: the chart of dots, or what the band is about. */
const MARK_X = 6
/** The chart of dots, on the band itself. */
export function chartCell(els: Els, chart: Chart, alt: string, lines: readonly string[] = []) {
  const { Svg } = els
  return row(els, { key: 'chart', paddingLeft: across(MARK_X) }, <Svg source={chartSvg(chart)} alt={alt} width={CHART_W} height={chartHeight(chart.rows)} />, help(els, lines))
}
/** What a band is about, in its colour; with `since`, something under way for that many seconds. */
export function iconCell(els: Els, icon: IconName, tone: Tone, since?: number) {
  const { Box, Svg } = els
  return row(els, { key: 'icon', paddingLeft: across(MARK_X) },
    <Box width={across(32)} height={down(32)} padding={0} flexDirection="row" alignItems="center" justifyContent="center" borderStyle="single" borderColor={tone.rim} backgroundColor={tone.wash}>
      <Svg source={since === undefined ? iconSvg(icon, tone.on) : spinSvg(tone.on, since)} alt="" width={20} height={20} />
    </Box>)
}

/** Two lines that give way together: each is cut on its own row, never wrapped. */
export function twoLines({ Box }: Els, first: RenderChildren, second: RenderChildren) {
  return (
    <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} justifyContent="center" paddingBottom={space(1.5)}>
      <Box flexDirection="row" alignItems="center" minWidth={0} height={down(20)}>{first}</Box>
      <Box flexDirection="row" alignItems="center" minWidth={0} height={down(17)}>{second}</Box>
    </Box>
  )
}
/** What a pointer resting on the nearest keyed Box around it reads, in a card the app draws and places. */
export function help({ Box, Text }: Els, lines: readonly string[]) {
  return lines.length === 0 ? null : (
    <Box position="absolute" display="none" flexDirection="column" rowGap={space(4)} hover={{ display: 'flex' }}>
      {lines.map(words => <Text size="footnote">{words}</Text>)}
    </Box>
  )
}

/** A reading, in line with the two lines of the band's name: its name and its figure over a scale, or without one the
 * figure under the name. */
export function reading(els: Els, key: string, name: string, figure: RenderChildren, scale?: { source: string; ticks: number; alt: string }, lines: readonly string[] = []) {
  const { Box, Svg } = els
  const label = small(els, ink().mid, name)
  if (!scale) return column(els, { key }, column(els, { gap: 1 }, <Box flexDirection="row" alignItems="center" height={down(17)}>{label}</Box>, <Box flexDirection="row" alignItems="center" height={down(19)}>{figure}</Box>), help(els, lines))
  const width = scaleWidth(scale.ticks)
  return column(els, { key, width },
    <Box flexDirection="column" rowGap={space(4)} paddingBottom={space(3)}>
      <Box flexDirection="row" alignItems="center" justifyContent="space-between" height={down(19)}>{[label, figure]}</Box>
      <Box flexDirection="row" height={down(8)}><Svg source={scale.source} alt={scale.alt} width={width} height={8} /></Box>
    </Box>,
    help(els, lines))
}
/** A figure of a reading, with its unit; in `color` where it asks for attention. */
export const percent = (els: Els, value: number, color?: string) => {
  const t = ink()
  return row(els, { gap: 1 }, text(els, color ?? t.hi, String(Math.round(value)), { weight: 'medium', tabular: true }), small(els, color ?? t.mid, '%'))
}

/** The app lights a card under the pointer with a rounded veil 6 px wider than it. A button is laid this much wider than
 * its place at both ends and cut there, so the veil lights the place evenly, to its edges. */
const CUT = 12
const CLEAR = '#00000000'
type Pressable = {
  key: string
  /** What the button is called: the app's other surfaces draw this alone, and a screen reader says it. */
  label: string
  onPress: Press
  autoFocus?: boolean
  height?: number
  /** The main action, one to a band. */
  isMain?: boolean
  /** A key that does the same. */
  hotkey?: string
  width?: number
  help?: readonly string[]
}
/** What a button's place is filled with and edged with. Neither: the word stands on the band, and only the light under the
 * pointer shows the place. */
type Face = { face?: string; edge?: string }
/** A rounded place that can be pressed. What `children` draw in a colour given a hover lights with it. */
export function pressable(els: Els, { key, label, onPress, autoFocus, height = PRESS_H, isMain, hotkey, width, help: lines = [] }: Pressable, { face, edge = CLEAR }: Face, inner: Omit<BoxProps, 'height' | 'width' | 'key'>, children: RenderChildren, more: BoxProps = {}) {
  const { Box, Button } = els
  const focus = autoFocus ? { autoFocus: true as const } : {}
  const press = async (e: UiPressArgument) => { await onPress(e) }
  if (!els.hasCards) {
    const keys = { ...focus, ...(hotkey ? { hotkey } : {}) }
    return row(els, { key: `${key}-box` }, isMain ? <Button key={key} variant="primary" label={label} {...keys} onPress={press} /> : <Button key={key} plain label={label} {...keys} onPress={press} />)
  }
  return (
    <Box key={`${key}-box`} flexDirection="column" flexShrink={0} {...(width ? { width: across(width) } : {})} {...more}>
      {/* A box with a border has rounded corners, and cuts what is in it there. */}
      <Box flexDirection="column" padding={0} overflow="hidden" borderStyle="single" borderColor={edge} {...(face ? { backgroundColor: face } : {})}>
        <Box flexDirection="column" marginLeft={across(-CUT)} marginRight={across(-CUT)}>
          <Button key={key} plain label={label} {...focus} onPress={press}>
            <Box key={`${key}-face`} height={down(height - 2)} {...inner}>
              {children}
            </Box>
          </Button>
        </Box>
      </Box>
      {/* On a button of its own, clipped away: a card given a hotkey draws the letter on its face. */}
      {hotkey ? <Box key={`${key}-key`} position="absolute" width={0} height={1} overflow="hidden"><Button key={`${key}-${hotkey}`} plain hotkey={hotkey} label={label} onPress={press} /></Box> : null}
      {help(els, lines)}
    </Box>
  )
}
/** How far the light under the pointer reaches past what stands in line with things above or below it. */
const HANG = 8
const HANGS = { marginLeft: across(-HANG), marginRight: across(-HANG) }
/** `main`: the way on, in the band's colour; `plain`: another way; `quiet`: a way out, with no face. `fault`: a press away
 * from something that is not undone. `hangs`: the word stands in line with others in a column. */
type Look = { kind?: 'main' | 'plain' | 'quiet' | 'fault'; tone?: Tone; hangs?: boolean; px?: number }
/** A word to press. */
export function button(els: Els, what: Omit<Pressable, 'isMain'>, { kind = 'plain', tone = toneOf(), hangs, px = hangs ? HANG : 11 }: Look = {}) {
  const t = ink()
  const color = { main: tone.on, plain: t.hi, quiet: t.mid, fault: t.fault }[kind]
  const face: Face = kind === 'main' ? { face: tone.wash, edge: tone.rim } : kind === 'plain' ? { face: t.lift, edge: t.rim } : {}
  return pressable(els, { ...what, isMain: kind === 'main' }, face, { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingX: across(px + CUT) },
    text(els, color, what.label, { wrap: 'truncate', size: 'footnote', ...(kind === 'main' ? { weight: 'semibold' } : {}), ...(kind === 'quiet' ? { hover: { color: t.hi } } : {}) }),
    hangs ? HANGS : {})
}
/** A picture to press. */
export function iconButton(els: Els, what: Omit<Pressable, 'isMain'>, source: string, size = 16) {
  const { Svg } = els
  return pressable(els, { width: what.height ?? PRESS_H, ...what }, {}, { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }, <Svg source={source} alt="" width={size} height={size} />)
}
/** The way out of a band: a cross, and on a surface that draws a button's label alone, that as its word. */
export const closeButton = (els: Els, key: string, onPress: Press, label = '閉じる') => iconButton(els, { key, label: els.hasCards ? label : '✕', onPress }, closeSvg(ink().mid), 12)

export type Choice = { key: string; name: string; onPress: Press; label?: string; help?: readonly string[] }
/** One of a few, side by side in a trough: the one picked has a face, in the accent. `isHand`: a grey one, where it is the
 * person who holds the effort, or where another thing is the band's main one. */
export function choices(els: Els, list: readonly Choice[], picked: number, { isHand, px = 9, width, size = 'footnote' }: { isHand?: boolean; px?: number; width?: number; size?: TextProps['size'] } = {}) {
  const { Box } = els
  const t = ink()
  const buttons = list.map(({ key, name, onPress, label = name, help: lines }, i) => {
    const isPicked = i === picked
    const color = !isPicked ? t.low : isHand ? t.hi : t.on
    return pressable(els, { key, label: isPicked ? `${label}（選択中）` : label, onPress, height: PRESS_H - 2, ...(width ? { width } : {}), ...(lines ? { help: lines } : {}) },
      !isPicked ? {} : isHand ? { face: t.lift, edge: t.rim } : { face: t.accent.wash, edge: t.accent.rim },
      { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingX: across((width ? 0 : px) + CUT) },
      text(els, color, name, { size, ...(isPicked ? { weight: 'medium' } : { hover: { color: t.hi } }) }))
  })
  if (!els.hasCards) return row(els, {}, buttons)
  return <Box flexDirection="row" alignItems="center" flexShrink={0} paddingX={across(1)} paddingY={space(1)} columnGap={across(1)} borderStyle="round" borderColor={t.rim} backgroundColor={t.trough}>{buttons}</Box>
}
/** Off or on in one button, where there is no room for the few: what it is set to is on it, in the accent while it is on. */
export function onOff(els: Els, what: Omit<Pressable, 'isMain' | 'label'>, name: string, value: string, isOn: boolean) {
  const t = ink()
  return pressable(els, { width: 114, ...what, label: `${name}: ${value}` }, isOn ? { face: t.accent.wash, edge: t.accent.rim } : { face: t.lift, edge: t.rim }, { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', columnGap: across(7), paddingX: across(CUT) }, [
    small(els, t.mid, name),
    text(els, isOn ? t.on : t.hi, value, { size: 'footnote', weight: 'medium' }),
  ])
}
/** The pages of a panel: a line in the accent stands under the one that is open, on the head's own. */
export function tabs(els: Els, list: readonly Choice[], picked: number, height: number) {
  const { Box } = els
  const t = ink()
  return list.map(({ key, name, onPress, help: lines }, i) => (
    <Box key={`${key}-tab`} position="relative" flexDirection="row" alignItems="center" flexShrink={0} height={down(height)}>
      {pressable(els, { key, label: i === picked ? `${name}（選択中）` : name, onPress, ...(lines ? { help: lines } : {}) }, {}, { flexDirection: 'row', alignItems: 'center', paddingX: across(10 + CUT) },
        text(els, i === picked ? t.hi : t.low, name, { size: 'footnote', ...(i === picked ? { weight: 'medium' } : { hover: { color: t.hi } }) }))}
      {i === picked ? <Box position="absolute" bottom={0} left={across(10)} right={across(10)} height={down(2)} backgroundColor={t.on} /> : null}
    </Box>
  ))
}

export type Way = { key: string; name: string; says: string; onPress: Press; chart?: Chart }
/** One of two, each with what it does said under its name. They share the width. */
export function ways(els: Els, list: readonly Way[], picked: number, height: number) {
  const { Svg } = els
  const t = ink()
  return list.map(({ key, name, says, onPress, chart }, i) => {
    const isPicked = i === picked
    return pressable(els, { key, label: isPicked ? `${name}（選択中）` : name, onPress, height, help: [says] }, isPicked ? { face: t.accent.wash, edge: t.accent.rim } : { face: t.trough, edge: t.rim },
      { flexDirection: 'row', alignItems: 'center', columnGap: across(6), paddingX: across(8 + CUT) }, [
        chart ? <Svg source={chartSvg(chart)} alt="" width={CHART_W} height={chartHeight(chart.rows)} /> : null,
        row(els, { px: 6, flexGrow: 1, flexShrink: 1, minWidth: 0 }, twoLines(els,
          text(els, isPicked ? t.hi : t.mid, name, { weight: 'medium', wrap: 'truncate', ...(isPicked ? {} : { hover: { color: t.hi } }) }),
          small(els, isPicked ? t.mid : t.low, says, { wrap: 'truncate' }))),
        isPicked ? row(els, { width: 24 }, <Svg source={iconSvg('check', t.on)} alt="" width={16} height={16} />) : null,
      ], { flexGrow: 1, width: 0, minWidth: 0 })
  })
}

/** Off or on, with what it switches beside it. */
export function toggle(els: Els, key: string, words: string, isOn: boolean, onPress: Press, { height = 30, help: lines = [] }: { height?: number; help?: readonly string[] } = {}) {
  const { Svg } = els
  return pressable(els, { key, label: `${words}（${isOn ? 'オン' : 'オフ'}）`, onPress, height, help: lines }, {}, { flexDirection: 'row', alignItems: 'center', columnGap: across(10), paddingX: across(HANG + CUT) }, [
    <Svg source={toggleSvg(isOn)} alt={isOn ? 'オン' : 'オフ'} width={30} height={18} />,
    text(els, ink().hi, words, { size: 'footnote', wrap: 'truncate' }),
  ], HANGS)
}

/** A band that tells something and says what to do about it. `short`: its words where there is no room for `body`. */
export function note(els: Els, key: string, { mark, tone = toneOf(), title, body, short = body, extra, actions }: { mark: RenderChildren; tone?: Tone; title: string; body: string; short?: string; extra?: RenderChildren; actions?: RenderChildren }) {
  const t = ink()
  return frame(els, key, [
    mark,
    row(els, { key: `${key}-words`, px: 12, flexGrow: 1, flexShrink: 1, minWidth: 0 },
      twoLines(els, text(els, t.hi, title, { key: `${key}-title`, weight: 'semibold', wrap: 'truncate' }), text(els, t.mid, short, { key: `${key}-body`, size: 'footnote', wrap: 'truncate' })),
      help(els, [body])),
    extra ?? null,
    actions ? row(els, { key: `${key}-actions`, gap: 6, paddingRight: across(8) }, actions) : null,
  ], { tone })
}
