<h3 align="center">Two mods for Claude Code, by HeyCubit</h3>

<table>
<tr>
<td width="50%" align="center" valign="top">
<a href="#effortless"><img src="docs/readme/banner.png" alt="effortless" width="100%"></a>
<p><b>effortless</b><br>Picks the reasoning effort for every prompt. On real coding tasks, 21% cheaper than Opus on medium, with the same answers.</p>
<p><a href="https://heycubit.github.io/effortless/">Website</a> · <a href="#install">Install</a></p>
</td>
<td width="50%" align="center" valign="top">
<a href="#textless"><img src="textless/brand/readme-banner.png" alt="textless" width="100%"></a>
<p><b>textless</b><br>While Claude works, one pixel-art picture stands in for the wall of steps. Pick a set, use your own art, or find one in the Marketplace.</p>
<p><a href="https://heycubit.github.io/effortless/textless/">Website</a> · <a href="#textless">Install</a></p>
</td>
</tr>
</table>

## effortless

<p align="center">
  <a href="#install"><b>Install</b></a> ·
  <a href="#what-the-bar-shows"><b>What it shows</b></a> ·
  <a href="#pick-your-judge"><b>Judges</b></a>
</p>

https://github.com/user-attachments/assets/9b5af48e-2ad8-4826-9443-4aeea1306664

A Claude Code mod that picks the reasoning effort for every prompt. Quick questions get **Low**, hard jobs get **High**,
and you never touch the Effort control. On real coding tasks it cut the cost of Opus by **21%** against Anthropic's
recommended medium, **29%** against high and **42%** against xhigh, with every answer still right
([the benchmark](#what-it-saves-measured)). One bar above the prompt also shows how full the chat is, how long the
prompt cache stays warm, and hands off or compacts in one click when a chat gets heavy.

<p align="center">
  <img src="docs/readme/story.gif" alt="effortless in a Claude Code chat: effort per prompt, Handoff, cold cache, heavy chat, limits and settings" width="100%">
</p>

## Powered by Haiku 5.5

Haiku 5.5 costs about 75% less than Haiku 4.5, and Anthropic names compaction and quick, well-defined work among what
it is built for. effortless uses it in three places:

| | |
|---|---|
| **The judge** | reads each prompt and picks the effort, in about a second, on your own Claude login |
| **Cheaper model when it can** | experimental, off by default. When on, a prompt the judge calls simple may run on Haiku 5.5 (or Sonnet 5.6, or Opus 5.6 from a Fable or Mythos chat; both need Claude Code 2.1.354 or later), never above your chat's model, but only when the switch pays: each model keeps its own prompt cache, so in a chat that is in use a switch to a model whose cache is cold often costs more than it saves ([why](#why-model-switching-is-off)) |
| **Compaction** | every compaction, `/compact` and the automatic one included, is summarized by Haiku 5.5. If Haiku fails, Claude Code compacts as usual |

The cheaper model is switched on in Settings → Model; compaction is switched in Settings → Handoff → Compact with.

## Install

This is the AyumuIshihara/effortless fork, installed as `effortless@effortless-ayumu`. If the upstream build
(`effortless@effortless`) is installed, remove it first, so the two do not both run. Settings made in the upstream build
are kept under `effortless@effortless` and do not carry over: copy them in `/plugin` → effortless → Configure. The
upstream marketplace can then go too, with `claude plugin marketplace remove effortless`.

**1. Ask Claude** (easiest). Paste this into Claude Code and press Enter:

```text
Install the effortless plugin for me: run `claude plugin list`; if `effortless@effortless` is there, run `claude plugin uninstall effortless@effortless` with the --scope it shows, and stop if that fails. Then run `claude plugin marketplace add AyumuIshihara/effortless` and `claude plugin install effortless@effortless-ayumu`. When they succeed, tell me to run /reload-plugins.
```

**2. Commands.** Type these lines in Claude Code's chat box, the first only if the upstream build is installed:

```text
/plugin uninstall effortless@effortless
```

```text
/plugin marketplace add AyumuIshihara/effortless
```

```text
/plugin install effortless@effortless-ayumu
```

Or in a terminal. `claude plugin list` shows whether the upstream build is installed, and in which scope; add
`--scope project` or `--scope local` to the uninstall when it is not in the user scope:

```bash
claude plugin uninstall effortless@effortless && claude plugin marketplace add AyumuIshihara/effortless && claude plugin install effortless@effortless-ayumu
```

Loaded from a folder instead (`--plugin-dir`), the mod cannot tell which installed copy is its own: Update and Uninstall
in its settings run nothing and say so. Update or uninstall the installed copy in a terminal with `claude plugin update`
or `claude plugin uninstall` and its `--scope`.

Then run `/reload-plugins` (or restart Claude Code). A short setup opens above the prompt: keep **Haiku** alone (one click,
no key, runs on your own Claude login) or add **Jev** (a TypeSafe key, about 4x faster effort calls), lean cheaper or
smarter, and pick how handoffs are written. Run `/effortless setup` to go through it again, or change any of it in ⚙.

Updates come to you: when a new version is out, a card above the prompt offers **Update** or **Later**. Update loads the
new version in the chat you pressed it in, with nothing to type. Where an install of another scope or project uses the
same folder as that chat, the new version loads in a new chat instead, and the card says so.

## What the bar shows

<p align="center"><img src="docs/readme/hero.gif" alt="The bar: Deciding, then Low for a quick question, then High for a refactor" width="100%"></p>

| On the bar | Means |
|---|---|
| **High · Opus** | the effort Auto picked for this prompt, and the model the chat runs on. `Deciding` while the judge thinks; a switch flashes violet and fades to white |
| **◔ 38%** | how full the chat's context is |
| **cache 59:00** | time until the prompt cache goes cold, after which the next message pays full price to re-read the chat |
| *Haiku: a refactor…* | who judged and why |
| **Auto** | switches the judge on and off. Changing effort in the app yourself also turns Auto off at your next message, and says so: you always win |
| **Compact** | compacts the chat. It turns into a glowing **Handoff** when Haiku says a fresh chat would pay off, with Compact as quiet text beside it. Set Settings → Handoff → Handoff button to **Always** to keep Handoff on the bar |
| **⚙** | settings |

Settings → Effort sets the range Auto picks within: **Min** and **Max** for every model, and **Fable/Mythos max**, a Max for
Fable and Mythos alone (**same as Max** by default; Mythos 5.2 is the same model as Fable 5.2, so one setting covers both). As with Max, a higher Min wins, except for a subagent whose effort Auto judges on its own (Helpers on), where Max wins as it always has. A level the prompt starts with ("max effort: ...") runs past both.

Prefer it quiet? Settings → Customize has a **Minimal** look with no bar: the effort, Auto, ⚙, **⇥** (Handoff) and the cache countdown sit in the footer under the prompt. When Haiku says a fresh chat would pay off, ⇥ is no longer dim and reads **⇥ Handoff**, and the handoff bar it opens says why. It also sets the **Appearance** (match Claude Code, dark or light) and the **Theme** (violet, Claude orange or cherry blossom).

### When a chat gets heavy

When the cache has gone cold on a big chat, the bar turns to ice with **Compact** and **Handoff**:

<p align="center"><img src="docs/readme/cold.gif" alt="The Chat went cold bar, breathing" width="100%"></p>

**Handoff** writes a summary of the chat and carries on in a clean one. **Quick** takes a few seconds; **Full** checks
git and saves `HANDOFF.md` (or runs your own skill). Then clear and carry on, clear and wait, or keep the chat and copy.
A handoff asked for while Claude is still answering, or that would clear the chat while a subagent works in the
background, waits for them before it is written. In a terminal it also waits for an open dialog, such as the `/resume`
list. Press Handoff again (or run `/effortless handoff off`) to call it off. A Quick handoff that clears the chat is
called off, with nothing cleared, if anything begins while it is written, and so is any handoff whose chat you leave
(`/clear`, `/resume`) before it goes on. A handoff written as a turn (Full, or Quick when the fork writes nothing) is
not cleared by itself: a band shows the start of what was written, and the chat is cleared only when you press its
button (or run `/effortless handoff go`). A turn begun while it waits calls it off. The bars, Compact and the handoff
advice wait for subagents too.

A handoff tells the next chat to check dated facts and git before it uses them, and lists what was skipped and what
waits on you as "needs user", never as a step to run.

**Auto handoff** (Settings → Handoff, off by default) writes a handoff by itself once a chat's context reaches the
share you set (40% to 80% of the compaction window) and it has sat idle for 3 minutes: no answer running, no subagent
at work, nothing typed in the prompt box and no bar open. A band counts down 10 seconds with **Not now** (⇥ opens the
handoff bar instead); then a Quick handoff is written (by Haiku if the cache has gone cold), and waits on the ready band. It
never clears the chat by itself: press **Clear & carry on** when you are back, or ✕, or just send a message, which
sets it aside. Commands still running in the background are not checked when you press, as with any handoff. **Not
now**, ⇥, a handoff written and `/effortless handoff off` keep that chat quiet until its context grows 10 points; so
do three that could not be written. The automatic compaction still runs if the chat reaches it first.

<p align="center"><img src="docs/readme/handoff.png" alt="The Handoff bar with Quick and Full" width="100%"></p>

**Compact** takes an optional note for what the summary should keep. Every compaction, also `/compact` and the automatic one, is written by **Haiku 5.5** by default, which Anthropic recommends for compaction at a fraction of the chat model's price; if Haiku fails, Claude Code compacts as usual. Switch it in Settings → Handoff → Compact with.

<p align="center"><img src="docs/readme/compact.png" alt="The Compact bar with an optional summary field" width="100%"></p>

The bar also warns when a chat is getting swamped (each message re-reads a lot of context), when a 5-hour or weekly
limit passes 80% (with a Save mode that caps effort at Medium), and when your judge stops answering.

How full a chat is counts against the window it compacts at, as `/context` counts it: a 1M chat that compacts near
400k is 70% full at 280k. "Big" for the cold bar is 400k tokens, or half the compaction window when the chat compacts before its model's window
is full and that half is less.

### Settings

<p align="center"><img src="docs/readme/settings.png" alt="The settings panel: Effort, Judge, Handoff, Customize" width="100%"></p>

## Haiku, and Jev if you add it

Haiku 5.5 runs on your own Claude login and needs no key. It always makes the handoff call: from 30% of context (of the compaction window), every second message, it reads what the chat was for, the trail of topics, the last reply and how full the context is, and says a fresh chat would suit only for a clear reason. Then the Compact button turns into a lit Handoff with the reason. Want Handoff on the bar all the time? Settings → Handoff → Handoff button → **Always**.

Haiku also picks the effort, unless you add Jev, TypeSafe's faster judge (about 0.25 s against about 1 s). With a key, Jev answers the effort first and Haiku steps in whenever Jev is unsure. Run `/plugin configure effortless@effortless-ayumu` in Claude Code, or use the setup guide or the Judge card in Settings.

| Setting | What it does |
|---|---|
| `auto` (default) | Haiku, and Jev too when a [TypeSafe](https://typesafe.ai) key is set in the settings or `TYPESAFE_API_KEY` |
| `haiku` | Haiku only, a key is never used |
| `jev` | Haiku and Jev, and the key may also come from `~/.config/jev/.env` |

A key set with `/plugin configure` is kept in Claude Code's secure storage. A key pasted in the setup guide or the Judge card is written in plain text to `~/.config/jev/.env` (the file the jev skills read), never to a file of this repo. If Jev fails or takes longer than 3 seconds, Haiku judges that prompt. Once Jev has failed on two prompts in a row, effortless tells you why once per session for each kind of failure (out of credits, key rejected, no answer), with the reason the server gave when it sent one (a key echoed in it is masked). Test on the Judge card waits up to 15 seconds for Jev and says how long it took and, when the reply names it, which Jev version answered; an answer slower than 3 seconds counts as a failure there, since the judge would not have waited for it. A Test clears the Judge down band only when it answered with the key the judge itself uses; when the judge uses another key (this one is pasted and not saved, or TYPESAFE_API_KEY overrides it) the line ends with "not the key the judge uses" and the band stays.

A bare "go on" ("go", "continue", 「続けて」) keeps the effort already picked and asks no judge, unless the last reply ended on a question or the message carries a file. An approval such as "yes" or 「はい」 is judged, since it can start a big job. Start a message with a level ("max effort: ...", 「エフォートは high で、...」) and it runs at that level without a judge.

## Keys and trust

- The default judge needs **no key**: Haiku runs on your own Claude login.
- A key is only needed to add Jev. Enter it with `/plugin configure`, never on the command line, so it stays out of your shell history: Claude Code then keeps it in its secure storage. A key pasted in the setup guide or the Judge card is saved in plain text to `~/.config/jev/.env` instead, so prefer `/plugin configure` on a shared machine.
- A key is sent only to TypeSafe, and to nothing else. Use a key with a spending limit if your provider offers one.
- Like any Claude Code plugin, this mod runs code on your machine. Its code is in [`hooks/`](hooks/): read it before you install if you do not know the author. The programs it starts are `claude` itself (to update or uninstall the mod when you press those buttons), `git` (to see if a new version is out) and, on Update, a plain file copy of the new version into the folder your open chat runs from.

## What it saves, measured

Four real coding tasks in a fresh copy of this repo, each run 3 times with effortless on and with it off, through
Anthropic's API so the cost is real. Every answer was checked. Run 2026-10-10, 96 runs:

| Opus 5.5 | Correct | Cost per task | Requests | Time |
| --- | --- | --- | --- | --- |
| medium (recommended), no effortless | 12 of 12 | $0.190 | 7.3 | 24 s |
| high, no effortless | 12 of 12 | $0.209 | 8.0 | 27 s |
| xhigh, no effortless | 12 of 12 | $0.257 | 9.9 | 44 s |
| **effortless on** | **12 of 12** | **$0.149** | **5.8** | **20 s** |

That is **21%** less than medium, **29%** less than high and **42%** less than xhigh. On Sonnet it came out even
against medium (Sonnet at medium is already lean) and saved 10% against high and 35% against xhigh.

The saving comes from fewer steps: every request rereads the whole chat, and at a lower effort the model makes fewer of
them. Over 80k requests of real Claude Code use, about 76% of the cost was that reread, 16% cache writes and 8% output.
Keeping chats short and compacting before the cache goes cold saves on the same 76%; that is what the countdown is for.

Limits: four tasks, three runs each, mostly easy work where effortless goes low. On hard work it picks more effort and
saves less. Fresh chats through the API, not long chats on a plan. Run it again with `bash bench/agentic/run.sh`;
all numbers and limits are in [bench/RESULTS.md](bench/RESULTS.md).

## Why model switching is off

Moving a simple prompt to Haiku looks cheap on a single prompt: the cheaper answers were good enough in 27 of 30 and
cost 60 to 77% less. But each model keeps its own prompt cache, so a prompt moved mid-chat has to write the whole chat
into the other model's cache first. Measured on an 80k-token chat, that costs about 5 times what staying on a warm
Opus does (10 times for Sonnet). So **Cheaper model when it can** is off by default and marked experimental.
That was measured at earlier prices. At Haiku 5.5's prices, writing a chat of under 90k tokens into a cold Haiku cache
costs what reading it from a warm Opus 5.6 or 5.5 cache does, so when the option is on such a prompt on an Opus, Fable or
Mythos chat now moves to Haiku; on a longer chat Haiku charges five times (a prompt over 100k tokens) and the prompt
stays. On a Sonnet chat a cold Haiku still costs more, and so does a cold Sonnet anywhere. The check uses the chat's
size before the prompt goes out, so a moved prompt whose tool calls grow it past 100k tokens pays the higher price.
[Details](bench/RESULTS.md#3-why-model-switching-is-off-node-benchquality-mjs).

## How often the judge is right

`/effortless bench` runs labelled prompts through each judge you have set up, using the same code a real prompt goes
through, and scores them against a fixed effort. Each case lists the efforts a careful person would accept for that
message on that model. A judge that fell back to Haiku (it failed or was unsure) is scored on Haiku's answers, and
the report says how often under Fallbacks. The cases are in [`bench/judge-cases.json`](bench/judge-cases.json); run it
yourself.

Two runs on version 1.5.1, 73 cases, Sonnet and Opus 5.5:

| Judge | Right, all 73 | Right, 20 held out | Too low | Too high | Median time |
| --- | --- | --- | --- | --- | --- |
| Always medium | 44% | 40% | 17 | 24 | - |
| Always high | 51% | 50% | 0 | 36 | - |
| Haiku | 92-93% | 95% | 1 | 4-5 | 0.75 s |
| Jev | 99% | 100% | 0 | 1 | 0.24 s |

What this does and does not show:

- It measures whether the judge picks a sensible effort, not how much a session costs or how good the answers are.
- 73 cases is a small set, and the judges are not fully deterministic: runs differ by a few points.
- The judge prompts were tuned on 53 of the cases. The 20 held-out cases were never tuned against, so that column is
  the honest one. They were written after the first run showed which kinds of message miss, so they are not blind.
- Haiku's remaining misses are mostly "yes" or "thanks" after hard work, where it keeps the effort high.

## Models

Effort only changes on Opus 5.6 and 5.5, Sonnet 5.6 and 5.5, Fable 5.2 and Mythos 5.2. On other models Auto pauses and the footer says `Paused`: on older models a change of effort between requests rewrote most of the prompt cache, which costs more than it saves. Haiku 5.5 has effort levels too, but in a chat on Haiku effortless leaves the effort as Claude Code set it.

Mythos 5.2 is the same model as Fable 5.2, open to organizations Anthropic has verified. Its Max is the Fable/Mythos max above and a prompt is never moved to it. A suggestion never switches between Fable and Mythos; where the chat is on another model and the judge names Mythos, it offers Fable. The model row shows a Mythos button only on a Mythos chat, and it runs `/model claude-mythos-5-2`, as Claude Code has no alias for it. A subagent given an effort of its own (the Agent call's or its definition's) keeps that effort on every model. A measurement on Claude Code 2.1.330 (2026-11-23) read the same cache after low → high and high → low as with an unchanged effort.

Opus 5.6 and Sonnet 5.6 were added in this fork. They need Claude Code 2.1.354 or later. A measurement on that version (2026-12-22), in a chat of 104k tokens, read the whole cache after low → high, high → low, low → medium and medium → xhigh, as with an unchanged effort (max was not measured). Opus 4.8, measured the same way, rewrote it on three of the four changes.

Fable 5.2 was added in this fork. Claude Code's [prompt caching docs](https://code.claude.com/docs/en/prompt-caching) say a change of effort keeps the cache on Fable 5.1 and later, and a measurement on Claude Code 2.1.321 (2026-11-10) read the same cache after low → high and high → low as with an unchanged effort. Fable 5.1 keeps it only from Claude Code 2.1.260, and effortless does not read Claude Code's version, so Auto still pauses there. The docs also say that on Amazon Bedrock, Google Cloud's Agent Platform, a Claude apps gateway, with `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` set or in a HIPAA organisation, a change of effort rewrites the cache on every model. Auto, Helpers included, runs only on the ids `claude-opus-5-6`, `claude-opus-5-5`, `claude-sonnet-5-6`, `claude-sonnet-5-5`, `claude-fable-5-2` and `claude-mythos-5-2` as written, with nothing more than a date or `[1m]` after them, so it pauses on Bedrock's ids (a prefix such as `anthropic.`, `global.anthropic.` or `us.anthropic.` in front), on Agent Platform's dated ids (`@` before the date) and on an id with another suffix, such as a preview. Agent Platform's plain ids and the other cases are the same ids as Anthropic's own, so effortless does not detect them, as before for Opus and Sonnet.

## Publishing this fork

Do not run `tools/publish.sh`, `tools/release.sh` or `tools/site.sh`: they move upstream's `stable`, build upstream's site
and write a fixed commit trailer. To publish a version here, raise `version` in `.claude-plugin/plugin.json`, add the
same version on top of `public.json` and `releases.json` (`tools/test.sh` stops when the three disagree), commit and push `main`.
The update card reads `public.json` on `main`, and `claude plugin update` installs only when `plugin.json`'s version
has changed.

## Split view

In the desktop app's split view, Claude Code draws plugin bars only in the left pane. The right pane still draws
replies, so when a chat went cold, is getting swamped or runs hot, a small card in the bar's colours hangs under the
newest reply, naming the command that does what the bar's button would: `/compact`, `/effortless handoff` or
`/effortless save`.

## In the terminal

effortless draws in the terminal CLI too, with moving pixel art in its bands. Claude Code may not load a plugin's code
there yet: if `/effortless` says the mod is not loaded after a restart, add this to `~/.claude/settings.json` and
restart:

```json
{ "env": { "CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1" } }
```

Tested on Claude Code 2.1.285 (stable), 2.1.286 and 2.1.288 at 80 and 120 columns. Below 90 columns the bands leave their art out.

## Commands

| Command | Does |
|---|---|
| `/effortless`, `/effortless settings` | opens the settings panel |
| `/effortless setup` | runs the setup again |
| `/effortless auto` | Auto on or off |
| `/effortless handoff` / `handoff full` | hands off without the bar, with your last choice of what follows |
| `/effortless handoff go` | clears the chat and sends a handoff waiting on its band (written as a turn, or by an auto handoff), as the band's button does |
| `/effortless handoff off` | calls off a handoff that has not cleared the chat yet; with auto handoff on, also holds this chat off |
| `/effortless stats` | what the prompts Auto steered cost this session, per effort, and what the judge took |
| `/effortless cold`, `swamp`, `hot`, `down` | shows that bar now, to try it |
| `/effortless bench` | scores each judge you have on the labelled prompts in [`bench/judge-cases.json`](bench/judge-cases.json) |
| `/effortless debug` | what the mod sees, and on its last line the model and effort the last request ran on |
| `/effortless update` | checks for a new version now |

## textless

While Claude works, Claude Code shows every step it takes. textless puts one picture there instead, and when Claude is
done you get the answer, with a pixel word that says whether it is done, needs you or stopped.

- **Pick what shows:** a set (Clawd, Scenery, Paintings, Abstract, Working), one favourite scene, or your own art in
  `~/.claude/textless/scenes`.
- **The Marketplace:** scenes other people made, checked before they go live. One command puts one on:
  `/textless get <id>`.
- **One switch per chat:** the ⏻ next to the model name, or `/textless`.

Website, scenes and Marketplace: [heycubit.github.io/effortless/textless](https://heycubit.github.io/effortless/textless/).
The code is in [`textless/`](textless/).

## Open source

effortless is MIT licensed. Like any Claude Code plugin it runs code on your machine, so the whole mod is here to read:
[`hooks/`](hooks/). It sends nothing anywhere except your prompt to the judge you picked.

## Develop

```bash
claude plugin validate .
claude plugin test .
claude --plugin-dir .
```

`tools/render-band` draws the bar the way the desktop app does, without opening it; the images in this README come from it.

effortless keeps its logs in `~/.claude/mod-logs` (or `mod-logs` in `CLAUDE_CONFIG_DIR`); before 1.72.34 they went right into `~/.claude`, where thousands of them slow the PC down: move those to `mod-logs` or remove them by hand. `effortless-render-<chat>.log`, the last 300 draw requests of a chat, is written only while `EFFORTLESS_LOG` holds the path of a file for the proof log, or on a load from a `dev-mods` folder. Each load first writes to `effortless-timing-<chat>-<load>-<part>.log` the version its `plugin.json` names and the name of its folder; the load after an Update also says how long the copy into that folder took and how it ended. The same file holds how long draws and update checks took: the first five draws on each surface, slow ones (200 ms or more), ones after a pause of 5 seconds or more, and failed ones. A draw of 200 ms or more also says where its time went (`steps restore= ask= build= app=`, in ms; `build` is the rest of the time before the app's own draw) and how long one round trip to the host takes (`ping=`). Where known, it adds the part of `build` spent looking for bands and cards before the rows at rest (`bands=`), the draw's first awaited read of the host's state, whether the settings panel is open (`first=`), the slowest and the quickest of the reads the bands ask for at once and that had answered (`slowest=<name>:<ms> fastest=<ms>`; about the same means the host was slow, not the read named), and how many other draws ran beside it (`overlap=`). A timing file goes on in the next part after 500 lines, and none is deleted; remove old ones by hand when you no longer need them.

## License

[MIT](LICENSE)
