# Configuration

agent-board works with zero configuration. Everything below is optional.

## How options are set

Options can be set via `ctx.options` (when the plugin is loaded as a package through `cli.json`) or, since OpenCode 2.4.1's config schema has no `options` field for local plugin folders, via environment variables. **`ctx.options` always wins** over the environment.

## Options

| Option | Environment variable | Default | Meaning |
|---|---|---|---|
| `demo` | `AGENT_BOARD_DEMO=1` or a scenario name | `false` | Demo mode with recorded scenarios: `session` (11 agents, incl. step-limit), `audit`, `start`, `states` (error/aborted) |
| `key` | `AGENT_BOARD_KEY` | `<leader>o` | Board toggle key (OpenCode key syntax, `<leader>` = <kbd>Ctrl</kbd>+<kbd>X</kbd>) |
| `columnKey` | `AGENT_BOARD_COLUMN_KEY` | `<leader>k` | Agent-column toggle key |
| `column` | `AGENT_BOARD_COLUMN=sidebar` | `"panel"` | `"panel"`: auto-open agent column on first visit; `"sidebar"`: key only |
| `sidebar` | `AGENT_BOARD_SIDEBAR=0` | `true` | Disable the sidebar view (board remains) |
| `composer` | `AGENT_BOARD_COMPOSER=0` | `true` | Status line above the prompt, left: "⠋ 3 Subagents laufen · 1 wartet auf dich". Hidden while no subagent is running or waiting |
| `autoHide` | `AGENT_BOARD_AUTOHIDE=0` | `true` | Fold agents that have been done/aborted for a minute: sidebar and agent column show them as one "N fertig eingeklappt" line (<kbd>F</kbd> toggles), the board collapses fully finished groups. Running, waiting, failed and step-limit agents always stay visible. With `false`, <kbd>F</kbd> in the sidebar still folds on demand |
| `findings` | — | `true` | Read findings from `.agent-work/` |
| `colors` | — | see below | Per-agent-type colors, e.g. `{ "builder": "#FFA94D" }` (package options only) |
| `debug` | `AGENT_BOARD_DEBUG=1` | `false` | Click-diagnostic toasts; enables <kbd>Ctrl</kbd>+<kbd>X</kbd> <kbd>D</kbd> to write a raw token report to `~/OpenCode-Reports/` |

## Examples

```sh
AGENT_BOARD_DEMO=1 opencode           # demo scenario
AGENT_BOARD_DEMO=states opencode      # specific scenario: error / aborted states
AGENT_BOARD_KEY='<leader>p' opencode  # different toggle key
AGENT_BOARD_COLUMN=sidebar opencode   # no auto-opening agent column
AGENT_BOARD_AUTOHIDE=0 opencode       # keep finished agents in the list
```

## Colors

Default agent colors:

| Agent type | Color | Agent type | Color |
|---|---|---|---|
| `dev` | `#5B9DFF` | `builder` | `#FFA94D` |
| `explorer` | `#3FC5D0` | `writer` | `#A8B5C9` |
| `perf-analyst` | `#FF7A90` | `ui-checker` | `#63D08A` |
| `reviewer` | `#B48CFF` | unknown | `#8A93A6` |

Surface colors (chat/board background, sidebar/detail column, selection, keycaps) come from OpenCode's active theme; the plugin's own palette only covers text, lines and state colors (amber = waiting for you / context ≥ 70 %, red = error / context ≥ 85 %, green = done).
