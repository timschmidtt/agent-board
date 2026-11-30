/** @jsxImportSource @opentui/solid */
// JSX-Bausteine: Zeile aus Segmenten, Keycap-Zeile, Stopp-Rückfrage. Die reinen Helfer stehen in segs.ts.
import { For, Index, Show } from "solid-js"
import { PALETTE } from "../config.ts"
import type { App, ClickHandlers } from "./app.ts"
import { seg, type Color, type KeyItem, type Seg } from "./segs.ts"

export * from "./segs.ts"

/**
 * Eine Textzeile aus Segmenten. `Index` hält die Spans stabil (nur Inhalt/Farbe ändern sich),
 * `selectable={false}`, damit ein Mausdruck keine Textauswahl startet.
 */
export function Line(props: { segs: readonly Seg[]; bg?: Color; click?: ClickHandlers }) {
  return (
    <text wrapMode="none" selectable={false} flexShrink={0} bg={props.bg} onMouseDown={props.click?.onMouseDown} onMouseUp={props.click?.onMouseUp}>
      <Index each={props.segs}>
        {(s) => (
          // opentui/solid: Span-Attribute als Booleans (createTextAttributes), nicht als Bitmaske
          <span style={{ fg: s().fg, bg: s().bg ?? props.bg, bold: s().bold === true, dim: s().dim === true }}>{s().t}</span>
        )}
      </Index>
    </text>
  )
}

/** Zeile aus Keycaps („ o  Session öffnen“), jede klickbar; optional Text davor. */
export function KeyRow(props: { app: App; items: readonly KeyItem[]; prefix?: readonly Seg[]; suffix?: readonly Seg[]; bg?: Color }) {
  const app = props.app
  const th = () => app.theme()
  return (
    <box flexDirection="row" flexShrink={0}>
      <Show when={props.prefix && props.prefix.length > 0}>
        <Line segs={props.prefix!} bg={props.bg} />
      </Show>
      <For each={props.items}>{(k, i) => <Line segs={[...(k.note ? [seg(k.label, th().t3)] : [seg(` ${k.key} `, k.keyColor ?? th().t1, { bg: th().raised }), seg(` ${k.label}`, th().t3)]), seg(i() < props.items.length - 1 ? "  " : "")]} bg={props.bg} click={k.action ? app.click(k.label, k.action) : undefined} />}</For>
      <Show when={props.suffix && props.suffix.length > 0}>
        <Line segs={props.suffix!} bg={props.bg} />
      </Show>
    </box>
  )
}

/** Stopp-Rückfrage: „stoppen?  x ja  Esc nein“ – x rot. */
export function ConfirmRow(props: { app: App; prefix?: readonly Seg[]; bg?: Color }) {
  const app = props.app
  return (
    <KeyRow
      app={app}
      bg={props.bg}
      prefix={[...(props.prefix ?? []), seg("stoppen?", app.theme().t1), seg("  ")]}
      items={[
        { key: "x", label: "ja", keyColor: PALETTE.red, action: () => app.confirmStopYes() },
        { key: "Esc", label: "nein", action: () => app.cancelStop() },
      ]}
    />
  )
}
