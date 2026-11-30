// demo.ts: Demo-Quelle (AGENT_BOARD_DEMO) — Snapshot, simuliertes Stoppen, Debug-Report, Dispose.
// Die Szenario-Daten selbst prüft ui.test/column.test über demoData; hier die Quelle drumherum.
import { expect, test } from "bun:test"
import { readOptions } from "../src/config.ts"
import { createDemoSource } from "../src/demo.ts"

test("Demo-Quelle liefert Snapshot, simuliert Stoppen und meldet Aktivität", async () => {
  const options = readOptions({ demo: true })
  const active: boolean[] = []
  const src = createDemoSource(options, (a) => active.push(a))
  expect(active).toEqual([true])
  const snap = src.snapshot("s")!
  expect(snap.entries.length).toBeGreaterThan(0)
  expect(snap.tokensTotal).toBeGreaterThan(0)
  const running = snap.entries.find((e) => e.state === "running") ?? snap.entries[0]!
  const before = snap.entries.length
  expect(await src.stop(running.id)).toBe(true)
  const after = src.snapshot("s")!
  expect(after.entries.length).toBe(before)
  expect(after.entries.find((e) => e.id === running.id)!.state).toBe("interrupted")
  const report = src.debugReport("s") as { source: string; sessions: unknown[] }
  expect(report.source).toBe("demo")
  expect(report.sessions.length).toBe(before)
  src.dispose()
  expect(active.at(-1)).toBe(false)
})
