// Statuszeile über dem Eingabefeld. `bun test`
import { describe, expect, test } from "bun:test"
import { PALETTE, readOptions } from "../src/config.ts"
import type { AgentEntry, AgentState, BoardSnapshot } from "../src/types.ts"
import { composerSegs } from "../src/ui/composerLines.ts"
import type { Theme } from "../src/ui/segs.ts"

const th: Theme = { surface: PALETTE.surface, panel: PALETTE.panel, raised: PALETTE.raised, hair: PALETTE.hair, t1: PALETTE.t1, t2: PALETTE.t2, t3: PALETTE.t3, track: PALETTE.track }

function snap(states: AgentState[], rootState: AgentState = "running"): BoardSnapshot {
  const entry = (id: string, isRoot: boolean, state: AgentState) => ({ id, isRoot, state }) as unknown as AgentEntry
  return { rootID: "r", title: "", project: "", sessionStarted: 0, tokensTotal: 0, entries: [entry("r", true, rootState), ...states.map((s, i) => entry(`s${i}`, false, s))] }
}
const text = (s: BoardSnapshot | undefined) =>
  composerSegs(s, 0, th)
    .map((x) => x.t)
    .join("")

describe("Statuszeile über dem Prompt", () => {
  test("keine Zeile ohne laufende/wartende Subagents (Haupt-Agent zählt nicht)", () => {
    expect(text(undefined)).toBe("")
    expect(text(snap([], "running"))).toBe("")
    expect(text(snap(["done", "failed", "interrupted", "limit"]))).toBe("")
  })
  test("laufende im Singular/Plural, mit Spinner", () => {
    expect(text(snap(["running", "done"]))).toBe("⠋ 1 Subagent läuft")
    expect(text(snap(["running", "running", "running"]))).toBe("⠋ 3 Subagents laufen")
  })
  test("wartende gelb, auch allein", () => {
    expect(text(snap(["running", "running", "waiting"]))).toBe("⠋ 2 Subagents laufen · 1 wartet auf dich")
    expect(text(snap(["waiting", "waiting"]))).toBe("◐ 2 Subagents warten auf dich")
    expect(composerSegs(snap(["waiting"]), 0, th).every((s) => s.fg === PALETTE.amber)).toBe(true)
  })
  test("Option composer / AGENT_BOARD_COMPOSER", () => {
    expect(readOptions({}).composer).toBe(true)
    expect(readOptions({ composer: false }).composer).toBe(false)
  })
})
