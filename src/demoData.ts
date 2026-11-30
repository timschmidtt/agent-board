// Demo-Szenarien, rein (ohne solid-js), damit Demo-Modus und Tests dieselben Daten nutzen.
//
// session  11 Agents, 14:40 nach Start,
//          perf-analyst B am Schrittlimit, reviewer D läuft
// audit    6 Agents, reviewer wartet auf Freigabe, 15:56 nach Start
// start    Sessionstart: dev + explorer nach 67 s, Kontext noch unbekannt
// states   wie audit, aber builder mit Fehler, perf-analyst A abgebrochen
import type { DemoScenario, Options } from "./config.ts"
import { rootHistory } from "./derive.ts"
import { finalize } from "./entries.ts"
import { flatten, type LaneKind, type LaneSegment } from "./lane.ts"
import { contextTotal } from "./tokens.ts"
import type { AgentEntry, AgentState, BoardSnapshot, FindingsSummary, HistoryItem } from "./types.ts"

export const DEMO_LIMIT = 131_072
const S = 1000

const KIND: Record<string, LaneKind> = { d: "think", s: "search", w: "write", b: "build", g: "delegate", h: "wait" }
const LABEL: Record<LaneKind, string> = {
  think: "denkt nach",
  search: "sucht Informationen",
  write: "schreibt Bericht",
  build: "baut die App",
  delegate: "delegiert",
  wait: "wartet auf deine Freigabe",
}

type Seg = [from: number, to: number, kind: string]
type Log = [t: number, kind: string, label: string, meta: string]

interface Spec {
  id: string
  agent: string
  root?: boolean
  state: AgentState
  start: number
  end?: number
  task: string
  act: string
  ctx: number
  cons: number
  steps: [number, number | undefined]
  model: string
  variant: string
  result?: string
  /** [gesamt, high, medium, low, Beispiele] */
  findings?: [number, number, number, number, [string, string][]]
  ask?: [short: string, full: string]
  hint?: string
  seg: Seg[]
  prompt: string
  /** fehlt: Verlauf aus den Segmenten (Haupt-Agent: Starts der Subagents) */
  log?: Log[]
}

const PREAMBLE = "You are a subagent spawned by another session.\n"

// ---------- session ----------

function work(start: number, end: number, burstAt: number, burstLen: number, k = "w", extra: Seg[] = []): Seg[] {
  const seg: Seg[] = [
    [start, burstAt, "d"],
    [burstAt, burstAt + burstLen, k],
  ]
  if (burstAt + burstLen < end) seg.push([burstAt + burstLen, end, "d"])
  return [...seg, ...extra].sort((a, b) => a[0] - b[0])
}

const Q = (o: Partial<Spec> & Pick<Spec, "id" | "agent" | "state" | "start" | "task" | "act" | "ctx" | "cons" | "steps" | "seg">): Spec => ({
  model: "Qwen3.8-27B",
  variant: "default",
  prompt: `${PREAMBLE}${o.task}`,
  ...o,
})

const SESSION_NOW = 880
const SESSION: Spec[] = [
  Q({
    id: "demo-root",
    agent: "dev",
    root: true,
    state: "running",
    start: 0,
    task: "Checkout performance issues",
    act: "koordiniert Subagents",
    ctx: 33_000,
    cons: 421_000,
    steps: [17, undefined],
    prompt:
      "Du sollst bitte im Checkout (Paket packages/checkout) nach Performance-Problemen suchen. Dazu sollst du bitte Subagents benutzen, um dir einen Überblick zu verschaffen, dann mit einer passenden Anzahl Subagents auf Performance prüfen und die Ergebnisse mit einer erneut passenden Anzahl neuer Subagents gegenprüfen und verifizieren.",
    seg: [
      [0, 20, "d"],
      [20, 34, "s"],
      [34, 170, "g"],
      [170, 178, "d"],
      [178, 388, "g"],
      [388, 396, "d"],
      [396, 449, "g"],
      [449, 456, "d"],
      [456, 715, "g"],
      [715, 724, "d"],
      [724, SESSION_NOW, "g"],
    ],
  }),
  Q({ id: "demo-ex", agent: "explorer", state: "done", start: 34, end: 148, task: "Map checkout flow structure", act: "fertig", ctx: 82_000, cons: 949_000, steps: [18, 30], result: "00-map.md", seg: work(34, 148, 96, 46, "w", [[44, 96, "s"]]) }),
  Q({ id: "demo-pa", agent: "perf-analyst", state: "done", start: 174, end: 389, task: "Perf: list & model sync", act: "fertig", ctx: 65_000, cons: 1_300_000, steps: [29, 50], result: "01-perf-list-model.md", findings: [12, 4, 5, 3, []], seg: work(174, 389, 330, 50) }),
  Q({ id: "demo-pb", agent: "perf-analyst", state: "limit", start: 174, end: 429, task: "Perf: cart & summary", act: "Schrittlimit erreicht", ctx: 80_000, cons: 2_800_000, steps: [50, 50], seg: [[174, 429, "d"]] }),
  Q({ id: "demo-pc", agent: "perf-analyst", state: "done", start: 174, end: 382, task: "Perf: product image pipeline", act: "fertig", ctx: 64_000, cons: 1_400_000, steps: [31, 50], result: "02-perf-images.md", findings: [11, 4, 4, 3, []], seg: work(174, 382, 320, 55, "w", [[200, 208, "s"]]) }),
  Q({ id: "demo-pd", agent: "perf-analyst", state: "done", start: 174, end: 421, task: "Perf: price engine rules", act: "fertig", ctx: 82_000, cons: 2_500_000, steps: [44, 50], result: "03-perf-pricing.md", findings: [10, 3, 4, 3, []], seg: work(174, 421, 365, 50) }),
  Q({ id: "demo-pe", agent: "perf-analyst", state: "done", start: 449, end: 707, task: "Write cart/summary report", act: "fertig", ctx: 68_000, cons: 1_100_000, steps: [27, 50], result: "04-perf-cart-summary.md", findings: [10, 4, 3, 3, []], seg: work(449, 707, 640, 62) }),
  Q({ id: "demo-ra", agent: "reviewer", state: "done", start: 391, end: 757, task: "Verify image findings", act: "fertig", ctx: 105_000, cons: 3_300_000, steps: [61, 80], result: "12-verify-images.md", seg: work(391, 757, 700, 50, "w", [[535, 541, "s"]]) }),
  Q({ id: "demo-rb", agent: "reviewer", state: "done", start: 398, end: 856, task: "Verify list/model findings", act: "fertig", ctx: 93_000, cons: 2_700_000, steps: [66, 80], result: "11-verify-list-model.md", seg: work(398, 856, 800, 50, "w", [[560, 566, "s"]]) }),
  Q({
    id: "demo-rc",
    agent: "reviewer",
    state: "done",
    start: 431,
    end: 806,
    task: "Verify pricing findings",
    act: "fertig",
    ctx: 106_000,
    cons: 3_300_000,
    steps: [70, 80],
    result: "13-verify-pricing.md",
    seg: work(431, 806, 740, 55, "w", [
      [451, 457, "s"],
      [531, 537, "s"],
      [606, 612, "s"],
    ]),
  }),
  Q({
    id: "demo-rd",
    agent: "reviewer",
    state: "running",
    start: 721,
    task: "Verify cart/summary findings",
    act: "denkt nach",
    ctx: 67_000,
    cons: 1_400_000,
    steps: [12, 80],
    seg: [
      [721, 735, "s"],
      [735, SESSION_NOW, "d"],
    ],
  }),
]

// ---------- audit ----------

const AUDIT_NOW = 956
const AUDIT: Spec[] = [
  {
    id: "demo-root",
    agent: "dev",
    root: true,
    state: "running",
    start: 0,
    task: "Perf-Check orchestrieren",
    act: "koordiniert Subagents",
    ctx: 75_000,
    cons: 1_400_000,
    steps: [88, 200],
    model: "qwen-a",
    variant: "medium",
    seg: [
      [0, 25, "d"],
      [25, 40, "s"],
      [40, 170, "g"],
      [170, 182, "d"],
      [182, AUDIT_NOW, "g"],
    ],
    prompt: "/perf-check Checkout im Webshop: Produktliste, Warenkorb, Zahlung",
    log: [
      [0, "d", "liest den Auftrag", ""],
      [25, "s", "sucht Informationen", "AGENTS.md · 3 Dateien"],
    ],
  },
  {
    id: "demo-explorer",
    agent: "explorer",
    state: "done",
    start: 40,
    end: 168,
    task: "Checkout kartieren",
    act: "fertig",
    ctx: 41_800,
    cons: 212_000,
    steps: [18, 30],
    model: "qwen-b",
    variant: "low",
    result: "explorer-map.md",
    seg: [
      [40, 52, "d"],
      [52, 140, "s"],
      [140, 168, "w"],
    ],
    prompt: `${PREAMBLE}Struktur und Ablauf des Checkouts in /Users/demo/dev/shop-web/packages/checkout kartieren. Ergebnis als Karte mit Zonen nach explorer-map.md.`,
    log: [
      [40, "d", "liest den Auftrag", ""],
      [52, "s", "sucht Informationen", "31 Dateien · 12 Suchen"],
      [140, "w", "schreibt Karte", "explorer-map.md · 3 Zonen"],
    ],
  },
  {
    id: "demo-analyst-a",
    agent: "perf-analyst",
    state: "running",
    start: 182,
    task: "Liste & Produktbilder",
    act: "sucht Informationen",
    ctx: 58_000,
    cons: 980_000,
    steps: [23, 50],
    model: "qwen-a",
    variant: "medium",
    result: "analyst-1.md",
    findings: [
      7,
      2,
      3,
      2,
      [
        ["high", "Bild-Cache abgeschaltet, imageCache gibt null"],
        ["high", "Voller Neuaufbau der Liste bei jeder Änderung"],
        ["medium", "Datenbankabfrage pro Zeile beim Rendern"],
        ["low", "Icons werden bei jedem Render neu geladen"],
      ],
    ],
    seg: [
      [182, 196, "d"],
      [196, 420, "s"],
      [420, 440, "w"],
      [440, 700, "s"],
      [700, 716, "w"],
      [716, AUDIT_NOW, "s"],
    ],
    prompt: `${PREAMBLE}Zone A des Checkouts prüfen: Produktliste und Bilder. Befunde mit path:line nach analyst-1.md schreiben.`,
    log: [
      [182, "d", "liest die Explorer-Karte", "1 Datei"],
      [196, "s", "sucht Informationen", "14 Dateien · 6 Suchen"],
      [420, "w", "schreibt Bericht", "F1–F3"],
      [440, "s", "sucht Informationen", "ProductRow, ProductImage"],
      [700, "w", "schreibt Bericht", "F4–F7"],
      [716, "s", "sucht Informationen", "ImageLoader"],
    ],
  },
  {
    id: "demo-analyst-b",
    agent: "perf-analyst",
    state: "running",
    start: 190,
    task: "Warenkorb & Preise",
    act: "schreibt Bericht",
    ctx: 93_000,
    cons: 870_000,
    steps: [41, 50],
    model: "qwen-a",
    variant: "medium",
    result: "analyst-2.md",
    findings: [
      9,
      3,
      4,
      2,
      [
        ["high", "PriceEngine rechnet bei jeder Eingabe alles neu"],
        ["high", "debounce verwirft Mengenänderungen"],
        ["high", "Warenkorb lädt alle Varianten beim Öffnen"],
        ["medium", "Undo-Stack kopiert den ganzen Warenkorb"],
      ],
    ],
    seg: [
      [190, 206, "d"],
      [206, 560, "s"],
      [560, 600, "w"],
      [600, 880, "s"],
      [880, AUDIT_NOW, "w"],
    ],
    prompt: `${PREAMBLE}Zone B des Checkouts prüfen: Warenkorb und PriceEngine. Befunde mit path:line nach analyst-2.md schreiben.`,
    log: [
      [190, "d", "liest die Explorer-Karte", "1 Datei"],
      [206, "s", "sucht Informationen", "22 Dateien · 9 Suchen"],
      [560, "w", "schreibt Bericht", "F1–F4"],
      [600, "s", "sucht Informationen", "PriceEngine, CartStore"],
      [880, "w", "schreibt Bericht", "F5–F9"],
    ],
  },
  {
    id: "demo-builder",
    agent: "builder",
    state: "running",
    start: 176,
    task: "Ausgangsstand bauen",
    act: "baut die App",
    ctx: 12_000,
    cons: 96_000,
    steps: [6, 40],
    model: "qwen-b",
    variant: "none",
    hint: "npm run build",
    seg: [
      [176, 194, "d"],
      [194, AUDIT_NOW, "b"],
    ],
    prompt: `${PREAMBLE}App im Ausgangsstand bauen (Production-Build) und Warnungen der Zone-Dateien sammeln.`,
    log: [
      [176, "d", "liest den Auftrag", ""],
      [194, "b", "baut die App", "npm run build · shop-web"],
    ],
  },
  {
    id: "demo-reviewer",
    agent: "reviewer",
    state: "waiting",
    start: 890,
    task: "Karte gegenprüfen",
    act: "wartet auf Freigabe",
    ctx: 9_100,
    cons: 41_000,
    steps: [4, 80],
    model: "qwen-b",
    variant: "medium",
    ask: ["git diff", "Shell-Befehl git diff --stat"],
    seg: [
      [890, 904, "d"],
      [904, 932, "s"],
      [932, AUDIT_NOW, "h"],
    ],
    prompt: `${PREAMBLE}explorer-map.md gegen den Code prüfen: stimmen Zonen, Einstiegspunkte und Dateien?`,
    log: [
      [890, "d", "liest den Auftrag", ""],
      [904, "s", "sucht Informationen", "explorer-map.md · 4 Dateien"],
      [932, "h", "wartet auf deine Freigabe", "git diff --stat"],
    ],
  },
]

function scenario(name: DemoScenario): { now: number; specs: Spec[] } {
  if (name === "audit") return { now: AUDIT_NOW, specs: AUDIT }
  if (name === "start") {
    const dev = AUDIT[0]!
    const ex = AUDIT[1]!
    return {
      now: 67,
      specs: [
        {
          ...dev,
          act: "denkt nach",
          ctx: 0,
          cons: 1_200,
          steps: [1, 200],
          seg: [
            [0, 25, "d"],
            [25, 40, "s"],
            [40, 67, "g"],
          ],
        },
        {
          ...ex,
          state: "running",
          end: undefined,
          act: "sucht Informationen",
          ctx: 0,
          cons: 0,
          steps: [1, 30],
          result: undefined,
          seg: [
            [40, 52, "d"],
            [52, 67, "s"],
          ],
          log: ex.log!.slice(0, 2),
        },
      ],
    }
  }
  if (name === "states") {
    const specs = AUDIT.map((s): Spec => {
      if (s.id === "demo-builder")
        return {
          ...s,
          state: "failed",
          end: 902,
          act: "Build fehlgeschlagen",
          hint: undefined,
          seg: [
            [176, 194, "d"],
            [194, 902, "b"],
          ],
        }
      if (s.id === "demo-analyst-a") return { ...s, state: "interrupted", end: 930, act: "abgebrochen", seg: s.seg.filter((x) => x[0] < 930).map((x): Seg => [x[0], Math.min(x[1], 930), x[2]]) }
      return s
    })
    return { now: AUDIT_NOW, specs }
  }
  return { now: SESSION_NOW, specs: SESSION }
}

export const DEMO_TITLES: Record<DemoScenario, { title: string; project: string }> = {
  session: { title: "Checkout performance issues", project: "shop-web" },
  audit: { title: "Checkout Performance Audit", project: "SHOP-1234" },
  start: { title: "Checkout Performance Audit", project: "SHOP-1234" },
  states: { title: "Checkout Performance Audit", project: "SHOP-1234" },
}

/** Sekunden seit Sessionstart, die das Szenario beim Laden zeigt */
export const scenarioNow = (name: DemoScenario) => scenario(name).now

function findingsOf(f: NonNullable<Spec["findings"]>): FindingsSummary {
  const [total, high, medium, low, items] = f
  return {
    total,
    bySeverity: { high, medium, low },
    confirmed: 0,
    partly: 0,
    rejected: 0,
    review: { critical: 0, important: 0, minor: 0 },
    recent: items.map(([severity, title]) => ({ severity, title })),
  }
}

function entryOf(s: Spec, t0: number): AgentEntry {
  const at = (sec: number) => t0 + sec * S
  const active = s.state === "running" || s.state === "waiting"
  // wie im echten Modus: überlappungsfrei (Tool vor Denken)
  const lane: LaneSegment[] = flatten(
    s.seg.map(([from, to, k], i) => ({
      start: at(from),
      // das letzte Segment eines aktiven Agents läuft mit der Uhr weiter
      end: active && i === s.seg.length - 1 ? undefined : at(to),
      kind: KIND[k]!,
    })),
  )
  const log: Log[] = s.log ?? (s.root ? [] : s.seg.map(([from, , k]): Log => [from, k, LABEL[KIND[k]!], ""]))
  const history: HistoryItem[] = log.map(([t, k, label, meta], i, all) => {
    const next = all[i + 1]
    const end = next ? at(next[0]) : active ? undefined : at(s.end ?? t)
    return { kind: KIND[k]!, activity: label, short: label.split(" ")[0]!, start: at(t), end, detail: meta || undefined }
  })
  const written = Math.round(s.cons * 0.03)
  return {
    id: s.id,
    parentID: s.root ? undefined : "demo-root",
    isRoot: !!s.root,
    agent: s.agent,
    label: s.agent,
    color: "",
    state: s.state,
    waitingFor: s.ask ? "permission" : undefined,
    waitingDetail: s.ask ? `Freigabe: ${s.ask[0]}` : undefined,
    waitingRequest: s.ask?.[1],
    task: s.task,
    prompt: s.prompt,
    activity: s.act,
    started: at(s.start),
    ended: s.end !== undefined ? at(s.end) : undefined,
    context: s.ctx,
    limit: DEMO_LIMIT,
    tokensRead: s.cons - written,
    tokensWritten: written,
    steps: s.steps[0],
    maxSteps: s.steps[1],
    model: s.model,
    variant: s.variant,
    history,
    lane,
    toolHint: s.hint,
    findings: s.findings ? findingsOf(s.findings) : undefined,
    resultFile: s.result,
  }
}

/** Einträge eines Szenarios; `stopped`: simulierte Abbrüche (id → Zeitpunkt). */
export function demoEntries(name: DemoScenario, t0: number, options: Options, stopped: ReadonlyMap<string, number> = new Map()): AgentEntry[] {
  const list = scenario(name)
    .specs.map((s) => entryOf(s, t0))
    .map((e): AgentEntry => {
      const stopAt = stopped.get(e.id)
      if (stopAt === undefined) return e
      return {
        ...e,
        state: "interrupted",
        activity: "abgebrochen",
        waitingFor: undefined,
        waitingDetail: undefined,
        waitingRequest: undefined,
        toolHint: undefined,
        ended: stopAt,
        lane: e.lane.map((x) => (x.end === undefined ? { ...x, end: stopAt } : x)),
        history: e.history.map((h) => (h.end === undefined ? { ...h, end: stopAt } : h)),
      }
    })
  const final = finalize(list, options)
  // Verlauf des Haupt-Agents: Starts der Subagents (wie im echten Modus)
  const children = final.filter((e) => !e.isRoot)
  return final.map((e) => (e.isRoot ? { ...e, history: rootHistory(e.history, children) } : e))
}

export function demoSnapshot(name: DemoScenario, t0: number, options: Options, stopped?: ReadonlyMap<string, number>): BoardSnapshot {
  const entries = demoEntries(name, t0, options, stopped)
  return {
    rootID: "demo-root",
    ...DEMO_TITLES[name],
    sessionStarted: t0,
    entries,
    // Gesamt = Summe der aktuellen Kontexte (wie im echten Modus)
    tokensTotal: contextTotal(entries),
    limit: DEMO_LIMIT,
  }
}
