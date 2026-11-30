// Verlauf aus Tool-Aufrufen und Aufbereitung des Auftrags-Prompts (rein, ohne OpenCode-Abhängigkeit).
import { describeTool } from "./activity.ts"
import { laneKindOf, type LaneKind } from "./lane.ts"
import { basename } from "./format.ts"
import type { HistoryItem } from "./types.ts"

export interface ToolCall {
  id: string
  name: string
  input: Record<string, unknown> | undefined
  started: number
  ended?: number
  status: "streaming" | "running" | "completed" | "error"
}

/** Kürzer als das wird im Verlauf weggelassen (außer die laufende Tätigkeit). */
export const MIN_ENTRY_MS = 2000

interface Raw {
  kind: LaneKind
  activity: string
  short: string
  start: number
  end?: number
  reads: Set<string>
  searches: number
  targets: Set<string>
}

/**
 * Tool-Aufrufe → Verlauf:
 * 1. jede Tätigkeit einzeln, abgeschlossene unter 2 s fallen weg,
 * 2. aufeinanderfolgende gleiche Tätigkeiten werden zu einem Eintrag (mit Zählung),
 * 3. die Lücke bis zur nächsten Tätigkeit zählt zur vorigen.
 */
export function buildHistory(tools: readonly ToolCall[], running: boolean): HistoryItem[] {
  const sorted = [...tools].sort((a, b) => a.started - b.started)
  const last = sorted[sorted.length - 1]
  const kept = sorted.filter((t) => {
    if (t.ended === undefined) return t === last && running
    return t.ended - t.started >= MIN_ENTRY_MS
  })
  const merged: Raw[] = []
  for (const t of kept) {
    const d = describeTool(t.name, t.input)
    const prev = merged[merged.length - 1]
    const target = d.target && d.kind !== "read" ? d.target : undefined
    if (prev && prev.activity === d.activity) {
      prev.end = t.ended
      if (d.kind === "read" && d.target) prev.reads.add(d.target)
      if (d.kind === "search") prev.searches++
      if (target) prev.targets.add(target)
      continue
    }
    merged.push({
      kind: laneKindOf(d.kind),
      activity: d.activity,
      short: d.short,
      start: t.started,
      end: t.ended,
      reads: new Set(d.kind === "read" && d.target ? [d.target] : []),
      searches: d.kind === "search" ? 1 : 0,
      targets: new Set(target ? [target] : []),
    })
  }
  return merged.map((h, i) => {
    const counts: string[] = []
    if (h.reads.size) counts.push(`${h.reads.size} ${h.reads.size === 1 ? "Datei" : "Dateien"} gelesen`)
    if (h.searches) counts.push(`${h.searches} ${h.searches === 1 ? "Suche" : "Suchen"}`)
    if (h.targets.size) counts.push([...h.targets].slice(-3).join(", "))
    const next = merged[i + 1]
    const end = next ? next.start : h.end
    return { kind: h.kind, activity: h.activity, short: h.short, start: h.start, end, detail: counts.join(" · ") || undefined }
  })
}

/** Fester Vorspann von OpenCode 2.4.1 vor jedem Subagent-Prompt (subagent-Tool). */
export const SUBAGENT_PREAMBLE = "You are a subagent spawned by another session."

const ABS_PATH = /(?<![\w.~/])(?:~|\/(?:Users|home|private|tmp|var|opt|Volumes|Library|System|usr|etc|mnt|srv|root))(?:\/[^\s"'`()<>,;]+)+/g

/** Auftrag ohne OpenCode-Vorspann und ohne absolute Pfade (→ letzter Pfadteil), Leerraum zusammengezogen. */
export function cleanPrompt(text: string | undefined): string {
  if (!text) return ""
  let t = text.trim()
  if (t.startsWith(SUBAGENT_PREAMBLE)) t = t.slice(SUBAGENT_PREAMBLE.length)
  t = t.replace(ABS_PATH, (m) => {
    const trail = /[.:]+$/.exec(m)?.[0] ?? ""
    const core = trail ? m.slice(0, -trail.length) : m
    return basename(core.replace(/\/+$/, "")) + trail
  })
  return t.replace(/\s+/g, " ").trim()
}
