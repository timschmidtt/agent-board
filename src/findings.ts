// Funde live aus Dateien unter .agent-work/ zählen. Nur lesen, gedrosselt (max. 1×/s pro Datei),
// nie außerhalb des Projektordners.
import { promises as fs } from "node:fs"
import path from "node:path"
import { AGENT_WORK } from "./activity.ts"
import type { FindingsSummary, Severity } from "./types.ts"

const FINDING = /^\s*[-*]?\s*F\d+\s*\[(critical|high|medium-high|medium|low-medium|low)\]\s*(.*)$/i
const VERIFY = /^\s*[-*]?\s*F\d+\s+(CONFIRMED|PARTLY|REJECTED)\b/
const REVIEW = /^\s*[-*]?\s*\[(critical|important|minor)\]\s*(.*)$/i
const SEP = /\s+[—–]\s+/
const MAX_BYTES = 2 * 1024 * 1024
const RECENT = 8

/** Titel: Text nach `path:line — ` bis zum nächsten ` — `. */
export function findingTitle(rest: string): string {
  const parts = rest.trim().split(SEP)
  if (parts.length >= 2 && /\S+:\d+/.test(parts[0]!)) return parts[1]!.trim()
  return (parts[0] ?? "").replace(/^\S+:\d+\s*/, "").trim() || rest.trim()
}

export function parseFindings(text: string): FindingsSummary {
  const bySeverity: Partial<Record<Severity, number>> = {}
  const review = { critical: 0, important: 0, minor: 0 }
  const recent: { severity: string; title: string }[] = []
  let total = 0
  let confirmed = 0
  let partly = 0
  let rejected = 0
  for (const line of text.split("\n")) {
    let m = FINDING.exec(line)
    if (m) {
      const sev = m[1]!.toLowerCase() as Severity
      bySeverity[sev] = (bySeverity[sev] ?? 0) + 1
      total++
      recent.push({ severity: sev, title: findingTitle(m[2] ?? "") })
      continue
    }
    m = VERIFY.exec(line)
    if (m) {
      const v = m[1]!
      if (v === "CONFIRMED") confirmed++
      else if (v === "PARTLY") partly++
      else rejected++
      continue
    }
    m = REVIEW.exec(line)
    if (m) {
      const sev = m[1]!.toLowerCase() as keyof typeof review
      review[sev]++
      recent.push({ severity: sev, title: findingTitle(m[2] ?? "") })
    }
  }
  return { total, bySeverity, confirmed, partly, rejected, review, recent: recent.slice(-RECENT) }
}

export function mergeFindings(list: FindingsSummary[]): FindingsSummary | undefined {
  if (list.length === 0) return undefined
  if (list.length === 1) return list[0]
  const bySeverity: Partial<Record<Severity, number>> = {}
  const review = { critical: 0, important: 0, minor: 0 }
  let total = 0
  let confirmed = 0
  let partly = 0
  let rejected = 0
  const recent: { severity: string; title: string }[] = []
  for (const f of list) {
    total += f.total
    confirmed += f.confirmed
    partly += f.partly
    rejected += f.rejected
    for (const [k, v] of Object.entries(f.bySeverity)) bySeverity[k as Severity] = (bySeverity[k as Severity] ?? 0) + (v ?? 0)
    review.critical += f.review.critical
    review.important += f.review.important
    review.minor += f.review.minor
    recent.push(...f.recent)
  }
  return { total, bySeverity, confirmed, partly, rejected, review, recent: recent.slice(-RECENT) }
}

const isEmpty = (f: FindingsSummary) => f.total + f.confirmed + f.partly + f.rejected + f.review.critical + f.review.important + f.review.minor === 0

interface FileState {
  readonly abs: string
  readonly projectDir: string
  lastRead: number
  timer?: ReturnType<typeof setTimeout>
  reading: boolean
  summary?: FindingsSummary
}

export class FindingsReader {
  private files = new Map<string, FileState>()
  private bySession = new Map<string, Set<string>>()
  private disposed = false

  private readonly onChange: () => void

  constructor(onChange: () => void) {
    this.onChange = onChange
  }

  /**
   * Pfad (aus einer Tool-Eingabe) für eine Session merken und (gedrosselt) lesen.
   * `cwd` = Arbeitsverzeichnis der Session, `projectDir` = erlaubte Wurzel.
   */
  track(sessionID: string, rawPath: string, cwd: string, projectDir: string, refresh: boolean): void {
    if (this.disposed || !rawPath || !projectDir) return
    const abs = path.resolve(cwd || projectDir, rawPath)
    const rel = path.relative(projectDir, abs)
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return
    if (!rel.split(path.sep).includes(AGENT_WORK)) return
    let set = this.bySession.get(sessionID)
    if (!set) {
      set = new Set()
      this.bySession.set(sessionID, set)
    }
    set.add(abs)
    let f = this.files.get(abs)
    const isNew = !f
    if (!f) {
      f = { abs, projectDir, lastRead: 0, reading: false }
      this.files.set(abs, f)
    }
    if (isNew || refresh) this.schedule(f)
  }

  /** Session ist weg: ihre Pfad-Referenzen fallen lassen (Datei-Cache bleibt, andere Sessions teilen ihn). */
  forget(sessionID: string): void {
    this.bySession.delete(sessionID)
  }

  get(sessionID: string): FindingsSummary | undefined {
    const set = this.bySession.get(sessionID)
    if (!set) return undefined
    const list: FindingsSummary[] = []
    for (const abs of set) {
      const s = this.files.get(abs)?.summary
      if (s && !isEmpty(s)) list.push(s)
    }
    return mergeFindings(list)
  }

  private schedule(f: FileState) {
    if (f.timer || this.disposed) return
    const wait = Math.max(0, 1000 - (Date.now() - f.lastRead))
    f.timer = setTimeout(() => {
      f.timer = undefined
      void this.read(f)
    }, wait)
  }

  private async read(f: FileState) {
    if (this.disposed || f.reading) return
    f.reading = true
    f.lastRead = Date.now()
    try {
      // Symlinks auflösen und erneut prüfen, dass die Datei im Projekt liegt
      const [real, root] = await Promise.all([fs.realpath(f.abs), fs.realpath(f.projectDir)])
      const rel = path.relative(root, real)
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return
      const stat = await fs.stat(real)
      if (!stat.isFile()) return
      const handle = await fs.open(real, "r")
      try {
        const size = Math.min(stat.size, MAX_BYTES)
        const buf = Buffer.alloc(size)
        await handle.read(buf, 0, size, 0)
        f.summary = parseFindings(buf.toString("utf8"))
      } finally {
        await handle.close()
      }
      if (!this.disposed) this.onChange()
    } catch {
      // Datei (noch) nicht da oder nicht lesbar: still ignorieren
    } finally {
      f.reading = false
    }
  }

  dispose() {
    this.disposed = true
    for (const f of this.files.values()) if (f.timer) clearTimeout(f.timer)
    this.files.clear()
    this.bySession.clear()
  }
}
