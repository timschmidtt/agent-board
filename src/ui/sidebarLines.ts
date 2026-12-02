// Zeilen der Sidebar, rein (ohne JSX/solid-js), damit `bun test` die Breite prüfen kann.
// OpenCode 2.4.1 (routes/session/sidebar.tsx): Breite 42, Rand 2 + 2, eine Spalte Scrollbar-
// Reserve → 37 nutzbare Spalten. Vorlage: docs/images/sidebar.png.
import { PALETTE } from "../config.ts"
import { countParts, counts, isActive } from "../entries.ts"
import { tokens, width } from "../format.ts"
import { countedContext, fmt, splitLabel, summaryLabel } from "../tokens.ts"
import type { ThroughputView } from "../throughput.ts"
import type { AgentEntry, BoardSnapshot } from "../types.ts"
import { rateSeg, throughputLines } from "./throughputLines.ts"
import { actColor, clipSegs, ctxBar, ctxPercent, elapsed, findingsCount, fit, fitRight, hline, laneSegs, pctColor, pctText, restTokens, seg, sessionTime, spread, statusSeg, stepsText, summaryOf, type KeyItem, type Seg, type Theme } from "./segs.ts"

export const SIDEBAR_WIDTH = 37
/** Ab dieser Breite (Agent-Spalte) zeigt Zeile 2 die Aufgabe und den Kontext, aufgeklappt gibt es „c ID“. */
export const WIDE_WIDTH = 52
export const isWide = (w: number) => w >= WIDE_WIDTH

/**
 * Spalten: Name ab 4, Spur ab 19, Zeit rechtsbündig. Bei 37 Spalten und Zeiten wie „14:40“ hat die
 * Spur 12 Zellen; bei Stunden-Zeiten („1:02:05“) wird sie für alle Zeilen gleich schmaler.
 */
export interface SidebarGeo {
  readonly w: number
  readonly laneX: number
  readonly laneW: number
}

export function sidebarGeometry(w: number, entries: readonly AgentEntry[] = [], now = 0): SidebarGeo {
  const laneX = 19
  const timeW = Math.max(5, ...entries.map((e) => width(elapsed(e, now))))
  return { w, laneX, laneW: Math.max(4, w - laneX - 1 - timeW) }
}

/** „Chat | Board ……… ctrl+x o“ (Segmente, die Klickbereiche teilt Sidebar.tsx auf) */
export function toggleSegs(keyLabel: string, w: number, th: Theme): { chat: Seg[]; board: Seg[]; rest: Seg[] } {
  const hint = ` ${keyLabel} `
  const gap = Math.max(1, w - 6 - 7 - width(hint))
  return {
    chat: [seg(" Chat ", th.t1, { bg: th.raised, bold: true })],
    board: [seg(" Board ", th.t3)],
    rest: clipSegs([seg(" ".repeat(gap)), seg(hint, th.t3)], Math.max(0, w - 13)),
  }
}

/** „Agents      4 laufen · 1 wartet“ */
export function headerSegs(snap: BoardSnapshot | undefined, w: number, th: Theme): Seg[] {
  const c = counts(snap)
  const right: Seg[] = []
  countParts(c, { only: ["running", "waiting"] }).forEach((p, i) => {
    if (i) right.push(seg(" · ", th.t3))
    right.push(seg(p.text, p.state === "waiting" ? PALETTE.amber : th.t2))
  })
  if (!right.length && c.done + c.limit + c.failed + c.interrupted > 0) right.push(seg("fertig", th.t3))
  return spread([seg("Agents", th.t1, { bold: true })], right, w)
}

/** Zeile 1; `offset` = Spalten links davon, die nicht zu dieser Zeile gehören (Pfeil). */
function line1(e: AgentEntry, snap: BoardSnapshot, g: SidebarGeo, now: number, frame: number, th: Theme, base: unknown, lead: Seg[], offset = 0): Seg[] {
  const time = elapsed(e, now)
  const out: Seg[] = [...lead, statusSeg(e, frame, th), seg(" "), ...fit([seg(e.label, e.color, { bold: e.isRoot })], g.laneX - 4), ...laneSegs(e, snap, now, g.laneW, base as string, th)]
  const used = 4 + (g.laneX - 4) + g.laneW
  return clipSegs([...out, ...fit([], Math.max(1, g.w - used - width(time))), seg(time, th.t2)], g.w - offset)
}

/** Haupt-Agent: Zustand · Name (fett) · Spur · Zeit / Tätigkeit (· „~24 tok/s“) / Kontextbalken mit „57 %  75k“. */
export function devLines(e: AgentEntry, snap: BoardSnapshot, g: SidebarGeo, now: number, frame: number, th: Theme, bg?: string, rate?: number): Seg[][] {
  const pct = ctxPercent(e)
  const live = isActive(e.state)
  const right: Seg[] = pct === undefined ? [seg("Kontext –", th.t3)] : [seg(`${pct} %  ${tokens(e.context)}`, th.t2)]
  const rw = right.reduce((n, s) => n + width(s.t), 0)
  const r = live ? rateSeg(rate, th) : undefined
  const activity: Seg[] = [seg("    "), seg(e.activity, th.t1)]
  return [line1(e, snap, g, now, frame, th, bg ?? th.panel, [seg("  ")]), r ? spread(activity, [r], g.w) : fit(activity, g.w), [seg("    "), ...ctxBar(pct, Math.max(4, g.w - 4 - rw - 2), th, live), seg("  "), ...right], [hline(g.w, th)]]
}

export interface SubState {
  readonly open: boolean
  readonly confirming: boolean
  readonly bg?: string
  /** Live-Rate (tok/s), solange der Agent streamt */
  readonly rate?: number
}

/**
 * Subagent: [▸, Zeile 1 ohne Pfeil], Tätigkeit · Kontext-%, aufgeklappt: Aufgabe und
 * „7 Funde · 23/50 Schritte · Rest 73k“. Die Keycap-Zeile liefert subKeys().
 */
export function subLines(e: AgentEntry, snap: BoardSnapshot, g: SidebarGeo, now: number, frame: number, th: Theme, st: SubState): { arrow: Seg; first: Seg[]; rest: Seg[][] } {
  const live = isActive(e.state)
  const pct = ctxPercent(e)
  const hl = st.open || st.confirming
  const arrow = seg(hl ? "▾" : "▸", hl ? th.t1 : th.t3)
  // Spalte 0 belegt der Pfeil (eigener Klickbereich), Zeile 1 beginnt mit Spalte 1
  const first = line1(e, snap, g, now, frame, th, st.bg ?? th.panel, [seg(" ")], 1)
  const pctSeg = seg(pctText(pct), live ? pctColor(pct, th, true) : th.t3)
  // „~24 tok/s“ hinter laufenden Agents (T3)
  const r = live ? rateSeg(st.rate, th) : undefined
  const taskW = Math.max(0, g.w - g.laneX - 14)
  // breit (Agent-Spalte): Tätigkeit · Aufgabe · Kontext-% · Kontext (so geht der Agent in „Kontext gesamt“ ein)
  const counted = countedContext(e.context, e.limit)
  const second = isWide(g.w)
    ? [...fit([seg("    "), seg(e.activity, actColor(e, th))], g.laneX), ...(r ? spread([seg(e.task || "", th.t3)], [r], taskW) : fit([seg(e.task || "", th.t3)], taskW)), ...fitRight([pctSeg], 7), ...fitRight([seg(counted > 0 ? tokens(counted) : "–", th.t2)], 7)]
    : spread([seg("    "), seg(e.activity, actColor(e, th))], r ? [r, seg("  "), pctSeg] : [pctSeg], g.w)
  const rest: Seg[][] = [second]
  if (hl) {
    const meta: string[] = []
    const n = findingsCount(e.findings)
    if (n) meta.push(`${n} ${n === 1 ? "Fund" : "Funde"}`)
    meta.push(`${stepsText(e, "/")} Schritte`)
    const free = restTokens(e)
    if (free !== undefined) meta.push(`Rest ${tokens(free)}`)
    rest.push(fit([seg("    "), seg(e.task || "–", th.t2)], g.w))
    rest.push(fit([seg("    "), seg(meta.join(" · "), e.state === "limit" ? PALETTE.amber : th.t3)], g.w))
  }
  return { arrow, first, rest }
}

/**
 * Keycaps im aufgeklappten Eintrag: o Session, x stoppen bzw. h ausblenden; „c ID“ nur ab 52 Spalten
 * (Agent-Spalte), in der schmalen Sidebar bleibt c nur als Taste.
 */
export function subKeys(e: AgentEntry, actions: { open: () => void; stop: () => void; hide: () => void; copy?: () => void }, w = SIDEBAR_WIDTH): KeyItem[] {
  return [{ key: "o", label: "Session", action: actions.open }, isActive(e.state) ? { key: "x", label: "stoppen", action: actions.stop } : { key: "h", label: "ausblenden", action: actions.hide }, ...(isWide(w) ? [{ key: "c", label: "ID", action: actions.copy }] : [])]
}

/** Einzug vor Keycap-Zeilen */
export const KEY_INDENT = 4

/** Sammelzeile (Taste f): „12 fertig eingeklappt · zeigen“ bzw. aufgeklappt „12 fertig · einklappen“ */
export function foldSegs(n: number, compact: boolean, th: Theme): Seg[] {
  return compact ? [seg(`${n} fertig eingeklappt · `, th.t3), seg("zeigen", th.t2)] : [seg(`${n} fertig · `, th.t3), seg("einklappen", th.t2)]
}

/** „N ausgeblendet · zeigen“ */
export function hiddenSegs(n: number, th: Theme): Seg[] {
  return [seg(`${n} ausgeblendet · `, th.t3), seg("zeigen", th.t2)]
}

/**
 * Fuß: Trennlinie, „Kontext gesamt 912k“ mit Zeit, darunter „dev 33k · Subagents 879k“
 * (in 37 Spalten passt die einzeilige Form nicht; Werte identisch mit dem Board). Mit `tp` folgen
 * die zwei Durchsatz-Zeilen (throughputLines.ts).
 */
export function footerLines(s: BoardSnapshot, w: number, now: number, th: Theme, tp?: ThroughputView): Seg[][] {
  const sum = summaryOf(s)
  const one = summaryLabel(sum)
  const out: Seg[][] =
    width(one) + 1 + width(sessionTime(s, now)) <= w
      ? [[hline(w, th)], spread([seg("Kontext gesamt ", th.t3), seg(fmt(sum.total), th.t1), seg(` · ${splitLabel(sum)}`, th.t3)], [seg(sessionTime(s, now), th.t2)], w)]
      : [[hline(w, th)], spread([seg("Kontext gesamt ", th.t3), seg(fmt(sum.total), th.t1)], [seg(sessionTime(s, now), th.t2)], w), clipSegs([seg(splitLabel(sum), th.t3)], w)]
  if (tp) out.push(...throughputLines(tp, w, th))
  return out
}
