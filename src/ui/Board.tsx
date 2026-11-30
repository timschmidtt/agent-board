/** @jsxImportSource @opentui/solid */
// Ansicht B: Board mit gruppierter Agent-Liste links und fester Detailspalte rechts.
// Bild: docs/images/board.png.
//
// Liste wie eine gruppierte iOS-Liste: dev in einer eigenen Karte, darunter je Agent-Typ eine Gruppe
// (Kopf außerhalb der Karte, Zeilen in der Karte mit eingerückten Trennlinien). Space oder Klick auf
// den Kopf klappt eine Gruppe zu (gemerkt pro Session in ctx.storage).
//
// Pro Agent zählt der Kontext: Balken, %, und „Rest“ = wie viel noch frei ist. Der kumulierte
// Verbrauch steht nur gesamt (Kopf und Zeile „Gesamt“).
//
// Schmale Terminals: unter 110 Spalten fällt die Detailspalte weg (Enter → Details als
// Vollansicht). Zwischen 110 und 122 Spalten wird die Detailspalte von 56 bis 44 schmaler.
// Die Spur schrumpft bis 16 Zellen; danach fällt die Spalte Kontext/Kurzinfo weg (die %-Zahl bleibt),
// zuletzt wird die Namensspalte schmaler.
import { createMemo, For, Index, Show } from "solid-js"
import { PALETTE } from "../config.ts"
import { groupEntries, groupSummary, mergedLane, type Group } from "../derive.ts"
import { duration, tokens, width as textWidth } from "../format.ts"
import { fmt } from "../tokens.ts"
import { axisStep, LANE_GLYPH, LANE_LABEL, type LaneKind } from "../lane.ts"
import { countParts, counts, isActive } from "../model.ts"
import type { AgentEntry, BoardSnapshot } from "../types.ts"
import { NARROW_WIDTH as NARROW, type App } from "./app.ts"
import { headerRightSegs, totalRowSegs } from "./boardLines.ts"
import { rateSeg } from "./throughputLines.ts"
import { Details } from "./Detail.tsx"
import { actColor, clipSegs, ctxBar, ctxPercent, elapsed, fit, fitRight, hline, KeyRow, laneSegs, Line, pctColor, pctText, restTokens, seg, shortInfo, spread, statusSeg, groupContext, withBg, type Color, type KeyItem, type Seg } from "./common.tsx"

const DETAIL_MAX = 56
const DETAIL_MIN = 44

export function detailWidth(total: number): number {
  if (total < NARROW) return 0
  return Math.max(DETAIL_MIN, Math.min(DETAIL_MAX, total - 66))
}

/** Spalten der Liste (Positionen relativ zur Liste): ▎ 0, Zustand 3, Name 5, Spur, Kontext, %, Rest, Zeit */
export interface ListGeo {
  w: number
  nameX: number
  nameW: number
  laneX: number
  laneW: number
  showBar: boolean
  barX: number
  pctEnd: number
  restEnd: number
  timeEnd: number
}

const NAME_X = 5
const BAR = 10
const PCT = 6
const REST = 7
const TIME = 7
const LANE_MIN = 16

export function listGeometry(w: number): ListGeo {
  let nameW = 23
  let showBar = true
  const lane = () => w - NAME_X - nameW - 2 - (showBar ? BAR : 0) - PCT - REST - TIME - 2
  if (lane() < LANE_MIN) showBar = false
  if (lane() < LANE_MIN) nameW = Math.max(16, nameW - (LANE_MIN - lane()))
  const laneW = Math.max(6, lane())
  const laneX = NAME_X + nameW
  const barX = laneX + laneW + 2
  const pctEnd = barX + (showBar ? BAR : 0) + PCT
  const restEnd = pctEnd + REST
  const timeEnd = restEnd + TIME
  return { w, nameX: NAME_X, nameW, laneX, laneW, showBar, barX, pctEnd, restEnd, timeEnd }
}

/** Kopf: Chat | Board, Titel · Ticket; rechts Zähler, „Kontext gesamt …“, Zeit. */
export function Header(props: { app: App; snap: BoardSnapshot | undefined; width: number }) {
  const app = props.app
  const th = () => app.theme()
  const rest = createMemo((): Seg[] => {
    const t = th()
    const s = props.snap
    const w = props.width - 2 - 6 - 7 - 2
    if (!s) return fit([], w)
    const right = headerRightSegs(s, app.now(), t)
    const left: Seg[] = [seg("   "), seg(s.title, t.t2), ...(s.project ? [seg(` · ${s.project}`, t.t3)] : [])]
    // zu schmal: Zähler zuerst weglassen
    const rw = right.reduce((n, x) => n + textWidth(x.t), 0)
    const r = rw + 4 > w ? right.slice(right.findIndex((x) => x.t === "    ") + 1) : right
    return spread(left, r, w)
  })
  return (
    <box flexDirection="row" flexShrink={0}>
      <Line segs={[seg("  ")]} />
      <Line segs={[seg(" Chat ", th().t3)]} click={app.click("Chat", () => app.closeBoard())} />
      <Line segs={[seg(" Board ", th().t1, { bg: th().raised, bold: true })]} />
      <Line segs={rest()} />
    </box>
  )
}

/** Zeitachse über der Spur: 0:00, 5:00 … und „jetzt“ am Ende. */
function axis(snap: BoardSnapshot, now: number, cells: number): string {
  const t1 = snap.sessionEnded ?? Math.max(now, snap.sessionStarted + 1000)
  const span = t1 - snap.sessionStarted
  const end = snap.sessionEnded ? "Ende" : "jetzt"
  const chars = Array.from({ length: cells }, () => " ")
  const step = axisStep(span, cells)
  for (let t = 0; t <= span; t += step) {
    const label = duration(t)
    const pos = Math.round((t * cells) / span)
    if (pos + label.length > cells - end.length - 1) break
    for (let i = 0; i < label.length; i++) chars[pos + i] = label[i]!
  }
  for (let i = 0; i < end.length && cells - end.length + i >= 0; i++) chars[cells - end.length + i] = end[i]!
  return chars.join("")
}

const LEGEND: LaneKind[] = ["think", "search", "write", "build", "delegate", "wait"]

/** Zeilen der Liste in Anzeigereihenfolge */
type Item = { kind: "agent"; entry: AgentEntry; card: boolean } | { kind: "sep" } | { kind: "gap" } | { kind: "head"; group: Group; collapsed: boolean } | { kind: "folded"; group: Group }

export function Board(props: { app: App; snap: BoardSnapshot | undefined; entries: readonly AgentEntry[]; selected: AgentEntry | undefined; width: number; collapsed: ReadonlySet<string> }) {
  const app = props.app
  const th = () => app.theme()
  const narrow = () => props.width < NARROW
  const dW = () => detailWidth(props.width)
  const listW = () => props.width - dW()
  const geo = createMemo(() => listGeometry(listW()))
  const showDetail = () => narrow() && app.view() === "detail" && !!props.selected

  const items = createMemo((): Item[] => {
    const out: Item[] = []
    for (const e of props.entries.filter((x) => x.isRoot)) out.push({ kind: "agent", entry: e, card: true }, { kind: "gap" })
    for (const g of groupEntries(props.entries)) {
      const collapsed = props.collapsed.has(g.name)
      out.push({ kind: "head", group: g, collapsed })
      if (collapsed) out.push({ kind: "folded", group: g })
      else
        g.entries.forEach((e, i) => {
          if (i) out.push({ kind: "sep" })
          out.push({ kind: "agent", entry: e, card: true })
        })
      out.push({ kind: "gap" })
    }
    return out
  })

  const heads = createMemo((): Seg[] => {
    const t = th()
    const g = geo()
    const s = props.snap
    if (!s) return []
    return [seg(" ".repeat(g.nameX)), ...fit([seg("Agent", t.t3)], g.nameW), seg(axis(s, app.now(), g.laneW), t.t3), seg("  "), ...(g.showBar ? fit([seg("Kontext", t.t3)], BAR + PCT) : fitRight([seg("Ktx", t.t3)], PCT)), ...fitRight([seg("Rest", t.t3)], REST), ...fitRight([seg("Zeit", t.t3)], TIME)]
  })

  const legend = createMemo((): Seg[] => {
    const t = th()
    const g = geo()
    const out: Seg[] = [seg(" ".repeat(g.laneX))]
    LEGEND.forEach((k, i) => {
      out.push(seg(LANE_GLYPH[k], k === "wait" ? PALETTE.amber : t.t2), seg(` ${LANE_LABEL[k]}`, t.t3))
      if (i < LEGEND.length - 1) out.push(seg("   "))
    })
    return clipSegs(out, g.w - 2)
  })

  const total = createMemo((): Seg[] => {
    const t = th()
    const g = geo()
    const s = props.snap
    if (!s) return []
    // „Kontext gesamt 912k · dev 33k · Subagents 879k“ – dieselben Werte wie im Sidebar-Fuß
    return totalRowSegs(s, g.nameX, g.restEnd - g.nameX, TIME, app.now(), t)
  })

  const footer = (): { left: KeyItem[]; right: KeyItem[] } => {
    const back: KeyItem = { key: "Esc", label: showDetail() ? "Liste" : "Chat", action: () => app.back() }
    const prompt: KeyItem = { key: "p", label: app.showPrompt() ? "kürzen" : "ganzer Auftrag", action: () => app.setShowPrompt((v) => !v) }
    if (showDetail()) return { left: [prompt], right: [back] }
    const left: KeyItem[] = [{ key: "↑↓", label: "Agent wählen" }]
    if (narrow()) left.push({ key: "Enter", label: "Details", action: () => props.selected && app.setView("detail") })
    left.push({ key: "Space", label: "Gruppe auf/zu", action: () => props.selected && app.toggleGroupOf(props.selected) })
    left.push({ key: "f", label: app.onlyActive() ? "alle zeigen" : "nur aktive", action: () => app.setOnlyActive((v) => !v) })
    if (!narrow()) left.push(prompt)
    return { left, right: [back] }
  }

  const footerGap = () => {
    const f = footer()
    const w = (items: KeyItem[]) => items.reduce((n, k, i) => n + textWidth(k.key) + 3 + textWidth(k.label) + (i < items.length - 1 ? 2 : 0), 0)
    return Math.max(2, props.width - 4 - w(f.left) - w(f.right))
  }

  return (
    <box flexDirection="column" flexGrow={1} minHeight={0}>
      <Header app={app} snap={props.snap} width={props.width} />
      <Line segs={[hline(props.width, th())]} />
      <box flexDirection="row" flexGrow={1} minHeight={0}>
        <Show
          when={!showDetail()}
          fallback={
            <box flexDirection="column" flexGrow={1} minHeight={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
              <Details app={app} snap={props.snap!} entry={props.selected!} width={Math.min(props.width - 4, 80)} bg={th().surface} />
            </box>
          }
        >
          <box flexDirection="column" width={listW()} flexShrink={0} minHeight={0}>
            <scrollbox flexGrow={1} minHeight={0}>
              <box flexDirection="column" paddingTop={1}>
                <Line segs={heads()} />
                <Line segs={[seg(" ")]} />
                <For each={items()}>
                  {(it) => {
                    switch (it.kind) {
                      case "agent":
                        return <Row app={app} entry={it.entry} snap={props.snap!} geo={geo()} selected={props.selected?.id === it.entry.id} />
                      case "sep":
                        return <Line segs={[seg(" "), ...withBg([seg(" ".repeat(geo().nameX - 1)), hline(geo().w - geo().nameX - 2, th()), seg(" ")], PALETTE.card)]} />
                      case "gap":
                        return <Line segs={[seg(" ")]} />
                      case "head":
                        return <GroupHead app={app} group={it.group} collapsed={it.collapsed} geo={geo()} />
                      case "folded":
                        return <FoldedRow app={app} group={it.group} snap={props.snap!} geo={geo()} selected={!!props.selected && it.group.entries.some((e) => e.id === props.selected!.id)} />
                    }
                  }}
                </For>
                <Line segs={legend()} />
                <Line segs={[seg(" ")]} />
                <Line segs={[seg(" "), hline(geo().w - 2, th())]} />
                <Line segs={total()} />
              </box>
            </scrollbox>
          </box>
          <Show when={dW() > 0 && props.selected && props.snap}>
            <box flexDirection="column" width={dW()} flexShrink={0} minHeight={0} backgroundColor={th().panel} paddingLeft={2} paddingRight={2} paddingTop={1}>
              <Details app={app} snap={props.snap!} entry={props.selected!} width={dW() - 4} bg={th().panel} />
            </box>
          </Show>
        </Show>
      </box>
      <Line segs={[hline(props.width, th())]} />
      <box flexDirection="row" flexShrink={0}>
        <KeyRow app={app} prefix={[seg("  ")]} items={footer().left} />
        <Line segs={[seg(" ".repeat(footerGap()))]} />
        <KeyRow app={app} items={footer().right} />
      </box>
    </box>
  )
}

/** Gruppenkopf außerhalb der Karte: „▾ Analyse  5 Agents · 1 läuft“; Klick klappt auf/zu. */
function GroupHead(props: { app: App; group: Group; collapsed: boolean; geo: ListGeo }) {
  const app = props.app
  const segs = createMemo((): Seg[] => {
    const t = app.theme()
    // rechts gedämpft: Summe der Kontexte der Gruppe (in der Rest-Spalte)
    const g = props.geo
    const left = fit([seg(" "), seg(props.collapsed ? "▸" : "▾", t.t3), seg(" "), seg(props.group.name, t.t1), seg("  "), seg(groupSummary(props.group), t.t3)], g.pctEnd)
    return [...left, ...fitRight([seg(fmt(groupContext(props.group.entries)), t.t3)], g.restEnd - g.pctEnd)]
  })
  return <Line segs={segs()} click={app.click(`Gruppe ${props.group.name}`, () => app.toggleGroup(props.group.name))} />
}

/** Fläche einer Kartenzeile: Spalte 0 frei (für ▎), Rest in Kartenfarbe bzw. Auswahl */
function cardLine(mark: Seg, content: Seg[], w: number, bg: Color): Seg[] {
  return [mark, ...withBg(fit(content, w - 2), bg), seg(" ")]
}

/** Zugeklappte Gruppe: eine Zeile mit ✓/Zustand, Namen, zusammengeführter Spur, „n fertig“, Gesamtdauer. */
function FoldedRow(props: { app: App; group: Group; snap: BoardSnapshot; geo: ListGeo; selected: boolean }) {
  const app = props.app
  const segs = createMemo((): Seg[] => {
    const t = app.theme()
    const g = props.geo
    const list = props.group.entries
    const first = list[0]!
    const allDone = list.every((e) => !isActive(e.state))
    const start = Math.min(...list.map((e) => e.started))
    const end = allDone ? Math.max(...list.map((e) => e.ended ?? e.started)) : undefined
    const merged: AgentEntry = { ...first, id: `group:${props.group.name}`, lane: mergedLane(list), state: allDone ? "done" : "running", started: start, ended: end }
    const bg = props.selected ? t.raised : PALETTE.card
    const status = countParts(counts({ ...props.snap, entries: list }))
      .map((p) => p.text)
      .join(" · ")
    const content: Seg[] = [
      seg("  "),
      statusSeg(merged, app.frame(), t),
      seg(" "),
      ...fit([seg(list.map((e) => e.label).join(", "), first.color, { bold: props.selected })], g.nameW - 1),
      seg(" "),
      ...laneSegs(merged, props.snap, app.now(), g.laneW, bg as string, t),
      seg("  "),
      // Status darf 2 Spalten in die Zeit-Spalte ragen („4 fertig · 1 Schrittlimit“)
      ...fit([seg(status, t.t3)], g.restEnd - g.barX + 2),
      ...fitRight([seg(duration((end ?? app.now()) - start), t.t2)], TIME - 2),
    ]
    return cardLine(seg(props.selected ? "▎" : " ", t.t1), content, g.w, bg)
  })
  const select = app.click(`Gruppe ${props.group.name}`, () => {
    app.setSelected(props.group.entries[0]!.id)
    app.cancelStop()
  })
  return <Line segs={segs()} click={select} />
}

/** Eine Agent-Zeile (2 Zeilen, in der Karte): Zustand · Name · Spur · Kontext · Rest · Zeit / Tätigkeit · Aufgabe · Kurzinfo */
function Row(props: { app: App; entry: AgentEntry; snap: BoardSnapshot; geo: ListGeo; selected: boolean }) {
  const app = props.app
  const lines = createMemo((): Seg[][] => {
    const t = app.theme()
    const e = props.entry
    const g = props.geo
    const live = isActive(e.state)
    const bg = props.selected ? t.raised : PALETTE.card
    const pct = ctxPercent(e)
    const free = restTokens(e)
    const mark = seg(props.selected ? "▎" : " ", t.t1)
    const l1: Seg[] = [
      seg("  "),
      statusSeg(e, app.frame(), t),
      seg(" "),
      ...fit([seg(e.label, e.color, { bold: props.selected })], g.nameW),
      ...laneSegs(e, props.snap, app.now(), g.laneW, bg as string, t),
      seg("  "),
      ...(g.showBar ? ctxBar(pct, BAR, t, live) : []),
      ...fitRight([seg(pctText(pct), pctColor(pct, t, live))], PCT),
      ...fitRight([seg(free === undefined ? "" : tokens(free), t.t2)], REST),
      ...fitRight([seg(elapsed(e, app.now()), t.t2)], TIME),
    ]
    const info = g.showBar ? shortInfo(e, props.snap, t) : undefined
    // „~24 tok/s“ hinter laufenden Agents, rechtsbündig unter dem Ende der Spur
    const r = live ? rateSeg(app.throughput(props.snap.rootID)?.rates.get(e.id), t) : undefined
    const task = [seg(e.task || "", t.t3)]
    const l2: Seg[] = [seg("    "), ...fit([seg(e.activity, e.isRoot ? t.t2 : actColor(e, t))], g.nameW), ...(r ? spread(task, [r], g.laneW) : fit(task, g.laneW)), seg("  "), ...(info ? clipSegs([info], g.w - g.barX - 2) : [])]
    return [cardLine(mark, l1, g.w, bg), cardLine(mark, l2, g.w, bg)]
  })
  const select = app.click(props.entry.label, () => {
    // Klick wählt aus; bei schmalem Terminal öffnet ein zweiter Klick die Details
    if (app.selected() === props.entry.id && app.narrow()) app.setView("detail")
    app.setSelected(props.entry.id)
    app.cancelStop()
    app.setShowPrompt(false)
  })
  return (
    <box flexDirection="column" flexShrink={0}>
      <Index each={lines()}>{(l) => <Line segs={l()} click={select} />}</Index>
    </box>
  )
}
