// Teil 2/3: Ableitungen und Sidebar-Breite. `bun test`
import { describe, expect, test } from "bun:test"
import { PALETTE, readOptions, type DemoScenario } from "../src/config.ts"
import { demoSnapshot, scenarioNow } from "../src/demoData.ts"
import { agentStart, autoCollapsedGroups, effectiveCollapsed, FOLD_AFTER_MS, foldSidebar, groupEntries, groupSummary, mergedLane, nextFoldAt, runtimeMs, showFindings, startEvents, startLabel, stepLimitReached } from "../src/derive.ts"
import { fmt, fmtDuration, splitLabel, totalLabel } from "../src/tokens.ts"
import { headerRightSegs, totalRowSegs } from "../src/ui/boardLines.ts"
import { summaryOf } from "../src/ui/segs.ts"
import { keyRowWidth, seg, segWidth, type Theme } from "../src/ui/segs.ts"
import type { AgentEntry } from "../src/types.ts"
import { devLines, foldSegs, footerLines, headerSegs, hiddenSegs, KEY_INDENT, SIDEBAR_WIDTH, sidebarGeometry, subKeys, subLines, toggleSegs } from "../src/ui/sidebarLines.ts"

const th: Theme = { surface: PALETTE.surface, panel: PALETTE.panel, raised: PALETTE.raised, hair: PALETTE.hair, t1: PALETTE.t1, t2: PALETTE.t2, t3: PALETTE.t3, track: PALETTE.track }
const options = readOptions({ demo: true })
const noop = () => {}

describe("Laufzeit", () => {
  test("dev: jetzt minus Start der Root-Session, nicht seit der letzten Eingabe", () => {
    const created = 1_000_000
    const lastUserAt = created + 860_000 // letzte Eingabe kurz vor „jetzt“
    const start = agentStart({ isRoot: true, sessionCreated: created, firstTextAt: lastUserAt, fallback: 0 })
    const now = created + 880_000
    expect(fmtDuration(runtimeMs(start, undefined, now) / 1000)).toBe("14:40")
  })
  test("Subagent: Start bis Ende", () => {
    expect(fmtDuration(runtimeMs(10_000, 10_000 + 255_000, 999_999_999) / 1000)).toBe("4:15")
  })
})

describe("Schrittlimit", () => {
  test("normal beendet mit so vielen Schritten wie erlaubt → limit", () => {
    expect(stepLimitReached({ finishedNormally: true, maxSteps: 50, stepsInRun: 50 })).toBe(true)
    expect(stepLimitReached({ finishedNormally: true, maxSteps: 50, stepsInRun: 49 })).toBe(false)
    expect(stepLimitReached({ finishedNormally: true, maxSteps: undefined, stepsInRun: 500 })).toBe(false)
    expect(stepLimitReached({ finishedNormally: false, maxSteps: 50, stepsInRun: 50 })).toBe(false)
  })
})

describe("Verlauf des Haupt-Agents", () => {
  test("„startet explorer“ mit der Aufgabe als Detail, Agentname nicht doppelt", () => {
    const h = startEvents([{ label: "explorer", task: "Map checkout flow structure", started: 34_000 }])
    expect(h).toHaveLength(1)
    expect(h[0]!.activity).toBe("startet explorer")
    expect(h[0]!.detail).toBe("Map checkout flow structure")
  })
  test("Starts innerhalb von 10 s werden zusammengefasst", () => {
    const kids = ["A", "B", "C", "D"].map((l, i) => ({ label: `perf-analyst ${l}`, task: `t${l}`, started: 174_000 + i * 2000 }))
    const h = startEvents([...kids, { label: "reviewer A", task: "Verify", started: 391_000 }])
    expect(h.map((x) => [x.activity, x.detail])).toEqual([
      ["startet perf-analyst A–D", "4 Aufgaben"],
      ["startet reviewer A", "Verify"],
    ])
    expect(startLabel(["explorer", "builder"])).toBe("explorer, builder")
  })
})

describe("Funde-Block", () => {
  test("nur für Typen mit Funden oder bei echten Funden", () => {
    expect(showFindings({ agent: "explorer", isRoot: false, findings: undefined })).toBe(false)
    expect(showFindings({ agent: "perf-analyst", isRoot: false, findings: undefined })).toBe(true)
    expect(showFindings({ agent: "reviewer", isRoot: false, findings: undefined })).toBe(true)
    expect(showFindings({ agent: "dev", isRoot: true, findings: undefined })).toBe(false)
  })
})

describe("Gruppen", () => {
  const snap = demoSnapshot("session", 0, options)
  test("nach Typ, Gruppen nach erstem Start, Agents darin nach Start", () => {
    const g = groupEntries(snap.entries)
    expect(g.map((x) => x.name)).toEqual(["Karte", "Analyse", "Prüfung"])
    expect(g[1]!.entries.map((e) => e.label)).toEqual(["perf-analyst A", "perf-analyst B", "perf-analyst C", "perf-analyst D", "perf-analyst E"])
    expect(groupSummary(g[2]!)).toBe("4 Agents · 1 läuft")
    expect(groupSummary(g[0]!)).toBe("1 Agent")
  })
  test("zusammengeführte Spur ist überlappungsfrei", () => {
    const lane = mergedLane(groupEntries(snap.entries)[1]!.entries)
    for (let i = 1; i < lane.length; i++) expect(lane[i]!.start).toBeGreaterThanOrEqual(lane[i - 1]!.end ?? Infinity)
  })
  test("Demo „session“: perf-analyst B steht auf Schrittlimit", () => {
    const b = snap.entries.find((e) => e.label === "perf-analyst B")!
    expect(b.state).toBe("limit")
    expect(`${b.steps}/${b.maxSteps}`).toBe("50/50")
  })
})

describe(`Sidebar: jede Zeile höchstens ${SIDEBAR_WIDTH} Spalten`, () => {
  const scenarios: DemoScenario[] = ["session", "audit", "start", "states"]
  for (const name of scenarios) {
    for (const extraHours of [0, 2]) {
      test(`${name}${extraHours ? " (Laufzeit über 1 h)" : ""}`, () => {
        const t0 = 0
        const now = scenarioNow(name) * 1000 + extraHours * 3_600_000
        const snap = demoSnapshot(name, t0, options)
        const w = SIDEBAR_WIDTH
        const g = sidebarGeometry(w, snap.entries, now)
        const check = (what: string, n: number) => expect({ what, n: n <= w }).toEqual({ what, n: true })
        const tg = toggleSegs("ctrl+x o", w, th)
        check("Umschalter", segWidth([...tg.chat, ...tg.board, ...tg.rest]))
        check("Kopf", segWidth(headerSegs(snap, w, th)))
        for (const e of snap.entries) {
          if (e.isRoot) {
            devLines(e, snap, g, now, 0, th).forEach((l, i) => {
              check(`${e.label} dev ${i}`, segWidth(l))
            })
            continue
          }
          for (const st of [
            { open: false, confirming: false },
            { open: true, confirming: false },
            { open: true, confirming: true },
          ]) {
            const l = subLines(e, snap, g, now, 0, th, st)
            check(`${e.label} Zeile 1`, segWidth([l.arrow, ...l.first]))
            l.rest.forEach((r, i) => {
              check(`${e.label} Zeile ${i + 2}`, segWidth(r))
            })
          }
          check(`${e.label} Keycaps`, KEY_INDENT + keyRowWidth(subKeys(e, { open: noop, stop: noop, hide: noop })))
          check(
            `${e.label} Rückfrage`,
            KEY_INDENT +
              segWidth([seg("stoppen?"), seg("  ")]) +
              keyRowWidth([
                { key: "x", label: "ja" },
                { key: "Esc", label: "nein" },
              ]),
          )
        }
        check("ausgeblendet", segWidth(hiddenSegs(12, th)))
        check("eingeklappt", segWidth(foldSegs(128, true, th)))
        check("einklappen", segWidth(foldSegs(128, false, th)))
        footerLines(snap, w, now, th).forEach((l, i) => {
          check(`Fuß ${i}`, segWidth(l))
        })
      })
    }
  }
  test("Spur hat bei 37 Spalten 12 Zellen", () => {
    const snap = demoSnapshot("session", 0, options)
    expect(sidebarGeometry(37, snap.entries, scenarioNow("session") * 1000).laneW).toBe(12)
  })
})

describe("Kontext gesamt in Sidebar, Board und Panel", () => {
  const text = (segs: { t: string }[]) => segs.map((x) => x.t).join("")
  for (const name of ["session", "audit", "start", "states"] as DemoScenario[]) {
    test(`identische Zahl (${name})`, () => {
      const now = scenarioNow(name) * 1000
      const snap = demoSnapshot(name, 0, options)
      const sum = summaryOf(snap)
      const footer = footerLines(snap, SIDEBAR_WIDTH, now, th).map(text).join("\n")
      const header = text(headerRightSegs(snap, now, th))
      const totalRow = text(totalRowSegs(snap, 5, 98, 7, now, th))
      // Sidebar-Fuß, Board-Kopf und Gesamt-Zeile (das Board ist das Panel) tragen dieselben Werte
      for (const t of [footer, header, totalRow]) expect(t).toContain(totalLabel(sum))
      expect(footer).toContain(splitLabel(sum))
      expect(totalRow).toContain(splitLabel(sum))
      // und sie sind die Summe der Agent-Rohwerte (höchstens Limit, ohne Antwort 0)
      const raw = snap.entries.reduce((n, e) => n + (e.context > 0 ? Math.min(e.context, e.limit ?? Infinity) : 0), 0)
      expect(sum.total).toBe(raw)
      expect(snap.tokensTotal).toBe(raw)
      expect(totalLabel(sum)).toBe(`Kontext gesamt ${fmt(raw)}`)
    })
  }

  test("ausgeblendete zählen mit (Ausblenden betrifft nur die Sidebar-Liste)", () => {
    const snap = demoSnapshot("session", 0, options)
    // Snapshot und Summe kennen kein Ausblenden: alle 11 Agents gehen ein
    expect(snap.entries).toHaveLength(11)
    expect(summaryOf(snap).total).toBe(845_000)
  })
})

describe("Fertige Agents einklappen", () => {
  const base = demoSnapshot("session", 0, options).entries.find((e) => !e.isRoot)!
  const NOW = 10_000_000
  const agent = (id: string, state: AgentEntry["state"], endedAgo?: number, kind = base.agent) => ({ ...base, id, agent: kind, state, started: NOW - 600_000, ended: endedAgo === undefined ? undefined : NOW - endedAgo })
  const kids = [agent("run", "running"), agent("wait", "waiting"), agent("old", "done", FOLD_AFTER_MS), agent("fresh", "done", FOLD_AFTER_MS - 1), agent("stopped", "interrupted", 5 * FOLD_AFTER_MS), agent("err", "failed", 5 * FOLD_AFTER_MS), agent("limit", "limit", 5 * FOLD_AFTER_MS), agent("noEnd", "done")]
  const none = new Set<string>()
  const ids = (l: readonly { id: string }[]) => l.map((e) => e.id)

  test("kompakt: seit einer Minute fertig/abgebrochen → Sammelzeile; Fehler und Schrittlimit bleiben", () => {
    const f = foldSidebar(kids, { now: NOW, compact: true, keep: none, hidden: none })
    expect(ids(f.visible)).toEqual(["run", "wait", "fresh", "err", "limit"])
    expect(f.foldable).toBe(3)
    expect(f.hidden).toBe(0)
  })
  test("ausgewählt, aufgeklappt oder in der Stopp-Rückfrage: bleibt stehen", () => {
    const f = foldSidebar(kids, { now: NOW, compact: true, keep: new Set(["old"]), hidden: none })
    expect(ids(f.visible)).toContain("old")
    expect(f.foldable).toBe(2)
  })
  test("ausgeklappt (f): alle sichtbar, Zähler für die Sammelzeile bleibt", () => {
    const f = foldSidebar(kids, { now: NOW, compact: false, keep: none, hidden: none })
    expect(ids(f.visible)).toEqual(ids(kids))
    expect(f.foldable).toBe(3)
  })
  test("von Hand ausgeblendet (h) zählt getrennt und fehlt immer", () => {
    const f = foldSidebar(kids, { now: NOW, compact: false, keep: none, hidden: new Set(["err", "old"]) })
    expect(ids(f.visible)).not.toContain("err")
    expect(ids(f.visible)).not.toContain("old")
    expect(f.hidden).toBe(2)
    expect(f.foldable).toBe(2)
  })
  test("Weck-Timer: nächster Ablauf der Minute, nichts mehr offen → undefined", () => {
    expect(nextFoldAt(kids, NOW)).toBe(NOW + 1)
    expect(nextFoldAt(kids, NOW + 1)).toBeUndefined()
  })

  test("Board: nur ganz fertige Gruppen klappen zu (fertig/abgebrochen, nach einer Minute)", () => {
    const entries = [agent("e1", "done", FOLD_AFTER_MS, "explorer"), agent("e2", "interrupted", FOLD_AFTER_MS, "explorer"), agent("p1", "done", FOLD_AFTER_MS, "perf-analyst"), agent("p2", "running", undefined, "perf-analyst"), agent("r1", "failed", FOLD_AFTER_MS, "reviewer"), agent("b1", "done", 1000, "builder")]
    expect([...autoCollapsedGroups(entries, NOW)]).toEqual(["Karte"])
    expect([...autoCollapsedGroups(entries, NOW + FOLD_AFTER_MS)].sort()).toEqual(["Build", "Karte"])
  })
  test("Board: von Hand aufgeklappt schlägt die Automatik, von Hand zugeklappt bleibt zu", () => {
    const auto = new Set(["Karte", "Build"])
    expect([...effectiveCollapsed({ collapsed: ["Analyse"], expanded: ["Karte"] }, auto)].sort()).toEqual(["Analyse", "Build"])
  })
})

describe("Option autoHide", () => {
  test("Standard an, per Option oder AGENT_BOARD_AUTOHIDE=0 aus", () => {
    const prev = process.env.AGENT_BOARD_AUTOHIDE
    try {
      delete process.env.AGENT_BOARD_AUTOHIDE
      expect(readOptions({}).autoHide).toBe(true)
      expect(readOptions({ autoHide: false }).autoHide).toBe(false)
      process.env.AGENT_BOARD_AUTOHIDE = "0"
      expect(readOptions({}).autoHide).toBe(false)
      expect(readOptions({ autoHide: true }).autoHide).toBe(true)
    } finally {
      if (prev === undefined) delete process.env.AGENT_BOARD_AUTOHIDE
      else process.env.AGENT_BOARD_AUTOHIDE = prev
    }
  })
})
