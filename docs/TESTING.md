# Testing and checks

## Tools

| Check | Tool | Why |
|---|---|---|
| Unit tests | **`bun test`** (`bunfig.toml`) | The plugin host (OpenCode) runs on Bun itself; the tests load `solid-js` and the `src` modules (with `.ts` extensions) through the same resolution as at runtime. Vitest would add a second, different module resolution plus a root `node_modules`, which this repo deliberately avoids (see the README). |
| Types | **`tsc --noEmit`** from `typecheck/` | `strict` mode, no emit — there is nothing to build. Two projects: `tsconfig.json` checks the product code (`src/`, `tui.tsx`), `tsconfig.test.json` also checks all test files (with `bun:test` types). |
| Lint + format | **Biome** (`biome.json`) | `biome check` runs lint rules, format check and import sorting in one step, so ESLint and Prettier are not needed. |
| Mutation | **Stryker** (`stryker.config.json`) | Checks whether the tests really catch changes in the logic modules (a signal, not a gate). |

**No `build` script:** OpenCode loads the plugin directly as TypeScript under Bun; there is no
bundle step. The build-equivalent check is `bun run typecheck`, combined with lint and tests in
`bun run check`.

## One-time setup

```sh
(cd typecheck && npm install)   # dev types and tools (tsc, Biome, Stryker), never loaded at runtime
```

## Commands

| Command | What | A failure means … |
|---|---|---|
| `bun run check` | typecheck + lint + tests in sequence | one of the checks failed |
| `bun run typecheck` | `tsc -p tsconfig.json --noEmit` + `tsc -p tsconfig.test.json --noEmit` (both strict) | type error in `src/`, `tui.tsx` or `test/` |
| `bun run lint` | `biome check .` (lint + format check) | rule or format violation |
| `bun run lint:fix` | the same with autofix | – |
| `bun run format` | format only (writes) | – |
| `bun run format:check` | format check only (no writes) | files are not Biome-formatted |
| `bun test` | all tests once | a test failed |
| `bun run test:watch` | tests in watch mode | – |
| `bun run test:coverage` | tests + coverage (terminal text + `coverage/lcov.info`) **and** the baseline gate | a test failed or line coverage is below the baseline |
| `bun run mutate` | Stryker on `tokens/lane/history` | – (report under `reports/mutation`) |

`coverage/lcov.info` comes from the reporter settings in `bunfig.toml` (`text` + `lcov`,
`coverageSkipTestFiles`); the `coverage/` directory is git-ignored.

## Test folder

```
test/
  <module>.test.ts  – one file per src module (format ↔ src/format.ts, tracker ↔ src/tracker.ts …)
  selftest.test.ts  – broad self-test across several modules
  fixtures/         – recorded, anonymized event sequences (e.g. the throughput golden test)
  golden/           – optional reports from real sessions (git-ignored; tests skip without them)
```

New tests go into `test/<module>.test.ts`; `bun test` picks them up automatically.
Conventions: `describe`/`expect` from `bun:test`, short real waits instead of fake timers, no
network access, file system only under `mkdtemp(tmpdir())`.

## Coverage

Every `src/**/*.ts` module is imported by at least one test, so the report lists all of them.
Not included: `tui.tsx` and `src/ui/*.tsx` — they need the OpenCode host pane and are covered
through the line-building modules (`boardLines`, `columnLines`, `sidebarLines`,
`throughputLines`, `segs`).

**Gate:** `scripts/coverage-baseline.mjs` (run at the end of `test:coverage`) requires **85 %
line coverage** over the lcov totals, a little below the measured value so refactorings don't
break it right away. Bun 1.4.5 cannot enforce thresholds itself (`--coverage-threshold` does not
exist in this version), hence the small script instead of an extra package. The largest gaps
are the event paths in `tracker.ts` and `ui/hostPanes.ts`.

## CI

`.github/workflows/ci.yml`: `npm ci` in `typecheck/` → Biome → tsc → `bun run test:coverage`
(with the baseline gate, `coverage/lcov.info` uploaded as an artifact) → a separate,
non-blocking Stryker job.
