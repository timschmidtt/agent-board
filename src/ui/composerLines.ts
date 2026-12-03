// Statuszeile über dem Eingabefeld (Slot session.composer.top), rein (ohne JSX/solid-js) für `bun test`.
// „⠋ 3 Subagents laufen · 1 wartet“ – nur Subagents; den Haupt-Agent zeigt OpenCode selbst.
// Läuft und wartet nichts, gibt es keine Zeile (kein leerer Platz über dem Prompt).
import { PALETTE } from "../config.ts"
import { SPINNER } from "../format.ts"
import type { BoardSnapshot } from "../types.ts"
import { seg, type Seg, type Theme } from "./segs.ts"

export function composerSegs(snap: BoardSnapshot | undefined, frame: number, th: Theme): Seg[] {
  let running = 0
  let waiting = 0
  for (const e of snap?.entries ?? []) {
    if (e.isRoot) continue
    if (e.state === "running") running++
    else if (e.state === "waiting") waiting++
  }
  if (!running && !waiting) return []
  const out: Seg[] = []
  if (running) {
    out.push(seg(SPINNER[frame % SPINNER.length]!, th.t2), seg(" "), seg(String(running), th.t1, { bold: true }), seg(` ${running === 1 ? "Subagent läuft" : "Subagents laufen"}`, th.t2))
  }
  if (waiting) {
    const verb = waiting === 1 ? "wartet" : "warten"
    if (out.length) out.push(seg(" · ", th.t3), seg(`${waiting} ${verb} auf dich`, PALETTE.amber))
    else out.push(seg("◐ ", PALETTE.amber), seg(`${waiting} ${waiting === 1 ? "Subagent" : "Subagents"} ${verb} auf dich`, PALETTE.amber))
  }
  return out
}
