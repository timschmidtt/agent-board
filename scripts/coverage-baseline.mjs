// Coverage baseline gate: Bun 1.4.5 has no --coverage-threshold, so this script checks it.
// Reads coverage/lcov.info (written by `bun test --coverage`) and compares line coverage across
// ALL included src modules with the baseline. Run via `bun run test:coverage`.
//
// The gate sits a little below the measured value (~88 %) so small refactorings don't break it
// right away; raise it step by step towards ~90 %.
const BASELINE = 85

import { readFileSync } from "node:fs"

let found = 0
let hit = 0
try {
  const lcov = readFileSync("coverage/lcov.info", "utf8")
  for (const line of lcov.split("\n")) {
    if (line.startsWith("LF:")) found += Number(line.slice(3))
    else if (line.startsWith("LH:")) hit += Number(line.slice(3))
  }
} catch {
  console.error("coverage/lcov.info is missing — run `bun test --coverage` first.")
  process.exit(1)
}

if (found === 0) {
  console.error("coverage/lcov.info contains no line data.")
  process.exit(1)
}

const pct = (hit / found) * 100
const bar = `${pct.toFixed(2)} % line coverage (${hit}/${found})`
if (pct < BASELINE) {
  console.error(`Coverage below baseline ${BASELINE} %: ${bar}`)
  process.exit(1)
}
console.log(`Coverage baseline ok: ${bar} >= ${BASELINE} %`)
