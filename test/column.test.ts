// Teil 4: Agent-Spalte als Panel. `bun test`
import { describe, expect, test } from "bun:test"
import { PALETTE, readOptions, type DemoScenario } from "../src/config.ts"
import { demoSnapshot, scenarioNow } from "../src/demoData.ts"
import { contextSectionLines, locationText, mcpLines, MIN_SPLIT_WIDTH, openBlocked, shouldAutoOpen, todoLines, todosOf, WIDTH_HINT } from "../src/ui/columnLines.ts"
import { terminalPaneOpenFrom } from "../src/ui/hostPanes.ts"
import { keyRowWidth, segWidth, type Theme } from "../src/ui/segs.ts"
import { devLines, footerLines, headerSegs, KEY_INDENT, sidebarGeometry, subKeys, subLines, toggleSegs, WIDE_WIDTH } from "../src/ui/sidebarLines.ts"
import { width } from "../src/format.ts"

const th: Theme = { surface: PALETTE.surface, panel: PALETTE.panel, raised: PALETTE.raised, hair: PALETTE.hair, t1: PALETTE.t1, t2: PALETTE.t2, t3: PALETTE.t3, track: PALETTE.track }
const options = readOptions({ demo: true })
const noop = () => {}

describe("Terminal-Pane erkennen (Host-Befehle, so in OpenCode 2.4.1 beobachtet)", () => {
  test("ohne Terminal: „Show terminal pane“, kein terminal.close", () => {
    const cmds = [
      { id: "terminal.toggle", title: "Show terminal pane" },
      { id: "terminal.select", title: "Select terminal" },
      { id: "terminal.suspend", title: "Suspend terminal", enabled: true },
    ]
    expect(terminalPaneOpenFrom(cmds)).toBe(false)
  })
  test("mit Terminal: „Hide terminal pane“ und terminal.close aktiv", () => {
    const cmds = [
      { id: "terminal.toggle", title: "Hide terminal pane" },
      { id: "terminal.close", title: "Close terminal pane", enabled: true },
      { id: "pane.focus.left", title: "Focus session pane", enabled: true },
    ]
    expect(terminalPaneOpenFrom(cmds)).toBe(true)
  })
  test("nur terminal.close bekannt → aus enabled ablesen; nichts bekannt → unbekannt", () => {
    expect(terminalPaneOpenFrom([{ id: "terminal.close", enabled: () => true }])).toBe(true)
    expect(terminalPaneOpenFrom([{ id: "terminal.close", enabled: false }])).toBe(false)
    expect(terminalPaneOpenFrom([])).toBeUndefined()
  })
})

describe("Automatisch öffnen", () => {
  const base = { column: "panel" as const, firstVisit: true, width: 164, terminalOpen: false as boolean | undefined, panelOpen: false }
  test("beim ersten Betreten, breit genug, ohne Terminal → öffnen", () => {
    expect(shouldAutoOpen(base)).toBe(true)
    // Terminal-Zustand nicht erkennbar (keine Terminals verfügbar) → trotzdem öffnen
    expect(shouldAutoOpen({ ...base, terminalOpen: undefined })).toBe(true)
  })
  test("nie bei offenem Terminal-Pane", () => {
    expect(shouldAutoOpen({ ...base, terminalOpen: true })).toBe(false)
  })
  test("nur beim ersten Betreten", () => {
    expect(shouldAutoOpen({ ...base, firstVisit: false })).toBe(false)
  })
  test(`erst ab ${MIN_SPLIT_WIDTH} Spalten (darunter würde OpenCode das Panel als Vollbild zeigen)`, () => {
    expect(shouldAutoOpen({ ...base, width: MIN_SPLIT_WIDTH - 1 })).toBe(false)
    expect(shouldAutoOpen({ ...base, width: MIN_SPLIT_WIDTH })).toBe(true)
  })
  test("nicht über ein offenes Board und nicht bei column: sidebar", () => {
    expect(shouldAutoOpen({ ...base, panelOpen: true })).toBe(false)
    expect(shouldAutoOpen({ ...base, column: "sidebar" })).toBe(false)
  })
  test("die Taste öffnet nie über ein Terminal und nicht unter 108 Spalten", () => {
    expect(openBlocked({ width: 164, terminalOpen: false })).toBeUndefined()
    expect(openBlocked({ width: 164, terminalOpen: true })).toContain("Terminal")
    expect(openBlocked({ width: 100, terminalOpen: false })).toContain("108")
  })
})

describe("Inhalt wie OpenCodes Sidebar", () => {
  test("Todo: letzter abgeschlossener todowrite vor der Revert-Grenze", () => {
    const tool = (todos: unknown, status = "completed") => ({ type: "tool", name: "todowrite", state: { status, input: { todos } } })
    const msgs = [
      { id: "a1", type: "assistant", content: [tool([{ content: "alt", status: "pending" }])] },
      { id: "u2", type: "user" },
      {
        id: "a2",
        type: "assistant",
        content: [
          tool([
            { content: "neu", status: "in_progress" },
            { content: "fertig", status: "completed" },
          ]),
        ],
      },
      { id: "a3", type: "assistant", content: [tool([{ content: "läuft noch" }], "running")] },
    ]
    expect(todosOf(msgs).map((t) => t.content)).toEqual(["neu", "fertig"])
    expect(todosOf(msgs, "u2").map((t) => t.content)).toEqual(["alt"])
    expect(todosOf([])).toEqual([])
    const lines = todoLines(todosOf(msgs), 40, th)
    expect(lines[0]!.map((s) => s.t).join("")).toBe("Todo  1 offen")
    expect(lines[1]!.map((s) => s.t).join("")).toBe("[•] neu")
  })
  test("MCP: Name links, Status rechts, genau die Breite", () => {
    const l = mcpLines(
      [
        { name: "browser", status: { status: "disabled" } },
        { name: "github", status: { status: "connected" } },
      ],
      60,
      th,
    )
    expect(l[0]!.map((s) => s.t).join("")).toBe("MCP")
    expect(l[1]!.map((s) => s.t).join("")).toMatch(/^• browser +Disabled$/)
    expect(l[2]!.map((s) => s.t).join("")).toMatch(/^• github +Connected$/)
    for (const x of l.slice(1)) expect(segWidth(x)).toBe(60)
    expect(mcpLines([], 60, th)).toEqual([])
  })
  test("Kontext: „33k · 25 %“, Kosten nur wenn > 0, nichts ohne Antwort", () => {
    const l = contextSectionLines({ tokens: 33_000, percent: 25 }, 0, 60, th)
    expect(l).toHaveLength(1)
    expect(l[0]!.map((s) => s.t).join("")).toMatch(/^Kontext +33k · 25 %$/)
    expect(contextSectionLines({ tokens: 33_000, percent: 25 }, 0.42, 60, th)).toHaveLength(2)
    expect(contextSectionLines(undefined, 0, 60, th)).toEqual([])
  })
  test("Ort: ~ statt Home, Branch angehängt", () => {
    expect(locationText("/Users/x/dev/shop-web", "main", "/Users/x")).toBe("~/dev/shop-web:main")
    expect(locationText("/opt/p", undefined, "/Users/x")).toBe("/opt/p")
  })
})

describe("Agents in der Spalte: breitenabhängig, keine Zeile zu breit", () => {
  // Inhaltsbreite = Panelbreite − 5 (Rand 2 + 2, Scrollbar 1); Standard ist halbe Fensterbreite
  for (const w of [37, WIDE_WIDTH - 1, WIDE_WIDTH, 59, 77, 97]) {
    for (const name of ["session", "audit", "states"] as DemoScenario[]) {
      test(`${w} Spalten (${name})`, () => {
        const now = scenarioNow(name) * 1000
        const snap = demoSnapshot(name, 0, options)
        const g = sidebarGeometry(w, snap.entries, now)
        const check = (what: string, n: number) => expect({ what, ok: n <= w }).toEqual({ what, ok: true })
        const tg = toggleSegs("ctrl+x o", w, th)
        check("Umschalter", segWidth([...tg.chat, ...tg.board, ...tg.rest]))
        check("Kopf", segWidth(headerSegs(snap, w, th)))
        for (const e of snap.entries) {
          if (e.isRoot) {
            devLines(e, snap, g, now, 0, th).forEach((l, i) => {
              check(`dev ${i}`, segWidth(l))
            })
            continue
          }
          for (const st of [
            { open: false, confirming: false },
            { open: true, confirming: false },
          ]) {
            const l = subLines(e, snap, g, now, 0, th, st)
            check(`${e.label} 1`, segWidth([l.arrow, ...l.first]))
            l.rest.forEach((r, i) => {
              check(`${e.label} ${i + 2}`, segWidth(r))
            })
          }
          const keys = subKeys(e, { open: noop, stop: noop, hide: noop, copy: noop }, w)
          check(`${e.label} Keycaps`, KEY_INDENT + keyRowWidth(keys))
          // „c ID“ erst ab 52 Spalten
          expect(keys.some((k) => k.key === "c")).toBe(w >= WIDE_WIDTH)
        }
        footerLines(snap, w, now, th).forEach((l, i) => {
          check(`Fuß ${i}`, segWidth(l))
        })
      })
    }
  }
  test("breit: Spur wächst mit, Zeile 2 zeigt Aufgabe, Kontext-% und Kontext", () => {
    const now = scenarioNow("session") * 1000
    const snap = demoSnapshot("session", 0, options)
    expect(sidebarGeometry(77, snap.entries, now).laneW).toBeGreaterThan(sidebarGeometry(37, snap.entries, now).laneW)
    const e = snap.entries.find((x) => x.label === "perf-analyst D")!
    const l2 = subLines(e, snap, sidebarGeometry(77, snap.entries, now), now, 0, th, { open: false, confirming: false })
      .rest[0]!.map((s) => s.t)
      .join("")
    expect(l2).toContain("Perf: price engine rules")
    expect(l2).toMatch(/63 % +82k$/)
  })
  test("Hinweis zur Breite passt in die Standardbreite", () => {
    expect(width(WIDTH_HINT)).toBeLessThanOrEqual(77)
  })
})
