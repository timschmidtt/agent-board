/** @jsxImportSource @opentui/solid */
// OpenCode-V2-TUI-Plugin „agent-board“: zeigt, welche Agents in der Session arbeiten,
// wie voll ihr Kontext ist und was sie gerade tun. Nur lesend.
import { Plugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "@opentui/solid"
import { createEffect, onCleanup, Show } from "solid-js"
import { readOptions } from "./src/config.ts"
import { createDemoSource } from "./src/demo.ts"
import { createClock } from "./src/model.ts"
import { createTrackerSource } from "./src/tracker.ts"
import type { Source } from "./src/types.ts"
import { COLUMN, createApp, PANEL, TOGGLE_ID } from "./src/ui/app.ts"
import { Column } from "./src/ui/Column.tsx"
import { ComposerStatus } from "./src/ui/Composer.tsx"
import { shouldAutoOpen } from "./src/ui/columnLines.ts"
import { terminalPaneOpen } from "./src/ui/hostPanes.ts"
import { Panel } from "./src/ui/Panel.tsx"
import { Sidebar, SidebarFooter } from "./src/ui/Sidebar.tsx"

export default Plugin.define({
  id: "agent-board",
  setup(ctx) {
    const options = readOptions(ctx.options)
    const clock = createClock()
    const source: Source = options.demo ? createDemoSource(options, clock.setActive) : createTrackerSource(ctx, options, clock.setActive)
    const app = createApp({ ctx, options, source, frame: clock.frame, now: clock.now })
    const disposers: (() => void)[] = []

    // Tasten: eigene Komponente im app-Slot, damit der Layer mit dem Plugin lebt und stirbt.
    disposers.push(
      ctx.ui.slot({
        append: "app",
        render: () => {
          // Fensterbreite für die 108-Spalten-Grenze der Agent-Spalte
          const dims = useTerminalDimensions()
          createEffect(() => app.setTermWidth(dims().width))

          // Agent-Spalte automatisch öffnen: nur beim ersten Betreten einer Session, ab 108 Spalten,
          // nie wenn rechts ein Terminal-Pane offen ist (das Plugin schließt kein Terminal).
          // Gemerkt in ctx.storage.memory (übersteht Hot Reload, nicht den Neustart).
          const [seen, setSeen] = ctx.storage.memory<{ ids: string[] }>("column-seen", { initial: { ids: [] } })
          let pending: ReturnType<typeof setTimeout> | undefined
          const check = () => {
            let route: ReturnType<typeof ctx.ui.router.current>
            try {
              route = ctx.ui.router.current()
            } catch {
              return
            }
            if (route.type !== "session" || seen.ids.includes(route.sessionID)) return
            const id = route.sessionID
            setSeen((d) => void d.ids.push(id))
            if (pending) clearTimeout(pending)
            // kurz warten: OpenCode lädt den Terminal-Zustand der Session erst nach
            pending = setTimeout(() => {
              pending = undefined
              const now = ctx.ui.router.current()
              if (now.type !== "session" || now.sessionID !== id) return
              const ok = shouldAutoOpen({
                column: options.column,
                firstVisit: true,
                width: app.termWidth(),
                terminalOpen: terminalPaneOpen(ctx),
                panelOpen: app.boardOpen() || app.columnOpen(),
              })
              if (ok) app.openColumn({ auto: true })
            }, 600)
          }
          createEffect(check)
          const timer = setInterval(check, 1000)
          onCleanup(() => {
            clearInterval(timer)
            if (pending) clearTimeout(pending)
          })

          ctx.keymap.layer(() => ({
            mode: "global",
            commands: [
              {
                id: TOGGLE_ID,
                title: "Agent-Board ein/aus",
                group: "Agent-Board",
                bind: options.key,
                palette: true,
                run: () => app.toggleBoard(),
              },
              {
                id: "agent-board.column.toggle",
                title: "Agent-Spalte ein/aus",
                group: "Agent-Board",
                bind: options.columnKey,
                palette: true,
                run: () => app.toggleColumn(),
              },
              // Debug: Token-Rohdaten nach ~/OpenCode-Reports/ (nur mit AGENT_BOARD_DEBUG=1)
              ...(options.debug ? [{ id: "agent-board.debug.tokens", title: "Agent-Board: Token-Report schreiben", group: "Agent-Board", bind: "<leader>d", palette: true as const, run: () => app.writeReport() }] : []),
            ],
          }))
          return null
        },
      }),
    )

    // Board + Detailansicht als Vollbild-Panel der Session
    disposers.push(
      ctx.ui.slot({
        append: "session.panel",
        render: (panel) => (
          <>
            <Show when={panel.name === PANEL}>
              <Panel app={app} panel={panel} />
            </Show>
            <Show when={panel.name === COLUMN}>
              <Column app={app} panel={panel} />
            </Show>
          </>
        ),
      }),
    )

    // Über dem Eingabefeld, links: wie viele Subagents gerade laufen/warten (leer, wenn keiner)
    if (options.composer) {
      disposers.push(
        ctx.ui.slot({
          prepend: "session.composer.top",
          render: (input) => <ComposerStatus app={app} sessionID={input.sessionID} />,
        }),
      )
    }

    if (options.sidebar) {
      disposers.push(
        ctx.ui.slot({
          prepend: "sidebar.content",
          render: (input) => <Sidebar app={app} sessionID={input.sessionID} />,
        }),
        ctx.ui.slot({
          prepend: "sidebar.footer",
          render: (input) => <SidebarFooter app={app} sessionID={input.sessionID} />,
        }),
      )
    }

    return () => {
      for (const d of disposers.splice(0)) {
        try {
          d()
        } catch {
          // schon entfernt
        }
      }
      source.dispose()
      clock.dispose()
    }
  },
})
