// Reine Bausteine (ohne JSX/solid-js, testbar): Segmente, Zustandszeichen, Kontextbalken, Spur, Keycap-Breiten.
// Regeln: Agentfarbe nur am Namen und in der Spur; Kontextbalken neutral (gelb ab 70 %,
// rot ab 85 %); Gelb nur für „wartet auf dich“; keine Flächen hinter Text außer Auswahl und Keycaps.
import type { RGBA } from "@opentui/core"
import { PALETTE } from "../config.ts"
import { clip, contextLevel, duration, percent, SPINNER, tokens, width } from "../format.ts"
import { LANE_GLYPH, LANE_STRENGTH, laneCells, type LaneKind } from "../lane.ts"
import { isActive } from "../entries.ts"
import { contextSummary, contextTotal, countedContext } from "../tokens.ts"
import type { AgentEntry, BoardSnapshot, FindingsSummary } from "../types.ts"

export type Color = string | RGBA

export interface Seg {
  t: string
  fg?: Color
  bg?: Color
  bold?: boolean
  dim?: boolean
}

export const seg = (t: string, fg?: Color, extra?: Omit<Seg, "t" | "fg">): Seg => ({ t, fg, ...extra })

export function segWidth(segs: readonly Seg[]): number {
  let w = 0
  for (const s of segs) w += width(s.t)
  return w
}

/** Kürzt eine Segmentliste auf max Spalten (letztes sichtbares Segment bekommt „…“). */
export function clipSegs(segs: readonly Seg[], max: number): Seg[] {
  const out: Seg[] = []
  let left = max
  for (const s of segs) {
    if (left <= 0) break
    const w = width(s.t)
    if (w <= left) {
      out.push(s)
      left -= w
    } else {
      out.push({ ...s, t: clip(s.t, left) })
      left = 0
    }
  }
  return out
}

/** Auf genau `cols` Spalten kürzen bzw. mit Leerzeichen auffüllen. */
export function fit(segs: readonly Seg[], cols: number): Seg[] {
  const out = clipSegs(segs, cols)
  const w = segWidth(out)
  if (w < cols) out.push({ t: " ".repeat(cols - w) })
  return out
}

/** Rechtsbündig auf `cols` Spalten. */
export function fitRight(segs: readonly Seg[], cols: number): Seg[] {
  const w = segWidth(segs)
  if (w >= cols) return clipSegs(segs, cols)
  return [{ t: " ".repeat(cols - w) }, ...segs]
}

/** Links + rechts auf genau `cols` Spalten; links wird bei Bedarf gekürzt. */
export function spread(left: readonly Seg[], rightIn: readonly Seg[], cols: number): Seg[] {
  // rechts nie über die Breite hinaus
  const right = segWidth(rightIn) > cols ? clipSegs(rightIn, cols) : rightIn
  const rw = segWidth(right)
  const room = Math.max(0, cols - rw - (rw > 0 ? 1 : 0))
  const l = clipSegs(left, room)
  const gap = Math.max(rw > 0 ? 1 : 0, cols - segWidth(l) - rw)
  return [...l, { t: " ".repeat(gap) }, ...right]
}

/** Fläche für alle Segmente ohne eigene Fläche setzen. */
export const withBg = (segs: readonly Seg[], bg: Color | undefined): Seg[] => (bg ? segs.map((s) => (s.bg ? s : { ...s, bg })) : [...segs])

/** Trennlinie aus ─ */
export const hline = (cols: number, th: Theme): Seg => seg("─".repeat(Math.max(0, cols)), th.hair)

export interface Theme {
  /** Fläche Chat/Board */
  surface: Color
  /** Fläche Sidebar/Detailspalte */
  panel: Color
  /** Auswahl, Keycaps */
  raised: Color
  hair: Color
  t1: Color
  t2: Color
  t3: Color
  track: Color
}

// ---------- Farben ----------

function hex(c: Color | undefined): [number, number, number] | undefined {
  if (typeof c !== "string") return undefined
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c.trim())
  if (!m) return undefined
  const v = m[1]!
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)) as [number, number, number]
}

/** Agentfarbe mit Stärke `a` über der Fläche `base` (wie mix() in tui.py). */
export function mix(color: string, a: number, base: Color | undefined): string {
  if (a >= 1) return color
  const c = hex(color)
  const b = hex(base) ?? hex(PALETTE.surface)!
  if (!c) return color
  return (
    "#" +
    c
      .map((x, i) =>
        Math.round(x * a + b[i]! * (1 - a))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  )
}

/** Kontext in % – „unbekannt“ vor der ersten Antwort. */
export function ctxPercent(e: AgentEntry): number | undefined {
  return e.context > 0 ? percent(e.context, e.limit) : undefined
}

/**
 * Farbe zum Kontext (Balken): gedämpft ohne Wert, grau bis 69 %, gelb ab 70 %, rot ab 85 %.
 * Warnfarben nur bei laufenden Agents; beendete zeigen den Stand gedämpft.
 */
export function ctxColor(pct: number | undefined, th: Theme, live = true): Color {
  if (!live) return th.t3
  switch (contextLevel(pct)) {
    case "unknown":
      return th.t3
    case "normal":
      return th.t2
    case "warn":
      return PALETTE.amber
    case "critical":
      return PALETTE.red
  }
}

export const pctText = (pct: number | undefined) => (pct === undefined ? "–" : `${pct} %`)

/** Farbe der %-Zahl: laufend ab 70 % in der Warnfarbe, sonst grau (ohne Wert gedämpft). */
export function pctColor(pct: number | undefined, th: Theme, live: boolean): Color {
  if (pct === undefined) return th.t3
  return live && pct >= 70 ? ctxColor(pct, th) : th.t2
}

/** Freier Kontext („Rest“) eines laufenden Agents; bei beendeten nichts. */
export function restTokens(e: AgentEntry): number | undefined {
  if (!isActive(e.state) || !e.limit || e.context <= 0) return undefined
  return Math.max(0, e.limit - e.context)
}

/** Kontextbalken: ━ in der Kontextfarbe, Rest ─ als Gleis. */
export function ctxBar(pct: number | undefined, cols: number, th: Theme, live = true): Seg[] {
  if (cols <= 0) return []
  const n = pct === undefined ? 0 : Math.max(0, Math.min(cols, Math.round((cols * pct) / 100)))
  return [seg("━".repeat(n), ctxColor(pct, th, live)), seg("─".repeat(cols - n), th.track)]
}

/** Zustandszeichen, genau eine Spalte breit. */
export function statusSeg(e: AgentEntry, frame: number, th: Theme): Seg {
  switch (e.state) {
    case "running":
      return seg(SPINNER[frame % SPINNER.length]!, e.color)
    case "waiting":
      return seg("◐", PALETTE.amber)
    case "done":
      return seg("✓", PALETTE.green)
    case "limit":
      return seg("!", PALETTE.amber)
    case "failed":
      return seg("✗", PALETTE.red)
    case "interrupted":
      return seg("■", th.t3)
  }
}

/** Farbe der Tätigkeit: läuft grau, wartet gelb, fertig/abgebrochen gedämpft, Fehler rot. */
export function actColor(e: AgentEntry, th: Theme): Color {
  switch (e.state) {
    case "running":
      return th.t2
    case "waiting":
    case "limit":
      return PALETTE.amber
    case "failed":
      return PALETTE.red
    default:
      return th.t3
  }
}

export function elapsed(e: AgentEntry, now: number): string {
  return duration((e.ended ?? Math.max(now, e.started)) - e.started)
}

/** Gesamtlaufzeit der Session */
export function sessionTime(snap: BoardSnapshot, now: number): string {
  return duration((snap.sessionEnded ?? Math.max(now, snap.sessionStarted)) - snap.sessionStarted)
}

/** „50/50“ bzw. „50 / 50“ oder nur „17“ ohne Maximum */
export const stepsText = (e: AgentEntry, sep = " / ") => (e.maxSteps ? `${e.steps}${sep}${e.maxSteps}` : String(e.steps))

export function modelLabel(e: AgentEntry): string {
  return [e.model, e.variant].filter(Boolean).join(" · ")
}

/** Kumulierter Serververbrauch eines Agents (nur Debug; angezeigt wird der Kontext). */
export const agentTokens = (e: AgentEntry) => e.tokensRead + e.tokensWritten

/** Anteil am Gesamtverbrauch in % (gerundet) */
export function share(e: AgentEntry, snap: BoardSnapshot | undefined): number | undefined {
  const total = snap?.tokensTotal ?? 0
  return total > 0 ? Math.round((countedContext(e.context, e.limit) / total) * 100) : undefined
}

/** Zusammenfassung „Kontext gesamt …“ eines Snapshots (Sidebar, Board-Kopf, Gesamt-Zeile) */
export const summaryOf = (snap: BoardSnapshot) => contextSummary(snap.entries)

/** Summe der Kontexte einer Gruppe (Gruppenkopf im Board) */
export const groupContext = (entries: readonly AgentEntry[]) => contextTotal(entries)

export function tokenSplit(snap: BoardSnapshot): { dev: number; subs: number } {
  let dev = 0
  let subs = 0
  // aktueller Kontext je Agent (wie das Gesamt, höchstens das Limit)
  for (const e of snap.entries)
    if (e.isRoot) dev += countedContext(e.context, e.limit)
    else subs += countedContext(e.context, e.limit)
  return { dev, subs }
}

// ---------- Funde, Kurzinfo ----------

const HIGH = new Set(["critical", "high", "medium-high", "important"])
const MEDIUM = new Set(["medium", "low-medium"])

/** high/medium/low als farbiger Text: high rot, medium gelb, low gedämpft */
export function severityColor(sev: string, th: Theme, base: Color | undefined): Color {
  if (HIGH.has(sev)) return mix(PALETTE.red, 0.9, base)
  if (MEDIUM.has(sev)) return PALETTE.amber
  return th.t3
}

export function findingsCount(f: FindingsSummary | undefined): number {
  if (!f) return 0
  return f.total || f.review.critical + f.review.important + f.review.minor
}

/** „7 Funde · 2 high“ / „4 bestätigt · 1 verworfen“ */
export function findingsShort(f: FindingsSummary | undefined): string | undefined {
  if (!f) return undefined
  const verify = f.confirmed + f.partly + f.rejected
  if (verify > 0) {
    const parts = [`${f.confirmed} bestätigt`]
    if (f.partly) parts.push(`${f.partly} teilweise`)
    if (f.rejected) parts.push(`${f.rejected} verworfen`)
    return parts.join(" · ")
  }
  if (f.total > 0) {
    const crit = f.bySeverity.critical ?? 0
    const high = crit + (f.bySeverity.high ?? 0)
    const sev = crit ? `${crit} critical` : high ? `${high} high` : ""
    return `${f.total} ${f.total === 1 ? "Fund" : "Funde"}${sev ? ` · ${sev}` : ""}`
  }
  const r = f.review
  const n = r.critical + r.important + r.minor
  if (n > 0) return `${n} Hinweise${r.critical ? ` · ${r.critical} critical` : r.important ? ` · ${r.important} important` : ""}`
  return undefined
}

/** Kurzinfo im Board unter dem Kontext: Freigabe/Schrittlimit (gelb), Funde, Werkzeug, Ergebnis, Subagents. */
export function shortInfo(e: AgentEntry, snap: BoardSnapshot | undefined, th: Theme): Seg | undefined {
  if (e.state === "waiting" && e.waitingDetail) return seg(e.waitingDetail, PALETTE.amber)
  if (e.state === "limit") return seg(`${stepsText(e, "/")} Schritte · ${e.resultFile ?? "keine Datei"}`, PALETTE.amber)
  const f = findingsShort(e.findings)
  if (f) return seg(f, th.t3)
  if (e.toolHint) return seg(e.toolHint, th.t3)
  if (e.resultFile) return seg(e.resultFile, th.t3)
  if (e.isRoot) {
    const n = (snap?.entries.length ?? 1) - 1
    if (n > 0) return seg(`${n} Subagent${n === 1 ? "" : "s"}`, th.t3)
  }
  return undefined
}

// ---------- Spur ----------

/** Glyph und Farbe einer Spur-Art (wie in der Legende) */
export function laneGlyph(kind: LaneKind, color: string, base: Color | undefined): Seg {
  return seg(LANE_GLYPH[kind], kind === "wait" ? PALETTE.amber : mix(color, LANE_STRENGTH[kind], base))
}

function currentKind(e: AgentEntry): LaneKind | undefined {
  if (e.state === "waiting") return "wait"
  if (e.state !== "running") return undefined
  const last = e.lane[e.lane.length - 1]
  return last && last.end === undefined ? last.kind : "think"
}

const laneCache = new Map<string, Seg[]>()

/**
 * Spur eines Agents als Segmente. Gemeinsame Zeitachse: Sessionstart bis jetzt (bzw. Ende).
 * Höchstens einmal pro Sekunde neu berechnet (Schlüssel enthält die volle Sekunde).
 */
export function laneSegs(e: AgentEntry, snap: BoardSnapshot, now: number, cells: number, base: Color | undefined, th: Theme): Seg[] {
  const t0 = snap.sessionStarted
  const t1 = snap.sessionEnded ?? Math.max(now, t0 + 1000)
  const last = e.lane[e.lane.length - 1]
  const key = [e.id, cells, t0, Math.floor(t1 / 1000), e.state, e.ended ?? "", e.lane.length, last?.start ?? "", last?.end ?? "o", String(base), e.color].join("|")
  const hit = laneCache.get(key)
  if (hit) return hit
  const finished = !isActive(e.state)
  const list = laneCells(e.lane, t0, t1, cells, { ended: e.ended, finished, current: currentKind(e) })
  const out: Seg[] = []
  for (const c of list) {
    let s: Seg
    if (c.type === "track") s = seg("·", th.track)
    else if (c.type === "end") s = statusSeg(e, 0, th)
    else s = laneGlyph(c.kind, e.color, base)
    const prev = out[out.length - 1]
    if (prev && prev.fg === s.fg) prev.t += s.t
    else out.push({ ...s })
  }
  if (laneCache.size > 400) laneCache.clear()
  laneCache.set(key, out)
  return out
}

// ---------- Keycaps ----------

export interface KeyItem {
  key: string
  label: string
  /** statt Keycap nur gedämpfter Hinweistext (z. B. „stoppen mit Esc im Chat“) */
  note?: boolean
  keyColor?: Color
  action?: () => void
}

/** Breite einer Keycap-Zeile (für Ausrichtung) */
export function keyRowWidth(items: readonly KeyItem[]): number {
  return items.reduce((n, k, i) => n + (k.note ? 0 : width(k.key) + 3) + width(k.label) + (i < items.length - 1 ? 2 : 0), 0)
}

export { tokens }
