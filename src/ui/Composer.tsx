/** @jsxImportSource @opentui/solid */
// Ansicht über dem Eingabefeld (Slot session.composer.top): wie viele Subagents gerade laufen/warten.
import { createMemo, Show } from "solid-js"
import type { App } from "./app.ts"
import { Line } from "./common.tsx"
import { composerSegs } from "./composerLines.ts"

export function ComposerStatus(props: { app: App; sessionID: string }) {
  const app = props.app
  const segs = createMemo(() => composerSegs(app.snapshot(props.sessionID), app.frame(), app.theme()))
  return (
    <Show when={segs().length > 0}>
      <box flexDirection="row" flexShrink={0} paddingLeft={1}>
        <Line segs={segs()} />
      </box>
    </Show>
  )
}
