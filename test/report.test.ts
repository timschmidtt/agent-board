// report.ts: Debug-Report in ein temporäres Verzeichnis geschrieben (das echte ~/OpenCode-Reports
// wird nie angefasst — writeTokenReport nimmt den dir-Parameter).
import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { REPORT_DIR, reportStamp, writeTokenReport } from "../src/report.ts"

test("reportStamp: lokale Zeit im Dateinamen-Format mit führenden Nullen", () => {
  expect(reportStamp(new Date(2026, 10, 26, 17, 40, 12))).toBe("2026-11-26T17-40-12")
  expect(reportStamp(new Date(2026, 0, 5, 0, 0, 0))).toBe("2026-01-05T00-00-00")
})

test("writeTokenReport: JSON-Hülle, Inhalt, 0600, Name mit Stempel", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "agent-board-report-"))
  const file = await writeTokenReport({ hello: "welt", n: 1 }, dir)
  expect(path.dirname(file)).toBe(dir)
  expect(path.basename(file)).toMatch(/^agent-board-tokens-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.json$/)
  const body = JSON.parse(readFileSync(file, "utf8"))
  expect(body.kind).toBe("agent-board-tokens")
  expect(body.version).toBe(1)
  expect(typeof body.createdAt).toBe("string")
  expect(body.data).toEqual({ hello: "welt", n: 1 })
  expect(statSync(file).mode & 0o777, "Rohdaten enthalten Session-IDs: nur Besitzer-Lesezugriff").toBe(0o600)
})

test("REPORT_DIR liegt unter ~/OpenCode-Reports", () => {
  expect(REPORT_DIR.endsWith(path.join("OpenCode-Reports"))).toBe(true)
})
