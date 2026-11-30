// Spur: eine Zeile pro Agent auf einer gemeinsamen Zeitachse (Sessionstart bis jetzt).
// Rein, ohne OpenCode- oder UI-Abhängigkeit, damit sich die Zuordnung testen lässt.
import type { ActivityKind } from "./activity.ts"

/** Die sechs Arten der Spur. */
export type LaneKind = "think" | "search" | "write" | "build" | "delegate" | "wait"

export interface LaneSegment {
  readonly start: number
  /** fehlt, solange das Segment läuft (zählt dann bis „jetzt“) */
  readonly end?: number
  readonly kind: LaneKind
  /**
   * Vorrang bei Überlappung (höher gewinnt). Standard aus der Art; „delegiert“ als Lückenfüller
   * beim Haupt-Agent bekommt 0, damit eigenes Denken davor steht.
   */
  readonly prio?: number
}

export const LANE_GLYPH: Readonly<Record<LaneKind, string>> = {
  think: "▁",
  search: "▂",
  write: "▄",
  build: "▆",
  delegate: "┄",
  wait: "▂",
}

/** Farbstärke der Agentfarbe je Art (wait ist immer gelb). */
export const LANE_STRENGTH: Readonly<Record<LaneKind, number>> = {
  think: 0.6,
  search: 1,
  write: 1,
  build: 1,
  delegate: 0.7,
  wait: 1,
}

/** Legende: Kurzwort je Art */
export const LANE_LABEL: Readonly<Record<LaneKind, string>> = {
  think: "denkt",
  search: "sucht",
  write: "schreibt",
  build: "baut",
  delegate: "delegiert",
  wait: "wartet auf dich",
}

const PRIO: Readonly<Record<LaneKind, number>> = { wait: 6, build: 5, write: 4, search: 3, delegate: 2.5, think: 2 }

/** Tätigkeit (aus der vorhandenen Tool-Zuordnung) → Art der Spur. */
export function laneKindOf(kind: ActivityKind): LaneKind {
  switch (kind) {
    case "read":
    case "search":
    case "git":
    case "shell":
      return "search"
    case "write-report":
    case "write-code":
    case "report":
      return "write"
    case "build":
    case "test":
    case "lint":
      return "build"
    case "delegate":
      return "delegate"
    case "think":
      return "think"
  }
}

/**
 * Überlappende Segmente zu einer lückenhaften, überlappungsfreien Folge machen: in jedem
 * Zeitabschnitt gewinnt das Segment mit dem höchsten Vorrang. Offene Enden bleiben offen.
 */
export function flatten(segments: readonly LaneSegment[]): LaneSegment[] {
  type Ev = { t: number; d: 1 | -1; key: string }
  const evs: Ev[] = []
  const prioOf = new Map<string, number>()
  for (const s of segments) {
    const end = s.end ?? Infinity
    if (!(end > s.start)) continue
    const prio = s.prio ?? PRIO[s.kind]
    const key = `${prio}|${s.kind}`
    prioOf.set(key, prio)
    evs.push({ t: s.start, d: 1, key }, { t: end, d: -1, key })
  }
  evs.sort((a, b) => a.t - b.t || a.d - b.d)
  const active = new Map<string, number>()
  const out: { start: number; end?: number; kind: LaneKind }[] = []
  const top = (): string | undefined => {
    let best: string | undefined
    let bp = -Infinity
    for (const [k, n] of active) {
      if (n <= 0) continue
      const p = prioOf.get(k)!
      if (p > bp) {
        bp = p
        best = k
      }
    }
    return best
  }
  let i = 0
  while (i < evs.length) {
    const t = evs[i]!.t
    while (i < evs.length && evs[i]!.t === t) {
      const e = evs[i]!
      active.set(e.key, (active.get(e.key) ?? 0) + e.d)
      i++
    }
    const k = top()
    const kind = k ? (k.split("|")[1] as LaneKind) : undefined
    const last = out[out.length - 1]
    if (last && last.end === undefined) {
      if (last.kind === kind) continue
      last.end = t
    }
    if (kind && t !== Infinity) out.push({ start: t, kind })
  }
  // offenes Ende nur, wenn ein Segment wirklich offen ist
  const last = out[out.length - 1]
  if (last && last.end === Infinity) last.end = undefined
  return out.filter((s) => s.end === undefined || s.end > s.start)
}

/** Eine Zelle der Spur. */
export type LaneCell = { type: "track" } | { type: "kind"; kind: LaneKind } | { type: "end" }

/**
 * Segmente → Zellen. Jede Zelle ist eine gleich lange Zeitscheibe von t0 bis t1; ihr Zeichen ist
 * die Art, die in der Scheibe am längsten lief. Leere Scheiben sind Gleis (·).
 * Fertige/abgebrochene/fehlgeschlagene Agents bekommen direkt nach dem letzten Segment eine
 * Endmarke; bei laufenden zeigt die letzte Zelle die aktuelle Tätigkeit (`current`).
 */
export function laneCells(segments: readonly LaneSegment[], t0: number, t1: number, cells: number, opts: { ended?: number; finished: boolean; current?: LaneKind }): LaneCell[] {
  const n = Math.max(0, Math.floor(cells))
  const out: LaneCell[] = Array.from({ length: n }, () => ({ type: "track" }) as LaneCell)
  if (n === 0) return out
  const span = Math.max(1, t1 - t0)
  const slice = span / n
  const best: { kind?: LaneKind; ov: number }[] = Array.from({ length: n }, () => ({ ov: 0 }))
  const sums: Map<LaneKind, number>[] = Array.from({ length: n }, () => new Map())
  for (const s of segments) {
    const a = Math.max(t0, s.start)
    const b = Math.min(t1, s.end ?? t1)
    if (!(b > a)) continue
    const first = Math.min(n - 1, Math.floor((a - t0) / slice))
    const last = Math.min(n - 1, Math.floor((b - t0 - 1e-9) / slice))
    for (let i = first; i <= last; i++) {
      const c0 = t0 + i * slice
      const ov = Math.min(b, c0 + slice) - Math.max(a, c0)
      if (ov <= 0) continue
      const m = sums[i]!
      const v = (m.get(s.kind) ?? 0) + ov
      m.set(s.kind, v)
      if (v > best[i]!.ov) best[i] = { kind: s.kind, ov: v }
    }
  }
  for (let i = 0; i < n; i++) {
    const k = best[i]!.kind
    if (k) out[i] = { type: "kind", kind: k }
  }
  if (opts.finished && opts.ended !== undefined) {
    // Zelle, in der der letzte Moment liegt (ein Ende genau auf einer Grenze gehört zur Zelle davor)
    const endCell = Math.max(0, Math.min(n - 1, Math.ceil(((opts.ended - t0) * n) / span) - 1))
    const mark = endCell < n - 1 ? endCell + 1 : endCell
    out[mark] = { type: "end" }
  } else if (!opts.finished && opts.current) {
    out[n - 1] = { type: "kind", kind: opts.current }
  }
  return out
}

/** Zeitachse über der Spur: Schrittweite so, dass Marken mindestens `minGap` Zellen auseinander liegen. */
export function axisStep(spanMs: number, cells: number, minGap = 9): number {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200].map((m) => m * 60_000)
  for (const s of steps) if ((s * cells) / Math.max(1, spanMs) >= minGap) return s
  return steps[steps.length - 1]!
}
