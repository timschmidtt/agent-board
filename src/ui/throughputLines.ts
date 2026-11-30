// Durchsatz-Zeilen, rein (ohne JSX/solid-js): Fuß der Sidebar, „~24 tok/s“ hinter laufenden Agents,
// Werte in den Board-Details. Rechnung: src/throughput.ts.
//
//   Durchsatz   ▁▂▄▆▆▅▃▂▄▆▅▃    ~48 tok/s      Verlauf ab Spalte 12 (T3), Zahl rechtsbündig (T1)
//   dev 31 · explorer ×2 17 · ⏱ 1,8 s          höchstens 3 Agent-Typen, ⏱ bleibt immer stehen
//
// Leerlauf: „—“ statt Zahl, Verlauf eingefroren (Stand beim letzten Delta) und gedimmt.
import { PALETTE } from "../config.ts"
import { width } from "../format.ts"
import { type AgentStats, fmtRate, fmtSeconds, liveRateText, SPARK, sparkLevels, type ThroughputView, ttftLevel } from "../throughput.ts"
import { clipSegs, type Color, seg, type Seg, segWidth, spread, type Theme } from "./segs.ts"

export const THROUGHPUT_LABEL = "Durchsatz"
/** Spalte, ab der der Verlauf steht */
export const SPARK_X = 12
/** höchstens so viele Agent-Typen in Zeile 2 */
export const TOP_AGENTS = 3

/** Verlauf als Segmente: Stufe 0 im Gleis-Ton, sonst T3; im Leerlauf gedimmt. */
export function sparkSegs(history: readonly number[], th: Theme, dim: boolean): Seg[] {
  const out: Seg[] = []
  for (const l of sparkLevels(history)) {
    const s = seg(SPARK[Math.max(0, l - 1)]!, l === 0 ? th.track : th.t3, dim ? { dim: true } : undefined)
    const prev = out[out.length - 1]
    if (prev && prev.fg === s.fg) prev.t += s.t
    else out.push(s)
  }
  return out
}

function ttftColor(view: ThroughputView, th: Theme): Color {
  const level = ttftLevel(view.ttft?.ms, view.running)
  if (level === "critical") return PALETTE.red
  if (level === "warn") return PALETTE.amber
  return view.running ? th.t2 : th.t3
}

/** Zwei Zeilen (im Leerlauf ohne Zeit bis zum ersten Token nur eine) für den Fuß. */
export function throughputLines(view: ThroughputView | undefined, w: number, th: Theme): Seg[][] {
  const live = !!view?.live && view.total !== undefined
  const history = view?.history ?? []
  const left: Seg[] = [seg(THROUGHPUT_LABEL, th.t3), seg(" ".repeat(Math.max(1, SPARK_X - width(THROUGHPUT_LABEL)))), ...sparkSegs(history.length ? history : new Array(12).fill(0), th, !live)]
  const right = live ? seg(liveRateText(view!.total!), th.t1) : seg("—", th.t3)
  const lines: Seg[][] = [spread(left, [right], w)]
  if (!view) return lines

  const tail: Seg[] = []
  if (view.ttft) tail.push(seg("⏱ ", th.t3), seg(fmtSeconds(view.ttft.ms), ttftColor(view, th)))
  const agents: Seg[] = []
  if (live)
    view.agents.slice(0, TOP_AGENTS).forEach((a, i) => {
      if (i) agents.push(seg(" · ", th.t3))
      agents.push(seg(a.count > 1 ? `${a.agent} ×${a.count} ` : `${a.agent} `, th.t3), seg(fmtRate(a.rate), th.t2))
    })
  if (!agents.length && !tail.length) return lines
  if (!agents.length) {
    lines.push(clipSegs(tail, w))
    return lines
  }
  const sep = tail.length ? [seg(" · ", th.t3)] : []
  const room = w - segWidth(sep) - segWidth(tail)
  // passt nicht alles: die Agents kürzen („…“), ⏱ bleibt
  lines.push(room > 1 ? [...clipSegs(agents, room), ...sep, ...tail] : clipSegs(tail, w))
  return lines
}

/** „~24 tok/s“ hinter einem laufenden Agent (T3), sonst nichts */
export function rateSeg(rate: number | undefined, th: Theme): Seg | undefined {
  return rate === undefined ? undefined : seg(liveRateText(rate), th.t3)
}

/** Board-Details: „Ø 41 tok/s (exakt) · 12 Steps“ */
export function statsRateText(s: AgentStats | undefined): string | undefined {
  if (!s || s.avgRate === undefined || !s.steps) return undefined
  return `Ø ${fmtRate(s.avgRate)} tok/s (exakt) · ${s.steps} ${s.steps === 1 ? "Step" : "Steps"}`
}

/** Board-Details: „Ø 1,8 s / max 6,2 s“ */
export function statsTtftText(s: AgentStats | undefined): string | undefined {
  if (!s || s.ttftAvg === undefined || s.ttftMax === undefined) return undefined
  return `Ø ${fmtSeconds(s.ttftAvg)} / max ${fmtSeconds(s.ttftMax)}`
}

/** Zeilen als reiner Text (Debug-Report, Golden-Test) */
export const linesText = (lines: readonly (readonly Seg[])[]): string[] => lines.map((l) => l.map((s) => s.t).join(""))
