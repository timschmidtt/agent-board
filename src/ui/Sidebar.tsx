/** @jsxImportSource @opentui/solid */
// Ansicht A: Agent-Liste in der rechten OpenCode-Sidebar (Slots sidebar.content / sidebar.footer).
// Bild: docs/images/sidebar.png, Sidebar mit 37 nutzbaren Spalten.
//
// Tastatur: Ein Klick in die Liste fokussiert sie (app.click fokussiert den nächsten fokussierbaren
// Vorfahren). Solange sie fokussiert ist: ↑↓ wählen, Space auf-/zuklappen, Enter Board mit diesem
// Agent, o Session, x stoppen (Rückfrage), h ausblenden, c ID kopieren, f fertige ein-/ausklappen,
// Esc Rückfrage abbrechen bzw. Fokus abgeben.
//
// Kompakt-Modus (Standard, Option autoHide): Agents, die seit einer Minute fertig oder abgebrochen
// sind, wandern in die Sammelzeile „N fertig eingeklappt“. Laufende, wartende, Fehler und
// Schrittlimit bleiben stehen, ebenso der ausgewählte, aufgeklappte oder gerade gestoppte Agent.
import type { BoxRenderable } from "@opentui/core"
import { createEffect, createMemo, createSignal, Index, onCleanup, Show } from "solid-js"
import { foldSidebar } from "../derive.ts"
import type { AgentEntry, BoardSnapshot } from "../types.ts"
import type { App } from "./app.ts"
import { ConfirmRow, KeyRow, Line, seg } from "./common.tsx"
import { devLines, foldSegs, footerLines, headerSegs, hiddenSegs, KEY_INDENT, SIDEBAR_WIDTH, sidebarGeometry, subKeys, subLines, toggleSegs, type SidebarGeo } from "./sidebarLines.ts"

/** Breite eines Containers verfolgen (opentui liefert sie erst nach dem Layout). */
function useWidth(fallback: number) {
  const [w, setW] = createSignal(fallback)
  let el: BoxRenderable | undefined
  const measure = () => {
    const v = el?.width
    if (typeof v === "number" && v > 0) setW((p) => (p === v ? p : v))
  }
  return {
    width: w,
    el: () => el,
    ref: (r: BoxRenderable) => {
      el = r
      queueMicrotask(measure)
    },
    onSizeChange: measure,
  }
}

/** Umschalter „Chat | Board“ mit dem einzigen Tastenhinweis rechts. */
function ViewToggle(props: { app: App; width: number }) {
  const app = props.app
  const segs = () => toggleSegs(app.keyLabel(), props.width, app.theme())
  return (
    <box flexDirection="row" flexShrink={0}>
      <Line segs={segs().chat} click={app.click("Chat", () => app.closeBoard())} />
      <Line segs={segs().board} click={app.click("Board", () => app.openBoard())} />
      <Line segs={segs().rest} click={app.click("Board", () => app.openBoard())} />
    </box>
  )
}

/**
 * Agent-Liste. In der OpenCode-Sidebar (37 Spalten) und in der Agent-Spalte (Panel, breiter);
 * `onEscape`: was Esc ohne offene Rückfrage tut (Sidebar: Fokus abgeben, Spalte: zurück zum Chat).
 */
export function Sidebar(props: { app: App; sessionID: string; onEscape?: () => void }) {
  const app = props.app
  const size = useWidth(SIDEBAR_WIDTH)
  const [focused, setFocused] = createSignal(false)
  const [sel, setSel] = createSignal<string | undefined>()
  const snap = createMemo(() => app.snapshot(props.sessionID))
  const root = createMemo(() => snap()?.entries.find((e) => e.isRoot))
  const children = createMemo(() => snap()?.entries.filter((e) => !e.isRoot) ?? [])
  // nicht einklappen, was man gerade ansieht oder bedient
  const keep = createMemo(() => {
    const ids = new Set(app.expanded())
    const stop = app.confirmStop()
    if (stop) ids.add(stop)
    const s = sel()
    if (focused() && s) ids.add(s)
    return ids
  })
  const fold = createMemo(() => foldSidebar(children(), { now: app.foldNow(), compact: app.compact(), keep: keep(), hidden: app.hidden() }))
  createEffect(() => app.armFold(children()))
  const visible = createMemo(() => fold().visible, undefined, { equals: (a, b) => a.length === b.length && a.every((e, i) => e === b[i]) })
  const hiddenCount = () => fold().hidden
  // Sammelzeile: im Kompakt-Modus immer; ausgeklappt nur, wenn autoHide an ist (sonst hat man f selbst gedrückt)
  const showFold = () => fold().foldable > 0 && (app.compact() || app.options.autoHide)
  const selectable = createMemo(() => [...(root() ? [root()!] : []), ...visible()])
  const selEntry = createMemo(() => selectable().find((e) => e.id === sel()) ?? selectable()[0])
  const geo = createMemo(() => sidebarGeometry(size.width(), selectable(), app.now()))
  const tp = createMemo(() => app.throughput(props.sessionID))

  // Fokus der Sidebar verfolgen (für Tastatur und Auswahl-Markierung)
  createEffect(() => {
    const el = size.el()
    if (!el) return
    const on = () => setFocused(true)
    const off = () => setFocused(false)
    el.on("focused", on)
    el.on("blurred", off)
    onCleanup(() => {
      el.off("focused", on)
      el.off("blurred", off)
    })
  })

  const move = (delta: number) => {
    app.cancelStop()
    const list = selectable()
    if (!list.length) return
    const i = Math.max(
      0,
      list.findIndex((e) => e.id === selEntry()?.id),
    )
    setSel(list[Math.min(list.length - 1, Math.max(0, i + delta))]!.id)
  }

  const cmd = (id: string, title: string, bind: string, run: () => void) => ({ id: `agent-board.sidebar.${id}`, title: `Agent-Sidebar: ${title}`, group: "Agent-Board", bind, run })
  app.ctx.keymap.layer(() => ({
    mode: "global",
    priority: 50,
    target: () => size.el(),
    commands: [
      cmd("up", "hoch", "up", () => move(-1)),
      cmd("down", "runter", "down", () => move(1)),
      cmd("expand", "auf-/zuklappen", "space", () => {
        const e = selEntry()
        if (e && !e.isRoot) app.toggleExpanded(e.id)
      }),
      cmd("open", "Board mit diesem Agent", "return", () => {
        const e = selEntry()
        size.el()?.blur()
        app.openBoard(e?.id)
      }),
      cmd("session", "Session öffnen", "o", () => selEntry() && app.openSession(selEntry()!.id)),
      cmd("stop", "Agent stoppen", "x", () => app.stopKey(selEntry())),
      cmd("hide", "ausblenden", "h", () => app.hideKey(selEntry(), "sidebar")),
      cmd("copy", "Session-ID kopieren", "c", () => selEntry() && app.copySessionID(selEntry()!.id)),
      cmd("fold", "fertige ein-/ausklappen", "f", () => app.toggleCompact()),
      cmd("escape", "abbrechen / verlassen", "escape", () => {
        if (app.confirmStop()) app.cancelStop()
        else if (props.onEscape) props.onEscape()
        else size.el()?.blur()
      }),
    ],
  }))

  const header = createMemo(() => headerSegs(snap(), size.width(), app.theme()))

  const isSel = (id: string) => focused() && selEntry()?.id === id

  return (
    <Show when={snap() && (root() || children().length > 0)}>
      <box ref={size.ref} onSizeChange={size.onSizeChange} focusable flexDirection="column" flexShrink={0} {...(app.options.debug ? app.click("Sidebar (Hintergrund)", () => {}) : {})}>
        <ViewToggle app={app} width={size.width()} />
        <Line segs={[seg(" ")]} />
        <Line segs={header()} />
        <Line segs={[seg(" ")]} />
        <Show when={root()}>{(r: () => AgentEntry) => <DevRow app={app} entry={r()} snap={snap()!} geo={geo()} rate={tp()?.rates.get(r().id)} selected={isSel(r().id)} onSelect={() => setSel(r().id)} />}</Show>
        <Index each={visible()}>{(e, i) => <SubRow app={app} entry={e()} snap={snap()!} geo={geo()} rate={tp()?.rates.get(e().id)} selected={isSel(e().id)} last={i === visible().length - 1} onSelect={() => setSel(e().id)} />}</Index>
        <Show when={showFold()}>
          <Line segs={[seg(" ")]} />
          <Line segs={foldSegs(fold().foldable, app.compact(), app.theme())} click={app.click("fertige ein-/ausklappen", () => app.toggleCompact())} />
        </Show>
        <Show when={hiddenCount() > 0}>
          <Line segs={[seg(" ")]} />
          <Line segs={hiddenSegs(hiddenCount(), app.theme())} click={app.click("ausgeblendete zeigen", () => app.unhide(children().map((e) => e.id)))} />
        </Show>
      </box>
    </Show>
  )
}

/** Haupt-Agent: Zustand · Name (fett) · Spur · Zeit / Tätigkeit / Kontextbalken, dann Trennlinie. */
function DevRow(props: { app: App; entry: AgentEntry; snap: BoardSnapshot; geo: SidebarGeo; rate?: number; selected: boolean; onSelect: () => void }) {
  const app = props.app
  const bg = () => (props.selected ? (app.theme().raised as string) : undefined)
  const lines = createMemo(() => devLines(props.entry, props.snap, props.geo, app.now(), app.frame(), app.theme(), bg(), props.rate))
  const open = app.click(props.entry.label, () => {
    props.onSelect()
    app.openBoard(props.entry.id)
  })
  return (
    <box flexDirection="column" flexShrink={0}>
      <Index each={lines().slice(0, 3)}>{(l) => <Line segs={l()} bg={bg()} click={open} />}</Index>
      <Line segs={lines()[3]!} />
    </box>
  )
}

/**
 * Subagent: ▸ Zustand Name · Spur · Laufzeit / Tätigkeit · Kontext-%.
 * ▸ (oder Space) klappt auf; Klick auf den Rest öffnet das Board mit diesem Agent.
 */
function SubRow(props: { app: App; entry: AgentEntry; snap: BoardSnapshot; geo: SidebarGeo; rate?: number; selected: boolean; last: boolean; onSelect: () => void }) {
  const app = props.app
  const open = () => app.expanded().has(props.entry.id)
  const confirming = () => app.confirmStop() === props.entry.id
  const highlighted = () => props.selected || open() || confirming()
  const bg = () => (highlighted() ? (app.theme().raised as string) : undefined)
  const toBoard = app.click(props.entry.label, () => {
    props.onSelect()
    app.openBoard(props.entry.id)
  })
  const toggle = app.click(`${props.entry.label} auf/zu`, () => {
    props.onSelect()
    app.toggleExpanded(props.entry.id)
  })
  const lines = createMemo(() => subLines(props.entry, props.snap, props.geo, app.now(), app.frame(), app.theme(), { open: open(), confirming: confirming(), bg: bg(), rate: props.rate }))
  const keys = () =>
    subKeys(
      props.entry,
      {
        open: () => app.openSession(props.entry.id),
        stop: () => app.requestStop(props.entry),
        hide: () => app.hide(props.entry.id),
        copy: () => app.copySessionID(props.entry.id),
      },
      props.geo.w,
    )
  return (
    <box flexDirection="column" flexShrink={0}>
      <box flexDirection="column" backgroundColor={bg()}>
        <box flexDirection="row">
          <Line segs={[lines().arrow]} bg={bg()} click={toggle} />
          <Line segs={lines().first} bg={bg()} click={toBoard} />
        </box>
        <Index each={lines().rest}>{(l) => <Line segs={l()} bg={bg()} click={toBoard} />}</Index>
        <Show when={confirming()}>
          <ConfirmRow app={app} prefix={[seg(" ".repeat(KEY_INDENT))]} bg={bg()} />
        </Show>
        <Show when={open() && !confirming()}>
          <KeyRow app={app} prefix={[seg(" ".repeat(KEY_INDENT))]} items={keys()} bg={bg()} />
        </Show>
      </box>
      <Show when={!props.last}>
        <Line segs={[seg(" ")]} />
      </Show>
    </box>
  )
}

/**
 * Fuß der Sidebar (Slot sidebar.footer): Trennlinie, „Kontext gesamt 912k“ mit Zeit, darunter dev/Subagents,
 * dann „Durchsatz“ mit Verlauf und tok/s, darunter die schnellsten Agents und ⏱ (Zeit bis zum ersten Token).
 * Gesamt = Summe der aktuellen Kontexte aller Sessions im Baum.
 */
export function SidebarFooter(props: { app: App; sessionID: string }) {
  const app = props.app
  const size = useWidth(SIDEBAR_WIDTH)
  const snap = createMemo(() => app.snapshot(props.sessionID))
  const lines = createMemo(() => {
    const s = snap()
    return s ? footerLines(s, size.width(), app.now(), app.theme(), app.throughput(props.sessionID)) : []
  })
  return (
    <Show when={snap() && snap()!.entries.length > 0}>
      <box ref={size.ref} onSizeChange={size.onSizeChange} flexDirection="column" flexShrink={0}>
        <Index each={lines()}>{(l) => <Line segs={l()} />}</Index>
      </box>
    </Show>
  )
}
