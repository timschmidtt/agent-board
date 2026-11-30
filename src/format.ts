// Reine Formatierungs-Helfer (keine Abhängigkeiten, gut testbar).
import { fmt, fmtDuration, percent } from "./tokens.ts"

/** Spaltenbreite eines Strings im Terminal (CJK/Emoji = 2, Steuerzeichen = 0). */
export function width(s: string): number {
  let w = 0
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    if (c < 32 || (c >= 0x7f && c < 0xa0) || (c >= 0x300 && c <= 0x36f)) continue
    if (
      (c >= 0x1100 && c <= 0x115f) ||
      (c >= 0x2e80 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe30 && c <= 0xfe4f) ||
      (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) ||
      (c >= 0x1f300 && c <= 0x1f64f) ||
      (c >= 0x1f900 && c <= 0x1f9ff) ||
      (c >= 0x20000 && c <= 0x3fffd)
    )
      w += 2
    else w += 1
  }
  return w
}

/** Kürzt auf max Spalten, mit "…" am Ende. */
export function clip(s: string, max: number): string {
  if (max <= 0) return ""
  if (width(s) <= max) return s
  let out = ""
  let w = 0
  for (const ch of s) {
    const cw = width(ch)
    if (w + cw > max - 1) break
    out += ch
    w += cw
  }
  return `${out}…`
}

export function padEnd(s: string, n: number): string {
  const w = width(s)
  return w >= n ? s : s + " ".repeat(n - w)
}

export function padStart(s: string, n: number): string {
  const w = width(s)
  return w >= n ? s : " ".repeat(n - w) + s
}

/** Zahlenformat überall gleich (Definition und Tests in tokens.ts). */
export const tokens = fmt

/** Kontextstufe: bis 69 % normal, ab 70 % Warnung (gelb), ab 85 % kritisch (rot), ohne Wert unbekannt. */
export type ContextLevel = "unknown" | "normal" | "warn" | "critical"

export function contextLevel(pct: number | undefined): ContextLevel {
  if (pct === undefined || !Number.isFinite(pct)) return "unknown"
  if (pct >= 85) return "critical"
  if (pct >= 70) return "warn"
  return "normal"
}

/** ms → "3:41" bzw. "1:02:05" (über fmtDuration) */
export function duration(ms: number): string {
  return fmtDuration(ms / 1000)
}

/** Uhrzeit "11:04" */
export function clockHM(ts: number): string {
  const d = new Date(ts)
  return [d.getHours(), d.getMinutes()].map((v) => String(v).padStart(2, "0")).join(":")
}

/** Uhrzeit "11:04:12" */
export function clock(ts: number): string {
  const d = new Date(ts)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((v) => String(v).padStart(2, "0")).join(":")
}

export { percent }

export const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

/** Erste nicht-leere Zeile, Markdown-Präfixe entfernt, gekürzt. */
export function firstLine(text: string | undefined, max = 40): string {
  if (!text) return ""
  const line =
    text
      .split("\n")
      .map((l) => l.replace(/^[#>*\-\s]+/, "").trim())
      .find((l) => l.length > 0) ?? ""
  return clip(line, max)
}

export function basename(p: string): string {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"))
  return i >= 0 ? p.slice(i + 1) : p
}
