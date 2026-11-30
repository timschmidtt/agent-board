# Development

## Setup and commands

```sh
(cd typecheck && npm install)   # one-time: dev types & tools (tsc, Biome, Stryker)
bun run check                   # typecheck + lint + tests, one command
bun test                        # unit tests: tokens, context math, lane, findings, …
bun run test:coverage           # tests + coverage with an 85 % line baseline gate
bun run lint / lint:fix         # Biome (lint + format)
bun run format / format:check   # Biome formatting only
bun run mutate                  # optional: Stryker mutation tests on the logic modules
```

## No build step — on purpose

OpenCode loads the plugin directly as TypeScript sources under Bun; there is nothing to bundle. `bun run typecheck` (strict `tsc`, two projects: product code + tests) is the build-equivalent check. Runtime dependencies (`@opencode/plugin`, `solid-js`, `@opentui/*`) are provided by OpenCode; dev-only types and tools live in the separate `typecheck/` folder and are never loaded at runtime. A stray `node_modules` in the plugin folder could cause a second copy of `solid-js` to be loaded — that is deliberately avoided.

## CI

`.github/workflows/ci.yml` runs lint (Biome), typecheck (`tsc --strict`) and tests with the coverage gate on every push and pull request. The Stryker mutation stage runs as a signal (`continue-on-error`), not a gate. Tooling rationale: [TESTING.md](TESTING.md).

## Layout testing in tmux

```sh
tmux new -d -s oc -x 200 -y 50 'AGENT_BOARD_DEMO=1 opencode -c'
tmux capture-pane -p -e -t oc
tmux resize-window -t oc -x 120 -y 45

# mouse click at column 150, row 10 (1-based) as an SGR event:
tmux send-keys -t oc -l $'\e[<0;150;10M'; tmux send-keys -t oc -l $'\e[<0;150;10m'
```

Testing without your own config and without `opencode-subagent-magazine`: point `XDG_CONFIG_HOME` at a folder whose `opencode/` contains symlinks to your real files, but its own `cli.json` (`"plugins": []`) and `plugins/agent-board` → this repo. Note: <kbd>Ctrl</kbd>+<kbd>X</kbd> <kbd>B</kbd> writes `session.sidebar` into that folder's `cli.json`.

## Manual testing

Unit tests cover the logic and the line layout; what they cannot cover is the interplay with a live OpenCode session. Before a release, run a session with a few parallel subagents and check:

- Sidebar, agent column and board show the same agents, states and context figures; context % matches OpenCode's own display for that session.
- Lanes form a staircase and also cover agents that started before the plugin was loaded.
- A permission prompt turns the agent amber ("waiting for you"); finished agents get ✓, aborted ■, failed ✗.
- `x` stops a subagent after the inline confirmation; `o`, `c`, `h`, Space and Enter do what the [keys table](../README.md#keys) says and never end up in the prompt.
- <kbd>Esc</kbd> in the board while the root agent runs closes the board without interrupting the session.
- Throughput: the footer shows `~N tok/s` while agents stream, the sum matches the per-agent rates, and it falls back to `—` a few seconds after the stream ends.
- `~/.local/share/opencode/log/opencode.log` has no `ERROR`/`WARN` lines from agent-board.

Behavior changes get an entry under *Unreleased* in [CHANGELOG.md](../CHANGELOG.md) (Keep a Changelog format, Semantic Versioning).
