// Reine Zeilen-Bausteine des Boards (ohne JSX), damit Tests die Zahlen mit der Sidebar vergleichen.
import { PALETTE } from "../config.ts"
import { countParts, counts } from "../entries.ts"
import { fmt, splitLabel } from "../tokens.ts"
import type { BoardSnapshot } from "../types.ts"
import { fit, fitRight, seg, sessionTime, summaryOf, type Seg, type Theme } from "./segs.ts"

/** Kopf rechts: „2 laufen · 8 fertig · 1 Schrittlimit    Kontext gesamt 912k    14:40“ */
export function headerRightSegs(s: BoardSnapshot, now: number, th: Theme): Seg[] {
  const right: Seg[] = []
  countParts(counts(s)).forEach((p, i) => {
    if (i) right.push(seg(" · ", th.t3))
    right.push(seg(p.text, p.state === "waiting" || p.state === "limit" ? PALETTE.amber : th.t2))
  })
  right.push(seg("    "), seg("Kontext gesamt ", th.t3), seg(fmt(summaryOf(s).total), th.t1), seg("    "), seg(sessionTime(s, now), th.t1))
  return right
}

/** Zeile unter der Liste: „Kontext gesamt 912k · dev 33k · Subagents 879k“, Zeit rechts. */
export function totalRowSegs(s: BoardSnapshot, nameX: number, textW: number, timeW: number, now: number, th: Theme): Seg[] {
  const sum = summaryOf(s)
  return [seg(" ".repeat(nameX)), ...fit([seg("Kontext gesamt ", th.t2), seg(fmt(sum.total), th.t1), seg(` · ${splitLabel(sum)}`, th.t3)], textW), ...fitRight([seg(sessionTime(s, now), th.t2)], timeW)]
}
