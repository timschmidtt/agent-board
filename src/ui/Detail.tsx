/** @jsxImportSource @opentui/solid */
// Details eines Agents: rechte Spalte im Board (ab 110 Spalten) bzw. Vollansicht bei schmalem
// Terminal. Bild: Detailspalte in docs/images/board.png. Pro Agent zählt hier der Kontext
// (wie viel noch frei ist), nicht der kumulierte Verbrauch.
import { createMemo, Index, Show } from "solid-js"
import { PALETTE } from "../config.ts"
import { clockHM, tokens, width as textWidth } from "../format.ts"
import { cleanPrompt } from "../history.ts"
import { showFindings } from "../derive.ts"
import { countParts, counts, isActive } from "../model.ts"
import type { AgentEntry, BoardSnapshot } from "../types.ts"
import type { App } from "./app.ts"
import { statsRateText, statsTtftText } from "./throughputLines.ts"
import { actColor, clipSegs, ConfirmRow, ctxBar, ctxColor, ctxPercent, elapsed, findingsCount, findingsShort, hline, KeyRow, keyRowWidth, laneGlyph, Line, modelLabel, pctText, seg, severityColor, spread, statusSeg, stepsText, type Color, type KeyItem, type Seg } from "./common.tsx"

/** Wortumbruch; bei maxLines wird gekürzt (letzte Zeile mit „…“). Liefert auch, ob gekürzt wurde. */
export function wrap(text: string, cols: number, maxLines = Infinity): { lines: string[]; truncated: boolean } {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean)
  const lines: string[] = []
  let cur = ""
  let i = 0
  for (; i < words.length; i++) {
    const w = words[i]!
    const next = cur ? `${cur} ${w}` : w
    if (textWidth(next) <= cols) {
      cur = next
      continue
    }
    if (cur) lines.push(cur)
    if (lines.length >= maxLines) {
      cur = ""
      break
    }
    // überlange Wörter hart umbrechen
    let rest = w
    while (textWidth(rest) > cols) {
      lines.push(rest.slice(0, cols))
      rest = rest.slice(cols)
    }
    cur = rest
  }
  if (cur && lines.length < maxLines) lines.push(cur)
  const truncated = i < words.length || lines.length > maxLines
  const out = lines.slice(0, Math.min(lines.length, maxLines))
  if (truncated && out.length) {
    const last = out[out.length - 1]!
    out[out.length - 1] = textWidth(last) + 1 <= cols ? `${last}…` : `${last.slice(0, Math.max(0, cols - 1))}…`
  }
  return { lines: out, truncated }
}

const KV = 12
const STATE_END: Record<string, string> = { done: "fertig", limit: "Schrittlimit erreicht", failed: "Fehler", interrupted: "abgebrochen" }

/** Inhalt der Details (ohne Fläche); `width` = Textbreite, `bg` = Fläche darunter (für Spurfarben). */
export function Details(props: { app: App; snap: BoardSnapshot; entry: AgentEntry; width: number; bg: Color }) {
  const app = props.app
  const lines = createMemo((): Seg[][] => {
    const th = app.theme()
    const e = props.entry
    const w = props.width
    const live = isActive(e.state)
    const out: Seg[][] = []
    const blank = () => out.push([])

    // 1. Kopf
    out.push(spread([statusSeg(e, app.frame(), th), seg(" "), seg(e.label, e.color, { bold: true })], [seg(elapsed(e, app.now()), th.t2)], w))
    out.push(clipSegs([seg("  "), seg(e.activity, e.state === "running" ? th.t1 : actColor(e, th))], w))
    blank()

    // 2. Auftrag: höchstens 3 Zeilen (Platz immer reserviert, damit beim Wechseln nichts springt);
    //    der Tastenhinweis „p“ steht nur in der Fußzeile
    out.push([seg(e.isRoot ? "Auftrag von dir" : "Auftrag", th.t3)])
    if (app.showPrompt()) {
      for (const line of (e.prompt || "–").split("\n")) for (const l of wrap(line, w).lines) out.push([seg(l, th.t2)])
    } else {
      const text = cleanPrompt(e.prompt) || e.task || "–"
      const { lines } = wrap(text, w, 3)
      for (let i = 0; i < 3; i++) out.push(lines[i] ? [seg(lines[i]!, th.t2)] : [])
    }
    blank()

    // 3. Kontext: wie viel noch frei ist (Limit aus dem Modell der letzten Antwort, vom Server).
    //    Warnfarben nur bei laufenden Agents; beendete zeigen den Stand „beim Ende“.
    const pct = ctxPercent(e)
    out.push(spread([seg("Kontext", th.t3)], [seg(pctText(pct), live && pct !== undefined && pct >= 70 ? ctxColor(pct, th) : th.t1)], w))
    out.push(ctxBar(pct, w, th, live))
    if (pct === undefined) out.push([seg(e.context > 0 ? `${tokens(e.context)} Tokens` : "noch keine Antwort", th.t3)])
    else if (!live) out.push(clipSegs([seg(`${tokens(e.context)} von ${tokens(e.limit!)} · beim Ende`, th.t3)], w))
    else out.push(spread([seg(`${tokens(e.context)} von ${tokens(e.limit!)}`, th.t3)], [seg(`Rest ${tokens(Math.max(0, e.limit! - e.context))}`, th.t3)], w))
    blank()

    // 4. Wertepaare
    const kv = (k: string, v: string, fg: Color = th.t1) => clipSegs([seg(k.padEnd(KV), th.t3), seg(v, fg)], w)
    out.push(kv("Schritte", stepsText(e), e.state === "limit" ? PALETTE.amber : th.t1))
    out.push(kv("Modell", modelLabel(e) || "–"))
    // Durchsatz: Ø exakt aus den Usage-Daten der abgeschlossenen Steps, Zeit bis zum ersten Token
    const st = app.throughput(props.snap.rootID)?.stats.get(e.id)
    const rate = statsRateText(st)
    const ttft = statsTtftText(st)
    out.push(kv("Durchsatz", rate ?? "–", rate ? th.t1 : th.t3))
    out.push(kv("TTFT", ttft ?? "–", ttft ? th.t1 : th.t3))
    if (e.resultFile) out.push(kv("Ergebnis", e.resultFile))
    else if (e.state === "limit") out.push(kv("Ergebnis", "keine Datei geschrieben", PALETTE.amber))
    else out.push(kv("Ergebnis", "noch keins", th.t3))
    blank()

    // 5. Verlauf: die letzten 6 Einträge, neuester in primärer Farbe
    const items: { start: number; glyph: Seg; label: string; meta?: string }[] = e.history.map((h) => ({
      start: h.start,
      glyph: laneGlyph(h.kind, e.color, props.bg),
      label: h.activity,
      meta: h.detail,
    }))
    if (!live && e.ended !== undefined) {
      items.push({
        start: e.ended,
        glyph: statusSeg(e, 0, th),
        label: STATE_END[e.state] ?? e.activity,
        meta: elapsed(e, app.now()),
      })
    }
    const shown = items.slice(-6)
    if (shown.length) {
      out.push([seg("Verlauf", th.t3)])
      shown.forEach((h, i) => {
        const last = i === shown.length - 1
        const left: Seg[] = [seg(clockHM(h.start), th.t3), seg("  "), h.glyph, seg(" "), seg(h.label, last ? th.t1 : th.t2)]
        if (!h.meta) {
          out.push(clipSegs(left, w))
          return
        }
        const lw = left.reduce((n, s) => n + textWidth(s.t), 0)
        const room = w - lw - 2
        if (room < 6) out.push(clipSegs(left, w))
        else out.push(spread(left, clipSegs([seg(h.meta, th.t3)], room), w))
      })
      blank()
    }

    // 6. Freigabe nötig · Schrittlimit · Funde (nur Typen mit Funden) · Subagents (Haupt-Agent)
    if (e.state === "waiting") {
      out.push([seg(e.waitingFor === "form" ? "Antwort nötig" : "Freigabe nötig", PALETTE.amber)])
      for (const l of wrap(e.waitingRequest ?? e.waitingDetail ?? "", w, 3).lines) out.push([seg(l, th.t1)])
      out.push(clipSegs([seg("In der Session des Agents beantworten", th.t3)], w))
    } else if (e.state === "limit") {
      out.push([seg("Schrittlimit erreicht", PALETTE.amber)])
      const text = e.resultFile ? `Der Agent hat nach ${stepsText(e)} Schritten aufgehört. Zuletzt geschrieben: ${e.resultFile}.` : "Der Agent hat aufgehört, bevor er eine Datei geschrieben hat."
      for (const l of wrap(text, w).lines) out.push([seg(l, th.t2)])
    } else if (e.isRoot) {
      const subs = props.snap.entries.filter((x) => !x.isRoot)
      if (subs.length) {
        const c = counts({ ...props.snap, entries: subs })
        out.push([seg("Subagents", th.t3)])
        out.push(clipSegs([seg([`${subs.length} gestartet`, ...countParts(c).map((p) => p.text)].join(" · "), th.t2)], w))
      }
    } else if (showFindings(e)) {
      const f = e.findings
      const n = findingsCount(f)
      const verify = f ? f.confirmed + f.partly + f.rejected : 0
      if (!f || n === 0) out.push([seg("Funde", th.t3), seg("  "), seg("noch keine", th.t3)])
      else if (verify > 0) out.push(clipSegs([seg("Gegenprüfung", th.t3), seg("  "), seg(findingsShort(f) ?? "", th.t2)], w))
      else if (f.recent.length === 0) out.push(clipSegs([seg("Funde", th.t3), seg("  "), seg(findingsShort(f) ?? String(n), th.t2)], w))
      else {
        out.push([seg("Funde", th.t3), seg("  "), seg(String(n), th.t2)])
        const list = f.recent.slice(0, 4)
        for (const r of list) out.push(clipSegs([seg(r.severity.padEnd(8).slice(0, 8), severityColor(r.severity, th, props.bg)), seg(r.title, th.t1)], w))
        if (n > list.length) out.push(clipSegs([seg(" ".repeat(8)), seg(`${n - list.length} weitere${e.resultFile ? ` in ${e.resultFile}` : ""}`, th.t3)], w))
      }
    }
    return out
  })

  const keys = (): KeyItem[] => {
    const e = props.entry
    const items: KeyItem[] = [{ key: "o", label: "Session öffnen", action: () => app.openSession(e.id) }]
    if (e.isRoot) items.push({ key: "", label: "stoppen mit Esc im Chat", note: true })
    else if (isActive(e.state)) items.push({ key: "x", label: "stoppen", action: () => app.requestStop(e) })
    else items.push({ key: "h", label: "ausblenden", action: () => app.hideKey(e, "board") })
    const copy: KeyItem = { key: "c", label: "ID kopieren", action: () => app.copySessionID(e.id) }
    // passt nicht alles in die Zeile: „ID kopieren“ weglassen (Taste c gilt trotzdem)
    return keyRowWidth([...items, copy]) <= props.width ? [...items, copy] : items
  }

  return (
    <box flexDirection="column" flexGrow={1} minHeight={0}>
      <scrollbox flexGrow={1} minHeight={0}>
        <box flexDirection="column">
          <Index each={lines()}>{(l) => <Line segs={l().length ? l() : [seg(" ")]} />}</Index>
        </box>
      </scrollbox>
      <box flexDirection="column" flexShrink={0}>
        <Line segs={[hline(props.width, app.theme())]} />
        <Show when={app.confirmStop() === props.entry.id} fallback={<KeyRow app={app} items={keys()} />}>
          <ConfirmRow app={app} />
        </Show>
      </box>
    </box>
  )
}
