// Golden-Test gegen echte Sessions. Angezeigt wird pro Agent der aktuelle Kontext,
// Gesamt = Summe dieser Kontexte (die kumulierte Serversumme steht nur im Report). Lege die Datei aus `ctrl+x d`
// (~/OpenCode-Reports/agent-board-tokens-*.json) nach test/golden/. Ohne Dateien wird übersprungen.
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fmt, usageOf, type Usage } from "../src/tokens.ts"

interface Report {
  data: {
    source: string
    displayedTotal?: number
    sessions: {
      id: string
      sessionInfoTokens?: Usage
      revert?: string
      lastMessageUsage?: { tokens: Usage }
      displayed?: { context: number; limit?: number; contextCounted?: number }
    }[]
  }
}

const dir = path.join(import.meta.dir, "golden")
const files = readdirSync(dir).filter((f) => f.endsWith(".json"))

if (files.length === 0) test.skip("Golden: noch keine Report-Datei unter test/golden/", () => {})

for (const file of files) {
  const report = JSON.parse(readFileSync(path.join(dir, file), "utf8")) as Report
  describe(`Golden ${file}`, () => {
    const sessions = report.data.sessions
    test("Kontext pro Agent = Usage der letzten Assistant-Message (wie OpenCode)", () => {
      for (const s of sessions) {
        if (!s.displayed || !s.lastMessageUsage || s.revert) continue
        expect({ id: s.id, context: s.displayed.context }).toEqual({ id: s.id, context: usageOf(s.lastMessageUsage.tokens) })
      }
    })
    test("Gesamt = Summe der angezeigten Kontexte, jede Session einmal, höchstens Agents × Limit", () => {
      const unique = new Map(sessions.map((s) => [s.id, s]))
      const expected = [...unique.values()].reduce((n, s) => n + (s.displayed?.contextCounted ?? s.displayed?.context ?? 0), 0)
      expect(report.data.displayedTotal).toBe(expected)
      const maxPossible = [...unique.values()].reduce((n, s) => n + (s.displayed?.limit ?? 0), 0)
      if (maxPossible > 0) expect(expected).toBeLessThanOrEqual(maxPossible)
      expect(fmt(report.data.displayedTotal ?? 0)).toBe(fmt(expected))
    })
  })
}
