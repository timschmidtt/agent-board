// Durchsatz (Tokens/s) und Zeit bis zum ersten Token – rein, ohne OpenCode-/solid-Importe, testbar.
//
// Geprüft in @opencode/client 2.4.1 (generated/types.d.ts, V2Event) und @opencode/schema
// (session-event.js), dort, wo OpenCode die Events selbst verarbeitet (client/chunks/shared-events:
// Message-Reducer der TUI). Kommen über `ctx.data.listen` beim Plugin an:
//
//   session.step.started      durable   data: sessionID, assistantMessageID, agent, model, started
//                                        („Request dispatch time, before waiting for provider output“)
//   session.step.first-token  durable   data: sessionID, assistantMessageID; Zeitpunkt = event.created
//                                        („when the provider streamed the first output token“)
//   session.text.delta        EPHEMER   data: sessionID, assistantMessageID, ordinal, delta (string)
//   session.reasoning.delta   EPHEMER   data: sessionID, assistantMessageID, ordinal, delta (string)
//   session.tool.input.delta  EPHEMER   data: sessionID, assistantMessageID, id, delta (string)
//   session.step.streamed     durable   data: sessionID, assistantMessageID; Zeitpunkt = event.created
//                                        („provider response-body boundary independently of tool settlement“)
//   session.step.ended        durable   data: sessionID, assistantMessageID, finish, tokens (TokenUsageInfo)
//                                        – kommt erst, wenn die Tools des Steps fertig sind (gemessen: bis zu
//                                        38 s nach dem letzten Delta bei einem Task-Aufruf)
//   session.step.failed       durable   data: sessionID, assistantMessageID, error, tokens?
//   session.execution.succeeded | failed | interrupted   (Ende der Ausführung)
//
// Gespeicherte Assistant-Messages tragen dieselben Zeitpunkte: time.created (= step.started.started),
// time.firstToken (= first-token), time.streamed (= step.streamed), time.completed (= step.ended), tokens. Daraus werden Steps
// nachgetragen, die vor dem Plugin-Start liefen (wie bei der Spur).
//
// Deltas sind „live-only“: sie werden nie nachgespielt. Text und Reasoning ergeben die Schätzung;
// zusätzlich zählen die Deltas der Tool-Eingaben, weil `tokens.output` die Tool-Aufrufe enthält –
// ohne sie würde ein Step, der eine große Datei schreibt, live fast 0 zeigen und die exakte Korrektur
// die wenigen Text-Samples um ein Vielfaches aufblähen (und den Faktor verbiegen).
//
// Rechnung:
// - Schätzung: Zeichen ÷ Faktor (Start 3,5 Zeichen/Token, pro Modell kalibriert, nur im Speicher).
// - Live-Rate pro Session: Summe der Tokens im Fenster (10 s) ÷ Fensterlänge (ab Stream-Beginn,
//   mindestens 1 s). Seit 3 s kein Delta → die Session zählt nicht mehr.
// - Step-Ende: exakt = (output + reasoning) ÷ (Ende − erstes Token); „Ende“ ist das Ende des Streams
//   (step.streamed), ohne dieses Event step.ended – sonst zählte die Laufzeit der Tools mit. Die
//   Samples des Steps werden auf die exakten Tokens skaliert, der Faktor gleitet auf Zeichen/Token
//   dieses Steps zu. Steps, die mit Tool-Aufrufen enden, kalibrieren nicht: deren Argumente kommen
//   je nach Provider ungestreamt (gemessen: 488 Zeichen bei 377 Tokens) und würden den Faktor verbiegen.
// - Abgebrochen/fehlgeschlagen: zählt bis zum Abbruch, keine Korrektur, kein exakter Wert.
// - TTFT: Step-Start bis zum ersten Token (first-token-Event oder erstes Delta, das frühere).
//
// Alle Zeiten in ms auf der Uhr des Servers (event.created); `ClockSync` rechnet die lokale Uhr um.

export const CHARS_PER_TOKEN = 3.5
export const WINDOW_MS = 10_000
export const IDLE_MS = 3_000
export const BUCKET_MS = 5_000
export const BUCKETS = 12
export const HISTORY_MS = BUCKET_MS * BUCKETS
/** Median über so viele zuletzt begonnene Steps (gesamt) */
export const TTFT_SAMPLES = 5
/** ⏱ gelb ab / rot ab (ms), nur solange etwas läuft */
export const TTFT_WARN_MS = 5_000
export const TTFT_CRIT_MS = 15_000
/** Kalibrierung: Gewicht des neuen Steps im gleitenden Mittel, Mindestmenge, Grenzen */
export const CALIBRATION_ALPHA = 0.3
export const CALIBRATION_MIN_CHARS = 200
const FACTOR_MIN = 1.5
const FACTOR_MAX = 8
/** Ein Step ohne erstes Token zählt höchstens so lange als „wartet“ (verlorenes Ende) */
const PENDING_MAX_MS = 10 * 60_000
const MAX_STEPS_PER_SESSION = 200
const MAX_SESSIONS = 300

/** Normalisierte, textfreie Eingaben (auch die Form der Debug-Aufzeichnung). */
export type MeterEvent =
  | { readonly type: "step.started"; readonly session: string; readonly message: string; readonly at: number; readonly model?: string }
  | { readonly type: "first-token"; readonly session: string; readonly message: string; readonly at: number }
  | { readonly type: "step.streamed"; readonly session: string; readonly message: string; readonly at: number }
  | { readonly type: "delta"; readonly session: string; readonly message: string; readonly at: number; readonly chars: number }
  | { readonly type: "step.ended"; readonly session: string; readonly message: string; readonly at: number; readonly tokens: number; readonly finish?: string }
  | { readonly type: "step.failed"; readonly session: string; readonly message: string; readonly at: number }
  | { readonly type: "execution.ended"; readonly session: string; readonly at: number; readonly aborted: boolean }
  /** aus dem Message-Cache nachgetragener, abgeschlossener Step */
  | { readonly type: "seed"; readonly session: string; readonly message: string; readonly started: number; readonly firstToken?: number; readonly streamed?: number; readonly ended: number; readonly tokens?: number; readonly failed?: boolean; readonly model?: string }
  | { readonly type: "forget"; readonly session: string }

interface Sample {
  readonly t: number
  readonly message: string
  tokens: number
}

interface Step {
  started?: number
  firstToken?: number
  /** Ende des Streams (step.streamed) */
  streamed?: number
  ended?: number
  /** Ausgabe-Tokens laut Usage (output + reasoning) */
  tokens?: number
  chars: number
  est: number
  model?: string
  failed: boolean
  /** Plugin kam mitten im Step dazu: Anfang fehlt → keine Korrektur, kein exakter Wert */
  partial: boolean
}

interface SessionMeter {
  samples: Sample[]
  steps: Map<string, Step>
  model?: string
  lastDelta?: number
  streamStart?: number
  /** Abbruch/Fehler: zählt ab hier nicht mehr (bis zum nächsten Delta) */
  stoppedAt?: number
}

export interface AgentStats {
  /** Steps mit exaktem Wert */
  readonly steps: number
  /** Ø tok/s exakt: Summe Tokens ÷ Summe Streamzeit */
  readonly avgRate?: number
  readonly ttftAvg?: number
  readonly ttftMax?: number
}

export interface AgentRate {
  /** Agent-Typ (gleiche Typen zusammengefasst) */
  readonly agent: string
  readonly count: number
  readonly rate: number
}

export interface ThroughputView {
  /** mindestens eine Session der Familie streamt gerade */
  readonly live: boolean
  /** etwas läuft (streamt oder wartet auf das erste Token) → Warnfarben erlaubt */
  readonly running: boolean
  /** Summe der Live-Raten (nur wenn live) */
  readonly total?: number
  /** 12 × 5 s, älteste zuerst, tok/s; im Leerlauf der Stand beim letzten Delta */
  readonly history: readonly number[]
  /** höchstens alle Agent-Typen, nach Rate absteigend */
  readonly agents: readonly AgentRate[]
  /** Live-Rate je Session-ID (nur streamende) */
  readonly rates: ReadonlyMap<string, number>
  /** ⏱: Median der letzten 5 Steps, bzw. die laufende Wartezeit, wenn sie länger ist */
  readonly ttft?: { readonly ms: number; readonly waiting: boolean }
  readonly stats: ReadonlyMap<string, AgentStats>
}

export interface Member {
  readonly id: string
  readonly agent: string
}

const median = (xs: readonly number[]): number | undefined => {
  if (!xs.length) return undefined
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

export { median }

export interface Meter {
  /** Event anwenden; false = nichts geändert (z. B. bereits bekannter Seed) */
  apply(ev: MeterEvent): boolean
  /** Live-Rate einer Session (geschätzt, ~) oder undefined, wenn sie nicht streamt */
  rate(session: string, now: number): number | undefined
  /** letzte TTFT einer Session */
  lastTtft(session: string): number | undefined
  /** Zeichen/Token für ein Modell (kalibriert oder Standard) */
  factor(model: string | undefined): number
  /** braucht die Anzeige gerade einen Takt? (streamt oder wartet auf das erste Token) */
  active(now: number): boolean
  view(members: readonly Member[], now: number): ThroughputView
}

export function createMeter(): Meter {
  const sessions = new Map<string, SessionMeter>()
  const factors = new Map<string, number>()

  const sessionOf = (id: string): SessionMeter => {
    let s = sessions.get(id)
    if (!s) {
      if (sessions.size >= MAX_SESSIONS) {
        const oldest = sessions.keys().next().value
        if (oldest !== undefined) sessions.delete(oldest)
      }
      s = { samples: [], steps: new Map() }
      sessions.set(id, s)
    }
    return s
  }

  const stepOf = (s: SessionMeter, message: string): Step => {
    let st = s.steps.get(message)
    if (!st) {
      if (s.steps.size >= MAX_STEPS_PER_SESSION) s.steps.delete(s.steps.keys().next().value!)
      st = { chars: 0, est: 0, failed: false, partial: true, model: s.model }
      s.steps.set(message, st)
    }
    return st
  }

  const factor = (model: string | undefined) => (model !== undefined ? factors.get(model) : undefined) ?? CHARS_PER_TOKEN

  const prune = (s: SessionMeter, now: number) => {
    const cut = now - HISTORY_MS
    let i = 0
    while (i < s.samples.length && s.samples[i]!.t <= cut) i++
    if (i) s.samples.splice(0, i)
  }

  const firstToken = (st: Step, at: number) => {
    if (st.firstToken === undefined || at < st.firstToken) st.firstToken = at
  }

  const streaming = (s: SessionMeter, now: number) => s.lastDelta !== undefined && now - s.lastDelta <= IDLE_MS && !(s.stoppedAt !== undefined && s.stoppedAt >= s.lastDelta)

  const pendingSince = (s: SessionMeter, now: number): number | undefined => {
    let since: number | undefined
    for (const st of s.steps.values()) {
      if (st.started === undefined || st.firstToken !== undefined || st.ended !== undefined || st.failed) continue
      if (now - st.started > PENDING_MAX_MS) continue
      if (since === undefined || st.started < since) since = st.started
    }
    return since
  }

  const rate = (s: SessionMeter, now: number): number | undefined => {
    if (!streaming(s, now) || s.streamStart === undefined) return undefined
    const from = Math.max(now - WINDOW_MS, s.streamStart)
    let sum = 0
    for (let i = s.samples.length - 1; i >= 0; i--) {
      const x = s.samples[i]!
      if (x.t > now) continue
      if (x.t < from || x.t <= now - WINDOW_MS) break
      sum += x.tokens
    }
    const span = Math.min(WINDOW_MS, Math.max(1000, now - s.streamStart))
    return sum / (span / 1000)
  }

  const exactOf = (st: Step): { tokens: number; ms: number } | undefined => {
    if (st.partial || st.failed || st.tokens === undefined || st.firstToken === undefined || st.ended === undefined) return undefined
    const ms = (st.streamed ?? st.ended) - st.firstToken
    return ms > 0 ? { tokens: st.tokens, ms } : undefined
  }

  const ttftOf = (st: Step): number | undefined => (st.started !== undefined && st.firstToken !== undefined && !st.partial ? Math.max(0, st.firstToken - st.started) : undefined)

  const apply = (ev: MeterEvent): boolean => {
    if (ev.type === "forget") return sessions.delete(ev.session)
    const s = sessionOf(ev.session)
    switch (ev.type) {
      case "step.started": {
        const st = stepOf(s, ev.message)
        st.started = ev.at
        st.partial = false
        if (ev.model !== undefined) {
          st.model = ev.model
          s.model = ev.model
        }
        return true
      }
      case "first-token":
        firstToken(stepOf(s, ev.message), ev.at)
        return true
      case "step.streamed":
        stepOf(s, ev.message).streamed = ev.at
        return true
      case "delta": {
        if (!(ev.chars > 0)) return false
        const st = stepOf(s, ev.message)
        firstToken(st, ev.at)
        if (s.lastDelta === undefined || ev.at - s.lastDelta > IDLE_MS || (s.stoppedAt !== undefined && s.stoppedAt >= s.lastDelta)) s.streamStart = ev.at
        if (s.lastDelta === undefined || ev.at > s.lastDelta) s.lastDelta = ev.at
        s.stoppedAt = undefined
        const tokens = ev.chars / factor(st.model)
        st.chars += ev.chars
        st.est += tokens
        // Deltas kommen in Reihenfolge; ein verspätetes wird einsortiert
        const last = s.samples[s.samples.length - 1]
        if (!last || last.t <= ev.at) s.samples.push({ t: ev.at, message: ev.message, tokens })
        else {
          const i = s.samples.findIndex((x) => x.t > ev.at)
          s.samples.splice(i, 0, { t: ev.at, message: ev.message, tokens })
        }
        prune(s, ev.at)
        return true
      }
      case "step.ended": {
        const st = stepOf(s, ev.message)
        st.ended = ev.at
        st.tokens = Math.max(0, ev.tokens)
        if (!st.partial && st.est > 0 && st.tokens > 0) {
          // exakter Wert ersetzt die Schätzung dieses Steps (auch rückwirkend im Fenster und Verlauf)
          const k = st.tokens / st.est
          for (const x of s.samples) if (x.message === ev.message) x.tokens *= k
          st.est = st.tokens
          if (st.chars >= CALIBRATION_MIN_CHARS && ev.finish !== "tool-calls") {
            const observed = Math.min(FACTOR_MAX, Math.max(FACTOR_MIN, st.chars / st.tokens))
            const key = st.model
            if (key !== undefined) factors.set(key, factor(key) * (1 - CALIBRATION_ALPHA) + observed * CALIBRATION_ALPHA)
          }
        }
        return true
      }
      case "step.failed": {
        const st = stepOf(s, ev.message)
        st.failed = true
        st.ended = ev.at
        s.stoppedAt = ev.at
        return true
      }
      case "execution.ended":
        for (const st of s.steps.values()) {
          if (st.ended !== undefined) continue
          st.ended = ev.at
          if (ev.aborted) st.failed = true
        }
        if (ev.aborted) s.stoppedAt = ev.at
        return true
      case "seed": {
        const known = s.steps.get(ev.message)
        // Event-Daten haben Vorrang; nur Lücken (Plugin kam mitten im Step dazu) füllen
        if (known && !known.partial) return false
        const st = known ?? stepOf(s, ev.message)
        st.started = ev.started
        st.firstToken = ev.firstToken
        st.streamed = ev.streamed
        st.ended = ev.ended
        st.tokens = ev.tokens
        st.failed = ev.failed === true
        st.model = ev.model ?? st.model
        st.partial = false
        return true
      }
    }
  }

  const view = (members: readonly Member[], now: number): ThroughputView => {
    const rates = new Map<string, number>()
    const byAgent = new Map<string, { count: number; rate: number }>()
    const stats = new Map<string, AgentStats>()
    const history = new Array<number>(BUCKETS).fill(0)
    const ttfts: { at: number; ms: number }[] = []
    let total = 0
    let live = false
    let pending: number | undefined
    let lastActivity: number | undefined

    const seen = new Set<string>()
    for (const m of members) {
      if (seen.has(m.id)) continue
      seen.add(m.id)
      const s = sessions.get(m.id)
      if (!s) continue
      const r = rate(s, now)
      if (r !== undefined) {
        live = true
        rates.set(m.id, r)
        total += r
        const g = byAgent.get(m.agent) ?? { count: 0, rate: 0 }
        g.count++
        g.rate += r
        byAgent.set(m.agent, g)
      }
      if (s.lastDelta !== undefined && (lastActivity === undefined || s.lastDelta > lastActivity)) lastActivity = s.lastDelta
      const p = pendingSince(s, now)
      if (p !== undefined && (pending === undefined || p < pending)) pending = p

      let tokens = 0
      let ms = 0
      let n = 0
      const own: number[] = []
      for (const st of s.steps.values()) {
        const ex = exactOf(st)
        if (ex) {
          tokens += ex.tokens
          ms += ex.ms
          n++
        }
        const t = ttftOf(st)
        if (t !== undefined) {
          own.push(t)
          ttfts.push({ at: st.started!, ms: t })
        }
      }
      if (n || own.length)
        stats.set(m.id, {
          steps: n,
          avgRate: ms > 0 ? tokens / (ms / 1000) : undefined,
          ttftAvg: own.length ? own.reduce((a, b) => a + b, 0) / own.length : undefined,
          ttftMax: own.length ? Math.max(...own) : undefined,
        })
    }

    // Verlauf: im Leerlauf der Stand beim letzten Delta (eingefroren, keine Uhr nötig)
    const at = live ? now : (lastActivity ?? now)
    const start = at - HISTORY_MS
    for (const id of seen) {
      const s = sessions.get(id)
      if (!s) continue
      for (const x of s.samples) {
        if (x.t <= start || x.t > at) continue
        // Buckets (a, b] wie das Fenster der Live-Rate
        const b = Math.min(BUCKETS - 1, Math.max(0, Math.ceil((x.t - start) / BUCKET_MS) - 1))
        history[b]! += x.tokens
      }
    }
    for (let i = 0; i < BUCKETS; i++) history[i] = history[i]! / (BUCKET_MS / 1000)

    ttfts.sort((a, b) => a.at - b.at)
    const med = median(ttfts.slice(-TTFT_SAMPLES).map((x) => x.ms))
    const wait = pending !== undefined ? Math.max(0, now - pending) : undefined
    let ttft: ThroughputView["ttft"]
    if (wait !== undefined && (med === undefined || wait > med)) ttft = { ms: wait, waiting: true }
    else if (med !== undefined) ttft = { ms: med, waiting: false }

    const agents = [...byAgent.entries()].map(([agent, g]) => ({ agent, count: g.count, rate: g.rate })).sort((a, b) => b.rate - a.rate || a.agent.localeCompare(b.agent))
    return { live, running: live || pending !== undefined, total: live ? total : undefined, history, agents, rates, ttft, stats }
  }

  return {
    apply,
    rate(session, now) {
      const s = sessions.get(session)
      return s ? rate(s, now) : undefined
    },
    lastTtft(session) {
      const s = sessions.get(session)
      if (!s) return undefined
      let best: { at: number; ms: number } | undefined
      for (const st of s.steps.values()) {
        const t = ttftOf(st)
        if (t !== undefined && (!best || st.started! >= best.at)) best = { at: st.started!, ms: t }
      }
      return best?.ms
    },
    factor,
    active(now) {
      for (const s of sessions.values()) if (streaming(s, now) || pendingSince(s, now) !== undefined) return true
      return false
    },
    view,
  }
}

// ---------- Debug-Report ----------

/** JSON-Form der Ansicht (Maps als Objekte) – für den Report und den Golden-Test */
export interface ViewJSON extends Omit<ThroughputView, "rates" | "stats"> {
  readonly rates: Record<string, number>
  readonly stats: Record<string, AgentStats>
}

export const viewToJSON = (v: ThroughputView): ViewJSON => ({ ...v, rates: Object.fromEntries(v.rates), stats: Object.fromEntries(v.stats) })

export const viewFromJSON = (v: ViewJSON): ThroughputView => ({ ...v, rates: new Map(Object.entries(v.rates)), stats: new Map(Object.entries(v.stats)) })

/** Aufzeichnung einer Event-Folge (ctrl+x d): genug, um die Anzeige nachzuspielen. */
export interface Recording {
  /** Server-Zeit, zu der die Anzeige berechnet wurde */
  readonly now: number
  readonly members: readonly Member[]
  /** ältere Events wurden verworfen (Nachspielen nicht mehr exakt) */
  readonly truncated: boolean
  readonly events: readonly MeterEvent[]
  readonly view: ViewJSON
  /** angezeigter Fuß in 37 Spalten (Text ohne Farben), vom UI ergänzt */
  footer?: string[]
}

const eventTime = (ev: MeterEvent): number | undefined => (ev.type === "forget" ? undefined : ev.type === "seed" ? ev.ended : ev.at)

/** Events bis `now` nachspielen und die Ansicht zu diesem Zeitpunkt berechnen */
export function replay(events: readonly MeterEvent[], members: readonly Member[], now: number): ThroughputView {
  const m = createMeter()
  for (const ev of events) if ((eventTime(ev) ?? now) <= now) m.apply(ev)
  return m.view(members, now)
}

// ---------- Uhr ----------

/**
 * Lokale Uhr → Server-Uhr. Die Event-Zeiten (created) stammen vom Server; der Versatz ist das
 * Minimum aus (Empfang − created) der letzten Events (Netzlaufzeit fällt so heraus).
 */
export function createClockSync(size = 64): { observe(created: number, received: number): void; server(local: number): number; offset(): number } {
  const diffs: number[] = []
  let off = 0
  return {
    observe(created, received) {
      if (!Number.isFinite(created)) return
      diffs.push(received - created)
      if (diffs.length > size) diffs.shift()
      off = Math.min(...diffs)
    },
    server: (local) => local - off,
    offset: () => off,
  }
}

// ---------- Format ----------

const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".")

/** tok/s deutsch, ohne „,0“: 0,4 · 7 · 48 · 1.234 */
export function fmtRate(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n) || n <= 0) return "0"
  const one = Math.round(n * 10) / 10
  if (one < 1) return one === 0 ? "0" : String(one).replace(".", ",")
  return group(Math.round(n))
}

/** Live-Rate „~48 tok/s“ */
export const liveRateText = (n: number) => `~${fmtRate(n)} tok/s`

/** Sekunden deutsch: „1,8 s“, „2 s“, „15 s“ */
export function fmtSeconds(ms: number): string {
  const s = Math.max(0, ms) / 1000
  const one = Math.round(s * 10) / 10
  if (one >= 10) return `${group(Math.round(s))} s`
  return `${String(one).replace(".", ",")} s`
}

export type TtftLevel = "normal" | "warn" | "critical"

/** ⏱-Stufe; Warnfarben nur, solange etwas läuft */
export function ttftLevel(ms: number | undefined, running: boolean): TtftLevel {
  if (!running || ms === undefined) return "normal"
  if (ms >= TTFT_CRIT_MS) return "critical"
  if (ms >= TTFT_WARN_MS) return "warn"
  return "normal"
}

export const SPARK = ["▁", "▂", "▃", "▄", "▅", "▆"] as const

/** Verlauf → Stufen 0..6 (0 = nichts), skaliert auf das Maximum */
export function sparkLevels(history: readonly number[]): number[] {
  const max = Math.max(0, ...history)
  return history.map((v) => (max > 0 && v > 0 ? Math.min(SPARK.length, Math.max(1, Math.ceil((v / max) * SPARK.length))) : 0))
}

/** Verlauf als Text (0 = ▁ wie die kleinste Stufe; die Farbe unterscheidet sie in der Anzeige) */
export const sparkText = (history: readonly number[]) =>
  sparkLevels(history)
    .map((l) => SPARK[Math.max(0, l - 1)])
    .join("")
