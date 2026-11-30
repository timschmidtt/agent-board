// Selbsttest ohne OpenCode: `bun test` (TypeScript wird von bun direkt ausgeführt).
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "bun:test"
import { describeTool, toolPaths } from "../src/activity.ts"
import { FindingsReader, findingTitle, parseFindings } from "../src/findings.ts"
import { buildHistory, cleanPrompt, type ToolCall } from "../src/history.ts"
import { contextLevel, duration, tokens } from "../src/format.ts"
import { flatten, laneCells, laneKindOf, type LaneSegment } from "../src/lane.ts"

test("Funde, Verifikation und Review werden gezählt", () => {
  const f = parseFindings(
    [
      "- F1 [high] Sources/A.swift:42 — Thumbnail-Cache abgeschaltet — Details",
      "* F2 [medium] B.swift:1 — Abfrage auf dem Main-Thread",
      "F3 [low-medium] C.swift:9 — Drittes — x",
      "- F1 CONFIRMED reproduziert",
      "- F2 REJECTED",
      "- F3 PARTLY",
      "- [important] D.swift:3 — Fehlerbehandlung fehlt — x",
      "Fließtext mit F9 [high] mittendrin zählt nicht",
    ].join("\n"),
  )
  assert.equal(f.total, 3)
  assert.equal(f.bySeverity.high, 1)
  assert.equal(f.bySeverity["low-medium"], 1)
  assert.deepEqual([f.confirmed, f.partly, f.rejected], [1, 1, 1])
  assert.equal(f.review.important, 1)
  assert.equal(f.recent[0]!.title, "Thumbnail-Cache abgeschaltet")
  assert.equal(findingTitle("x.swift:1 — Titel — Rest"), "Titel")
})

test("Tätigkeiten statt Befehle", () => {
  assert.equal(describeTool("grep", { pattern: "x" }).activity, "sucht Informationen")
  assert.equal(describeTool("edit", { filePath: ".agent-work/p/analyst-1.md" }).activity, "schreibt Bericht")
  assert.equal(describeTool("write", { filePath: "Sources/A.swift" }).activity, "schreibt Code")
  assert.equal(describeTool("shell", { command: "xcodebuild -scheme App build" }).activity, "baut die App")
  assert.equal(describeTool("shell", { command: "xcodebuild test -scheme App" }).activity, "testet")
  assert.equal(describeTool("shell", { command: "swiftlint" }).activity, "prüft Stil")
  assert.equal(describeTool("shell", { command: "git diff" }).activity, "prüft Änderungen")
  assert.equal(describeTool("subagent", { agent: "reviewer" }).activity, "delegiert an reviewer")
  assert.equal(describeTool("report", {}).activity, "veröffentlicht Report")
  assert.equal(describeTool("shell", { command: "ls -la" }).activity, "arbeitet im Terminal")
  assert.equal(describeTool("shell", { command: "ls -la" }).short, "arbeitet")
  assert.equal(describeTool("read", { filePath: ".agent-work/p/explorer-map.md" }).activity, "sucht Informationen")
  assert.equal(describeTool("todowrite", {}).activity, "denkt nach")
  // nur Bezeichnungen aus der Tabelle; Kurzformen sind Anfänge der Langform
  const allowed = /^(sucht Informationen|schreibt Bericht|schreibt Code|baut die App|testet|prüft Stil|prüft Änderungen|arbeitet im Terminal|delegiert an .+|delegiert|veröffentlicht Report|denkt nach)$/
  for (const [n, i] of [
    ["read", {}],
    ["grep", {}],
    ["edit", { filePath: "a.swift" }],
    ["edit", { filePath: ".agent-work/a.md" }],
    ["shell", { command: "xcodebuild build" }],
    ["shell", { command: "xcodebuild test" }],
    ["shell", { command: "swiftlint" }],
    ["shell", { command: "git status" }],
    ["shell", { command: "make" }],
    ["subagent", { agent: "x" }],
    ["report", {}],
    ["todowrite", {}],
    ["question", {}],
    ["mcp_unknown", {}],
  ] as const) {
    const d = describeTool(n, i as Record<string, unknown>)
    assert.match(d.activity, allowed, `${n}: ${d.activity}`)
    assert.ok(d.activity.startsWith(d.short), `${n}: Kurzform ${d.short}`)
  }
  assert.deepEqual(toolPaths({ patchText: "*** Update File: .agent-work/r.md\n" }), [".agent-work/r.md"])
})

test("Zahlenformat: 847 · 9,2k · 75k · 1,4M, nie ,0", () => {
  assert.equal(tokens(0), "0")
  assert.equal(tokens(847), "847")
  assert.equal(tokens(999), "999")
  assert.equal(tokens(1000), "1k")
  assert.equal(tokens(9_149), "9,1k")
  assert.equal(tokens(9_200), "9,2k")
  assert.equal(tokens(9_960), "10k")
  assert.equal(tokens(58_000), "58k")
  assert.equal(tokens(75_000), "75k")
  assert.equal(tokens(74_900), "75k")
  assert.equal(tokens(131_072), "131k")
  assert.equal(tokens(999_400), "999k")
  assert.equal(tokens(999_600), "1M")
  assert.equal(tokens(1_400_000), "1,4M")
  assert.equal(tokens(2_000_000), "2M")
  assert.equal(tokens(3_599_000), "3,6M")
  for (const n of [1000, 2000, 10_000, 75_000, 1_000_000, 2_000_000]) assert.ok(!tokens(n).includes(",0"), `${n}: ${tokens(n)}`)
  assert.equal(duration(221_000), "3:41")
})

test("Kontextfarbe an den Grenzen 69/70/84/85 %", () => {
  assert.equal(contextLevel(undefined), "unknown")
  assert.equal(contextLevel(0), "normal")
  assert.equal(contextLevel(69), "normal")
  assert.equal(contextLevel(70), "warn")
  assert.equal(contextLevel(84), "warn")
  assert.equal(contextLevel(85), "critical")
  assert.equal(contextLevel(100), "critical")
})

test("Spur: Segmente → Zellen auf gemeinsamer Zeitachse", () => {
  const S = 1000
  const kinds = (cells: ReturnType<typeof laneCells>) => cells.map((c) => (c.type === "track" ? "·" : c.type === "end" ? "E" : c.kind[0]!)).join("")
  // 10 Zellen à 10 s; Agent läuft 20–60 s: denkt 20–25, sucht 25–60 → fertig bei 60
  const seg: LaneSegment[] = [
    { start: 20 * S, end: 25 * S, kind: "think" },
    { start: 25 * S, end: 60 * S, kind: "search" },
  ]
  // Zelle 2 (20–30 s): je 5 s denkt/sucht → die zuerst gefundene Art
  assert.equal(kinds(laneCells(seg, 0, 100 * S, 10, { finished: true, ended: 60 * S })), "··tsssE···")
  // je Zelle gewinnt die längste Art: 20–27 denkt (7 s) gegen 27–30 sucht (3 s)
  assert.equal(
    kinds(
      laneCells(
        [
          { start: 20 * S, end: 27 * S, kind: "think" },
          { start: 27 * S, end: 30 * S, kind: "search" },
        ],
        0,
        100 * S,
        10,
        { finished: true, ended: 30 * S },
      ),
    ),
    "··tE······",
  )
  // laufend: offenes Segment reicht bis jetzt, letzte Zelle = aktuelle Tätigkeit
  const run: LaneSegment[] = [
    { start: 50 * S, end: 95 * S, kind: "search" },
    { start: 95 * S, kind: "build" },
  ]
  assert.equal(kinds(laneCells(run, 0, 100 * S, 10, { finished: false, current: "build" })), "·····ssssb")
  // Endmarke in der letzten Zelle, wenn das Ende ganz rechts liegt
  assert.equal(kinds(laneCells(seg, 0, 60 * S, 6, { finished: true, ended: 60 * S })), "··tssE")
  // gleiche Achse, gröber (Sidebar): weniger Zellen, gleiche Lage
  assert.equal(kinds(laneCells(seg, 0, 100 * S, 5, { finished: true, ended: 60 * S })), "·ssE·")
  // Zuordnung Tätigkeit → Art
  assert.equal(laneKindOf("read"), "search")
  assert.equal(laneKindOf("write-report"), "write")
  assert.equal(laneKindOf("test"), "build")
  assert.equal(laneKindOf("delegate"), "delegate")
  // Überlappung: Warten > Tool > Denken > delegiert (Lückenfüller)
  const flat = flatten([
    { start: 0, end: 100, kind: "think" },
    { start: 10, end: 40, kind: "search" },
    { start: 20, end: 30, kind: "wait" },
    { start: 90, end: 200, kind: "delegate", prio: 0 },
  ])
  assert.deepEqual(
    flat.map((x) => [x.start, x.end, x.kind]),
    [
      [0, 10, "think"],
      [10, 20, "search"],
      [20, 30, "wait"],
      [30, 40, "search"],
      [40, 100, "think"],
      [100, 200, "delegate"],
    ],
  )
  // offenes Ende bleibt offen
  assert.equal(
    flatten([
      { start: 0, end: 10, kind: "think" },
      { start: 10, kind: "build" },
    ]).at(-1)!.end,
    undefined,
  )
})

test("FindingsReader: gedrosselt, nur unter .agent-work/ im Projekt", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "agent-board-"))
  const project = path.join(root, "proj")
  mkdirSync(path.join(project, ".agent-work"), { recursive: true })
  const file = path.join(project, ".agent-work", "a.md")
  writeFileSync(file, "- F1 [high] a:1 — Eins\n")
  writeFileSync(path.join(root, "outside.md"), "- F1 [high] a:1 — geheim\n")
  let changes = 0
  const r = new FindingsReader(() => changes++)
  r.track("s", ".agent-work/a.md", project, project, false)
  r.track("s", "../outside.md", project, project, false)
  await new Promise((res) => setTimeout(res, 100))
  assert.equal(r.get("s")?.total, 1)
  appendFileSync(file, "- F2 [low] b:2 — Zwei\n")
  for (let i = 0; i < 3; i++) r.track("s", ".agent-work/a.md", project, project, true)
  await new Promise((res) => setTimeout(res, 300))
  assert.equal(r.get("s")?.total, 1, "innerhalb 1 s nicht erneut gelesen")
  await new Promise((res) => setTimeout(res, 900))
  assert.equal(r.get("s")?.total, 2)
  assert.equal(changes, 2)
  r.dispose()
})

test("Verlauf: < 2 s weg, Gleiches zusammengefasst, Lücke zählt zur vorigen", () => {
  const t = (id: string, name: string, start: number, end: number | undefined, input: Record<string, unknown> = {}): ToolCall => ({
    id,
    name,
    input,
    started: start * 1000,
    ended: end === undefined ? undefined : end * 1000,
    status: end === undefined ? "running" : "completed",
  })
  const h = buildHistory(
    [
      t("1", "read", 0, 5, { filePath: "a.swift" }),
      t("2", "shell", 6, 7, { command: "ls" }), // 1 s → fällt weg
      t("3", "grep", 8, 12),
      t("4", "read", 13, 20, { filePath: "b.swift" }),
      t("5", "edit", 25, 30, { filePath: ".agent-work/x/analyst-1.md" }),
      t("6", "shell", 31, undefined, { command: "xcodebuild build" }), // läuft
    ],
    true,
  )
  assert.deepEqual(
    h.map((x) => x.activity),
    ["sucht Informationen", "schreibt Bericht", "baut die App"],
  )
  assert.equal(h[0]!.detail, "2 Dateien gelesen · 1 Suche")
  assert.equal(h[0]!.end, 25_000)
  assert.equal(h[1]!.detail, "analyst-1.md")
  assert.equal(h[2]!.end, undefined)
  // laufender, aber kurzer letzter Eintrag bleibt; ohne running fällt er weg
  assert.equal(buildHistory([t("1", "read", 0, 5), t("2", "grep", 6, undefined)], false).length, 1)
})

test("Auftrag ohne OpenCode-Vorspann und ohne absolute Pfade", () => {
  const raw = "You are a subagent spawned by another session.\nRepo: /Users/demo/dev/shop-web. Package: packages/checkout. Read /Users/x/a b/../Foo.swift and ~/notes/todo.md:"
  assert.equal(cleanPrompt(raw), "Repo: shop-web. Package: packages/checkout. Read a b/../Foo.swift and todo.md:")
  assert.equal(cleanPrompt("Kurzer Auftrag"), "Kurzer Auftrag")
})
