// Agent-Spalte (Session-Panel rechts, Vorlage docs/images/agent-column.png): reine Bausteine.
// Kontext, MCP und Todo wie OpenCodes eingebaute Sidebar-Abschnitte (feature-plugins/sidebar/*),
// die nur die öffentliche Plugin-API nutzen – im Panel ist OpenCodes Sidebar ausgeblendet.
import { PALETTE } from "../config.ts"
import { fmt } from "../tokens.ts"
import { clipSegs, seg, spread, type Seg, type Theme } from "./segs.ts"

/** Ab dieser Breite teilt OpenCode die Session (sonst wird jedes Panel Vollbild). */
export const MIN_SPLIT_WIDTH = 108

/** Soll die Agent-Spalte jetzt automatisch aufgehen? */
export function shouldAutoOpen(s: {
  column: "sidebar" | "panel"
  firstVisit: boolean
  width: number
  /** true = Terminal-Pane offen, undefined = nicht erkennbar */
  terminalOpen: boolean | undefined
  /** irgendein Panel dieses Plugins offen (Board oder Spalte) */
  panelOpen: boolean
}): boolean {
  return s.column === "panel" && s.firstVisit && s.width >= MIN_SPLIT_WIDTH && s.terminalOpen !== true && !s.panelOpen
}

/** Warum die Taste die Spalte nicht öffnet (undefined = darf öffnen). */
export function openBlocked(s: { width: number; terminalOpen: boolean | undefined }): string | undefined {
  if (s.terminalOpen === true) return "Terminal-Pane ist offen – die Agent-Spalte schließt es nicht (erst ctrl+x t)"
  if (s.width < MIN_SPLIT_WIDTH) return `Fenster unter ${MIN_SPLIT_WIDTH} Spalten – die Sidebar bleibt`
  return undefined
}

/** „Kontext                 33k · 25 %“ (+ Kosten, falls > 0) für die gezeigte Session */
export function contextSectionLines(ctx: { tokens: number; percent?: number } | undefined, cost: number, w: number, th: Theme): Seg[][] {
  if (!ctx && !(cost > 0)) return []
  const right = ctx ? `${fmt(ctx.tokens)}${ctx.percent !== undefined ? ` · ${ctx.percent} %` : ""}` : ""
  const out: Seg[][] = [spread([seg("Kontext", th.t1, { bold: true })], [seg(right, th.t2)], w)]
  if (cost > 0) out.push(clipSegs([seg(`${new Intl.NumberFormat("de-DE", { style: "currency", currency: "USD" }).format(cost)} ausgegeben`, th.t3)], w))
  return out
}

export interface McpLike {
  readonly name: string
  readonly title?: string
  readonly status: { readonly status: string }
}

const MCP_TEXT: Record<string, string> = { connected: "Connected", pending: "Connecting", failed: "Error", disabled: "Disabled", needs_auth: "Sign in" }

/** „MCP“ und je Server „• name           Connected“ (Farben wie OpenCode) */
export function mcpLines(servers: readonly McpLike[], w: number, th: Theme): Seg[][] {
  if (!servers.length) return []
  const dot = (st: string) => (st === "connected" ? PALETTE.green : st === "failed" ? PALETTE.red : st === "needs_auth" ? PALETTE.amber : th.t3)
  return [[seg("MCP", th.t1, { bold: true })], ...servers.map((s) => spread([seg("•", dot(s.status.status)), seg(" "), seg(s.title || s.name, th.t1)], [seg(MCP_TEXT[s.status.status] ?? s.status.status, s.status.status === "failed" ? PALETTE.red : th.t3)], w))]
}

export interface Todo {
  readonly content: string
  readonly status: string
}

type ToolPartLike = { type: string; name?: string; state?: { status?: string; input?: unknown } }
type MsgLike = { id: string; type: string; content?: readonly ToolPartLike[] }

/** Todos wie OpenCode: letzter abgeschlossener todowrite-Aufruf vor der Revert-Grenze. */
export function todosOf(messages: readonly MsgLike[], revertID?: string): Todo[] {
  const cut = revertID ? messages.findIndex((m) => m.id === revertID) : -1
  const upto = cut === -1 ? messages.length : cut
  let last: ToolPartLike | undefined
  for (let i = 0; i < upto; i++) {
    const m = messages[i]!
    if (m.type !== "assistant") continue
    for (const p of m.content ?? []) if (p.type === "tool" && p.name === "todowrite" && p.state?.status === "completed") last = p
  }
  const todos = (last?.state?.input as { todos?: unknown } | undefined)?.todos
  if (!Array.isArray(todos)) return []
  return todos.filter((t): t is { content: string; status?: string } => !!t && typeof t === "object" && typeof (t as { content?: unknown }).content === "string").map((t) => ({ content: t.content, status: typeof t.status === "string" ? t.status : "pending" }))
}

const TODO_MARK: Record<string, string> = { completed: "[✓]", in_progress: "[•]", cancelled: "[✗]" }

/** „Todo“ und je Eintrag „[ ] Text“ (in Arbeit gelb, abgebrochen gedämpft) */
export function todoLines(todos: readonly Todo[], w: number, th: Theme): Seg[][] {
  if (!todos.length) return []
  const open = todos.filter((t) => t.status === "pending" || t.status === "in_progress").length
  return [
    [seg("Todo", th.t1, { bold: true }), seg(open ? `  ${open} offen` : "", th.t3)],
    ...todos.map((t) => {
      const fg = t.status === "in_progress" ? PALETTE.amber : th.t3
      return clipSegs([seg(`${TODO_MARK[t.status] ?? "[ ]"} `, fg), seg(t.content, t.status === "completed" || t.status === "cancelled" ? th.t3 : th.t2)], w)
    }),
  ]
}

/** „~/dev/shop-web:main“ */
export function locationText(directory: string | undefined, branch: string | undefined, home: string): string {
  if (!directory) return ""
  const dir = home && directory.startsWith(home) ? `~${directory.slice(home.length)}` : directory
  return branch ? `${dir}:${branch}` : dir
}

export const WIDTH_HINT = "Breite: Trenner ziehen · Doppelklick = Standard"
