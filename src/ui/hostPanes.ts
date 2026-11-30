// Zustand der rechten Seite von OpenCode (Terminal-Pane), soweit die Plugin-API ihn verrät.
//
// OpenCode 2.4.1 (Session-Layout): Session-Panel und Terminal-Pane teilen sich die rechte Seite und
// schließen sich gegenseitig. Ob ein Terminal offen ist, steht nicht in ctx.data; die Host-Befehle
// verraten es aber: „terminal.toggle“ heißt dann „Hide terminal pane“, „terminal.close“ ist
// nur dann aktiv. Nichts davon wird ausgelöst – nur gelesen.
// Die Titel-Prüfung ist bewusst nachlässig (Groß-/Kleinschreibung, Wortabstand): sie ist an
// englische Host-Titel gekoppelt (getestet mit OpenCode 2.4.1). Passen die Titel nicht, greift
// der Fallback über „terminal.close“.enabled; ist auch der nutzlos, liefern wir undefined und
// der Aufrufer behandelt den Zustand als „unbekannt“ statt falsch.
import type { Plugin } from "@opencode/plugin/tui"

type Cmd = { id?: string; title?: string; enabled?: boolean | (() => boolean) }

/** true = Terminal-Pane offen, false = zu, undefined = nicht erkennbar (Terminals nicht verfügbar). */
export function terminalPaneOpenFrom(cmds: readonly Cmd[]): boolean | undefined {
  const toggle = cmds.find((c) => c.id === "terminal.toggle")
  const close = cmds.find((c) => c.id === "terminal.close")
  const title = toggle?.title?.toLowerCase() ?? ""
  if (/hide\b.*terminal/.test(title)) return true
  if (/show\b.*terminal/.test(title)) return false
  if (close) {
    const en = typeof close.enabled === "function" ? close.enabled() : close.enabled
    if (en !== undefined) return en !== false
  }
  return undefined
}

export function terminalPaneOpen(ctx: Plugin.Context): boolean | undefined {
  try {
    return terminalPaneOpenFrom(ctx.keymap.commands() as readonly Cmd[])
  } catch {
    return undefined
  }
}

/** Für den Debug-Report: was die Terminal-/Pane-Befehle gerade melden */
export function hostPaneDebug(ctx: Plugin.Context): unknown {
  try {
    return (ctx.keymap.commands() as readonly Cmd[]).filter((c) => c.id && /^(terminal|pane)\./.test(c.id)).map((c) => ({ id: c.id, title: c.title, enabled: typeof c.enabled === "function" ? c.enabled() : c.enabled }))
  } catch (error) {
    return String(error)
  }
}
