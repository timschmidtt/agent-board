/** @jsxImportSource @opentui/solid */
// Agent-Spalte: Session-Panel rechts (Slot session.panel, presentation "panel"). Vorlage
// docs/images/agent-column.png. Solange sie offen ist, blendet OpenCode seine Sidebar aus;
// die Spalte zeigt deshalb alles, was die Sidebar hat: Titel, Chat | Board, Agents (dieselbe
// Komponente, breiter), Kontext, MCP, Todo und den Fuß mit „Kontext gesamt“.
//
// Breite: OpenCodes Trenner links ziehen; OpenCode merkt sie (Storage „layout“, paneWidth, geteilt
// mit dem Terminal-Pane), Doppelklick setzt sie zurück. Unter 108 Spalten würde OpenCode jedes Panel
// als Vollbild zeigen – dann schließt sich die Spalte und die normale Sidebar bleibt.
import type { Plugin } from "@opencode/plugin/tui"
import { homedir } from "node:os"
import { createEffect, createMemo, Index, Show } from "solid-js"
import type { App } from "./app.ts"
import { contextSectionLines, locationText, mcpLines, MIN_SPLIT_WIDTH, todoLines, todosOf, WIDTH_HINT } from "./columnLines.ts"
import { clipSegs, ctxPercent, Line, seg, type Seg } from "./common.tsx"
import { Sidebar } from "./Sidebar.tsx"
import { footerLines } from "./sidebarLines.ts"

type PanelInput = Parameters<Extract<Plugin.Context["ui"]["slot"] extends (c: infer C) => unknown ? C : never, { append: "session.panel" }>["render"]>[0]

const safe = <T,>(fn: () => T, fallback: T): T => {
  try {
    return fn()
  } catch {
    return fallback
  }
}

export function Column(props: { app: App; panel: PanelInput }) {
  const app = props.app
  const ctx = app.ctx
  // Rand: links 2, rechts 2 + 1 Spalte Scrollbar-Reserve (wie OpenCodes Sidebar)
  const w = () => Math.max(20, (props.panel.width ?? 60) - 5)
  const sid = () => props.panel.sessionID
  const info = createMemo(() => safe(() => ctx.data.session.get(sid()), undefined))
  const snap = createMemo(() => app.snapshot(sid()))

  // Zu schmal: OpenCode macht das Panel zum Vollbild – dann lieber die normale Sidebar
  createEffect(() => {
    if (props.panel.presentation === "fullscreen" && app.termWidth() < MIN_SPLIT_WIDTH) app.closeColumn()
  })

  const title = createMemo((): Seg[] => clipSegs([seg(info()?.title || "Session", app.theme().t1, { bold: true })], w()))

  const sections = createMemo((): Seg[][] => {
    const th = app.theme()
    const out: Seg[][] = []
    const push = (lines: Seg[][]) => {
      if (!lines.length) return
      out.push([], ...lines)
    }
    // Kontext der gezeigten Session (wie OpenCodes Kontext-Abschnitt), Kosten falls > 0
    const e = snap()?.entries.find((x) => x.id === sid())
    const cost = safe(() => ctx.data.session.cost(sid()), 0)
    push(contextSectionLines(e && e.context > 0 ? { tokens: e.context, percent: ctxPercent(e) } : undefined, cost, w(), th))
    push(mcpLines(safe(() => ctx.data.location.mcp.server.list(info()?.location), undefined) ?? [], w(), th))
    const messages = safe(() => ctx.data.session.message.list(sid()), [])
    push(todoLines(todosOf(messages as never, info()?.revert?.messageID), w(), th))
    return out
  })

  const footer = createMemo((): Seg[][] => {
    const th = app.theme()
    const s = snap()
    const lines: Seg[][] = s ? footerLines(s, w(), app.now(), th, app.throughput(sid())) : []
    const vcs = safe(() => ctx.data.location.vcs.info(info()?.location), undefined)
    const loc = locationText(
      info()?.location?.directory,
      vcs?.branch?.current,
      safe(() => homedir(), ""),
    )
    if (loc) lines.push(clipSegs([seg(loc, th.t3)], w()))
    lines.push([], clipSegs([seg(WIDTH_HINT, th.t3)], w()))
    return lines
  })

  return (
    <box flexDirection="column" flexGrow={1} minHeight={0} paddingLeft={2} paddingRight={3} paddingTop={1} backgroundColor={app.theme().panel}>
      <scrollbox flexGrow={1} minHeight={0}>
        <box flexDirection="column">
          <Line segs={title()} />
          <Line segs={[seg(" ")]} />
          <Show when={snap()} fallback={<Line segs={[seg("Noch keine Agents", app.theme().t3)]} />}>
            <Sidebar app={app} sessionID={sid()} onEscape={() => app.focusChat()} />
          </Show>
          <Index each={sections()}>{(l) => <Line segs={l().length ? l() : [seg(" ")]} />}</Index>
        </box>
      </scrollbox>
      <box flexDirection="column" flexShrink={0} paddingBottom={1}>
        <Index each={footer()}>{(l) => <Line segs={l().length ? l() : [seg(" ")]} />}</Index>
      </box>
    </box>
  )
}
