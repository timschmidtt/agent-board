// Debug-Report (AGENT_BOARD_DEBUG=1, ctrl+x d): Token-Rohdaten als JSON unter ~/OpenCode-Reports/.
// Einziger Dateizugriff mit Schreiben neben session.interrupt; enthält keine Prompt- oder Antworttexte.
import { mkdir, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"

export const REPORT_DIR = path.join(homedir(), "OpenCode-Reports")

/** Zeitstempel für Dateinamen: 2026-11-26T17-40-12 (lokale Zeit) */
export function reportStamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}

export async function writeTokenReport(data: unknown, dir = REPORT_DIR): Promise<string> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, `agent-board-tokens-${reportStamp()}.json`)
  const body = { kind: "agent-board-tokens", version: 1, createdAt: new Date().toISOString(), data }
  await writeFile(file, `${JSON.stringify(body, null, 2)}\n`, { encoding: "utf8", mode: 0o600 })
  return file
}
