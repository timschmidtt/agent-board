# How it works

Architecture and data provenance for the curious and for contributors. Nothing here is needed to use the plugin.

## Architecture

```mermaid
flowchart LR
    subgraph OpenCode TUI
        OC["@opencode/plugin/tui<br/>data queries + events"]
        SLOTS["UI slots:<br/>sidebar.content / sidebar.footer<br/>session.panel ×2 · keymap layer"]
    end
    subgraph agent-board
        TUI["tui.tsx<br/>Plugin.define"]
        SRC{{"Source"}}
        TRK["tracker.ts<br/>live: events + queries"]
        DEMO["demo.ts<br/>recorded scenarios"]
        CORE["pure modules<br/>tokens · lane · derive · findings · format"]
        UI["Solid components<br/>Sidebar · Column · Board · Detail"]
    end
    OC --> TRK
    TRK --> SRC
    DEMO --> SRC
    SRC --> CORE
    CORE --> UI
    TUI --> SLOTS
    UI --> SLOTS
```

- **Entry** — `tui.tsx` calls `Plugin.define()` and registers everything in `setup()`: a global keymap layer (board/column toggles, optional debug report), the board and agent-column panels in `session.panel`, and the sidebar views — each returned as a disposer for clean teardown and hot reload.
- **`Source` interface** (`src/types.ts`) — the single data boundary. `createTrackerSource` wires live OpenCode events (`session.execution.*`, `permission.*`, `form.*`, `session.tool.*`, `session.step.*`) and data queries (`session.root/family/list`, `session.status`, model/agent info) into a reactive store; `createDemoSource` replays recorded sessions with the same shape. The UI cannot tell them apart, which is what makes the demo mode and the unit tests possible.
- **Pure logic** — context math (`tokens.ts`), lane reconstruction (`lane.ts`), state derivation (`derive.ts`), findings parsing (`findings.ts`), number formatting (`format.ts`) are framework-free, deterministic and unit-tested.
- **UI** — SolidJS + `@opentui/solid` components; a shared selection/action store (`ui/app.ts`) drives all three views from one state, so keys and clicks behave identically everywhere. A single clock (`model.ts`) throttles recomputation (lane: 1/s; spinner: 80 ms only while agents run — no timers in idle).

## Where the data comes from

All types come from `@opencode/plugin/tui` and `@opencode/client` 2.4.1:

- **Session tree:** `data.session.root/family/list` (via `parentID`) plus `session.created` events. Multiple instances of the same agent type are suffixed in start order (`explorer A`, `B`, …).
- **State:** `session.execution.started|succeeded|failed|interrupted` (a `reason: "superseded"` is ignored), `permission.asked|replied`, `form.created|replied|cancelled`; reconciled on first paint with `data.session.status()`, the permission/form lists and `SessionInfo.outcome`.
- **Steps:** assistant answers / `session.step.started`, with the per-agent maximum from `AgentInfo.steps` (agent file frontmatter). Reaching it is detected heuristically (normal finish with as many assistant steps as allowed since the last input) and shown as a step-limit warning.
- **Activity:** `session.tool.input.started` + `session.tool.called`, falling back to the tool parts of stored messages. Shell commands are classified by known tools (`git`, `swiftlint`, `xcodebuild`, `swift build/test`, …) — an iOS-flavored example set that generalizes to any shell work.
- **Numbers:** compact format everywhere (`999`, `1,1k`, `99k`, `1M`, never `,0`); durations as `0:59`, `14:40`, `1:00:00` (`src/format.ts`).

## Activity lane reconstruction

The lane is rebuilt from tool parts (`time.created` / `time.completed` on `SessionMessageAssistantTool`) and assistant-message timestamps — including for agents that ran **before the plugin was loaded**. Recomputation runs at most once per second. On overlapping activities, precedence is: waiting > building > writing > searching > delegating > thinking > delegating (gap filler).

**Known boundary:** permission and form requests carry no timestamps in OpenCode's types, so amber "waiting for you" segments are only recorded from plugin start onward (via `permission.asked/replied` and `form.created/replied/cancelled`).

## Context math

Per agent, computed the same way as OpenCode's own `contextUsage`: the last assistant message with usage after the last completed compaction (`input + output + reasoning + cache.read + cache.write`), against the context limit of **that message's model** (`ModelInfo.limit.context` from the server). A step that just ended but is not yet in the message cache is substituted as its message. Running agents show what is still free; finished agents show their level at the end, dimmed. Bars: neutral grey up to 69 %, amber from 70 %, red from 85 %; "–" before the first answer.

The header, the summary line and the sidebar footer show **context total** — the sum currently sitting in the context windows across the whole session tree (capped at each model's limit; every session counted exactly once; hidden agents included; raw values summed before formatting). Deliberately **not** shown: the server's cumulative usage counter (`SessionInfo.tokens`), which re-counts the full context on every step and can inflate a single analyst into millions of tokens; that figure only appears in the debug report (`serverCumulativeTotal`).

## Throughput (tokens/s) and time to first token

Measured in `src/throughput.ts` (pure, unit-tested) from OpenCode 2.4.1 events. Live estimate: characters of the ephemeral `session.text.delta`, `session.reasoning.delta` and `session.tool.input.delta` events ÷ 3.5 (calibrated per model as a moving average, in memory only), summed over a sliding 10 s window per session. Tool-input deltas count because `tokens.output` includes tool calls; without them a file-writing step would look idle and its exact correction would blow up a few text samples. A session that has not streamed for 3 s drops out; with nothing streaming the footer shows `—`, never `0`.

At the end of a step the estimate is replaced by the exact value, `(output + reasoning) ÷ (stream end − first token)`. Stream end is `session.step.streamed` (the provider response boundary); `session.step.ended` only arrives after the step's tools settle (measured: 38 s later on a task call). Steps ending in tool calls correct the estimate but do not calibrate the factor (their arguments may not be streamed). Aborted or failed steps count up to the abort, without correction.

TTFT is step start (`session.step.started.data.started`) to the first token (`session.step.first-token` or the first delta, whichever is earlier). Completed steps from before the plugin started are filled in from stored assistant messages (`time.created/firstToken/streamed/completed`, `tokens`). Rendering uses its own clock that ticks at most twice per second and stops when nothing streams or waits for a first token, so deltas never trigger a board snapshot.

## Findings parsing

Whenever an agent writes a file under `.agent-work/`, the plugin re-reads it (at most once per second per file, only inside the session's working directory after resolving symlinks, max 2 MB) and counts finding lines of these shapes:

```
F3 [high] src/foo.swift:120 — Retained cycle — …
F4 CONFIRMED | PARTLY | REJECTED
[critical] | [important] | [minor] …
```

Severity colors: high red, medium amber, low muted.
