// Farben und Optionen. Alles per Plugin-`options` überschreibbar.

export const DEFAULT_COLORS: Record<string, string> = {
  dev: "#5B9DFF",
  explorer: "#3FC5D0",
  explore: "#3FC5D0",
  "perf-analyst": "#FF7A90",
  reviewer: "#B48CFF",
  builder: "#FFA94D",
  writer: "#A8B5C9",
  "ui-checker": "#63D08A",
}
export const UNKNOWN_COLOR = "#8A93A6"

/**
 * Standardfarben. Die Flächen (Chat/Board, Sidebar/Detailspalte,
 * Auswahl/Keycaps) kommen aus OpenCodes Theme, falls vorhanden; das hier sind die Rückfallwerte.
 */
export const PALETTE = {
  surface: "#0a0a0b",
  /** Karten der gruppierten Liste im Board */
  card: "#131315",
  panel: "#111113",
  raised: "#1b1b1e",
  hair: "#26262a",
  t1: "#ededed",
  t2: "#a1a1a6",
  t3: "#7c7c82",
  track: "#303035",
  /** wartet auf dich, Kontext ab 70 % */
  amber: "#f2cc60",
  /** Fehler, Kontext ab 85 %, x in der Stopp-Rückfrage */
  red: "#e5484d",
  /** fertig */
  green: "#4cc38a",
}

export type DemoScenario = "session" | "audit" | "start" | "states"
const SCENARIOS: readonly DemoScenario[] = ["session", "audit", "start", "states"]

export interface Options {
  readonly demo: boolean
  /**
   * Demo-Szenario: "session" (11 Agents, Schrittlimit), "audit" (6 Agents, Freigabe offen),
   * "start" (Sessionstart, Kontext unbekannt), "states" (abgebrochen/Fehler)
   */
  readonly demoScenario: DemoScenario
  readonly colors: Record<string, string>
  /** Taste fürs Board, Syntax wie in OpenCode (`<leader>` = ctrl+x) */
  readonly key: string
  readonly sidebar: boolean
  /** Statuszeile über dem Eingabefeld: „⠋ 3 Subagents laufen · 1 wartet auf dich“ */
  readonly composer: boolean
  /** Funde-Dateien lesen */
  readonly findings: boolean
  /** Diagnose: jeder Klick, der das Plugin erreicht, zeigt einen Toast */
  readonly debug: boolean
  /**
   * Agent-Spalte: "panel" öffnet sie beim ersten Betreten einer Session automatisch (ab 108 Spalten,
   * nur ohne offenes Terminal-Pane), "sidebar" nur per Taste.
   */
  readonly column: "sidebar" | "panel"
  /** Taste für die Agent-Spalte */
  readonly columnKey: string
  /**
   * Fertige Agents automatisch einklappen: in Sidebar/Agent-Spalte nach einer Minute in die
   * Sammelzeile „N fertig“, im Board ganz fertige Gruppen zuklappen.
   */
  readonly autoHide: boolean
}

export function readOptions(raw: Readonly<Record<string, unknown>> | undefined): Options {
  const o = raw ?? {}
  const env = typeof process !== "undefined" ? process.env : {}
  const colors = { ...DEFAULT_COLORS }
  if (o.colors && typeof o.colors === "object") {
    for (const [k, v] of Object.entries(o.colors)) if (typeof v === "string") colors[k] = v
  }
  return {
    demo: o.demo === true || env.AGENT_BOARD_DEMO === "1" || SCENARIOS.includes(env.AGENT_BOARD_DEMO as DemoScenario),
    demoScenario: SCENARIOS.includes(env.AGENT_BOARD_DEMO as DemoScenario) ? (env.AGENT_BOARD_DEMO as DemoScenario) : "session",
    colors,
    key: typeof o.key === "string" && o.key ? o.key : env.AGENT_BOARD_KEY || "<leader>o",
    sidebar: o.sidebar !== false && env.AGENT_BOARD_SIDEBAR !== "0",
    composer: o.composer !== false && env.AGENT_BOARD_COMPOSER !== "0",
    findings: o.findings !== false,
    debug: o.debug === true || env.AGENT_BOARD_DEBUG === "1",
    column: o.column === "sidebar" || o.column === "panel" ? o.column : env.AGENT_BOARD_COLUMN === "sidebar" ? "sidebar" : "panel",
    columnKey: typeof o.columnKey === "string" && o.columnKey ? o.columnKey : env.AGENT_BOARD_COLUMN_KEY || "<leader>k",
    autoHide: typeof o.autoHide === "boolean" ? o.autoHide : env.AGENT_BOARD_AUTOHIDE !== "0",
  }
}

export function colorFor(options: Options, agent: string): string {
  return options.colors[agent] ?? UNKNOWN_COLOR
}
