# Changelog

All notable changes to agent-board are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.0] – 2026-12-03

### Added

- **Running subagents above the prompt**: a status line on the left above the input shows how
  many subagents are running and how many wait for you ("⠋ 3 Subagents laufen · 1 wartet auf
  dich"). It disappears when none are active. Option `composer` / `AGENT_BOARD_COMPOSER=0` turns
  it off.

## [0.2.0] – 2026-12-02

### Added

- **Finished agents fold away in long sessions**: in the sidebar and agent column, agents that
  have been done or aborted for a minute move into one "N fertig eingeklappt · zeigen" line;
  <kbd>F</kbd> or a click shows them again. Running, waiting, failed and step-limit agents stay
  visible, as does the selected, expanded or stop-confirming agent. On the board, groups whose
  agents are all done/aborted collapse after a minute; a group opened by hand stays open. Totals,
  findings and lanes are unaffected. Option `autoHide` / `AGENT_BOARD_AUTOHIDE=0` turns it off.

### Changed

- The board's <kbd>F</kbd> "only active" filter and agents hidden with <kbd>H</kbd> are now
  remembered across restarts. "N ausgeblendet · zeigen" only brings back the current session's
  agents.

## [0.1.0] – 2026-11-30

First public release. Tested with OpenCode 2.4.1.

### Added

- **Sidebar view** (37 usable columns): agent list with state, activity, context bar, lane and
  findings in OpenCode's right sidebar, plus a "context total" footer.
- **Agent column**: session panel on the right with everything the sidebar shows, draggable
  width, opens automatically on the first visit of a session (from 108 columns, and only when no
  terminal pane is open).
- **Full-screen board**: agent list grouped by agent type (collapsible) with a detail pane; on
  narrow terminals the details open full-screen.
- **Activity lane**: timeline per agent (thinking / searching / writing / building / delegating /
  waiting), reconstructed from message parts — also for agents that started before the plugin
  was loaded.
- **Context like OpenCode shows it**: current context per agent (after the last compaction,
  before a revert boundary), limit from the message's model; "context total" is the sum of the
  current contexts, not the cumulative server total.
- **Throughput and time to first token**: the footer shows a 60-second history (12 × 5 s), the
  live rate `~48 tok/s` summed over all streaming sessions of the tree, the three fastest agent
  types and `⏱` (time to first token: median of the last 5 steps, or the current wait if it is
  longer; amber from 5 s, red from 15 s, only while something runs). Running agents show
  `~24 tok/s` in sidebar, agent column and board; the board details show the exact average rate
  and TTFT average / max. Estimated from text, reasoning and tool-input deltas (characters ÷ 3.5,
  calibrated per model) and replaced by the reported usage when a step ends. Own redraw clock:
  at most 2 redraws per second, no timer while idle.
- **Stop a subagent** with an inline confirmation (`session.interrupt`, the plugin's only
  writing call).
- **Findings**: reads report files under `.agent-work/` (only inside the project folder,
  symlink-safe) and counts `F<n> [severity] …` as well as `[critical|important|minor]` lines.
- **Options** via environment variables or `ctx.options`: demo scenarios, keys, colors,
  sidebar/column behavior, debug report (`AGENT_BOARD_DEBUG=1`, <kbd>Ctrl</kbd>+<kbd>X</kbd>
  <kbd>D</kbd> writes a text-free JSON report under `~/OpenCode-Reports/`).
- **Quality checks**: unit tests (`bun test`) with an 85 % line-coverage gate, strict typecheck
  (types in the dev-only `typecheck/` folder), Biome lint/format, CI, and Stryker mutation tests
  on the logic modules (a signal, not a gate). See [docs/TESTING.md](docs/TESTING.md).

[Unreleased]: https://github.com/timschmidtt/agent-board/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/timschmidtt/agent-board/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/timschmidtt/agent-board/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/timschmidtt/agent-board/releases/tag/v0.1.0
