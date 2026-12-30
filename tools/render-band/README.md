# render-band

Renders the dashboard band above the prompt the way the Claude desktop app (Code tab) draws it, as a PNG, without
opening the app. Use it to check a visual change to the band before shipping it.

```
node tools/render-band/render.mjs --percent 45 --at 0
```

Prints the paths of the page, the PNG and a JSON of the measured boxes and of the words drawn, each with its place and
colour (CSS px), all in `tools/render-band/out/`.

## How it stays faithful

1. **The tree comes from the real mod.** The script copies the mod to a temp folder, writes `dump.template.ts` into it
   as a test, and runs `claude plugin test` on the copy. The test drives the hooks (judge verdict, one turn, cache,
   context) and prints what the band returns for `AbovePrompt` on desktop. `hooks/` is never touched.
2. **The DOM and CSS come from the installed app.** `page.js` fetches the app's renderer chunk (the one containing
   `data-press-cue` and `--engine-band-line`), strips its imports and runs it with the app's other modules stubbed,
   except the design tokens and DOMPurify, which are imported for real. Newer builds (seen in 19.54601) have no token
   import and spread the renderer's helpers over many shared files, so there every module it imports is loaded for real
   and only one that fails to load is stubbed (listed under `stubbed` in the JSON). It then calls the app's own functions: the band's
   tree shaper, the shadow-root setup with the engine CSS and the band's surface CSS, and the element renderer. The page
   loads the app's three stylesheets and fonts from `ion-dist`, and nests the host in the same wrappers and classes the
   app uses.
3. **The app's zoom.** Chromium stores the app's page zoom as a level (`per_host_zoom_levels` in the app's
   `Preferences`). The script reads it (2.5 here, so a factor of 1.5774) and passes it to headless Chrome as the device
   scale factor. The PNG is in device pixels, like a screenshot of the app.

The script finds the renderer, the token module and the helper imports by content, not by file name, and the renderer's
own functions (tree shaper, shadow-root setup, marks collector, element renderer, colour resolver, ink, hover-rule
writer, surface CSS) by what they do, not by their minified names, which change with every app build (`rendererNames`
in `render.mjs`). After an app update it either keeps working or exits and says which of these it could not find.

## Options

| flag | default | |
|---|---|---|
| `--percent N` | 19 | how full the chat is |
| `--width N` | 768 | CSS px of the band slot (the composer column; 768 in a wide window) |
| `--at S` | live | freezes the CSS animations inside Svg leaves at S seconds, for repeatable shots (0 = the start of a movement) |
| `--wait S` | 0 | let S seconds of real time pass before the shot: use it for animations that run once (an entrance), which `--at` cannot hold past their end |
| `--trace MS` | | simulates clicks: presses the `--press` buttons on the drawn band, records every redraw for MS ms of the mod's clock, then replays each one at its time with the app's renderer (a redraw swaps the whole band, as in the app) and shoots frames into `out/<name>-frames/` (named by ms; those of an earlier run there are deleted, nothing else is). Prints the redraws per step. Use it for flicker, animations across redraws and clicks that get lost |
| `--command C`, `--press k1,k2` | | run an `/effortless` subcommand first (`--command settings` opens the settings panel), then press band buttons by key, in order (`--press settings-card-show`) |
| `--hit k1,k2` | | click-target check: for each key (a Button key, or a Box key such as `dash-range` or `settings-head`, found around its buttons, texts and images), takes the visible box, sends points at left+2, 25%, center, 75%, right-2 on its top+2, middle and bottom-2 lines through the shadow root's `elementFromPoint` and prints which button key each one hits (a dead zone shows as `(no button: ...)`), with the full and visible boxes of the key's own buttons. Also written to the JSON as `hit` |
| `--cache M` / `--cache off` | 59 | minutes left on a 1 h cache |
| `--effort E`, `--reason "..."` | medium | the judge's verdict (Haiku judge) |
| `--tier sonnet\|opus` | | the model the judge would give the work to; with `--options autoPicks=model`, what the chat runs on |
| `--then EFFORT[:TIER]` | | one more message, judged so: the band as the pick changes (`--then high:opus --at 0.4`) |
| `--model ID` | claude-opus-5-6 | the model the app is set to |
| `--options k=v,k=v` | | the plugin's settings (`--options autoPicks=model,theme=rose`) |
| `--state JSON` | | values of the mod's state as the last draw reads them, for a band that comes and goes (`--state '{"handoffCard":{"kind":"done","at":0,"full":false}}'`). An `at` in one is ms ago, an `until` ms from now |
| `--hover KEY` | | rests the pointer on that button or box: its colours under the pointer, and the card that opens above it |
| `--handoff "..."` | | the Haiku judge's reason that a fresh chat would suit now; Handoff lights up with it |
| `--auto off`, `--fresh`, `--judging`, `--working` | | other states |
| `--footer` | | the line under the chat box (`--options layout=minimal`) in place of the band; `--width` is what the row leaves it |
| `--columns N` | from `--width` | cells across the band body (props.bodyColumns), 8.4 px each |
| `--density compact\|comfortable` | compact | the Code tab's CDS density (the reference screenshots match compact) |
| `--mode dark\|light` | dark | the app's theme, which the band follows |
| `--zoom Z` | app | override the zoom factor (`1` = no zoom) |
| `--tree file.json` | | redraw a tree saved earlier (`out/*.tree.json`) without running the mod |
| `--serve [--port N]` | | keep a local server running and print the page URL (the page applies CSS zoom to match the app) |
| `--out file.html` | `out/band-<percent>-<width>.html` | has to end in `.html`: the PNG and the JSONs are named after it |
| `--app <ion-dist>` / `--chrome <exe>` | auto | A `--chrome` that is not there ends the run: no other browser is taken in its place. Where the app keeps `ion-dist` packed (`app/resources/ion-dist.asar`, seen in 4.23118 and 19.54601), unpack it to a folder outside the app (`npx @electron/asar extract <ion-dist.asar> <folder>`) and pass that folder as `--app` |

## Temp files

Chrome gets a profile and a temp folder of its own, both in one `effortless-render-chrome-...` folder, and no extensions: a
fresh profile unpacks the ones the PC installs for all its users into the temp folder and leaves them there (36 MB a run).
At the end the script closes that Chrome and deletes the folder, also after an error, after Ctrl+C and when Chrome stops
answering. Where it cannot tell that Chrome has ended, or cannot delete the folder, it leaves the folder and prints where
it is and why. A script ended from outside (Task Manager, `taskkill /F`) cleans nothing up: Windows ends its Chrome with
it (the last of its processes took about a minute once, on a busy PC), but the folder stays. Closing the terminal window
leaves it about 10 seconds, which can be too short.

## Limits

- `claude plugin test` has 5 minutes to draw the band. Past that the run stops it and ends with an error.
- Headless Chrome is not the app's Electron build. Layout matches to about 1 device px; text antialiasing can differ a
  little.
- Interactive Svgs (`isInteractive`) go through the app's sandboxed iframe path using the real DOMPurify. The band uses
  none: every Svg there is a plain `<img>`, as in the app.
- `--trace` counts redraws through a patched copy (each band `ui.render` writes a store key the test takes). Real time between redraws inside one act is a guess (16 ms).
- The host's "Turn off" button (added only when the band root is a plain layout box) is not drawn.
- Needs the desktop app installed (Windows Store build), Chrome or Edge, `claude` on PATH, and Node 22 or later.
