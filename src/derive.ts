// Kleine, reine Ableitungen aus den Daten (ohne OpenCode/solid-js, getestet mit `bun test`).
import { flatten, type LaneSegment } from "./lane.ts"
import type { AgentEntry, AgentState, HistoryItem } from "./types.ts"

// ---------- Zeit ----------

/**
 * Start eines Agents für die Laufzeit-Anzeige.
 * Haupt-Agent: Start der Root-Session (seine Zeit ist „jetzt minus Sessionstart“).
 * Subagent: Anlage seiner Session (bzw. erste Nachricht).
 */
export function agentStart(input: { isRoot: boolean; sessionCreated?: number; firstTextAt?: number; fallback: number }): number {
  return input.sessionCreated ?? input.firstTextAt ?? input.fallback
}

/** Laufzeit in ms: Start bis Ende, bei laufenden bis jetzt. */
export function runtimeMs(started: number, ended: number | undefined, now: number): number {
  return Math.max(0, (ended ?? Math.max(now, started)) - started)
}

// ---------- Schrittlimit ----------

/**
 * OpenCode 2.4.1 (SessionRunner.runStep): Erreicht der Schrittzähler einer Ausführung `agent.steps`,
 * wird ein letzter Aufruf ohne Tools erzwungen („MAXIMUM STEPS REACHED“, nicht gespeichert), danach
 * endet die Ausführung normal. Erkennbar ist das nur an der Zahl der Schritte seit der letzten
 * Eingabe: sie erreicht das Maximum.
 */
export function stepLimitReached(input: { finishedNormally: boolean; maxSteps?: number; stepsInRun: number }): boolean {
  return input.finishedNormally && !!input.maxSteps && input.stepsInRun >= input.maxSteps
}

// ---------- Verlauf des Haupt-Agents: Starts der Subagents ----------

const START_WINDOW_MS = 10_000

/** „perf-analyst A“ … „perf-analyst D“ → „perf-analyst A–D“; gemischte Typen mit Komma. */
export function startLabel(labels: readonly string[]): string {
  if (labels.length === 1) return labels[0]!
  const parts = labels.map((l) => /^(.*) ([A-Z]+)$/.exec(l))
  const base = parts[0]?.[1]
  if (base && parts.every((p) => p && p[1] === base)) return `${base} ${parts[0]![2]}–${parts[parts.length - 1]![2]}`
  return labels.join(", ")
}

/**
 * Verlaufseinträge „startet …“ aus den Subagents (Label = Name, Detail = Aufgabe). Starts innerhalb
 * von 10 s werden zusammengefasst: „startet perf-analyst A–D“, Detail „4 Aufgaben“.
 */
export function startEvents(children: readonly { label: string; task: string; started: number }[], windowMs = START_WINDOW_MS): HistoryItem[] {
  const sorted = [...children].sort((a, b) => a.started - b.started)
  const groups: (typeof sorted)[] = []
  for (const c of sorted) {
    const g = groups[groups.length - 1]
    if (g && c.started - g[0]!.started <= windowMs) g.push(c)
    else groups.push([c])
  }
  return groups.map((g) => ({
    kind: "delegate",
    activity: `startet ${startLabel(g.map((c) => c.label))}`,
    short: "startet",
    start: g[0]!.started,
    detail: g.length === 1 ? g[0]!.task || undefined : `${g.length} Aufgaben`,
  }))
}

/** Verlauf des Haupt-Agents: eigene Tätigkeiten ohne „delegiert an …“, dafür die Starts. */
export function rootHistory(own: readonly HistoryItem[], children: readonly { label: string; task: string; started: number }[]): HistoryItem[] {
  const starts = startEvents(children)
  if (!starts.length) return [...own]
  return [...own.filter((h) => h.kind !== "delegate"), ...starts].sort((a, b) => a.start - b.start)
}

// ---------- Funde ----------

/** Agent-Typen, die Funde schreiben */
export const FINDINGS_AGENTS: ReadonlySet<string> = new Set(["perf-analyst", "reviewer"])

/** Funde-Block nur, wenn der Typ Funde liefern kann oder wirklich Funde da sind. */
export function showFindings(e: Pick<AgentEntry, "agent" | "isRoot" | "findings">): boolean {
  if (e.isRoot) return false
  const f = e.findings
  const n = f ? f.total + f.confirmed + f.partly + f.rejected + f.review.critical + f.review.important + f.review.minor : 0
  return n > 0 || FINDINGS_AGENTS.has(e.agent)
}

// ---------- Gruppen im Board ----------

export const GROUP_OF: Readonly<Record<string, string>> = {
  explorer: "Karte",
  explore: "Karte",
  "perf-analyst": "Analyse",
  reviewer: "Prüfung",
  builder: "Build",
  writer: "Bericht",
  "ui-checker": "UI-Check",
}
export const OTHER_GROUP = "Weitere"

export interface Group {
  readonly name: string
  readonly entries: readonly AgentEntry[]
}

/** Subagents nach Typ gruppiert; Gruppen nach erstem Start, Agents darin nach Start. */
export function groupEntries(entries: readonly AgentEntry[]): Group[] {
  const map = new Map<string, AgentEntry[]>()
  for (const e of [...entries].filter((x) => !x.isRoot).sort((a, b) => a.started - b.started)) {
    const name = GROUP_OF[e.agent] ?? OTHER_GROUP
    const list = map.get(name)
    if (list) list.push(e)
    else map.set(name, [e])
  }
  return [...map.entries()].map(([name, list]) => ({ name, entries: list })).sort((a, b) => a.entries[0]!.started - b.entries[0]!.started)
}

/** Zusammengeführte Spur einer zugeklappten Gruppe (Vereinigung der Segmente). */
export function mergedLane(entries: readonly AgentEntry[]): LaneSegment[] {
  return flatten(entries.flatMap((e) => e.lane))
}

/** Kopf einer Gruppe: „5 Agents · 1 läuft“ */
export function groupSummary(g: Group): string {
  const n = g.entries.length
  const run = g.entries.filter((e) => e.state === "running" || e.state === "waiting").length
  return `${n} ${n === 1 ? "Agent" : "Agents"}${run ? ` · ${run} ${run === 1 ? "läuft" : "laufen"}` : ""}`
}

/** Gruppe eines Agents */
export const groupNameOf = (e: Pick<AgentEntry, "agent">) => GROUP_OF[e.agent] ?? OTHER_GROUP

/**
 * Reihenfolge für ↑↓ im Board: Haupt-Agent, dann je Gruppe die Agents; eine zugeklappte Gruppe
 * zählt als ein Eintrag (ihr erster Agent). Gruppenköpfe werden übersprungen.
 */
export function visibleAgents(entries: readonly AgentEntry[], collapsed: ReadonlySet<string>): AgentEntry[] {
  const out: AgentEntry[] = entries.filter((e) => e.isRoot)
  for (const g of groupEntries(entries)) out.push(...(collapsed.has(g.name) ? g.entries.slice(0, 1) : g.entries))
  return out
}

// ---------- Einklappen fertiger Agents ----------

/** So lange bleibt ein fertiger Agent noch sichtbar (man soll das ✓ sehen), dann wird er eingeklappt. */
export const FOLD_AFTER_MS = 60_000

/**
 * Darf eingeklappt werden: fertig oder abgebrochen. Laufende, wartende, Fehler und Schrittlimit
 * bleiben sichtbar – bei ihnen ist noch etwas zu tun.
 */
export const foldable = (s: AgentState) => s === "done" || s === "interrupted"

/** fertig, einklappbar und seit mindestens FOLD_AFTER_MS beendet (ohne Ende: gleich) */
const settled = (e: Pick<AgentEntry, "state" | "ended">, now: number) => foldable(e.state) && (e.ended === undefined || now - e.ended >= FOLD_AFTER_MS)

export interface SidebarFold {
  /** angezeigte Subagents */
  readonly visible: AgentEntry[]
  /** Agents, die der Kompakt-Modus einklappt (bzw. einklappen würde, wenn er aus ist) */
  readonly foldable: number
  /** von Hand (h) ausgeblendete */
  readonly hidden: number
}

/**
 * Sidebar/Agent-Spalte: von Hand ausgeblendete fallen immer weg; im Kompakt-Modus zusätzlich alle,
 * die seit einer Minute fertig/abgebrochen sind – außer denen in `keep` (ausgewählt, aufgeklappt,
 * Stopp-Rückfrage offen), damit keine Zeile verschwindet, während man sie liest.
 */
export function foldSidebar(children: readonly AgentEntry[], opts: { now: number; compact: boolean; keep: ReadonlySet<string>; hidden: ReadonlySet<string> }): SidebarFold {
  const visible: AgentEntry[] = []
  let folded = 0
  let hidden = 0
  for (const e of children) {
    if (opts.hidden.has(e.id)) hidden++
    else if (!opts.keep.has(e.id) && settled(e, opts.now)) {
      folded++
      if (!opts.compact) visible.push(e)
    } else visible.push(e)
  }
  return { visible, foldable: folded, hidden }
}

/**
 * Board: Gruppen, deren Agents alle seit einer Minute fertig/abgebrochen sind, klappen von selbst zu.
 * Die Auswahl hält eine Gruppe bewusst nicht offen: ↑↓ landen auf zugeklappten Gruppen, die Liste
 * würde sonst beim Durchblättern auf- und zuspringen (die Details zeigt das Board trotzdem).
 */
export function autoCollapsedGroups(entries: readonly AgentEntry[], now: number): Set<string> {
  const out = new Set<string>()
  for (const g of groupEntries(entries)) if (g.entries.every((e) => settled(e, now))) out.add(g.name)
  return out
}

/** Zugeklappt: von Hand zugeklappt, oder automatisch und nicht von Hand aufgeklappt. */
export function effectiveCollapsed(manual: { collapsed: readonly string[]; expanded: readonly string[] }, auto: ReadonlySet<string>): Set<string> {
  const out = new Set(manual.collapsed)
  for (const name of auto) if (!manual.expanded.includes(name)) out.add(name)
  return out
}

/** Nächster Zeitpunkt, zu dem ein fertiger Agent die Minute hinter sich hat (für einen Weck-Timer). */
export function nextFoldAt(entries: readonly AgentEntry[], now: number): number | undefined {
  let at: number | undefined
  for (const e of entries) {
    if (e.isRoot || !foldable(e.state) || e.ended === undefined) continue
    const t = e.ended + FOLD_AFTER_MS
    if (t > now && (at === undefined || t < at)) at = t
  }
  return at
}
