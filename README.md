<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset=".github/logo-light.svg">
    <img alt="agent-board" src=".github/logo-light.svg" width="380">
  </picture>
</div>

<div align="center">

[![CI][ci-shield]][ci-url]
[![License: MIT][license-shield]][license-url]
[![OpenCode V2][opencode-shield]][opencode-url]
[![Bun][bun-shield]][bun-url]

</div>

> **A live mission control for multi-agent sessions in the [OpenCode](https://github.com/sst/opencode) terminal UI.** See every agent, its state, activity, context and findings — in one glance, without leaving the terminal.

<div align="center">
  <a href="#quick-start">Quick Start</a> &middot;
  <a href="#features">Features</a> &middot;
  <a href="#keys">Keys</a> &middot;
  <a href="docs/configuration.md">Configuration</a> &middot;
  <a href="https://github.com/timschmidtt/agent-board/issues">Report Bug</a>
</div>

---

<table>
  <tr>
    <th>Sidebar</th>
    <th>Agent column</th>
    <th>Board</th>
  </tr>
  <tr>
    <td><img src="docs/images/sidebar.png" alt="Sidebar view" width="230"></td>
    <td><img src="docs/images/agent-column.png" alt="Agent column view" width="230"></td>
    <td><img src="docs/images/board.png" alt="Board view" width="230"></td>
  </tr>
</table>

<p align="center"><sub>Captured in demo mode (<code>AGENT_BOARD_DEMO=1</code>).</sub></p>

## Why

Running one agent is easy to follow. Running ten is not. When your main agent spawns a swarm of subagents, OpenCode's default UI shows you one session at a time:

- **No visibility** — subagent sessions are hidden; you only see the root chat.
- **Silent stalls** — an agent waiting for a permission prompt looks identical to one that is thinking.
- **Context blindness** — by the time a subagent dies on a full context window, it is too late.
- **Lost findings** — review agents write findings files nobody reads until the end of the run.

agent-board surfaces all four, live. **If you run OpenCode with subagent fan-outs, it is for you; if you only ever talk to a single agent, you don't need it.** It is read-only by design: no prompts are sent, no model or network calls are made — the only writes are stopping a subagent (always behind a confirmation) and an optional debug report.

## Features

- 🧭 **The whole session tree at a glance** — every agent, running or done, in a sidebar, a resizable agent column or a full-screen board.
- 🟡 **Catch blocked agents instantly** — amber means *waiting for you* (permission or question); no more guessing whether an agent is thinking or stuck.
- 📊 **Context tracking per agent** — usage bar, percentage and remaining budget, plus a session-wide context total; amber at 70 %, red at 85 %.
- 🕑 **Activity timeline** — one lane per agent showing what each one was doing and when, reconstructed from session data, including history from before the plugin was loaded.
- ⚡ **Throughput and time to first token** — live tokens/s per agent and in total, a 60-second history and the wait for the first token, so a slow gateway or a stalled stream shows up at once.
- 🔍 **Findings without reading files** — finding counts per agent, parsed live from the report files they write under `.agent-work/`.
- 👀 **Running subagents above the prompt** — "⠋ 3 Subagents laufen · 1 wartet auf dich" right where you type, so you see background work without opening a panel.
- 🛑 **Stop a runaway subagent** with one key and an inline confirmation.
- 🧹 **Stays tidy in long sessions** — agents that finished more than a minute ago fold into one "12 fertig eingeklappt" line in the sidebar, and fully finished groups collapse on the board. Errors, step limits and running agents always stay visible; nothing is removed from totals or findings.
- 🔒 **Read-only and safe** — no prompts, no model or network calls; your session data stays on screen.

## Quick start

```sh
git clone https://github.com/timschmidtt/agent-board.git
mkdir -p ~/.config/opencode/plugins
ln -s "$PWD/agent-board" ~/.config/opencode/plugins/agent-board
```

Then start OpenCode and open any session:

- The **sidebar** (or, on terminals ≥ 108 columns, the auto-opening **agent column**) lists every agent with its state, context bar and current activity.
- Press <kbd>Ctrl</kbd>+<kbd>X</kbd> <kbd>O</kbd> to switch the main area to the full **board**: grouped agent list on the left, details on the right.
- Select an agent with <kbd>↑</kbd>/<kbd>↓</kbd> — details show its assignment, model, step counter, context, activity history and findings.

> **Try it without agents:** start `AGENT_BOARD_DEMO=1 opencode`, then open or start any session — the board replays a recorded 11-agent session, including a step-limit case. Nothing is shown on the start screen.

## Installation

Requirements: **OpenCode V2** (developed and tested against **2.4.1**). A terminal ≥ 108 columns wide enables the auto-opening agent column; everything works narrower (see [Views](#views)).

Link the plugin into OpenCode's plugin folder — OpenCode loads `tui.tsx` from that directory automatically, no config entry needed:

```sh
mkdir -p ~/.config/opencode/plugins
ln -s /path/to/agent-board ~/.config/opencode/plugins/agent-board
```

Remove it again with `rm ~/.config/opencode/plugins/agent-board`. There is deliberately **no `node_modules` and no build step**: runtime dependencies come from OpenCode, and dev-only types/tools live in a separate [`typecheck/`](docs/development.md) folder.

## Views

| View | Where | Toggle |
|---|---|---|
| **Sidebar** | OpenCode's right sidebar (slots `sidebar.content` + `sidebar.footer`; 37 usable columns) | always on unless `sidebar: false` |
| **Prompt status** | One line above the prompt, left (`session.composer.top`): "⠋ 3 Subagents laufen · 1 wartet auf dich"; hidden while none are active | always on unless `composer: false` |
| **Agent column** | Session panel on the right (`session.panel`), width draggable at the divider | <kbd>Ctrl</kbd>+<kbd>X</kbd> <kbd>K</kbd> |
| **Board** | Full-screen session panel: grouped list + detail pane | <kbd>Ctrl</kbd>+<kbd>X</kbd> <kbd>O</kbd> |

OpenCode's own sidebar is fixed at 42 columns, so the agent column exists as a wider alternative: everything the sidebar shows, plus task text and context figures, at a draggable width (24 columns to window width − 44; double-click the divider to reset).

The agent column **auto-opens once per session** on first visit — but only on terminals ≥ 108 columns and only when no terminal pane is open on the right. The plugin never closes your terminal pane.

**Responsive layout:**

- **≥ 110 columns:** list and detail pane side by side (56 columns, narrowing gracefully down to 44).
- **< 110 columns:** list only; <kbd>Enter</kbd> opens details full-screen, <kbd>Esc</kbd> returns.
- The activity lane shrinks down to 16 cells; below that, less important columns drop.
- OpenCode shows its sidebar only on wide terminals (<kbd>Ctrl</kbd>+<kbd>X</kbd> <kbd>B</kbd> toggles it).

## Keys

One keymap for sidebar, agent column and board (leader = <kbd>Ctrl</kbd>+<kbd>X</kbd>):

| Key | Action |
|---|---|
| <kbd>Ctrl</kbd>+<kbd>X</kbd> <kbd>O</kbd> | chat ↔ board (also in the command palette: "Agent-Board ein/aus") |
| <kbd>Ctrl</kbd>+<kbd>X</kbd> <kbd>K</kbd> | agent column on/off |
| <kbd>↑</kbd> <kbd>↓</kbd> | select agent |
| <kbd>Space</kbd> | collapse/expand row (sidebar) or group (board); state persists |
| <kbd>Enter</kbd> | sidebar: open board with this agent · board (narrow): full detail view |
| <kbd>O</kbd> | open the agent's session |
| <kbd>X</kbd> | stop agent (with inline confirmation) |
| <kbd>H</kbd> | hide a finished/aborted agent in the sidebar (board and totals keep it; remembered across restarts) |
| <kbd>C</kbd> | copy session ID |
| <kbd>F</kbd> | sidebar: show/fold finished agents · board: only-active filter (remembered) |
| <kbd>P</kbd> | board: show full prompt |
| <kbd>Esc</kbd> | cancel confirmation → leave selection → back to chat |

Mouse clicks work throughout: select rows, toggle groups, switch chat/board, press the on-screen keycaps. If clicks seem lost, start with `AGENT_BOARD_DEBUG=1` — every click reaching the plugin shows a diagnostic toast.

## Reading the board

Each agent's lane cell shows the activity that dominated that slice of time:

| Glyph | Activity | Glyph | Activity |
|---|---|---|---|
| `·` | before start / after end | `┄` | delegating (subagent running) |
| `▁` | thinking | `▂` | waiting for you (amber) |
| `▂` | searching (read, grep, git, shell, MCP reads) | `✓` | done (green) |
| `▄` | writing code or reports | `■` | aborted (muted) |
| `▆` | building / testing / linting | `✗` | error (red) |

**Finished agents fold away.** In the sidebar and agent column, an agent that has been done or aborted for a minute moves into a single "N fertig eingeklappt · zeigen" line (<kbd>F</kbd> or a click shows them again). Running and waiting agents, errors and step limits stay, as does the agent you have selected, expanded or are about to stop. On the board, a group whose agents are all done or aborted collapses after a minute; open it with <kbd>Space</kbd> and it stays open. Folding is display only — totals, findings and lanes still include every agent. Turn it off with `AGENT_BOARD_AUTOHIDE=0`.

Color semantics are consistent everywhere: **amber** = waiting for you or context ≥ 70 %, **red** = error or context ≥ 85 %, **green** = done. Findings use severity colors — high red, medium amber, low muted.

## Architecture

One `Source` boundary feeds both the live tracker (OpenCode events + data queries) and the recorded demo scenarios, so the UI, the demo mode and the unit tests all run on the same reactive store. Pure logic (context math, lane reconstruction, findings parsing) is framework-free and unit-tested.

```mermaid
flowchart LR
    subgraph OpenCode TUI
        OC["@opencode/plugin/tui<br/>data queries + events"]
        SLOTS["UI slots:<br/>sidebar.content / sidebar.footer<br/>session.composer.top<br/>session.panel ×2 · keymap layer"]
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

→ [Architecture and data provenance in detail](docs/how-it-works.md) — events used, context math, lane precedence, findings parsing rules.

## Configuration

Nine options tune everything: demo scenarios, toggle keys, agent-column behavior, folding of finished agents, findings, per-agent colors and debug mode — set via environment variables (`AGENT_BOARD_*`) or `ctx.options` when loaded as a package.

```sh
AGENT_BOARD_KEY='<leader>p' opencode  # remap the board toggle
AGENT_BOARD_DEMO=states opencode      # error/aborted demo scenario
```

→ [Full options reference with defaults and colors](docs/configuration.md)

## Development

`bun run check` runs typecheck (strict `tsc`), lint (Biome) and tests (Bun, 85 % coverage gate) in one command; CI repeats all three on every push. There is no build step — OpenCode loads the TypeScript sources directly.

→ [Development guide](docs/development.md) — setup, scripts, CI, tmux layout testing, manual release checks.

## Known limitations

- **Sidebar:** OpenCode only shows it on wide terminals and **never in child sessions**.
- **Lane wait times** (amber) are recorded only from plugin start onward — permission/form requests carry no timestamps in OpenCode's types.
- **Tool inputs** are typed as `JsonValue`; paths and commands are parsed defensively, MCP tools only coarsely by name.
- **Esc:** in panels, Esc is captured at high priority by the plugin. Whether it reliably avoids OpenCode's global `session.interrupt` binding during a *running* session is not yet verified in every terminal; <kbd>Q</kbd> always works.
- **Root agent while children run** is shown as "coordinating subagents" with a spinner even though the root session itself is not executing.
- **CPU:** idle is free (measured: no difference to plain OpenCode). While agents run, the 80 ms spinner costs ~7 % of one core, ~9 % with the board open.
- **Coexistence with `opencode-subagent-magazine`:** it still renders its own sidebar below; remove its entry from `~/.config/opencode/cli.json` if agent-board should replace it.

## Contributing

Before opening a pull request:

1. `bun run check` is green (typecheck, lint, tests, coverage gate).
2. Behavior changes get an entry under *Unreleased* in [CHANGELOG.md](CHANGELOG.md) (Keep a Changelog, Semantic Versioning).
3. New pure-logic behavior should come with unit tests; UI layout changes can be verified with the [tmux recipe](docs/development.md#layout-testing-in-tmux).

## License

[MIT](LICENSE) © 2026 Tim Schmidt

<!-- badges -->
[ci-shield]: https://github.com/timschmidtt/agent-board/actions/workflows/ci.yml/badge.svg
[ci-url]: https://github.com/timschmidtt/agent-board/actions/workflows/ci.yml
[license-shield]: https://img.shields.io/github/license/timschmidtt/agent-board.svg
[license-url]: LICENSE
[opencode-shield]: https://img.shields.io/badge/OpenCode-V2%20(2.4.1)-blueviolet
[opencode-url]: https://opencode.ai
[bun-shield]: https://img.shields.io/badge/runtime-Bun-000000?logo=bun&logoColor=f9f1e1
[bun-url]: https://bun.sh
