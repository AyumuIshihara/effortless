export type ModelKey = 'haiku' | 'sonnet' | 'opus' | 'fable' | 'mythos'
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** A model Auto can send a prompt to while it picks the model too. */
export type Lane = 'sonnet' | 'opus' | 'mythos'
/** Why a prompt runs on its model. hard, easy: what the work takes. named: asked for in the message. failed: the last
 * answer did not work. stays, long: the other model would have to read the chat afresh. unread: how long that is cannot be
 * told. saving: save mode. goesOn: the same work goes on. down: the model picked gave no answer. pinned: the person picked
 * the model in the app, for this chat. */
export type RouteWhy = 'hard' | 'easy' | 'named' | 'failed' | 'stays' | 'long' | 'unread' | 'saving' | 'goesOn' | 'down' | 'pinned'
/** The model a chat's prompts go to, and why. */
export type Route = { lane: Lane; why: RouteWhy }

/** What the prompts Auto steered cost, measured: tokens by kind, and per effort the prompts and their weighted cost. */
export type Spent = {
  prompts: number
  requests: number
  input: number
  write: number
  read: number
  out: number
  byEffort: Partial<Record<Effort, { prompts: number; cost: number }>>
  /** How often each judge decided, the time it took in all (ms), and its tokens. */
  judge: { jev: number; haiku: number; ms: number; tokens: number }
  /** Subagents at an effort Auto gave them apart from the chat's: what they were asked to do (a task, or more work later) per effort,
   * the requests, and what those cost (weighted). */
  helpers: { runs: Partial<Record<Effort, number>>; requests: number; cost: number }
  /** While Auto picks the model too, per model: the prompts, those the person then said did not work, the requests and
   * their cost in dollars at the public API prices. */
  byLane?: Partial<Record<Lane, { prompts: number; failed: number; requests: number; cost: number }>>
  /** The times Auto moved the chat to another model while the last one's cache was warm, and what that request took in: the
   * chat read afresh, with whatever was new ($). */
  moves?: { count: number; cost: number }
}

/** What the next turn runs with, and who decided it. */
export type Pick = {
  model: ModelKey
  effort: Effort
  /** A few words on why, shown dim in the band. */
  why: string
  /** named: the person said the level in the prompt ("max effort: ..."), or a skill they used sets it. kept: the one before, no judge having answered. */
  by: 'jev' | 'haiku' | 'manual' | 'named' | 'kept'
  /** How sure the judge was of the effort, 0-1, when it said. */
  sure?: number
}

/** What follows a handoff: clear and carry on, clear and wait, or keep the chat and copy it. */
export type HandoffAfter = 'continue' | 'confirm' | 'copy'

/** A choice in the handoff bar: quick (a fork) or full (the person's skill), then what follows. */
export type HandoffChoice = { kind: 'quick' | 'full'; after: HandoffAfter }

/** The settings panel's unsaved changes, by field, as the settings store them (strings). */
export type SettingsDraft = {
  bias?: string
  floor?: string
  ceiling?: string
  /** same (follows ceiling) or an effort: Auto's Max on Fable and Mythos alone. */
  fableCeiling?: string
  judge?: string
  handoffAfter?: string
  handoffSkill?: string
  /** Comma-separated parts switched off: handoff, timer, reason, swamp, hot, cold. */
  hide?: string
  key?: string
  swampAt?: string
  /** default (dashboard band) or minimal (footer buttons). */
  layout?: string
  /** haiku (Haiku 5.5 writes the compaction's summary) or session (the chat's own model). */
  compactWith?: string
  /** advised (the slot is Compact until Haiku advises a handoff) or always (the slot is the Handoff button). */
  handoffButton?: string
  /** off, or 40 to 80: the share of the compaction window from which an idle chat is handed off by itself: a handoff written, the chat cleared and carried on. */
  autoHandoff?: string
  /** on: each subagent gets an effort the judge picks for its task, at its first request; off: it runs at the chat's effort, medium at
   * least, and a workflow's as Claude Code sends it. Either way, one that was given an effort keeps it. */
  helpers?: string
  /** effort (Auto picks the effort alone) or model (the model too). */
  autoPicks?: string
  /** on: Auto may send a prompt to Mythos. */
  mythos?: string
  /** The accent: violet, orange or rose. */
  theme?: string
  appearance?: string
}

declare module 'claude-code' {
  interface PluginState {
    effortless: {
      /** Auto on effort: every prompt is judged and its effort applied. */
      isAuto: boolean
      /** What Auto picks in this chat: the effort alone, or the model too. Null until the settings are read. */
      autoPicks: 'effort' | 'model' | null
      /** Auto was switched or an effort picked in this chat, or its window brought them past a /clear or a /resume: a reload before its
       * first message leaves them, where a chat just begun starts from what was set last. */
      isOwn: boolean
      /** A request of this chat has gone out. */
      hasSent: boolean
      /** The last change Auto made to the effort, shown for a moment as "Low → High". */
      /** fromAuto, toAuto: whether each end was Auto's pick (held to the model's Max when shown) or yours. */
      /** fromLane, toLane: the models, where Auto picks the model too. */
      switched: { from: Effort; to: Effort; fromAuto?: boolean; toAuto?: boolean; fromLane?: Lane; toLane?: Lane } | null
      /** What the prompts Auto steered cost this session, measured (see Spent). */
      saved: Spent
      /** The session runs a model where an effort change rewrites the prompt cache: Auto waits. */
      paused: boolean
      /** Whole minutes the prompt cache stays warm: null before the first response, 0 once cold. */
      cacheLeft: number | null
      /** What the cache countdown knows, kept here because a reload starts the module's own variables over. */
      /** model: the id of the one whose cache it is; app: of the one the app is set to. */
      cacheMemo: { expires: number; ttl: '5m' | '1h'; last?: number; lane?: Lane | null; model?: string; app?: string } | null
      /** A compaction started from the footer's Compact button is running. */
      isCompacting: boolean
      /** The compact bar is open, asking for an optional note. */
      compactAsk: boolean
      /** The cold band was closed until the cache goes cold again. */
      isColdHidden: boolean
      /** Why the picked judge is failing, or null. */
      judgeDown: string | null
      judgeTest: { ok: boolean | null; text: string } | null
      /** The reason the judge-down band was closed for. */
      judgeDownHidden: string | null
      /** The effortless settings panel is open above the prompt. */
      settingsOpen: boolean
      settingsCard: 'effort' | 'judge' | 'handoff' | 'show' | null
      /** Changes made in the settings panel and not saved yet. */
      settingsDraft: SettingsDraft
      /** The user and plugin skills, read when the settings panel opens. */
      installedSkills: string[]
      /** The fullest usage window once past 80%, or null. */
      hot: { kind: string; percent: number; resetsAt: string | null } | null
      /** Save mode until this time (ms), or null. */
      saveUntil: number | null
      /** Context tokens read per request once the chat is swamped, else null. */
      swamped: number | null
      /** Tokens at which the swamp band was closed; it returns once the context grows well past it. */
      swampHiddenAt: number | null
      /** Why Haiku thinks a handoff would suit now, shown with Handoff lit; null when it has no advice. */
      handoffAdvice: string | null
      /** An auto handoff about to begin: the context share it starts at and when its countdown ends (ms), or null. An
       * `until` of null: none begins, as too many went on with nobody there. */
      autoHandoffAsk: { percent: number; until: number | null } | null
      /** The first-run setup is not done yet. */
      setupPending: boolean
      /** Where a handoff is: null idle, writing, or clearing and resending. */
      handoffStage: 'writing' | 'clearing' | null
      /** The handoff bar above the prompt, open with the choice shown in it, or null. */
      handoffPick: HandoffChoice | null
      /** The handoff card under the newest reply, from the start of a handoff until the reply after it lands. */
      handoffCard: { kind: 'writing' | 'done' | 'copied' | 'compacting' | 'compacted'; full: boolean; at: number; seen: boolean } | null
      /** A new version above the prompt: offered, updating, updated or failed, or null. */
      updateCard: { stage: 'offer' | 'updating' | 'done' | 'failed'; version: string; note: string; at: number; detail?: string } | null
      /** The Settings header's "Check for updates": idle, checking, newest, failed, or "found <version>" (the button then installs it). */
      updateCheck: string
      /** The chat's project root when it started, before any /cd: the install it runs was picked for this one. */
      startRoot: string | null
      /** The setup guide's step, or null when it is closed. */
      setupStep: 'range' | 'pick' | 'jev' | 'lean' | 'handoff' | 'look' | 'done' | null
      /** The TypeSafe key being typed in the setup guide. */
      setupKey: string
      pick: Pick | null
      /** The model this chat's prompts go to while Auto picks the model too, kept with the conversation. Null: the one
       * the app is set to. */
      route: Route | null
      isJudging: boolean
      /** Claude Code's ultracode is on. It is no effort of its own: it colours the one in use. Null until something tells. */
      isUltra: boolean | null
      /** Whether the last message is work for ultracode, as Haiku sees it, and why. Null: it does not matter, or not known. */
      ultraAdvice: { fits: boolean; why: string } | null
      /** The effort the person last set outside the mod (the app's control, their /effort): what the app shows. */
      appEffort: string | null
      /** The model the session runs now, as the engine last reported it (start, a switch, a request). */
      model: ModelKey | null
    }
  }
}
