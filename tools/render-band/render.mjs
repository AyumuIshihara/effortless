#!/usr/bin/env node
// Render rig for the effortless dashboard band, as the Claude desktop app (Code tab) draws it above the prompt.
//
//   node tools/render-band/render.mjs --percent 45 --width 768
//
// 1. Runs the real mod (hooks/register.tsx) in a temporary copy under `claude plugin test`, drives it into the asked
//    state and dumps the element tree it returns for the desktop band.
// 2. Writes a page that draws that tree with the installed desktop app's own renderer chunk and stylesheets
//    (see page.js), at the app's density, theme and zoom.
// 3. Opens it in headless Chrome at the app's zoom (as the device scale factor) and saves a PNG of the band plus a
//    JSON of measured boxes (CSS px).
//
// Nothing in hooks/ is changed.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..', '..')

// `claude plugin test` on the copy takes seconds, and minutes on a busy PC: past this it is taken to hang.
const TEST_MS = 5 * 60_000

// --- How a run is cut short --------------------------------------------------------------------------------------------
// By Ctrl+C, a Chrome that goes away or one that does not answer: the wait the run is in then fails with a Stop, and the
// run leaves as after any error, past what puts its temp folders away. fail() ends it on the spot: only where there is none.
class Stop extends Error {}
let cut
const isCut = new Promise((_ok, no) => (cut = (why) => no(new Stop(why))))
isCut.catch(() => {})
const unlessCut = (work) => Promise.race([work, isCut])
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => cut('中断しました'))

// --- Arguments -------------------------------------------------------------------------------------------------------
const argv = process.argv.slice(2)
const flag = (name) => argv.includes(`--${name}`)
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i === -1 || i + 1 >= argv.length ? fallback : argv[i + 1]
}
if (flag('help')) {
  console.log(readFileSync(join(HERE, 'README.md'), 'utf8'))
  process.exit(0)
}
const width = Number(opt('width', '768')) // CSS px of the band slot (the composer column; 768 at a wide window)
const params = {
  percent: Number(opt('percent', '19')),
  cacheMinutes: opt('cache', '59') === 'off' ? null : Number(opt('cache', '59')),
  effort: opt('effort', 'medium'),
  reason: opt('reason', 'a small fix in one file'),
  // The model the app is set to; what the judge answers for the message, and for one more after it (--then high:opus).
  model: opt('model', 'claude-opus-5-6'),
  tier: opt('tier', '') || '',
  then: opt('then', '') || '',
  handoff: opt('handoff', '') || '',
  judged: !flag('fresh'),
  judging: flag('judging'),
  working: flag('working'),
  auto: opt('auto', 'on') !== 'off',
  // As the app counts them: the band is the slot less its padding, a column 8.4 px.
  bodyColumns: Number(opt('columns', String(Math.floor((width - 24) / 8.4)))),
  isLight: opt('mode', 'dark') === 'light',
  press: (opt('press', '') || '').split(',').filter(Boolean),
  command: opt('command', '') || '',
  trace: Number(opt('trace', '0')),
  footer: flag('footer'),
  state: JSON.parse(opt('state', '{}')),
  options: Object.fromEntries((opt('options', '') || '').split(/,(?=\w+=)/).filter(Boolean).map((kv) => kv.split('='))),
}
const zoom = opt('zoom', 'app') === 'app' ? appZoom() : Number(opt('zoom'))
const mode = opt('mode', 'dark')
// The Code tab's CDS provider sets data-density on its own root (compact unless the person or a touch screen asks
// for comfortable; index.html's comfortable is only the boot page). 152.png/157.png match compact.
const density = opt('density', 'compact')
const out = resolve(opt('out', join(HERE, 'out', `band-${params.percent}-${width}.html`)))
// The PNG and the JSONs are named after it: with another ending they would be written over the page.
if (!out.endsWith('.html')) fail(`--out は .html で終わる名前にしてください（今は ${out}）`)
const serveOnly = flag('serve')
const treeFile = opt('tree', null)

// --- The installed app ------------------------------------------------------------------------------------------------
const ionDist = resolve(opt('app', '') || findApp())
const assets = join(ionDist, 'assets', 'v1')
const indexHtml = readFileSync(join(ionDist, 'index.html'), 'utf8')
const stylesheets = [...indexHtml.matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1])
const inlineStyles = [...indexHtml.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)]
  .filter((m) => !m[1].includes('static-composer'))
  .map((m) => m[2])
const chunks = readdirSync(assets).filter((f) => f.endsWith('.js'))
const renderer = chunks.find((f) => {
  const s = readFileSync(join(assets, f), 'utf8')
  return s.includes('data-press-cue') && s.includes('--engine-band-line') && s.includes('data-engine-tree')
})
if (!renderer) fail('could not find the renderer chunk (data-press-cue / --engine-band-line) in ' + assets)
const rendererSource = readFileSync(join(assets, renderer), 'utf8')
// The three imports the renderer's draw path really uses; everything else it imports is stubbed in the page.
const importsOf = [...rendererSource.matchAll(/import\s*\{([^}]*)\}\s*from\s*"\.\/([^"]+)"/g)].flatMap((m) =>
  m[1].split(',').map((p) => {
    const [name, local] = p.trim().split(/\s+as\s+/)
    return { name, local: local ?? name, file: m[2] }
  }),
)
const definitionOf = (file, exported) => {
  const s = readFileSync(join(assets, file), 'utf8')
  const ex = s.slice(s.lastIndexOf('export{'))
  const esc = (x) => x.replace(/[$]/g, '\\$')
  const m = new RegExp('([\\w$]+) as ' + esc(exported) + '[,}]').exec(ex) ?? new RegExp('[{,]' + esc(exported) + '[,}]').exec(ex)
  if (!m) return ''
  const local = m[1] ?? exported
  const d = new RegExp('(function ' + esc(local) + '\\(|[,; ]' + esc(local) + '=)').exec(s)
  return d ? s.slice(d.index, d.index + 300) : ''
}
const keyOf = (i) => `${i.file.replace(/-[\w-]{8}\.js$/, '')}:${i.name}`
const sourceOf = (i) => readFileSync(join(assets, i.file), 'utf8')
const tokensImport = importsOf.find((i) => sourceOf(i).startsWith('var e={radius:{cssVar:'))
const purifyImport = importsOf.find((i) => i.name === 't' && sourceOf(i).includes('DOMPurify') && /export\{\w+ as t\};?\s*$/.test(sourceOf(i)))
const windowImport = importsOf.find((i) => /^function \w+\(e\)\{return e\?\(\w+\(e\)\?e:e\.ownerDocument\)\?\.defaultView\?\?null:null\}/.test(definitionOf(i.file, i.name)))
const elementImport = importsOf.find((i) => /^function \w+\(e\)\{return e\?\.nodeType===1\?e:null\}/.test(definitionOf(i.file, i.name)))
// Newer builds (seen in 19.54601) write the tokens' CSS variables out in the renderer and import no token module.
const tokensOk = !!tokensImport || !rendererSource.includes('cssVar')
if (!tokensOk || !windowImport || !elementImport)
  fail(`renderer imports changed: tokens ${tokensOk}, ownerWindow ${!!windowImport}, asElement ${!!elementImport}`)
const names = rendererNames(rendererSource)

// --- 1. The tree, from the real mod -------------------------------------------------------------------------------------
const dumped = treeFile ? JSON.parse(readFileSync(treeFile, 'utf8')) : await dumpTree().catch(failed)
// --at <seconds>: hold every CSS animation inside the Svg leaves (the judge's dots, the countdown) at that moment, so a
// screenshot is repeatable. Without it they run, and the shot lands wherever they are.
const at = opt('at', null)
const trace = dumped.trace ?? null
const tree = trace ? trace[0].tree : at === null ? dumped : freeze(dumped, Number(at))

// --- 2. The page --------------------------------------------------------------------------------------------------------
mkdirSync(dirname(out), { recursive: true })
const rig = {
  tree,
  rendererUrl: `/assets/v1/${renderer}`,
  realModules: [tokensImport, purifyImport].filter(Boolean).map((i) => ({ key: keyOf(i), url: `/assets/v1/${i.file}`, export: i.name })),
  matchZoom: serveOnly ? zoom : 0,
  // Without the token module the renderer's helpers are spread over the app's shared chunks: the page loads them all.
  importFiles: tokensImport ? [] : [...new Set(importsOf.map((i) => i.file))],
  windowImport: keyOf(windowImport),
  elementImport: keyOf(elementImport),
  names,
  footer: flag('footer'),
  hit: (opt('hit', '') || '').split(',').filter(Boolean),
  hover: opt('hover', '') || '',
  used: [],
  trace,
}
const page = `<!doctype html>
<html lang="en" data-theme="claude" data-mode="${mode}" data-density="comfortable" data-color-version="v2" class="cds-root antialiased">
<head>
<meta charset="utf-8">
<title>effortless band render</title>
${stylesheets.map((h) => `<link rel="stylesheet" href="${h}">`).join('\n')}
${inlineStyles.map((s) => `<style>${s}</style>`).join('\n')}
<style>
  /* The rig's own frame: the page around the band slot. Everything inside [data-rig-band] is the app's. */
  body { margin: 0; padding: ${opt('hover', '') ? '150px 16px 16px' : '16px'}; }
  [data-rig-frame] { width: ${width}px; }
</style>
</head>
<body class="bg-surface-1 text-primary font-sans">
<!-- The CDS provider root the Code tab renders inside (Ha in shared-frame-*.js). -->
<div class="cds-root text-primary" data-density="${density}" data-mode="${mode}" data-platform="desktop" data-font="anthropic" style="font-size:var(--cds-font-size-body)">
<div data-rig-frame>
${flag('footer') ? `  <!-- The line under the chat box (EngineFooterStrip): it gets what the row's own controls leave of it. -->
  <span data-rig-band data-engine-footer-strip="true" class="flex min-w-0 shrink-[99999] grow basis-0 items-center justify-end gap-sm"><span class="contents"><span class="text-body text-secondary" style="display:block;min-width:0;max-width:100%"><span data-plugin-drawn="SessionMode"></span></span></span></span>
` : `  <!-- The AbovePrompt site as the app's React component (zm in ${renderer}) builds it: the band's wrapper classes
       (cn(bandRow(), "items-start py-[calc((48px-1lh)/2)]", ...) after tailwind-merge), the engine site, the drawn host. -->
  <div data-rig-band style="max-height:calc(15lh + 48px)" class="min-h-0 min-w-0 text-body text-primary gap-[5px] w-full min-h-[40px] rounded-composer bg-alpha-1 items-start py-[calc((48px-1lh)/2)] pointer-events-none block px-[12px] max-h-[min(15lh+48px,50vh)] select-text [&>[data-engine-site]]:[scrollbar-width:none] [&>[data-engine-site]]:box-content [&>[data-engine-site]]:-my-[calc((48px-1lh)/2)] [&>[data-engine-site]]:py-[calc((48px-1lh)/2)] [&>[data-engine-site]]:scroll-fade-y [&>[data-engine-site]]:-mx-[12px] [&>[data-engine-site]]:px-[12px] [&>[data-engine-site]]:pointer-events-none [&>[data-engine-site]>*]:pointer-events-auto">
    <div tabindex="-1" data-engine-site="AbovePrompt" data-engine-site-instance="above-prompt" data-engine-site-drawn="true" class="pointer-events-auto isolate -mx-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden px-1 outline-none [contain:paint] [scrollbar-gutter:stable]">
      <div style="display:block;min-width:0">
        <div data-plugin-drawn="AbovePrompt" class="[contain:none]"></div>
      </div>
    </div>
  </div>
`}</div>
</div>
<script>window.RIG = ${JSON.stringify(rig).replace(/</g, '\\u003c')}</script>
<script src="/rig/page.js"></script>
</body>
</html>
`
writeFileSync(out, page)
writeFileSync(out.replace(/\.html$/, '.tree.json'), JSON.stringify(tree, null, 1))

// --- 3. Serve and shoot -------------------------------------------------------------------------------------------------
const server = await serve()
const url = `http://127.0.0.1:${server.address().port}/out/${encodeURIComponent(out.split(/[\\/]/).pop())}`
if (serveOnly) {
  console.log(`serving ${url}  (zoom the browser to ${zoom.toFixed(4)} to match the app; Ctrl+C to stop)`)
  await isCut.catch(() => process.exit())
} else {
  const png = out.replace(/\.html$/, '.png')
  const shot = await screenshot(url, png).catch(failed)
  writeFileSync(out.replace(/\.html$/, '.measure.json'), JSON.stringify({ zoom, width, params, renderer, ...shot.measure }, null, 1))
  console.log(`renderer  ${renderer} (${ionDist})`)
  console.log(`state     ${JSON.stringify(params)}`)
  console.log(`page      ${out}`)
  console.log(`png       ${png}  (${shot.size}, zoom ${zoom.toFixed(4)})`)
  const { hit, texts, ...boxes } = shot.measure
  console.log(`measure   ${JSON.stringify(boxes)}`)
  if (hit) console.log(hitTable(hit))
  // Said outright: a Chrome that did not end would hold this up for good.
  process.exit()
}

// ======================================================================================================================

function freeze(node, seconds) {
  if (typeof node !== 'object' || node === null) return node
  const hold = `<style>*{animation-delay:-${seconds}s !important;animation-play-state:paused !important}</style>`
  const props = node.type === 'Svg' && typeof node.props?.source === 'string'
    ? {
        ...node.props,
        // An element's own delay (a frame of the countdown starts at its second) is kept, shifted by the held time: an
        // inline !important beats the stylesheet's.
        // The element delays are shifted first, then the hold is put in: shifting after would rewrite the hold's own.
        source: node.props.source
          .replace(/animation-delay:\s*(-?[\d.]+)s/g, (_m, d) => `animation-delay:${(Number(d) - seconds).toFixed(3)}s !important`)
          .replace(/(<svg\s[^>]*>)/, (m) => m + hold),
      }
    : node.props
  return { ...node, props, ...(node.children ? { children: node.children.map((c) => freeze(c, seconds)) } : {}) }
}

/** The redraws of a --trace run, in order: each RIG-STEP line (time, act, tree) with the RIG-RENDER lines before it. */
function traceOf(text) {
  const steps = []
  let renders = 0
  for (const line of text.split(/\r?\n/)) {
    if (line.includes('RIG-RENDER')) renders++
    const i = line.indexOf('RIG-STEP ')
    if (i !== -1) {
      steps.push({ renders, ...JSON.parse(line.slice(i + 'RIG-STEP '.length)) })
      renders = 0
    }
  }
  if (!steps.length) throw new Stop(`--trace: the mod logged no steps:\n${text.slice(-3000)}`)
  return steps
}

/**
 * The local names of the renderer's own functions that the page calls. The bundler renames them on every app build
 * (shapeTree was `hh`, then `Mm`), so each is found by what it does: a string, a property name or a shape that only
 * that function has. A miss, or two candidates, stops the run and names the function that moved.
 */
function rendererNames(src) {
  const id = '[\\w$]+'
  const esc = (x) => x.replace(/[$]/g, '\\$')
  const names = {}
  const find = (role, what, pattern, group = 1) => {
    const hits = new Set([...src.matchAll(new RegExp(pattern, 'g'))].map((m) => m[group]))
    if (hits.size !== 1)
      fail(`renderer chunk changed: ${hits.size ? `${hits.size} candidates (${[...hits].join(', ')})` : 'not found'} for ${role}, ${what}`)
    names[role] = [...hits][0]
  }
  // The AbovePrompt site hands the band's tree shaper and surface CSS to the shared site component as named props.
  // Newer builds keep the default in a variable of their own (`r = props.shapeTree ?? defaultShape`) before the site.
  const shapeDefault = `${id}=${id}\\.shapeTree\\?\\?(${id});return`
  if (new RegExp(shapeDefault).test(src))
    find('shapeTree', "the band's default tree shaper (`x = props.shapeTree ?? shaper`)", shapeDefault)
  else
    find('shapeTree', "the band's tree shaper (the AbovePrompt site's default shapeTree)",
      `component:"AbovePrompt"[^}]*?shapeTree:(?:${id}\\.shapeTree\\?\\?)?(${id})`)
  find('surfaceCss', "the band's surface CSS (the AbovePrompt site's surfaceCss, which sets --engine-band-line)",
    `component:"AbovePrompt"[^}]*?surfaceCss:(${id})`)
  // --footer: the line under the chat box has a shaper and a CSS of its own.
  if (flag('footer')) {
    find('shapeTree', "the footer line's tree shaper", `\\{surfaceCss:${id},shapeTree:(${id})\\}`)
    find('surfaceCss', "the footer line's surface CSS", `\\{surfaceCss:(${id}),shapeTree:${id}\\}`)
  }
  // Opens the host's shadow root once and puts the engine CSS plus the site's CSS in a <style> as its first child.
  find('attachRoot', 'the shadow-root setup (if (host.shadowRoot) return it; else attachShadow and add the engine CSS)',
    // Newer builds get the root from a helper and look for its first child instead.
    `function (${id})\\((${id}),${id}\\)\\{(?:if\\(\\2\\.shadowRoot\\)return \\2\\.shadowRoot;let ${id}=\\2\\.attachShadow\\(|var (${id})=${id}\\(\\2\\);if\\(\\3\\.firstChild!==null\\)return \\3;)`)
  // A fresh collector for what one draw leaves behind: the image leaves, the hover rules, the groups. Newer builds
  // declare it as a function, older ones as an arrow in a variable.
  const arrow = `(${id})=\\(\\)=>\\(\\{leaves:\\[\\],hoverRules:\\[\\]`
  const declared = `function (${id})\\(\\)\\{return\\{leaves:\\[\\],hoverRules:\\[\\]`
  find('newMarks', 'the marks collector (() => ({leaves: [], hoverRules: [], ...}))', src.match(new RegExp(declared)) ? declared : arrow)
  if (src.match(new RegExp(declared))) {
    // Newer builds: buildTree(tree, handlers, { marks, ink, liftsHoverCards }) wraps the element renderer; the site
    // calls it with the host's ink as `ink: inkOf(host)`.
    names.optionsStyle = true
    find('buildTree', 'the tree builder (tree, handlers, options = { marks, ink, liftsHoverCards })',
      `function (${id})\\(${id},${id},${id}\\)\\{(?:let|var) ${id}=${id}\\(${id},\\{handlers:${id},colorOf:${id},marks:${id}\\?\\.marks\\?\\?${esc(names.newMarks)}\\(\\)`)
    find('inkOf', "the host's ink (the site's `ink:` argument to the tree builder)",
      `${esc(names.buildTree)}\\(${id},${id}\\.handlers,\\{marks:${id},ink:(${id})\\(`)
  } else {
    // The element renderer takes the marks collector's result as a default parameter, after the colour resolver.
    find('buildTree', 'the element renderer (tree, handlers, colorOf = ..., marks = newMarks(), ...)',
      `function (${id})\\(${id},${id},${id}=${id},${id}=${esc(names.newMarks)}\\(\\)`)
    find('colorOf', "the colour resolver (the element renderer's default colorOf)",
      `function ${esc(names.buildTree)}\\(${id},${id},${id}=(${id}),`)
    // Where the shared site draws, the ink (the host's computed colour and font) comes from a helper called on the host.
    find('inkOf', "the host's ink (the argument the site passes the element renderer before liftsHoverCards)",
      `${esc(names.buildTree)}\\(${id},${id}\\.handlers,${id},${id},(${id})\\(${id}\\),${id}\\.liftsHoverCards`)
  }
  // Writes the collected hover rules into one <style>, wrapped in @media (hover:hover).
  // Newer builds take a third list, the rules that hold with or without a pointer (the collector's allRules).
  find('applyHover', 'the hover-rule writer (one <style> with @media (hover:hover){...})',
    `function (${id})\\((${id}),(${id})(?:,${id})?\\)\\{(?:let|var) ${id}=\\(?\\3\\.length===0\\?"":\`@media \\(hover:hover\\)\\{`)
  // Opens a hover card where the pointer rests: the binder the app runs over each drawn band. Only --hover needs it.
  if (opt('hover', ''))
    find('hoverCards', 'the hover-card binder (() => ({ bind, drop }))',
      `function (${id})\\(\\)\\{(?:let|var) ${id}=new WeakMap;function ${id}\\(${id},${id}=new Set\\)\\{for\\(let ${id} of ${id}\\.querySelectorAll\\("\\[data-hover-card\\]"\\)`)
  return names
}

/** --hit results as text: per key, its box and its buttons' boxes, then a grid of the button key each point hits. */
function hitTable(results) {
  const b = (r) => (r ? `x ${r.x} y ${r.y} w ${r.w} h ${r.h}` : 'clipped away')
  const lines = []
  for (const r of results) {
    lines.push('', `hit ${r.key}${r.kind ? ` (${r.kind})` : ''}`)
    if (r.error) {
      lines.push(`  ${r.error}`)
      continue
    }
    lines.push(`  box      ${b(r.box)}`, `  visible  ${b(r.visible)}`)
    for (const btn of r.buttons) lines.push(`  button   ${btn.key}: ${b(btn.box)}; visible ${b(btn.visible)}`)
    const head = ['', ...r.rows[0].hits.map((h) => `${h.x} (${h.at[0]})`)]
    const grid = [head, ...r.rows.map((row) => [`${row.y} (${row.hits[0].at[1]})`, ...row.hits.map((h) => h.hit)])]
    const widths = head.map((_, i) => Math.max(...grid.map((g) => g[i].length)))
    for (const g of grid) lines.push('  ' + g.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd())
  }
  return lines.join('\n').replace(/^\n/, '')
}

function fail(message) {
  console.error(`render-band: ${message}`)
  process.exit(1)
}

/** A run cut short, or stopped for a reason it knows, says that alone; a fault of the rig's own is shown with its place. */
function failed(error) {
  if (error instanceof Stop) fail(error.message)
  throw error
}

function findApp() {
  try {
    const loc = execFileSync('powershell', ['-NoProfile', '-Command', '(Get-AppxPackage -Name Claude).InstallLocation'], { encoding: 'utf8' }).trim()
    const dir = join(loc.split(/\r?\n/).pop(), 'app', 'resources', 'ion-dist')
    if (existsSync(join(dir, 'index.html'))) return dir
    // Newer builds ship it packed: the folder has to be unpacked first, outside the app.
    if (existsSync(`${dir}.asar`))
      fail(`the Claude desktop app keeps ion-dist packed (${dir}.asar); unpack it (npx @electron/asar extract <that file> <folder>) and pass --app <folder>`)
  } catch {}
  fail('could not find the Claude desktop app; pass --app <...>/app/resources/ion-dist')
}

/** The app's page zoom: Chromium stores it per host as a level, factor 1.2^level. */
function appZoom() {
  const prefs = join(process.env.LOCALAPPDATA ?? '', 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude', 'Preferences')
  const other = join(process.env.APPDATA ?? '', 'Claude', 'Preferences')
  for (const p of [prefs, other]) {
    try {
      const levels = JSON.parse(readFileSync(p, 'utf8')).partition?.per_host_zoom_levels ?? {}
      for (const hosts of Object.values(levels)) if (typeof hosts['claude.ai'] === 'number') return 1.2 ** hosts['claude.ai']
    } catch {}
  }
  return 1
}

async function dumpTree() {
  const folder = tempFolder('effortless-render-')
  const work = folder.path
  try {
    for (const part of ['.claude-plugin', 'hooks', 'commands', 'sounds', 'types', 'tsconfig.json'])
      if (existsSync(join(REPO, part))) cpSync(join(REPO, part), join(work, part), { recursive: true })
    if (params.trace) {
      // Each ui.render of the band says so on stdout, between the template's RIG-STEP lines.
      const file = join(work, 'hooks', 'register.tsx')
      const src = readFileSync(file, 'utf8')
      const patched = src.replace(/(\r?\n\s*)renderCalls\+\+/, "$1renderCalls++$1void $.store.set('__rigRenders', renderCalls)")
      if (patched === src) throw new Stop('--trace: no renderCalls++ in the AbovePrompt hook')
      writeFileSync(file, patched)
    }
    mkdirSync(join(work, 'tests'), { recursive: true })
    const test = readFileSync(join(HERE, 'dump.template.ts'), 'utf8').replace('const P: Params = __PARAMS__', () => `const P: Params = ${JSON.stringify(params)}`)
    writeFileSync(join(work, 'tests', 'dump.test.ts'), test)
    // `claude` is a .cmd shim on Windows, so it runs through the shell; the folder is ours (a temp dir), quoted.
    const run = spawnSync(`claude plugin test "${work}"`, {
      encoding: 'utf8',
      shell: true,
      timeout: TEST_MS,
      env: { ...process.env, CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1' },
      maxBuffer: 64 * 1024 * 1024,
    })
    // Ctrl+C ends the test as well, and is heard here only now: that is no band the mod did not draw.
    await unlessCut(new Promise(setImmediate))
    if (run.error?.code === 'ETIMEDOUT') {
      // The shell alone was ended: what it started still works in the folder.
      stopAllOf(folder)
      throw new Stop(`claude plugin test が ${TEST_MS / 60_000} 分たっても終わらないため、止めました`)
    }
    const text = `${run.stdout}\n${run.stderr}`
    if (params.trace) return { trace: traceOf(text) }
    const line = text.split(/\r?\n/).find((l) => l.includes('DUMP-TREE '))
    if (!line) throw new Stop(`the mod did not draw a band:\n${text.slice(-3000)}`)
    return JSON.parse(line.slice(line.indexOf('DUMP-TREE ') + 'DUMP-TREE '.length))
  } finally {
    await putAway(folder)
  }
}

/** A temp folder of this run's own, and what tells it from another put in its place. */
function tempFolder(prefix) {
  const path = mkdtempSync(join(tmpdir(), prefix))
  const { dev, ino } = lstatSync(path, { bigint: true })
  return { path, dev, ino }
}

/** Deletes a temp folder of this run's own, in up to 30 seconds: a file in it can be held for a while after Chrome is gone
 *  (21 s seen on a busy PC). One that stays, or is another by now, is named with the reason. */
async function putAway({ path, dev, ino }) {
  let why = '消した後も残っています'
  for (const until = performance.now() + 30_000; ; await wait(100)) {
    const isLast = performance.now() > until
    try {
      const now = lstatSync(path, { bigint: true, throwIfNoEntry: false })
      if (!now) return
      if (now.dev !== dev || now.ino !== ino) {
        why = '別の物に置き換わっています'
        break
      }
      if (!isLast) rmSync(path, { recursive: true, force: true })
    } catch (error) {
      why = error.message
    }
    if (isLast) break
  }
  console.error(`render-band: 一時フォルダを消していません: ${path}（${why}）`)
}

function serve() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' }
  const roots = { '/assets/': join(ionDist, 'assets'), '/rig/': HERE, '/out/': dirname(out) }
  const srv = createServer((req, res) => {
    let file, body
    // Any program can ask here, for no path at all or for a folder. An error thrown in here ends the script on the spot, past
    // what puts its temp folders away.
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      const prefix = Object.keys(roots).find((p) => path.startsWith(p))
      file = prefix && resolve(roots[prefix], '.' + path.slice(prefix.length - 1))
      // Of the folder of --out the page alone, and of the rig's its script: what else lies there is nobody's to read here.
      if (prefix === '/assets/' ? file.startsWith(roots[prefix]) : file === out || file === join(HERE, 'page.js')) body = readFileSync(file)
    } catch {}
    if (!body) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'access-control-allow-origin': '*' })
    res.end(body)
  })
  return new Promise((ok) => srv.listen(Number(opt('port', '0')), '127.0.0.1', () => ok(srv)))
}

function findChrome() {
  const named = opt('chrome', '')
  if (flag('chrome') && !existsSync(named)) fail(`--chrome のファイルがありません: ${named}`)
  const candidates = [
    named,
    join(process.env.PROGRAMFILES ?? '', 'Google/Chrome/Application/chrome.exe'),
    join(process.env['PROGRAMFILES(X86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
    join(process.env.PROGRAMFILES ?? '', 'Microsoft/Edge/Application/msedge.exe'),
    join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
  ]
  const found = candidates.find((c) => c && existsSync(c))
  if (!found) fail('no Chrome or Edge found; pass --chrome <path>')
  return found
}

/**
 * Starts a headless Chrome that keeps its profile and its temp files in this folder. A fresh profile unpacks the extensions
 * the PC installs for all its users into the temp folder and leaves them there (36 MB a run, seen with Chrome 159): so it
 * gets no extensions, and not the PC's own temp folder.
 */
function startChrome(exe, folder) {
  const [profile, temp] = ['profile', 'temp'].map((name) => join(folder.path, name))
  for (const path of [profile, temp]) mkdirSync(path)
  const flags = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--disable-extensions', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', 'about:blank']
  let started
  try {
    started = spawn(exe, flags, { stdio: 'ignore', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } })
  } catch (error) {
    throw new Stop(`Chrome を起動できません: ${error.message}（${exe}）`)
  }
  const chrome = { started, folder, portFile: join(profile, 'DevToolsActivePort'), isOver: false }
  started.on('error', (error) => cut(`Chrome を起動できません: ${error.message}（${exe}）`))
  started.on('exit', (code, signal) => {
    chrome.isOver = true
    cut(`Chrome が途中で終わりました（${signal ?? `終了コード ${code}`}）`)
  })
  return chrome
}

/** Where Chrome listens, once it has written that down. Kept from then on: another folder may stand there at the end, with the
 *  address of a Chrome that is not this run's. */
function listensAt(chrome) {
  try {
    const [, port, path] = /^(\d+)\s+(\/devtools\/browser\/[\w-]{36})/.exec(readFileSync(chrome.portFile, 'utf8')) ?? []
    if (port) chrome.at ??= { pages: `http://127.0.0.1:${port}/json/list`, browser: `ws://127.0.0.1:${port}${path}` }
  } catch {}
  return chrome.at
}

/** What Chrome answers. No answer in 30 seconds cuts the run short. */
function answered(what, work) {
  const late = setTimeout(() => cut(`Chrome が 30 秒たっても答えません（${what}）`), 30_000)
  return unlessCut(work).finally(() => clearTimeout(late))
}

/** The page of a Chrome just started: takes a DevTools command, gives its result. */
async function pageOf(chrome) {
  let page
  for (const until = performance.now() + 30_000; !page; ) {
    if (performance.now() > until) throw new Stop('Chrome が 30 秒たっても接続を受け付けません')
    await sleep(100)
    const at = listensAt(chrome)
    if (at) page = (await answered('ページの一覧', fetch(at.pages).then((r) => r.json()).catch(() => []))).find((t) => t.type === 'page')
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  ws.onclose = () => cut('Chrome との接続が切れました')
  await answered('ページへの接続', new Promise((ok) => (ws.onopen = ok)))
  let id = 0
  const pending = new Map()
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    }
  }
  return (method, params = {}) =>
    answered(method, new Promise((ok, no) => {
      const n = ++id
      pending.set(n, (msg) => (msg.error ? no(new Error(`${method}: ${msg.error.message}`)) : ok(msg.result)))
      ws.send(JSON.stringify({ id: n, method, params }))
    }))
}

/**
 * Whether that Chrome is over. It is asked to close, by a connection of its own (the page's can be the one that broke), and
 * stopped where it does not. Both can take long: 21 s to close and 45 s to die were seen on a busy PC.
 */
async function hasEnded(chrome) {
  if (!chrome.started.pid) return true // It never started.
  const isOver = async (seconds) => {
    for (const until = performance.now() + seconds * 1000; !chrome.isOver && performance.now() < until; ) await wait(50)
    return chrome.isOver
  }
  const at = chrome.isOver ? undefined : listensAt(chrome)
  if (at) {
    const ws = new WebSocket(at.browser)
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
    if ((await isOver(30)) && chrome.started.exitCode === 0) return true
  }
  console.error('render-band: Chrome を止めて、終わるのを待っています')
  const isNoneLeft = stopChrome(chrome)
  return (await isOver(60)) && isNoneLeft
}

/** Stops a Chrome that does not close, and what one that died has left running: all that name this run's folder in their
 *  command line. By the ids of their parents a stranger could pass for one of them: Windows gives an id out again. Gives
 *  whether none of them is left: a child can still write into the folder once Chrome itself is gone. */
function stopChrome({ started, folder }) {
  let isNoneLeft = true
  if (process.platform === 'win32') {
    isNoneLeft = stopAllOf(folder, `Name='${basename(started.spawnfile)}'`)
  }
  started.kill('SIGKILL')
  return isNoneLeft
}

/** Ends every program that names this run's folder in its command line (Windows). Gives whether none is left. */
function stopAllOf(folder, which = "Name<>'powershell.exe'") {
  if (process.platform !== 'win32') return false
  const ours = `Get-CimInstance Win32_Process -Filter "${which} AND CommandLine LIKE '%${basename(folder.path)}%'"`
  const script = `$ErrorActionPreference = 'Stop'; while ($left = ${ours}) { $left | Invoke-CimMethod -MethodName Terminate -ErrorAction SilentlyContinue | Out-Null; Start-Sleep -Milliseconds 200 }`
  // In a console of its own, hidden: Ctrl+C pressed once more ends every program of this one.
  return spawnSync('powershell', ['-NoProfile', '-Command', script], { stdio: 'ignore', timeout: 90_000, windowsHide: true }).status === 0
}

/** Headless Chrome over the DevTools protocol: the app's zoom as the device scale factor, wait for the page, shoot. */
async function screenshot(pageUrl, png) {
  // Known before there is anything to put away.
  if (typeof WebSocket === 'undefined') fail(`Node 22 以降で動かしてください（今は ${process.version}）`)
  const exe = findChrome()
  // Ctrl+C pressed while the page was made is heard here only now.
  await unlessCut(new Promise(setImmediate))
  const folder = tempFolder('effortless-render-chrome-')
  let chrome
  try {
    chrome = startChrome(exe, folder)
    const send = await pageOf(chrome)
    const viewW = width + 32
    await send('Emulation.setDeviceMetricsOverride', { width: viewW, height: 400, deviceScaleFactor: zoom, mobile: false })
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: mode }] })
    await send('Page.enable')
    await send('Page.navigate', { url: pageUrl })
    let state = ''
    for (let i = 0; i < 200 && state !== 'ready' && state !== 'error'; i++) {
      await sleep(100)
      state = (await send('Runtime.evaluate', { expression: 'document.documentElement.dataset.rigStatus || ""', returnByValue: true })).result.value
    }
    if (state !== 'ready') {
      const err = (await send('Runtime.evaluate', { expression: 'document.body.innerText.slice(-2000)', returnByValue: true })).result.value
      throw new Stop(`the page did not draw (${state || 'timeout'}): ${err}`)
    }
    // --wait S: let S seconds of real time pass before the shot, so animations that run once can be seen at their end.
    await sleep(300 + Number(opt("wait", "0") || 0) * 1000)
    const measure = JSON.parse((await send('Runtime.evaluate', { expression: 'JSON.stringify(RIG_MEASURE)', returnByValue: true })).result.value)
    if (rig.hit.length) {
      const res = await send('Runtime.evaluate', { expression: 'JSON.stringify(RIG_HIT())', returnByValue: true })
      if (res.exceptionDetails) throw new Stop(`--hit: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`)
      measure.hit = JSON.parse(res.result.value)
    }
    // --hover: the pointer rests on that button, and what the app shows for it is in the shot: the card opens above.
    if (rig.hover) {
      const point = (await send('Runtime.evaluate', { expression: 'RIG_POINT()', returnByValue: true })).result.value
      if (!point) throw new Stop(`--hover: no button or box keyed ${rig.hover} on the band`)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
      await sleep(500)
    }
    const rect = JSON.parse(
      (await send('Runtime.evaluate', { expression: 'JSON.stringify(document.querySelector("[data-rig-band]").getBoundingClientRect())', returnByValue: true })).result.value,
    )
    const pad = 12
    const above = rig.hover ? 140 : pad
    const clip = { x: Math.max(0, rect.x - pad), y: Math.max(0, rect.y - above), width: rect.width + 2 * pad, height: rect.height + above + pad, scale: 1 }
    if (trace) {
      // --trace: start the replay and shoot frames as fast as the browser gives them, each named by its time (ms).
      const frames = png.replace(/\.png$/, '-frames')
      mkdirSync(frames, { recursive: true })
      // The frames of a run before go; whatever else lies there is not the rig's.
      for (const name of readdirSync(frames)) if (/^\d{4}-\d{5,}\.png$/.test(name)) rmSync(join(frames, name))
      const end = trace[trace.length - 1].t + 400
      await send('Runtime.evaluate', { expression: 'RIG_PLAY()' })
      const t0 = Date.now()
      for (let n = 0; Date.now() - t0 < end; n++) {
        const t = Date.now() - t0
        const { data } = await send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true })
        writeFileSync(join(frames, `${String(n).padStart(4, '0')}-${String(t).padStart(5, '0')}.png`), Buffer.from(data, 'base64'))
      }
      console.log(`frames    ${frames}`)
      console.log(`redraws   ${trace.map((s) => `${s.t}ms ${s.label}: ${s.renders}`).filter((l) => !l.endsWith(': 0')).join(', ')}`)
    }
    // A capture beyond the viewport closes the open card.
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: !rig.hover })
    writeFileSync(png, Buffer.from(data, 'base64'))
    return { measure, size: `${Math.round(clip.width * zoom)}x${Math.round(clip.height * zoom)} px` }
  } finally {
    if (!chrome || (await hasEnded(chrome))) await putAway(folder)
    else console.error(`render-band: Chrome（PID ${chrome.started.pid}）の終了を確認できないため、一時フォルダを消していません: ${folder.path}`)
  }
}

function sleep(ms) {
  return unlessCut(wait(ms))
}
