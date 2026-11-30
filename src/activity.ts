// Tool-Aufruf → Tätigkeit in Worten. Keine rohen Befehle in der Anzeige.
// Ein fester Satz Bezeichnungen, überall gleich.
// Tool-Namen laut OpenCode 2.4.1: read, grep, glob, context, edit, write, patch, shell,
// subagent, todowrite, question (+ MCP-Tools, + eigene wie `report`). Eingaben sind in den
// Typen nur JsonValue, deshalb defensiv lesen.
import { basename } from "./format.ts"

export type ActivityKind = "read" | "search" | "write-report" | "write-code" | "build" | "test" | "lint" | "git" | "shell" | "delegate" | "report" | "think"

export interface Activity {
  readonly kind: ActivityKind
  /** Langform, z. B. "sucht Informationen" */
  readonly activity: string
  /** Kurzform für Chips: immer die ersten Wörter der Langform, z. B. "sucht" */
  readonly short: string
  /** Ziel: Dateiname unter .agent-work/, Agent-Name oder Werkzeug (xcodebuild, swiftlint) */
  readonly target?: string
}

type Input = Record<string, unknown> | undefined

const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)

export const AGENT_WORK = ".agent-work"

export function isAgentWorkPath(p: string): boolean {
  return p.split(/[\\/]+/).includes(AGENT_WORK)
}

/** Dateipfade aus einer Tool-Eingabe (read/edit/write/patch). */
export function toolPaths(input: Input): string[] {
  if (!input || typeof input !== "object") return []
  const out = new Set<string>()
  for (const key of ["filePath", "path", "file_path", "file", "filename", "target"]) {
    const v = str(input[key])
    if (v) out.add(v)
  }
  for (const key of ["files", "changes", "patches", "edits", "operations"]) {
    const list = input[key]
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (typeof item === "string") out.add(item)
      else if (item && typeof item === "object") {
        const o = item as Record<string, unknown>
        for (const k of ["path", "filePath", "file", "movePath"]) {
          const v = str(o[k])
          if (v) out.add(v)
        }
      }
    }
  }
  for (const key of ["patchText", "patch", "diff", "input", "content"]) {
    const text = str(input[key])
    if (!text?.includes("*** ")) continue
    for (const m of text.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)) out.add(m[1]!.trim())
    for (const m of text.matchAll(/^\*\*\* Move to: (.+)$/gm)) out.add(m[1]!.trim())
  }
  return [...out]
}

export function shellCommand(input: Input): string {
  if (!input) return ""
  for (const key of ["command", "cmd", "script", "commandLine"]) {
    const v = input[key]
    if (typeof v === "string") return v
    if (Array.isArray(v)) return v.filter((x) => typeof x === "string").join(" ")
  }
  return ""
}

function delegateTarget(input: Input): string | undefined {
  if (!input) return undefined
  for (const key of ["agent", "subagent_type", "subagent", "agentID", "agent_id", "name"]) {
    const v = str(input[key])
    if (v) return v
  }
  return undefined
}

export const THINKING: Activity = { kind: "think", activity: "denkt nach", short: "denkt nach" }

const SEARCH_TOOLS = new Set(["read", "grep", "glob", "list", "ls", "context", "codesearch", "websearch", "webfetch", "lsp", "skill"])
const WRITE_TOOLS = new Set(["edit", "write", "patch", "apply_patch", "multiedit"])
const SHELL_TOOLS = new Set(["shell", "bash", "execute"])
const DELEGATE_TOOLS = new Set(["subagent", "task"])

export function describeTool(name: string, input: Input): Activity {
  const n = name.toLowerCase()

  if (WRITE_TOOLS.has(n)) {
    const paths = toolPaths(input)
    const report = paths.find(isAgentWorkPath)
    if (report) return { kind: "write-report", activity: "schreibt Bericht", short: "schreibt Bericht", target: basename(report) }
    return { kind: "write-code", activity: "schreibt Code", short: "schreibt Code", target: paths[0] ? basename(paths[0]) : undefined }
  }

  if (n === "read") return { kind: "read", activity: "sucht Informationen", short: "sucht", target: toolPaths(input)[0] }

  if (SEARCH_TOOLS.has(n)) return { kind: "search", activity: "sucht Informationen", short: "sucht" }

  if (SHELL_TOOLS.has(n)) return describeShell(shellCommand(input))

  if (DELEGATE_TOOLS.has(n)) {
    const agent = delegateTarget(input)
    return { kind: "delegate", activity: agent ? `delegiert an ${agent}` : "delegiert", short: "delegiert", target: agent }
  }

  if (n === "report") return { kind: "report", activity: "veröffentlicht Report", short: "veröffentlicht" }
  // Planen und Rückfragen sind keine eigene Tätigkeit in der Tabelle: zählt als „denkt nach“
  // (eine offene Frage zeigt ohnehin „wartet auf deine Antwort“).
  if (n === "todowrite" || n === "todoread" || n === "todo" || n === "question") return THINKING

  // MCP-Tools (z. B. xcodebuild-Server): nur grob nach Namen einordnen
  if (/xcode|build|sim/.test(n)) {
    if (/test/.test(n)) return { kind: "test", activity: "testet", short: "testet", target: name }
    if (/build|run|launch/.test(n)) return { kind: "build", activity: "baut die App", short: "baut", target: name }
  }
  if (/lint/.test(n)) return { kind: "lint", activity: "prüft Stil", short: "prüft Stil" }

  // MCP-Lesezugriffe und Unbekanntes
  return { kind: "search", activity: "sucht Informationen", short: "sucht" }
}

export function describeShell(cmd: string): Activity {
  const c = cmd.replace(/\s+/g, " ")
  if (/\bxcodebuild\b/.test(c)) {
    if (/\b(test|test-without-building|build-for-testing)\b/.test(c)) return { kind: "test", activity: "testet", short: "testet", target: "xcodebuild" }
    return { kind: "build", activity: "baut die App", short: "baut", target: "xcodebuild" }
  }
  if (/\bswift\s+test\b/.test(c)) return { kind: "test", activity: "testet", short: "testet", target: "swift test" }
  if (/\bswift\s+build\b/.test(c)) return { kind: "build", activity: "baut die App", short: "baut", target: "swift build" }
  if (/\bswiftlint\b/.test(c)) return { kind: "lint", activity: "prüft Stil", short: "prüft Stil", target: "swiftlint" }
  if (/\bswift-format\b/.test(c)) return { kind: "lint", activity: "prüft Stil", short: "prüft Stil", target: "swift-format" }
  if (/(^|[;&|(]\s*|\s)git\s/.test(` ${c}`)) return { kind: "git", activity: "prüft Änderungen", short: "prüft Änderungen" }
  return { kind: "shell", activity: "arbeitet im Terminal", short: "arbeitet" }
}

/** Freigabe-Aktion in Worten (ohne Ressourcen/Befehl). */
export function permissionLabel(action: string): string {
  const a = action.toLowerCase()
  if (a === "shell" || a === "bash" || a === "execute") return "Shell-Befehl"
  if (a === "edit" || a === "write" || a === "patch") return "Datei ändern"
  if (a === "read") return "Datei lesen"
  if (a === "external_directory") return "Ordner außerhalb des Projekts"
  if (a === "webfetch" || a === "websearch") return "Webzugriff"
  if (a === "subagent" || a === "task") return "Subagent starten"
  return action
}
