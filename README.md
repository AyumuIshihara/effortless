<h1 align="center">effortless</h1>

<p align="center"><img src="docs/readme/banner.png" alt="effortless" width="50%"></p>

<p align="center">
  <a href="#install"><b>Install</b></a> ·
  <a href="#what-the-bar-shows"><b>What it shows</b></a> ·
  <a href="#haiku-and-jev-if-you-add-it"><b>Judges</b></a>
</p>

A Claude Code mod that picks the reasoning effort for every prompt. Quick questions get **Low**, hard jobs get **High**,
and you never touch the Effort control. If you want, it [picks the model too](#picking-the-model-too): Sonnet for work
whose steps are clear, Opus for work that is hard to get right. On real coding tasks, picking the effort alone cut the cost of Opus by **21%** against Anthropic's
recommended medium, **29%** against high and **42%** against xhigh, with every answer still right
([the benchmark](#what-it-saves-measured)). One bar above the prompt also shows how full the chat is, how long the
prompt cache stays warm, and hands off or compacts in one click when a chat gets heavy.

<p align="center">
  <img src="docs/readme/bar.png" alt="The bar at Sonnet Low and Medium, and at Opus High, XHigh and Max: the deeper the effort, the further right the lit dot, its colour going from teal over blue and violet to pink, and Opus on the row above Sonnet" width="100%">
</p>

## Powered by Haiku 5.5

Haiku 5.5 costs about 75% less than Haiku 4.5, and Anthropic names compaction and quick, well-defined work among what
it is built for. effortless uses it in three places:

| | |
|---|---|
| **The judge** | reads each prompt and picks the effort, and the model if you let it, in about a second, on your own Claude login |
| **The handoff call** | says when a fresh chat would suit, and writes the handoff itself once the prompt cache has gone cold |
| **Compaction** | every compaction, `/compact` and the automatic one included, is summarized by Haiku 5.5. If Haiku fails, Claude Code compacts as usual |

Settings → Handoff & alerts → Compact with hands compaction back to the chat's own model.

## Install

effortless needs Claude Code 2.1.354 or later.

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

Then run `/reload-plugins` (or restart Claude Code). A short setup opens above the prompt. It asks what Auto picks (the
effort alone, or the model too), who judges (**Haiku** alone, which needs no key and runs on your own Claude login, or
**Jev** as well: a TypeSafe key, about 4x faster effort calls, and your messages go to TypeSafe), whether to lean cheaper
or smarter, how handoffs are written, and whether the bar is dark or light. Each choice is saved as you press it. Run
`/effortless setup` to go through it again, or change any of it in the settings.

Updates come to you: when a new version is out, a card above the prompt offers **Update** or **Later**. Update loads the
new version in the chat you pressed it in, with nothing to type. Where an install of another scope or project uses the
same folder as that chat, the new version loads in a new chat instead, and the card says so. The terminal shows no card: run
`/effortless update` there, and a toast says how it went.

## Names on the screen

The screens are in Japanese from 1.74.0, as the pictures here show them. The text uses these English names:

| Here | On the screen |
|---|---|
| Auto: Off, Effort, The model too | 自動: オフ, エフォート, モデルも |
| Paused | 自動は一時停止中 |
| Deciding | 判定中 |
| Chat 18%, Cache 41:00 | 会話 18%, キャッシュ 41:00 |
| Handoff, Quick, Full, Stop | 引き継ぎ, 簡易, 詳細, やめる |
| Clear & carry on, Clear & wait, Keep chat & copy | 消去して続ける, 消去して待つ, 残してコピー |
| Compact | 圧縮 |
| Not now, Later, Update | 今はしない, 後で, 更新 |
| Save mode | 節約モード |
| Settings: Auto, Handoff & alerts, Display, Judge | 設定: 自動, 引き継ぎと通知, 表示, 判定 |
| Auto picks (Effort, The model too), Use Mythos too | 自動で選ぶもの（エフォート, モデルも）, Mythos も使う |
| Lean (Cheaper, Balanced, Smarter) | 傾向（節約, 標準, 品質） |
| Min and Max, Fable/Mythos max (Same as the others) | エフォート（左が下限、右が上限）, Fable／Mythos（上限はほかと同じ） |
| Helpers | サブエージェントのエフォートも自動 |
| Handoff button (When advised, Always), Auto handoff | 引き継ぎのボタン（おすすめの時だけ, 常に表示）, 自動の引き継ぎ |
| Compact with | 圧縮のモデル |
| Alerts (a long chat, a limit, a cold cache) | 通知（会話が長くなったとき, 利用上限が近づいたとき, キャッシュが切れたとき） |
| Dashboard, Minimal, Brightness, Accent | ダッシュボード, 最小表示, 明るさ, 強調色 |
| Check for updates, Report a bug | 更新を確認, 不具合を報告 |
| Test | 判定を試す |

The effort levels (Low to Max) and the model names stay in English.

## What the bar shows

<p align="center"><img src="docs/readme/dash.png" alt="The bar: the dots, Sonnet Medium, the chat 18% full, 41 minutes of cache, what Auto picks, Compact and the gear" width="100%"></p>

| On the bar | Means |
|---|---|
| **the dots** | where the chat runs: a column for each effort, deeper to the right and each in a colour of its own (teal, blue, violet, pink, deep pink), and with the model picked too a row for each model, the stronger on top. The large dot is what Auto picked. A ring is an effort it did not: one you pressed or named in the message, or the app's own while Auto is off or paused. While ultracode is on, the dot is in every colour of the rainbow, its effort's word too. The dots sweep while the judge thinks |
| **Sonnet Medium** | the model that answers and its effort, for a moment after a change in the colour of that effort's dot. The line under it says who picked it or, once you switch that on in Settings → Display, why. In a narrow window the effort takes that line |
| **Chat 18%** | how full the chat's context is |
| **Cache 41:00** | time until the prompt cache goes cold, after which the next message pays full price to re-read the chat. Amber for about its last third, red for its last tenth. Each model has a cache of its own: once you switch models in the app, no time is shown until the new one has answered (only a switch in the desktop app, before your first message in a chat you opened again, leaves it shown). Nor is any after a compaction, until the next answer |
| **Auto** | what the judge picks: nothing (**Off**), the **Effort** alone (the default) or [**The model too**](#picking-the-model-too). In a narrow window it is one button, which switches Auto off and on. Changing effort in the app yourself also turns Auto off at your next message, and says so: you always win. Before a chat's first message, though, what the app is on is taken for its setting |
| **Compact**, **Handoff** | Handoff lights up beside Compact, with the reason, when Haiku says a fresh chat would pay off; where there is room for one of the two, in its place. Settings → Handoff & alerts → Handoff button → **Always** keeps it on the bar. In a terminal the bar [has it there always](#in-the-terminal) |
| **the gear** | settings |

Settings → Auto sets the range Auto picks within: **Min** and **Max** for every model, and **Fable/Mythos max**, a Max for
Fable and Mythos alone (**Same as the others** by default; Mythos 5.2 is the same model as Fable 5.2, so one setting covers both). The chart beside them shows the efforts each model can then get, with the model picked too in a new chat. As with Max, a higher Min wins, except for a subagent whose effort Auto judges on its own (Helpers on), where Max wins as it always has. A level the prompt starts with ("max effort: ..."), or one a skill sets, runs past both, and past Save mode.

**Helpers** (off by default) has Auto pick an effort for each subagent too, by the task it was given: one the Agent tool starts,
a fork of the chat, a teammate, a skill that runs on its own, and each agent of a workflow. Haiku judges the task, also where Jev
is picked, and the subagent waits about a second for it. It gets medium at least, as Claude takes its answer unchecked, or your Max
where that is lower, and keeps that effort until it is done. One that is sent more work is judged again, and goes below the effort it
was judged at before only where Max or save mode holds it down. Its model stays as it is.

An effort that the call, the workflow or the subagent's definition sets stands. So does a skill's, for the agents the chat itself
starts in its turn and, where a subagent uses the skill, for the rest of what that subagent was asked. Whether a workflow sets one
cannot always be told: an agent stays as Claude Code sends it where the script names that effort or a higher one for any of its
agents, sets one that is not written out (a variable, say), runs another workflow or cannot be read, and where the agent is of a type
that you or a plugin defined. With Helpers off, a subagent takes the chat's effort, medium at least, and a workflow's agent the one
Claude Code sends it at. So they do where the judge gives no answer, but one judged before stays at the effort it had. With Auto off,
all of them run as Claude Code sends them.

With ultracode on, Auto goes on picking for each message as before. The subagents of the workflows Claude then starts run on the
model set in the app and at the effort set there, or at the one Helpers picks for each, unless the workflow gives them others.

Haiku also reads each new request for whether ultracode suits it, one more short call a message. Where the switch is set the other
way, **Ultracode 向き** (it suits) or **Ultracode 不要** (not needed) stands beside the name: in the desktop app's band rest on it for the reason; press it to
switch. The switch counts from your next message on, and nothing is switched without the press. Questions and small errands get
none. Settings → Display → **Ultracode の助言** turns it off, call and all.

<p align="center"><img src="docs/readme/ultracode.png" alt="The bar with Ultracode 向き beside Sonnet Medium: Haiku finds the request suits ultracode, and a press switches it on" width="100%"></p>

Prefer it quiet? Settings → Display has a **Minimal** look with no bar: in the desktop app, the model and effort (a press switches Auto off and on), the settings, Handoff and the cache countdown are one line in the footer under the prompt. Five dots in the colours of the efforts light up to the one in use, and five ticks show what is left of the cache. Where the footer is short of room, that first button is the last to go. When Haiku says a fresh chat would pay off, Handoff is lit there, and the handoff bar it opens says why. A terminal keeps its row of efforts, and VS Code and a phone show nothing until there is something to say. The same page sets the **Brightness** (match Claude Code, dark or light) and the **Accent** (violet, Claude orange or cherry blossom).

### When a chat gets heavy

When the cache has gone cold on a big chat, the bar turns ice blue, with **Compact** and **Handoff** on it:

<p align="center"><img src="docs/readme/cold.png" alt="The bar for a cold cache: ice blue, with Compact and Handoff" width="100%"></p>

**Handoff** writes a summary of the chat and carries on in a clean one. **Quick** takes a few seconds; **Full** checks
git and saves `HANDOFF.md` (or runs your own skill). Then clear and carry on, clear and wait, or keep the chat and copy.
A handoff asked for while Claude is still answering, or that would clear the chat while a subagent works in the
background, waits for them before it is written. In a terminal it also waits for an open dialog, such as the `/resume`
list. **Stop** on its bar (or `/effortless handoff off`) calls it off. A Quick handoff that clears the chat is
called off, with nothing cleared, if anything begins while it is written (text typed meanwhile only holds it), and so is any handoff whose chat you leave
(`/clear`, `/resume`) before it goes on. Once a handoff is written, the rest follows by itself, with nothing to press.
One written as a turn (Full, or Quick when the fork writes nothing), or by auto handoff, is on a band for 5 seconds first,
counting down, with ✕ to stop it. It waits, and says for what, while Claude or a compaction is at work, a dialog, the app's
survey or the settings panel is open, the prompt box holds text (in the desktop app a draft cannot be seen) or, if it clears
the chat, a subagent is at work. The band waits for its button instead (or `/effortless handoff go`) when the text may
not be a handoff (a refusal, a question, a reply cut short: it lacks the end line effortless asks for, your own skill too, or is
very short), when a turn that wrote it was sent
something else or left work in the background, and when you run a command, compact or rewind the chat while it is up. A turn
begun meanwhile calls it off. A chat of greetings and answered
general questions only gets no Quick or auto handoff, and is not cleared. The bars, Compact and the handoff
advice wait for subagents too. A handoff you ask for waits 15 minutes at most for a compaction whose end is not heard. If clearing
the chat takes over a minute, the handoff is copied (one written by auto handoff goes back on its band, to copy from) and the chat may still be
cleared later; until that clear comes back, only **Copy** can be used, in any chat. Should it never come back, open the app again.

A handoff tells the next chat to check dated facts and git before it uses them, and lists what was skipped and what waits
on you as "needs user", never as a step to run. Your own messages and your answers in question dialogs go with it in your
own words, and on into the handoffs after it, so that what you said once is not lost in a summary of a summary. What you
say in a voice call is not among them. A message of more than 4,000 characters keeps its start and its end, a paste
within one its start; past 12,000 characters in all, the long ones are shortened, then the oldest left out, and the
handoff says so. They are kept in the plugin's store on this computer, in every chat, and go once a chat has had no
message for 30 days (at the next message in any chat), or sooner past 400,000 characters in all: the chats that were
handed off first, then the oldest. Paste a handoff into a chat, and the messages in it are kept for that chat as well.
What you take back with `/rewind` in a terminal is not carried on, but a command, or a message sent while an answer ran,
may stay. A chat forked or rewound in the desktop app keeps the messages from before that which it still shows; the
answers in question dialogs are missing, and its handoffs say that some are. A key or password that Claude Code itself
recognises, of eight characters or more with letters and digits, is taken out. One written in a sentence, named in
Japanese or broken up by brackets or quotes is not, nor is any where Claude Code gives no answer in 5 seconds.

**Auto handoff** (Settings → Handoff & alerts, off by default) writes a handoff by itself once a chat's context reaches the
share you set (40% to 80% of the compaction window) and it has sat idle for 3 minutes: no answer running, no subagent
at work, nothing typed in the prompt box and no bar open (a collapsed band holds it too). Another model picked in the app
starts the 3 minutes over. A band counts down 10 seconds with **Not now** (Handoff in the footer opens
the handoff bar instead); then a Quick handoff is written (by Haiku if the cache has gone cold), the chat is cleared and the
work carries on in the fresh one, without you. After you switch models in the app, the model that gave the last answer writes it,
as its cache holds the chat; when that one cannot, none is written and the chat stays. Text in the prompt box holds it (in the desktop app a draft cannot be
seen). The chat before it can be opened again with `/resume`. It also waits while something Claude started
runs in the background (a long test, a dev server) or a `/loop` is set, and after an answer you stopped, that was refused or that failed,
until the next one is done; a handoff you ask for does not. A chat you only opened again is left alone until Claude answers in
it, and so is one whose last answer asks you something. One already handed off is not handed off again until it has grown 10
points more. After 3 in a row with no message from you it waits for one, and a band says so. It
always clears and carries on, whatever you picked to follow a handoff. **Not now**, that Handoff, **Stop** while it is written, a handoff written, nothing found to carry over and `/effortless handoff off` keep
that chat quiet until its context grows 10 points or it is compacted; so do three that could not be written, and the fresh chat starts out
quiet the same way. The automatic compaction still runs if the chat reaches it first.

The switch at the left end of its bar goes from Handoff to Compact and back:

<p align="center"><img src="docs/readme/handoff.png" alt="The Handoff bar: Quick or Full, what follows, and the switch to Compact" width="100%"></p>

**Compact** takes an optional note for what the summary should keep. Every compaction, also `/compact` and the automatic one, is written by **Haiku 5.5** by default, which Anthropic recommends for compaction at a fraction of the chat model's price; if Haiku fails, Claude Code compacts as usual. Switch it in Settings → Handoff & alerts → Compact with.

<p align="center"><img src="docs/readme/compact.png" alt="The Compact bar, with a field for what the summary should keep" width="100%"></p>

The bar also warns when a chat is getting swamped (each message re-reads a lot of context), when a 5-hour or weekly
limit passes 80% (with a Save mode that caps effort at Medium), and when your judge stops answering:

<p align="center"><img src="docs/readme/alerts.png" alt="The bars for a long chat, a limit that is near and a judge that does not answer" width="100%"></p>

How full a chat is counts against the window it compacts at, as `/context` counts it: a 1M chat that compacts near
400k is 70% full at 280k. "Big" for the cold bar is 400k tokens, or half the compaction window when the chat compacts before its model's window
is full and that half is less.

### Settings

The gear, or `/effortless settings`, opens four pages: **Auto**, **Handoff & alerts**, **Display** and **Judge**. Nothing
changes until you press Save. Checking for an update, reporting a bug and uninstalling are at the foot of Display; in a narrow
window and outside the desktop app, the first two are at the top.

<p align="center"><img src="docs/readme/settings.png" alt="The settings panel on its Auto page: what Auto picks, the lean, the range of efforts, and a chart of what each model can get" width="100%"></p>

## Haiku, and Jev if you add it

Haiku 5.5 runs on your own Claude login and needs no key. It always makes the handoff call: from 30% of context (of the compaction window), every second message, it reads what the chat was for, the trail of topics, the last reply and how full the context is, and says a fresh chat would suit only for a clear reason. Then a lit Handoff comes up beside Compact, with the reason. Want Handoff on the bar all the time? Settings → Handoff & alerts → Handoff button → **Always**.

Haiku also picks the effort, unless you add Jev, TypeSafe's faster judge (about 0.25 s against about 1 s). Jev is another company's service, so it is asked only once you pick it: in the setup guide (which goes on with Haiku alone if you have no key), on the Judge page in Settings, or with `judge: jev` in `/plugin configure effortless@effortless-ayumu`. It then answers the effort first, and Haiku steps in whenever Jev is unsure, down or slow. In a chat where Auto picks the model too, only Haiku is asked. A key alone sends nothing to Jev.

| Setting | What it does |
|---|---|
| `haiku` | Haiku only, a key is not used for your messages (`/effortless bench` still tries it, on its own sample prompts) |
| `jev` | Haiku and Jev, with a [TypeSafe](https://typesafe.ai) key from the settings, `TYPESAFE_API_KEY` or `~/.config/jev/.env` |
| `auto` (default) | the same as `haiku`. Up to 1.74.0 it also asked Jev whenever a key was found |

A value saved in the settings panel or the setup guide always goes before the same setting in `/plugin configure` or `settings.json`. To change it, change it in the panel.

A key set with `/plugin configure` is kept in Claude Code's secure storage. A key pasted in the setup guide or on the Judge page is written in plain text to `~/.config/jev/.env` (the file the jev skills read), never to a file of this repo. If Jev fails or takes longer than 3 seconds, Haiku judges that prompt. Once Jev has failed on two prompts in a row, effortless tells you why once per session for each kind of failure (out of credits, key rejected, no answer), with the reason the server gave when it sent one (a key echoed in it is masked). Test on the Judge page waits up to 15 seconds for Jev and says how long it took and, when the reply names it, which Jev version answered; an answer slower than 3 seconds counts as a failure there, since the judge would not have waited for it. A Test clears the Judge down band only when it answered with the key the judge itself uses; when the judge uses another key (this one is pasted and not saved, or TYPESAFE_API_KEY overrides it) the line ends with 「判定で使うキーとは別のキーです」 (not the key the judge uses) and the band stays.

A bare "go on" ("go", "continue", 「続けて」) keeps the effort already picked, and the model, and asks no judge, unless the last reply ended on a question or the message carries a file. An approval such as "yes" or 「はい」 is judged, since it can start a big job. Start a message with `max effort: ...`, or put `effort: high` (or 「エフォート: high」) alone on its first line, and it runs at that level without a judge, as does what follows from it by itself (a background task that ends), until your next message. Where Auto picks the model too, Haiku is still asked, for the model alone. A level named in any other way (「エフォートは high で」) is left to the judge, which is told to follow it. A skill that sets an effort (`effort:` in its frontmatter), or a command given one (`/code-review high`), runs at that one as if you had named it in the message (past Min, Max and Save mode), as does what follows from it by itself, until your next message.

## Keys and trust

- The default judge needs **no key**: Haiku runs on your own Claude login.
- A key is only needed to add Jev. Enter it with `/plugin configure`, never on the command line, so it stays out of your shell history: Claude Code then keeps it in its secure storage. A key pasted in the setup guide or on the Judge page is saved in plain text to `~/.config/jev/.env` instead, so prefer `/plugin configure` on a shared machine.
- A key is sent only to TypeSafe (`api.typesafe.ai`), and to nothing else. Use a key with a spending limit if your provider offers one.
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

## Picking the model too

By default only the effort changes, and every prompt runs on the model you picked. Set Auto to **The model too**, on the
bar, in Settings → Auto or with `/effortless auto model`, and it picks between Sonnet 5.6 and Opus 5.6 as well:

| When | Model |
| --- | --- |
| a new chat, and right after a `/clear`, a handoff, a compaction you asked for or a cold cache | Opus for work that is hard to get right, a check of finished work of some size included, and for anything at xhigh or above, Sonnet for the rest |
| a chat running on Sonnet | up to Opus at once for that same work; past 200k tokens only at xhigh or above |
| a chat running on Opus | stays on Opus |
| you say the last work failed | one effort level up, to your **Max** at most, and Opus where it is hard to get right or that level is High or above, past 200k tokens too |
| you name a model ("do this one with Opus", 「Sonnet でやって」) | that one, in Save mode too, but not in a chat held to the model you picked in the app. Sent while Claude is still answering, a move up takes effect at once, for the rest of that answer too, and a move down once it ends |
| a bare "go on" (「続けて」) | the same as the message before, also once the cache is cold |
| Save mode | does not go up to Opus or Mythos; a chat on Opus stays there while its cache is warm |

With **Min** at XHigh or above, Auto picks Sonnet only in Save mode, where you name it or a level below XHigh, or while Opus
gives no answer.

Unless you name Sonnet, Auto does not move a warm chat from Opus down to it, since each model keeps its own prompt cache:
a prompt moved mid-chat has to write the whole chat into the other model's cache first. Thinking goes one way as well:
Opus 5.6 reads what Sonnet 5.6 thought earlier in the chat, and Sonnet is not given what Opus thought
([preserved thinking](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking)). A compaction Claude Code
runs by itself in the middle of a turn makes no difference: the chat stays on its model. An earlier version moved single easy
prompts to Haiku or Sonnet. The cheaper answers were good enough in 27 of 30 and cost 60 to 77% less, but on an 80k-token
chat the move cost about 5 times what staying on a warm Opus did (10 times for Sonnet; measured on 2026-10-10, at the
prices of that day), so it was taken out in 1.73.1.
[Details](bench/RESULTS.md#3-what-moving-a-prompt-to-another-model-costs-node-benchqualitymjs).

- **Your pick wins.** Pick another model in the app, and that chat stays on it, whatever model a message names, with the
  effort still picked for you. A handoff keeps it there, a `/clear` does not. `/effortless auto model`, or Auto switched off
  and on again, hands the model back to Auto. In the desktop app, a model picked between opening a chat, new or old, and the
  next message looks the same as the app setting itself up, and does not hold the chat: name the model in the message
  instead.
- **With Auto off** the app's model answers, from the next request on. Setting the effort yourself switches Auto off too.
- **The last work** is the last message put above Low in this chat, by Haiku or by a level you named, while this mode was on,
  also in a chat held to the model you picked. It is what Auto takes as failed when you say so, and what a handoff goes on
  with. What was put at Low since is passed over, small work too: say that this failed, and where Haiku puts your message
  above Low, the work before it counts as what failed. Auto does not know the last work once the chat is opened again, the
  mod is reloaded, or you have sent a message with Auto off, with the effort alone picked or with another model than the two
  in the app. A message that says something failed is then taken as any other. So is a small correction, one Haiku puts at
  Low, and every message in a chat held to your model.
- **A handoff** goes on with that work: at its effort, on the model a new chat would get for it, by the settings at that
  moment. Where Auto knows of none, the new chat starts on the app's model and effort.
- **Mythos** (Use Mythos too, off by default) answers only when you name it, or when work Opus did at max failed in a chat
  of up to 200k tokens and your message names no level below max. If Settings keep Mythos under the max effort
  (**Fable/Mythos max**, or **Max** where the two are the same), it answers only when you name it. In the published
  benchmarks Opus at max came out ahead of Mythos at xhigh, for less. At the same level Mythos cost 2 to 4 times what Opus
  did, and was ahead of it in one of the seven at best. For the message after it, Auto picks as if the chat had stayed on
  the model before; a background task that reports before that message is still answered by Mythos. It needs an account that
  has Mythos 5.2.
- **A model that gives no answer**, because your plan does not have it or its limit is reached, is left out for an hour
  unless a message names it, and a notice says so. Opus answers in place of Mythos, and the app's model where that gives no
  answer either.
- **The app does not know.** Its model control and `/status` name the model you picked there. So does Claude when asked
  which model it is, except for a message that names one: Claude is told that it answers as that model. A subagent runs on
  the app's model, or on the one it was given; only a fork of the chat runs on the chat's model. A compaction runs on the
  app's model when Compact with is set to the session's model. In a terminal, a chat resumed without `--model` starts on
  the model that answered last.
- **Haiku judges** every message there, also where Jev is picked.
- **Each chat keeps what Auto picks.** Switching between the effort alone and the model too holds in this chat and for the
  chats opened later, not in the others that are open. A chat opened again does not bring its own back: in a new window it
  starts from what was set last, with `/resume` from what that window had.

The rules come from published benchmarks of both models, a test of how well Haiku sorts work by the rule it is given (96%
of its answers on 48 cases near the line), and a replay of 285 real chats. At one and the same effort Opus costs 1.5 to
2.6 times what Sonnet does in those benchmarks: work goes there for the result, not for the price. The replay went by the
effort alone, without Haiku's say on the model. By that estimate this costs about 16% less than Opus with the effort
alone, for 7.5 failed answers in 100 against 6.3, and about 1.6 times Sonnet with the effort alone. The numbers, their
limits and how to run them again are in [bench/routing/README.md](bench/routing/README.md) (in Japanese).

## How often the judge is right

`/effortless bench` runs labelled prompts through each judge you have set up, using the same code a real prompt goes
through, and scores them against a fixed effort. Each case lists the efforts a careful person would accept for that
message on that model. A judge that fell back to Haiku (it failed or was unsure) is scored on Haiku's answers, and
the report says how often under 「代わりの判定」 (fallbacks). The cases are in [`bench/judge-cases.json`](bench/judge-cases.json); run it
yourself. With Auto picking the model too, it also asks Haiku once about each of the 54 cases in
[`bench/routing/cases.json`](bench/routing/cases.json), as in a chat on Sonnet at medium, and says how many it gave to the
right model. The prompts scored for their effort are asked the way they are when Auto picks the effort alone.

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

Effort only changes on Opus 5.6 and 5.5, Sonnet 5.6 and 5.5, Fable 5.2 and Mythos 5.2. On other models Auto pauses, and the bar says so: on older models a change of effort between requests rewrote most of the prompt cache, which costs more than it saves. Haiku 5.5 has effort levels too, but in a chat on Haiku effortless leaves the effort as Claude Code set it. The model is picked too only while the app is on Opus 5.6 or Sonnet 5.6; on any other, Auto works as it does when it picks the effort alone.

Mythos 5.2 is the same model as Fable 5.2, open to organizations Anthropic has verified. Its Max is the Fable/Mythos max above. A subagent given an effort of its own (the Agent call's or its definition's) keeps that effort on every model. A measurement on Claude Code 2.1.330 (2026-11-23) read the same cache after low → high and high → low as with an unchanged effort.

Opus 5.6 and Sonnet 5.6 were added in this fork. They need Claude Code 2.1.354 or later. A measurement on that version (2026-12-22), in a chat of 104k tokens, read the whole cache after low → high, high → low, low → medium and medium → xhigh, as with an unchanged effort (max was not measured). Opus 4.8, measured the same way, rewrote it on three of the four changes.

Fable 5.2 was added in this fork. Claude Code's [prompt caching docs](https://code.claude.com/docs/en/prompt-caching) say a change of effort keeps the cache on Fable 5.1 and later, and a measurement on Claude Code 2.1.321 (2026-11-10) read the same cache after low → high and high → low as with an unchanged effort. Fable 5.1 keeps it only from Claude Code 2.1.260, and effortless does not read Claude Code's version, so Auto still pauses there. The docs also say that on Amazon Bedrock, Google Cloud's Agent Platform, a Claude apps gateway, with `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` set or in a HIPAA organisation, a change of effort rewrites the cache on every model. Auto, Helpers included, runs only on the ids `claude-opus-5-6`, `claude-opus-5-5`, `claude-sonnet-5-6`, `claude-sonnet-5-5`, `claude-fable-5-2` and `claude-mythos-5-2` as written, with nothing more than a date or `[1m]` after them, so it pauses on Bedrock's ids (a prefix such as `anthropic.`, `global.anthropic.` or `us.anthropic.` in front), on Agent Platform's dated ids (`@` before the date) and on an id with another suffix, such as a preview. Agent Platform's plain ids and the other cases are the same ids as Anthropic's own, so effortless does not detect them, as before for Opus and Sonnet.

## Publishing this fork

To publish a version here, raise `version` in `.claude-plugin/plugin.json`, add the
same version on top of `public.json` and `releases.json` (`tools/test.sh` stops when the three disagree), commit and push `main`.
The update card reads `public.json` on `main`, and `claude plugin update` installs only when `plugin.json`'s version
has changed.

## In the terminal

effortless draws in the terminal CLI too: the same words and buttons in rows of text, with the efforts to pick from under
them and, while Auto is on, a switch for the model. Handoff is always there, and lights up when Haiku advises it; Compact comes with the warnings. The Minimal look has the efforts and the switches alone: type `/effortless handoff` there. Claude Code may not load a plugin's code there yet: if `/effortless` says the mod is not loaded after a restart, add this to `~/.claude/settings.json` and
restart:

```json
{ "env": { "CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1" } }
```

The bands were tested at 80 and 120 columns.

## Commands

| Command | Does |
|---|---|
| `/effortless`, `/effortless settings` | opens the settings panel |
| `/effortless setup` | runs the setup again |
| `/effortless auto` | Auto on or off |
| `/effortless auto on` / `auto off` | Auto on / off |
| `/effortless auto model` / `auto effort` | Auto on, picking the model too / the effort alone |
| `/effortless handoff` / `handoff full` | hands off without the bar, with your last choice of what follows |
| `/effortless handoff go` | goes on with a handoff waiting on its band, as the band's button does: clears the chat and sends it, or copies it if that was picked for it |
| `/effortless handoff off` | calls off a handoff that has not begun to clear the chat; with auto handoff on, also holds this chat off |
| `/effortless save` | Save mode on or off: Auto stays at medium or below, and does not go up to Opus, until the usage limit resets (for 5 hours where none is close) |
| `/effortless stats` | what the prompts Auto steered cost this session, per effort, and per model where Auto picked it, and what the judge took |
| `/effortless bench` | scores each judge you have on the labelled prompts in [`bench/judge-cases.json`](bench/judge-cases.json), and where Auto picks the model too, Haiku on the 54 in [`bench/routing/cases.json`](bench/routing/cases.json) |
| `/effortless debug` | what the mod sees, and on its last line the model and effort the last request ran on |
| `/effortless update` | checks for a new version now; if there is one, installs it and loads it in this chat |

## Open source

effortless is MIT licensed. Like any Claude Code plugin it runs code on your machine, so the whole mod is here to read:
[`hooks/`](hooks/). Haiku runs on your own Claude login. If you pick Jev, TypeSafe gets what the judge reads: your message (up to 4,000 characters), your message before it and the end of the last reply. Jev is not asked about a subagent's task: Haiku alone judges that. Without Jev nothing goes to another company.

## Develop

```bash
claude plugin validate .
claude plugin test .
claude --plugin-dir .
```

`claude plugin test` stops a test file after ten minutes. `tests/effortless.test.ts` would take longer, so it runs a quarter of its tests, and `effortless-2.test.ts` to `effortless-4.test.ts` run the rest of them.

`tools/render-band` draws the bar the way the desktop app does, without opening it; the images in this README come from it.

effortless keeps its logs in `~/.claude/mod-logs` (or `mod-logs` in `CLAUDE_CONFIG_DIR`); before 1.72.34 they went right into `~/.claude`, where thousands of them slow the PC down: move those to `mod-logs` or remove them by hand. `effortless-render-<chat>.log`, the last 300 draw requests of a chat, is written only while `EFFORTLESS_LOG` holds the path of a file for the proof log, or on a load from a `dev-mods` folder. Each load first writes to `effortless-timing-<chat>-<load>-<part>.log` the version its `plugin.json` names and the name of its folder; the load after an Update also says how long the copy into that folder took and how it ended. The same file holds how long draws and update checks took: the first five draws on each surface, slow ones (200 ms or more), ones after a pause of 5 seconds or more, and failed ones. A draw of 200 ms or more also says where its time went (`steps restore= ask= build= app=`, in ms; `build` is the rest of the time before the app's own draw) and how long one round trip to the host takes (`ping=`). Where known, it adds the part of `build` spent looking for bands and cards before the rows at rest (`bands=`), the draw's first awaited read of the host's state, whether the settings panel is open (`first=`), the slowest and the quickest of the reads the bands ask for at once and that had answered (`slowest=<name>:<ms> fastest=<ms>`; about the same means the host was slow, not the read named), and how many other draws ran beside it (`overlap=`). A timing file goes on in the next part after 500 lines, and none is deleted; remove old ones by hand when you no longer need them.

## License

[MIT](LICENSE)
