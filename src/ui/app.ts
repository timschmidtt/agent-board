// UI-Zustand und Aktionen, die Sidebar, Board und Detailansicht teilen.
import type { Plugin } from "@opencode/plugin/tui"
import type { MouseEvent } from "@opentui/core"
import { createSignal, type Accessor, type Setter } from "solid-js"
import { copyText } from "../clipboard.ts"
import { writeTokenReport } from "../report.ts"
import { openBlocked } from "./columnLines.ts"
import { hostPaneDebug, terminalPaneOpen } from "./hostPanes.ts"
import type { Options } from "../config.ts"
import { autoCollapsedGroups, effectiveCollapsed, groupNameOf, nextFoldAt } from "../derive.ts"
import { isActive } from "../model.ts"
import type { AgentEntry, BoardSnapshot, Source } from "../types.ts"
import { PALETTE } from "../config.ts"
import type { Theme } from "./common.tsx"
import { type Recording, type ThroughputView, viewFromJSON } from "../throughput.ts"
import { SIDEBAR_WIDTH } from "./sidebarLines.ts"
import { linesText, throughputLines } from "./throughputLines.ts"

export const PANEL = "agent-board"
/** Agent-Spalte: Session-Panel rechts (presentation "panel"), Breite per Trenner, von OpenCode gemerkt */
export const COLUMN = "agent-board.column"
export const TOGGLE_ID = "agent-board.toggle"

/** Board: Liste (mit Detailspalte ab 110 Spalten) oder, bei schmalem Terminal, Details als Vollansicht */
export type View = "list" | "detail"

/** Beide Maus-Handler eines klickbaren Elements; als Props auf box/text verteilen. */
export interface ClickHandlers {
  readonly onMouseDown: (event: MouseEvent) => void
  readonly onMouseUp: (event: MouseEvent) => void
}

export interface App {
  readonly ctx: Plugin.Context
  readonly options: Options
  readonly source: Source
  readonly frame: Accessor<number>
  readonly now: Accessor<number>
  readonly theme: () => Theme
  readonly view: Accessor<View>
  readonly setView: Setter<View>
  readonly selected: Accessor<string | undefined>
  readonly setSelected: Setter<string | undefined>
  /** Board: nur aktive Agents (Taste f, gemerkt in ctx.storage) */
  readonly onlyActive: Accessor<boolean>
  toggleOnlyActive(): void
  /** Sidebar/Agent-Spalte: fertige Agents nach einer Minute einklappen (Taste f; Start: options.autoHide) */
  readonly compact: Accessor<boolean>
  toggleCompact(): void
  /**
   * Uhr fürs Einklappen: `now`, aber auch dann aktuell, wenn nichts mehr läuft (die Uhr steht dann).
   * `armFold(entries)` stellt einen einmaligen Weck-Timer auf den nächsten Ablauf der Minute.
   */
  foldNow(): number
  armFold(entries: readonly AgentEntry[]): void
  /** Details: vollen Auftrag zeigen (Taste p) */
  readonly showPrompt: Accessor<boolean>
  readonly setShowPrompt: Setter<boolean>
  /** aufgeklappte Sidebar-Einträge */
  readonly expanded: Accessor<ReadonlySet<string>>
  toggleExpanded(id: string): void
  /** in der Sidebar ausgeblendete (fertige) Agents, gemerkt in ctx.storage; im Board und in den Summen bleiben sie */
  readonly hidden: Accessor<ReadonlySet<string>>
  hide(id: string): void
  /** diese Agents wieder zeigen („N ausgeblendet · zeigen“ gilt nur für die eigene Session) */
  unhide(ids: readonly string[]): void
  /** Agent, für den gerade die Stopp-Rückfrage offen ist */
  readonly confirmStop: Accessor<string | undefined>
  /** Rückfrage öffnen (nur laufende/wartende Subagents, nie dev) */
  requestStop(entry: AgentEntry | undefined): void
  cancelStop(): void
  /** Rückfrage bestätigt: wirklich stoppen */
  confirmStopYes(): void
  /** x: Rückfrage öffnen bzw. (zweites x) bestätigen */
  stopKey(entry: AgentEntry | undefined): void
  /** h: fertigen/abgebrochenen Agent in der Sidebar ausblenden */
  hideKey(entry: AgentEntry | undefined, where: "sidebar" | "board"): void
  copySessionID(id: string): void
  /** Debug: Token-Report der aktuellen Session schreiben (ctrl+x d) */
  writeReport(): void
  openSession(id: string): void
  /**
   * Klick-Handler: reagiert auf Drücken *oder* Loslassen der linken Taste – je nachdem, was zuerst
   * ankommt – und nie doppelt. (Magazine nimmt onMouseUp; manche Terminals liefern nur eines davon.)
   */
  click(label: string, action: () => void): ClickHandlers
  /**
   * zugeklappte Gruppen im Board für die gerade gezeigte Session: von Hand zugeklappte (gemerkt in
   * ctx.storage) plus – mit autoHide – ganz fertige, sofern nicht von Hand aufgeklappt
   */
  collapsedGroups(): ReadonlySet<string>
  /** Session, deren Board gerade offen ist (Schlüssel für die gemerkten Gruppen) */
  setBoardRoot(rootID: string | undefined): void
  toggleGroup(name: string): void
  toggleGroupOf(entry: AgentEntry): void
  /** Board bei schmalem Terminal (unter 110 Spalten): Liste und Details nacheinander */
  narrow(): boolean
  setPanelWidth(w: number): void
  /** Esc im Board: Rückfrage abbrechen → Details-Vollansicht zur Liste → Board schließen */
  back(): void
  snapshot(sessionID: string | undefined): BoardSnapshot | undefined
  /** Durchsatz der Familie (eigener Takt, höchstens 2×/s) */
  throughput(sessionID: string | undefined): ThroughputView | undefined
  boardOpen(): boolean
  /** Agent-Spalte offen (in der aktuellen Session) */
  columnOpen(): boolean
  /** Agent-Spalte öffnen; `auto`: beim ersten Betreten (ohne Hinweis-Toast, wenn es nicht geht) */
  openColumn(opts?: { auto?: boolean }): boolean
  closeColumn(): void
  toggleColumn(): void
  /** Fokus zurück an den Chat (OpenCode-Befehl pane.focus.left) */
  focusChat(): void
  /** Breite des Terminals (für die 108-Spalten-Grenze) */
  termWidth(): number
  setTermWidth(w: number): void
  openBoard(detailID?: string): void
  closeBoard(): void
  toggleBoard(): void
  keyLabel(): string
}

/** Unter dieser Breite zeigt das Board keine Detailspalte (Enter öffnet die Details als Vollansicht). */
export const NARROW_WIDTH = 110

/** So viele von Hand ausgeblendete Agents merkt sich das Plugin höchstens (die ältesten fallen weg). */
const HIDDEN_MAX = 500

/** Wie lange nach einem ausgelösten Drücken das zugehörige Loslassen ignoriert wird. */
const UP_AFTER_DOWN_MS = 1000

export function createApp(input: { ctx: Plugin.Context; options: Options; source: Source; frame: Accessor<number>; now: Accessor<number> }): App {
  const { ctx } = input
  const [view, setView] = createSignal<View>("list")
  const [selected, setSelected] = createSignal<string | undefined>()
  const [compact, setCompact] = createSignal(input.options.autoHide)
  // Die Uhr (now) steht, solange kein Agent läuft – die letzten fertigen würden sonst nie eingeklappt
  const [wake, setWake] = createSignal(0)
  const foldNow = () => Math.max(input.now(), wake())
  let foldTimer: ReturnType<typeof setTimeout> | undefined
  let foldTimerAt = Number.POSITIVE_INFINITY
  const armFold = (entries: readonly AgentEntry[]) => {
    const at = nextFoldAt(entries, foldNow())
    if (at === undefined || at >= foldTimerAt) return
    if (foldTimer) clearTimeout(foldTimer)
    foldTimerAt = at
    foldTimer = setTimeout(
      () => {
        foldTimer = undefined
        foldTimerAt = Number.POSITIVE_INFINITY
        setWake(Date.now())
      },
      Math.max(0, at - Date.now()) + 50,
    )
  }
  const [showPrompt, setShowPrompt] = createSignal(false)
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set())
  const [confirmStop, setConfirmStop] = createSignal<string | undefined>()
  const [panelWidth, setPanelWidth] = createSignal(200)
  const [boardRoot, setBoardRoot] = createSignal<string | undefined>()
  // Dauerhaft (ctx.storage); ohne Storage nur im Speicher
  const persisted = <T extends object>(key: string, initial: T): readonly [() => T, (m: (d: T) => void) => void] => {
    try {
      const [state, mutate] = ctx.storage.store<T>(key, { initial })
      return [() => state, (m) => void mutate(m)]
    } catch {
      const [mem, setMem] = createSignal<T>(structuredClone(initial))
      return [
        mem,
        (m) =>
          setMem((cur) => {
            const next = structuredClone(cur)
            m(next)
            return next
          }),
      ]
    }
  }
  // Von Hand ausgeblendete Agents (Session-IDs sind eindeutig, daher eine flache Liste; die ältesten
  // fallen nach HIDDEN_MAX weg, damit der Stand nicht endlos wächst)
  const [hiddenState, setHiddenState] = persisted<{ ids: string[] }>("hidden", { ids: [] })
  const hidden = (): ReadonlySet<string> => new Set(hiddenState().ids)
  // Filter „nur aktive“ im Board
  const [prefs, setPrefs] = persisted<{ onlyActive: boolean }>("prefs", { onlyActive: false })
  const onlyActive = () => prefs().onlyActive === true
  // Gruppen pro Root-Session: von Hand zu- bzw. (gegen die Automatik) aufgeklappt.
  // `expanded` fehlt in Ständen von 0.1.0.
  type GroupState = { collapsed: Record<string, string[]>; expanded?: Record<string, string[]> }
  const [groups, setGroups] = persisted<GroupState>("groups", { collapsed: {}, expanded: {} })
  const manualGroups = (root: string) => ({ collapsed: groups().collapsed[root] ?? [], expanded: groups().expanded?.[root] ?? [] })
  const collapsedGroups = (): ReadonlySet<string> => {
    const root = boardRoot()
    if (!root) return new Set()
    const snap = input.options.autoHide ? snapshotOf(root) : undefined
    const auto = snap ? autoCollapsedGroups(snap.entries, foldNow()) : new Set<string>()
    return effectiveCollapsed(manualGroups(root), auto)
  }
  const toggleGroup = (name: string) => {
    const root = boardRoot()
    if (!root) return
    const closing = !collapsedGroups().has(name)
    const without = (list: readonly string[] | undefined) => (list ?? []).filter((n) => n !== name)
    setGroups((d) => {
      d.expanded ??= {}
      d.collapsed[root] = closing ? [...without(d.collapsed[root]), name] : without(d.collapsed[root])
      d.expanded[root] = closing ? without(d.expanded[root]) : [...without(d.expanded[root]), name]
    })
  }
  let lastDownFire = 0

  const toast = (message: string, variant: "info" | "success" | "warning" | "error" = "info") => {
    try {
      ctx.ui.toast.show({ message, variant, duration: 2500 })
    } catch {
      // Toast nicht verfügbar
    }
  }

  const theme = (): Theme => {
    // Flächen aus OpenCodes Theme (Sidebar = background.raised.base wie OpenCodes backgroundPanel),
    // Text- und Linienrollen aus der Vorlage
    const t = ctx.theme
    return {
      surface: t.background.base || PALETTE.surface,
      panel: t.background.raised.base || PALETTE.panel,
      raised: t.background.raised.high || PALETTE.raised,
      hair: PALETTE.hair,
      t1: PALETTE.t1,
      t2: PALETTE.t2,
      t3: PALETTE.t3,
      track: PALETTE.track,
    }
  }

  const [termWidth, setTermWidth] = createSignal(200)
  /** vor dem Board offen: Spalte bzw. Terminal-Pane – nach dem Schließen wiederherstellen */
  let afterBoard: "column" | "terminal" | undefined

  const currentPanel = () => {
    try {
      return ctx.ui.panel.current()?.name
    } catch {
      return undefined
    }
  }
  const columnOpen = () => currentPanel() === COLUMN

  const openColumn = (opts?: { auto?: boolean }) => {
    if (columnOpen()) return true
    const blocked = openBlocked({ width: termWidth(), terminalOpen: terminalPaneOpen(ctx) })
    if (blocked) {
      if (!opts?.auto) toast(`Agent-Spalte: ${blocked}`)
      return false
    }
    let ok = false
    try {
      ok = ctx.ui.panel.open(COLUMN, { presentation: "panel" })
    } catch {
      ok = false
    }
    if (!ok && !opts?.auto) toast("Agent-Spalte: nur in einer geöffneten Session verfügbar")
    return ok
  }
  const closeColumn = () => {
    try {
      if (columnOpen()) ctx.ui.panel.close()
    } catch {
      // schon zu
    }
  }

  const boardOpen = () => {
    try {
      return ctx.ui.panel.current()?.name === PANEL
    } catch {
      return false
    }
  }

  const openBoard = (detailID?: string) => {
    setShowPrompt(false)
    if (detailID) setSelected(detailID)
    setView("list")
    if (boardOpen()) return
    // Das Board belegt dasselbe Panel-Fach wie Spalte und Terminal-Pane: merken, was vorher offen
    // war, und nach dem Schließen wiederherstellen (ein Terminal also nie dauerhaft schließen)
    afterBoard = columnOpen() ? "column" : terminalPaneOpen(ctx) === true ? "terminal" : undefined
    let ok = false
    try {
      ok = ctx.ui.panel.open(PANEL, { presentation: "fullscreen" })
    } catch {
      ok = false
    }
    if (!ok) toast("Agent-Board: nur in einer geöffneten Session verfügbar")
  }

  const closeBoard = () => {
    const wasOpen = boardOpen()
    try {
      if (wasOpen) ctx.ui.panel.close()
    } catch {
      // Panel schon zu
    }
    if (!wasOpen) return
    const restore = afterBoard
    afterBoard = undefined
    // nach dem Tastenereignis, damit der Host das Board erst schließt
    setTimeout(() => {
      try {
        if (restore === "column") openColumn({ auto: true })
        else if (restore === "terminal") ctx.keymap.dispatch("terminal.toggle")
      } catch {
        // Wiederherstellen ist nur Komfort
      }
    }, 0)
  }

  const run = (label: string, kind: string, event: MouseEvent, action: () => void) => {
    event.stopPropagation()
    // OpenCode fokussiert beim Klick nicht automatisch: nächsten fokussierbaren Vorfahren selbst
    // fokussieren (z. B. die Sidebar, damit danach ↑↓ Space x Enter Esc greifen)
    try {
      let node = event.target
      while (node) {
        if (node.focusable) {
          if (!node.focused) node.focus()
          break
        }
        node = node.parent
      }
    } catch {
      // Fokus ist nur Komfort
    }
    if (input.options.debug) toast(`agent-board: ${kind} „${label}“ Taste ${event.button} (${event.x}, ${event.y})`)
    try {
      action()
    } catch (error) {
      if (input.options.debug) toast(`agent-board: ${String(error)}`, "error")
    }
  }

  const requestStop = (entry: AgentEntry | undefined) => {
    if (!entry) return
    if (entry.isRoot) {
      toast("dev stoppst du im Chat mit Esc")
      return
    }
    if (!isActive(entry.state)) {
      toast(`${entry.label} läuft nicht mehr`)
      return
    }
    setConfirmStop(entry.id)
  }

  const confirmStopYes = () => {
    const id = confirmStop()
    setConfirmStop(undefined)
    if (!id) return
    input.source
      .stop(id)
      .then((ok) => toast(ok ? "Agent gestoppt" : "OpenCode hat den Abbruch nicht angenommen", ok ? "success" : "warning"))
      .catch((error) => toast(`Stoppen fehlgeschlagen: ${String(error)}`, "error"))
  }

  function snapshotOf(sessionID: string | undefined): BoardSnapshot | undefined {
    if (!sessionID) return undefined
    try {
      return input.source.snapshot(sessionID)
    } catch {
      return undefined
    }
  }

  const hide = (id: string) => {
    setHiddenState((d) => {
      d.ids = [...d.ids.filter((x) => x !== id), id].slice(-HIDDEN_MAX)
    })
    setExpanded((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }

  return {
    ctx,
    options: input.options,
    source: input.source,
    frame: input.frame,
    now: input.now,
    theme,
    view,
    setView,
    selected,
    setSelected,
    onlyActive,
    toggleOnlyActive() {
      const next = !onlyActive()
      setPrefs((d) => {
        d.onlyActive = next
      })
    },
    compact,
    toggleCompact() {
      setCompact((v) => !v)
    },
    foldNow,
    armFold,
    showPrompt,
    setShowPrompt,
    expanded,
    toggleExpanded(id) {
      setExpanded((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
    },
    hidden,
    hide,
    unhide(ids) {
      const drop = new Set(ids)
      setHiddenState((d) => {
        d.ids = d.ids.filter((x) => !drop.has(x))
      })
    },
    confirmStop,
    requestStop,
    cancelStop() {
      setConfirmStop(undefined)
    },
    confirmStopYes,
    stopKey(entry) {
      if (entry && confirmStop() === entry.id) confirmStopYes()
      else requestStop(entry)
    },
    hideKey(entry, where) {
      if (!entry) return
      if (entry.isRoot) return
      if (isActive(entry.state)) {
        toast(`${entry.label} läuft noch – x stoppt`)
        return
      }
      hide(entry.id)
      if (where === "board") toast(`${entry.label} in der Sidebar ausgeblendet`)
    },
    writeReport() {
      let sessionID: string | undefined
      try {
        const r = ctx.ui.router.current()
        sessionID = r.type === "session" ? r.sessionID : undefined
      } catch {
        sessionID = undefined
      }
      if (!sessionID) {
        toast("Token-Report: nur in einer Session")
        return
      }
      let data: unknown
      try {
        const report = input.source.debugReport(sessionID) as { throughput?: Recording }
        // Fuß so, wie die Sidebar ihn gerade zeigt (37 Spalten, Text ohne Farben) – Sollwert für den Golden-Test
        if (report.throughput) report.throughput.footer = linesText(throughputLines(viewFromJSON(report.throughput.view), SIDEBAR_WIDTH, PALETTE))
        data = { ...report, host: { terminalPaneOpen: terminalPaneOpen(ctx), commands: hostPaneDebug(ctx) } }
      } catch (error) {
        toast(`Token-Report fehlgeschlagen: ${String(error)}`, "error")
        return
      }
      writeTokenReport(data)
        .then((file) => toast(`Token-Report: ${file}`, "success"))
        .catch((error) => toast(`Token-Report fehlgeschlagen: ${String(error)}`, "error"))
    },
    copySessionID(id) {
      copyText(id)
        .then((r) => toast(r.copied ? `Session-ID kopiert (${r.method})` : `Kopieren nicht möglich: ${id}`, r.copied ? "success" : "warning"))
        .catch(() => toast(`Kopieren nicht möglich: ${id}`, "warning"))
    },
    openSession(id) {
      if (input.options.demo) {
        toast("Demo: würde in die Session des Agents springen")
        return
      }
      // erst nach dem Eingabe-Ereignis wechseln
      setTimeout(() => {
        ctx.ui.router.navigate({ type: "session", sessionID: id })
        closeBoard()
      }, 0)
    },
    click(label, action) {
      return {
        onMouseDown(event) {
          if (event.button !== 0) return
          lastDownFire = Date.now()
          run(label, "Drücken", event, action)
        },
        onMouseUp(event) {
          // rechte/mittlere Taste ignorieren; manche Terminals melden beim Loslassen keine Taste
          if (event.button === 1 || event.button === 2) return
          if (Date.now() - lastDownFire < UP_AFTER_DOWN_MS) {
            event.stopPropagation()
            return
          }
          run(label, "Loslassen", event, action)
        },
      }
    },
    collapsedGroups,
    setBoardRoot: (id) => setBoardRoot(id),
    toggleGroup,
    toggleGroupOf(entry) {
      if (!entry.isRoot) toggleGroup(groupNameOf(entry))
    },
    narrow: () => panelWidth() < NARROW_WIDTH,
    setPanelWidth: (w) => setPanelWidth(w),
    back() {
      if (confirmStop()) {
        setConfirmStop(undefined)
        return
      }
      if (view() === "detail" && panelWidth() < NARROW_WIDTH) {
        setShowPrompt(false)
        setView("list")
        return
      }
      closeBoard()
    },
    snapshot: snapshotOf,
    throughput(sessionID) {
      if (!sessionID) return undefined
      try {
        return input.source.throughput(sessionID)
      } catch {
        return undefined
      }
    },
    boardOpen,
    openBoard,
    closeBoard,
    columnOpen,
    openColumn,
    closeColumn,
    toggleColumn() {
      if (columnOpen()) closeColumn()
      else openColumn()
    },
    focusChat() {
      try {
        ctx.keymap.dispatch("pane.focus.left")
      } catch {
        // Host verwaltet den Fokus
      }
    },
    termWidth,
    setTermWidth: (w) => setTermWidth(w),
    toggleBoard() {
      if (boardOpen()) closeBoard()
      else openBoard()
    },
    keyLabel() {
      try {
        return ctx.keymap.shortcuts(TOGGLE_ID)[0] ?? input.options.key
      } catch {
        return input.options.key
      }
    },
  }
}
