/** @jsxImportSource @opentui/solid */
// Vollbild-Panel (Slot session.panel): Board mit Liste und Detailspalte samt Tasten.
// Eine Tastenbelegung für alles: ↑↓ wählen, Enter (nur schmal) Details, o Session, x stoppen,
// h ausblenden, c ID kopieren, f nur aktive, p ganzer Auftrag, Esc zurück.
import type { Plugin } from "@opencode/plugin/tui"
import { createEffect, createMemo, onMount } from "solid-js"
import { isActive } from "../model.ts"
import type { App } from "./app.ts"
import { visibleAgents } from "../derive.ts"
import { Board } from "./Board.tsx"

type PanelInput = Parameters<Extract<Plugin.Context["ui"]["slot"] extends (c: infer C) => unknown ? C : never, { append: "session.panel" }>["render"]>[0]

export function Panel(props: { app: App; panel: PanelInput }) {
  const app = props.app
  const width = () => Math.max(40, props.panel.width ?? 120)
  const snap = createMemo(() => app.snapshot(props.panel.sessionID))
  const entries = createMemo(() => {
    const all = snap()?.entries ?? []
    return app.onlyActive() ? all.filter((e) => e.isRoot || isActive(e.state)) : all
  })
  // ↑↓ nur über Agents: Haupt-Agent, dann je Gruppe (zugeklappt = ein Eintrag)
  const nav = createMemo(() => visibleAgents(entries(), app.collapsedGroups()))
  const index = createMemo(() =>
    Math.max(
      0,
      nav().findIndex((e) => e.id === app.selected()),
    ),
  )
  const current = createMemo(() => entries().find((e) => e.id === app.selected()) ?? nav()[0])

  createEffect(() => app.setPanelWidth(width()))
  createEffect(() => app.setBoardRoot(snap()?.rootID))
  // ganz fertige Gruppen klappen nach einer Minute zu, auch wenn die Uhr dann steht
  createEffect(() => app.options.autoHide && app.armFold(snap()?.entries ?? []))
  // Auswahl gültig halten
  createEffect(() => {
    const list = entries()
    if (list.length && !list.some((e) => e.id === app.selected())) app.setSelected(nav()[0]?.id ?? list[0]!.id)
  })

  onMount(() => {
    try {
      props.panel.focus()
    } catch {
      // Host verwaltet den Fokus
    }
  })

  const move = (delta: number) => {
    app.cancelStop()
    const list = nav()
    if (!list.length) return
    const i = Math.min(list.length - 1, Math.max(0, index() + delta))
    if (list[i]!.id !== app.selected()) app.setShowPrompt(false)
    app.setSelected(list[i]!.id)
  }

  const cmd = (id: string, title: string, bind: string, run: () => void) => ({ id: `agent-board.${id}`, title: `Agent-Board: ${title}`, group: "Agent-Board", bind, run })
  // Tasten nur, solange das Panel offen ist (Layer stirbt mit der Komponente).
  // Hohe Priorität, damit Esc nicht als session.interrupt beim Host landet.
  app.ctx.keymap.layer(() => ({
    mode: "global",
    priority: 100,
    commands: [
      cmd("up", "Agent davor", "up", () => move(-1)),
      cmd("down", "Agent danach", "down", () => move(1)),
      cmd("enter", "Details (schmales Terminal)", "return", () => {
        if (app.narrow() && current()) app.setView("detail")
      }),
      cmd("session", "Session des Agents öffnen", "o", () => current() && app.openSession(current()!.id)),
      cmd("stop", "Agent stoppen", "x", () => app.stopKey(current())),
      cmd("hide", "in der Sidebar ausblenden", "h", () => app.hideKey(current(), "board")),
      cmd("copy", "Session-ID kopieren", "c", () => current() && app.copySessionID(current()!.id)),
      cmd("group", "Gruppe auf/zu", "space", () => current() && app.toggleGroupOf(current()!)),
      cmd("filter", "nur aktive", "f", () => app.toggleOnlyActive()),
      cmd("prompt", "ganzen Auftrag zeigen", "p", () => app.setShowPrompt((v) => !v)),
      cmd("back", "zurück", "escape,q", () => app.back()),
    ],
  }))

  return (
    <box {...(app.options.debug ? app.click("Panel (Hintergrund)", () => {}) : {})} flexDirection="column" flexGrow={1} minHeight={0} paddingTop={1} backgroundColor={app.theme().surface}>
      <Board app={app} snap={snap()} entries={entries()} selected={current()} width={width()} collapsed={app.collapsedGroups()} />
    </box>
  )
}
