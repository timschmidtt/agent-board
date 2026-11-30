// Einträge: Labels, Farben, Reihenfolge, Zähler. Rein (ohne solid-js), damit `bun test` es lädt.
import { colorFor, type Options } from "./config.ts"
import type { AgentEntry, AgentState, BoardSnapshot } from "./types.ts"

export const isActive = (s: AgentState) => s === "running" || s === "waiting"

/** beendet: fertig, Schrittlimit, Fehler, abgebrochen */
export const isFinished = (s: AgentState) => !isActive(s)

/**
 * Labels nach Startreihenfolge (A/B …), Farben aus der Konfig. Der Haupt-Agent (dev, build, plan …)
 * steht oben und bekommt immer die dev-Farbe; die Subagents folgen nach Startzeit, damit die Spuren
 * eine Treppe bilden. Fertige bleiben an ihrem Platz.
 */
export function finalize(entries: AgentEntry[], options: Options): AgentEntry[] {
  const byStart = [...entries].sort((a, b) => a.started - b.started || a.id.localeCompare(b.id))
  const total = new Map<string, number>()
  for (const e of byStart) if (!e.isRoot) total.set(e.agent, (total.get(e.agent) ?? 0) + 1)
  const seen = new Map<string, number>()
  const labeled = byStart.map((e) => {
    let label = e.agent
    if (!e.isRoot && (total.get(e.agent) ?? 0) > 1) {
      const i = seen.get(e.agent) ?? 0
      seen.set(e.agent, i + 1)
      label = `${e.agent} ${letter(i)}`
    }
    return { ...e, label, color: colorFor(options, e.isRoot ? "dev" : e.agent) }
  })
  return [...labeled.filter((e) => e.isRoot), ...labeled.filter((e) => !e.isRoot)]
}

function letter(i: number): string {
  let s = ""
  let n = i
  do {
    s = String.fromCharCode(65 + (n % 26)) + s
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return s
}

export interface Counts {
  running: number
  waiting: number
  done: number
  limit: number
  failed: number
  interrupted: number
}

/** Zähler über alle Agents inkl. Haupt-Agent, wie in der Vorlage „4 laufen · 1 wartet · 1 fertig“. */
export function counts(snapshot: BoardSnapshot | undefined): Counts {
  const c: Counts = { running: 0, waiting: 0, done: 0, limit: 0, failed: 0, interrupted: 0 }
  for (const e of snapshot?.entries ?? []) c[e.state]++
  return c
}

/** Zählerteile mit Zustand (für farbige Darstellung: „wartet“ gelb). */
export function countParts(c: Counts, opts?: { only?: readonly (keyof Counts)[] }): { text: string; state: keyof Counts }[] {
  const parts: { text: string; state: keyof Counts }[] = []
  const want = (k: keyof Counts) => !opts?.only || opts.only.includes(k)
  if (c.running && want("running")) parts.push({ text: `${c.running} ${c.running === 1 ? "läuft" : "laufen"}`, state: "running" })
  if (c.waiting && want("waiting")) parts.push({ text: `${c.waiting} ${c.waiting === 1 ? "wartet" : "warten"}`, state: "waiting" })
  if (c.done && want("done")) parts.push({ text: `${c.done} fertig`, state: "done" })
  if (c.limit && want("limit")) parts.push({ text: `${c.limit} Schrittlimit`, state: "limit" })
  if (c.failed && want("failed")) parts.push({ text: `${c.failed} Fehler`, state: "failed" })
  if (c.interrupted && want("interrupted")) parts.push({ text: `${c.interrupted} abgebrochen`, state: "interrupted" })
  return parts
}
