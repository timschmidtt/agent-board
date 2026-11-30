// Durchsatz (src/throughput.ts) und seine Anzeige (src/ui/throughputLines.ts): Fenster, Leerlauf,
// exakte Korrektur und Kalibrierung, TTFT/Median, Formate, Kürzen auf 37 Spalten und ein
// Golden-Test aus einer aufgezeichneten Event-Folge (ctrl+x d).
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { PALETTE } from "../src/config.ts"
import { width } from "../src/format.ts"
import { CHARS_PER_TOKEN, createClockSync, createMeter, fmtRate, fmtSeconds, liveRateText, type Member, type MeterEvent, median, type Recording, replay, sparkLevels, sparkText, type ThroughputView, ttftLevel, viewFromJSON, viewToJSON } from "../src/throughput.ts"
import { SIDEBAR_WIDTH } from "../src/ui/sidebarLines.ts"
import { linesText, statsRateText, statsTtftText, throughputLines } from "../src/ui/throughputLines.ts"

const th = PALETTE
const T0 = 1_000_000

/** gleichmäßige Deltas: `tokPerSec` Tokens/s (bei 3,5 Zeichen/Token), alle `every` ms von `from` bis vor `to` */
function stream(session: string, message: string, from: number, to: number, tokPerSec: number, every = 100): MeterEvent[] {
  const out: MeterEvent[] = []
  const chars = (tokPerSec * CHARS_PER_TOKEN * every) / 1000
  for (let t = from; t < to; t += every) out.push({ type: "delta", session, message, at: t, chars })
  return out
}

const members = (...xs: [string, string][]): Member[] => xs.map(([id, agent]) => ({ id, agent }))

describe("Live-Rate: Fenster und Leerlauf", () => {
  test("Deltas über 12 s: die Rate zählt nur die letzten 10 s", () => {
    const m = createMeter()
    // 2 s lang 1000 tok/s, dann 10 s lang 100 tok/s
    for (const ev of [...stream("a", "m1", T0, T0 + 2000, 1000), ...stream("a", "m1", T0 + 2000, T0 + 12_000, 100)]) m.apply(ev)
    const r = m.rate("a", T0 + 12_000)!
    // Fenster (2 s, 12 s]: 99 Deltas à 10 Tokens ÷ 10 s
    expect(r).toBeCloseTo(99, 6)
    // ohne Fenster wären es über 250 tok/s
    expect(r).toBeLessThan(110)
  })

  test("kurz nach Stream-Beginn: Rate über die bisherige Dauer (mindestens 1 s)", () => {
    const m = createMeter()
    for (const ev of stream("a", "m1", T0, T0 + 4000, 50)) m.apply(ev)
    expect(m.rate("a", T0 + 4000)!).toBeCloseTo(50, 6)
    const m2 = createMeter()
    m2.apply({ type: "delta", session: "a", message: "m1", at: T0, chars: 35 })
    expect(m2.rate("a", T0 + 200)!).toBeCloseTo(10, 6)
  })

  test("zwei parallele Sessions addieren sich; seit 3 s ohne Delta fällt eine heraus", () => {
    const m = createMeter()
    for (const ev of [...stream("dev", "d1", T0, T0 + 10_000, 30), ...stream("ex", "e1", T0, T0 + 6000, 20)]) m.apply(ev)
    const fam = members(["dev", "dev"], ["ex", "explorer"])
    const both = m.view(fam, T0 + 6000)
    expect(both.live).toBe(true)
    expect(both.total!).toBeCloseTo(m.rate("dev", T0 + 6000)! + m.rate("ex", T0 + 6000)!, 9)
    // 30 + 20 tok/s (das Delta genau bei „jetzt“ zählt mit: (jetzt − 10 s, jetzt])
    expect(both.total!).toBeGreaterThan(49.5)
    expect(both.total!).toBeLessThan(51)
    expect(both.agents.map((a) => a.agent)).toEqual(["dev", "explorer"])
    // ex: letztes Delta bei 5,9 s → bei 9 s seit 3,1 s still
    const later = m.view(fam, T0 + 9000)
    expect(later.rates.has("ex")).toBe(false)
    expect(later.total!).toBeCloseTo(m.rate("dev", T0 + 9000)!, 9)
    // nach 3 s Stille überall: kein Live-Wert mehr
    const idle = m.view(fam, T0 + 13_500)
    expect(idle.live).toBe(false)
    expect(idle.total).toBeUndefined()
    expect(m.active(T0 + 13_500)).toBe(false)
  })

  test("nur Sessions der Familie zählen; gleiche Agent-Typen werden zusammengefasst", () => {
    const m = createMeter()
    for (const ev of [...stream("a", "1", T0, T0 + 5000, 10), ...stream("b", "2", T0, T0 + 5000, 12), ...stream("x", "3", T0, T0 + 5000, 99)]) m.apply(ev)
    const v = m.view(members(["a", "explorer"], ["b", "explorer"]), T0 + 5000)
    expect(v.agents).toHaveLength(1)
    expect(v.agents[0]!.agent).toBe("explorer")
    expect(v.agents[0]!.count).toBe(2)
    expect(v.total!).toBeCloseTo(22, 6)
  })

  test("Verlauf: 12 Buckets à 5 s; im Leerlauf eingefroren beim letzten Delta", () => {
    const m = createMeter()
    for (const ev of [...stream("a", "1", T0, T0 + 30_000, 10), ...stream("a", "1", T0 + 30_000, T0 + 60_000, 40)]) m.apply(ev)
    const v = m.view(members(["a", "dev"]), T0 + 59_900)
    expect(v.history).toHaveLength(12)
    expect(v.history[0]!).toBeCloseTo(10, 6)
    expect(v.history[11]!).toBeCloseTo(40, 6)
    expect(sparkText(v.history)).toBe("▂▂▂▂▂▂▆▆▆▆▆▆")
    // 2 Minuten später: Leerlauf, der Verlauf bleibt der letzte Stand
    const idle = m.view(members(["a", "dev"]), T0 + 180_000)
    expect(idle.live).toBe(false)
    expect(idle.history).toEqual(v.history)
  })
})

describe("exakte Korrektur am Step-Ende", () => {
  test("exakter Wert ersetzt die Schätzung; die Rate folgt den echten Tokens", () => {
    const m = createMeter()
    m.apply({ type: "step.started", session: "a", message: "m1", at: T0 - 800, model: "p/x" })
    // 4 s × 100 geschätzte tok/s = 400 geschätzte Tokens (1400 Zeichen)
    for (const ev of stream("a", "m1", T0, T0 + 4000, 100)) m.apply(ev)
    expect(m.rate("a", T0 + 4000)!).toBeCloseTo(100, 6)
    // laut Usage: 280 Tokens (5 Zeichen/Token)
    m.apply({ type: "step.ended", session: "a", message: "m1", at: T0 + 4000, tokens: 280 })
    expect(m.rate("a", T0 + 4000)!).toBeCloseTo(70, 6)
    const v = m.view(members(["a", "dev"]), T0 + 4000)
    // exakt = 280 ÷ (Ende − erstes Token) = 280 ÷ 4 s
    expect(v.stats.get("a")!.avgRate).toBeCloseTo(70, 6)
    expect(v.stats.get("a")!.steps).toBe(1)
  })

  test("der Faktor konvergiert pro Modell zum gemessenen Verhältnis (gleitender Mittelwert)", () => {
    const m = createMeter()
    expect(m.factor("p/x")).toBe(CHARS_PER_TOKEN)
    const factors: number[] = []
    for (let i = 0; i < 25; i++) {
      const t = T0 + i * 20_000
      const msg = `m${i}`
      m.apply({ type: "step.started", session: "a", message: msg, at: t - 500, model: "p/x" })
      // 4000 Zeichen pro Step, echt 1000 Tokens → 4 Zeichen/Token
      for (let k = 0; k < 40; k++) m.apply({ type: "delta", session: "a", message: msg, at: t + k * 100, chars: 100 })
      m.apply({ type: "step.ended", session: "a", message: msg, at: t + 4000, tokens: 1000 })
      factors.push(m.factor("p/x"))
    }
    expect(factors[0]).toBeCloseTo(3.5 * 0.7 + 4 * 0.3, 9)
    for (let i = 1; i < factors.length; i++) expect(Math.abs(4 - factors[i]!)).toBeLessThan(Math.abs(4 - factors[i - 1]!))
    expect(factors[factors.length - 1]!).toBeCloseTo(4, 2)
    // anderes Modell bleibt beim Standard
    expect(m.factor("p/y")).toBe(CHARS_PER_TOKEN)
    // die Schätzung des nächsten Steps nutzt den kalibrierten Faktor: 400 Zeichen/s → ~100 tok/s
    const t = T0 + 600_000
    m.apply({ type: "step.started", session: "a", message: "n", at: t - 100, model: "p/x" })
    for (let k = 0; k < 20; k++) m.apply({ type: "delta", session: "a", message: "n", at: t + k * 100, chars: 40 })
    expect(m.rate("a", t + 2000)!).toBeCloseTo(100, 0)
  })

  test("Plugin kam mitten im Step dazu: keine Korrektur, keine Kalibrierung, kein exakter Wert", () => {
    const m = createMeter()
    for (const ev of stream("a", "m1", T0, T0 + 2000, 100)) m.apply(ev)
    m.apply({ type: "step.ended", session: "a", message: "m1", at: T0 + 2000, tokens: 5000 })
    expect(m.rate("a", T0 + 2000)!).toBeCloseTo(100, 6)
    expect(m.factor(undefined)).toBe(CHARS_PER_TOKEN)
    expect(m.view(members(["a", "dev"]), T0 + 2000).stats.get("a")).toBeUndefined()
  })

  test("abgebrochener Step zählt bis zum Abbruch, ohne Korrektur; danach fällt die Session sofort heraus", () => {
    const m = createMeter()
    m.apply({ type: "step.started", session: "a", message: "m1", at: T0 - 300, model: "p/x" })
    for (const ev of stream("a", "m1", T0, T0 + 3000, 60)) m.apply(ev)
    const before = m.view(members(["a", "dev"]), T0 + 3000).history.reduce((x, y) => x + y, 0)
    m.apply({ type: "execution.ended", session: "a", at: T0 + 3000, aborted: true })
    const v = m.view(members(["a", "dev"]), T0 + 3100)
    expect(v.live).toBe(false)
    expect(v.rates.size).toBe(0)
    // Verlauf behält die gezählten Tokens
    expect(v.history.reduce((x, y) => x + y, 0)).toBeCloseTo(before, 9)
    expect(v.stats.get("a")?.avgRate).toBeUndefined()
    expect(m.factor("p/x")).toBe(CHARS_PER_TOKEN)
  })

  test("fehlgeschlagener Step: kein exakter Wert, nächster Step streamt wieder", () => {
    const m = createMeter()
    m.apply({ type: "step.started", session: "a", message: "m1", at: T0 - 300 })
    for (const ev of stream("a", "m1", T0, T0 + 1000, 60)) m.apply(ev)
    m.apply({ type: "step.failed", session: "a", message: "m1", at: T0 + 1000 })
    expect(m.rate("a", T0 + 1100)).toBeUndefined()
    m.apply({ type: "step.started", session: "a", message: "m2", at: T0 + 1500 })
    for (const ev of stream("a", "m2", T0 + 2000, T0 + 3000, 40)) m.apply(ev)
    expect(m.rate("a", T0 + 3000)!).toBeCloseTo(40, 6)
  })
})

describe("Zeit bis zum ersten Token", () => {
  test("Step-Start bis erstes Delta; first-token-Event zählt, wenn es früher ist; pro Session der letzte Wert", () => {
    const m = createMeter()
    m.apply({ type: "step.started", session: "a", message: "m1", at: T0 })
    m.apply({ type: "delta", session: "a", message: "m1", at: T0 + 2400, chars: 10 })
    m.apply({ type: "first-token", session: "a", message: "m1", at: T0 + 2100 })
    expect(m.lastTtft("a")).toBe(2100)
    m.apply({ type: "step.ended", session: "a", message: "m1", at: T0 + 5000, tokens: 10 })
    m.apply({ type: "step.started", session: "a", message: "m2", at: T0 + 6000 })
    m.apply({ type: "delta", session: "a", message: "m2", at: T0 + 6700, chars: 10 })
    expect(m.lastTtft("a")).toBe(700)
  })

  test("gesamt: Median der letzten 5 Steps über alle Sessions der Familie", () => {
    const m = createMeter()
    const ttfts = [1000, 2000, 9000, 1500, 1200, 800]
    ttfts.forEach((ms, i) => {
      const s = i % 2 ? "b" : "a"
      const t = T0 + i * 10_000
      m.apply({ type: "step.started", session: s, message: `m${i}`, at: t })
      m.apply({ type: "delta", session: s, message: `m${i}`, at: t + ms, chars: 10 })
      m.apply({ type: "step.ended", session: s, message: `m${i}`, at: t + ms + 1000, tokens: 3 })
    })
    const v = m.view(members(["a", "dev"], ["b", "explorer"]), T0 + 100_000)
    expect(v.ttft).toEqual({ ms: 1500, waiting: false })
    expect(median([2000, 9000, 1500, 1200, 800])).toBe(1500)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(median([])).toBeUndefined()
    // je Agent: Ø und max
    const a = v.stats.get("a")!
    expect(a.ttftAvg).toBeCloseTo((1000 + 9000 + 1200) / 3, 9)
    expect(a.ttftMax).toBe(9000)
    expect(statsTtftText(a)).toBe("Ø 3,7 s / max 9 s")
  })

  test("langsame erste Antwort: die laufende Wartezeit ersetzt den Median, Farbe nur solange etwas läuft", () => {
    const m = createMeter()
    m.apply({ type: "step.started", session: "a", message: "m1", at: T0 })
    m.apply({ type: "delta", session: "a", message: "m1", at: T0 + 1000, chars: 10 })
    m.apply({ type: "step.ended", session: "a", message: "m1", at: T0 + 2000, tokens: 3 })
    m.apply({ type: "step.started", session: "a", message: "m2", at: T0 + 10_000 })
    const fam = members(["a", "dev"])
    // kurz gewartet: Median bleibt (kein Springen bei jedem Step)
    expect(m.view(fam, T0 + 10_500).ttft).toEqual({ ms: 1000, waiting: false })
    const slow = m.view(fam, T0 + 17_000)
    expect(slow.ttft).toEqual({ ms: 7000, waiting: true })
    expect(slow.running).toBe(true)
    expect(m.active(T0 + 17_000)).toBe(true)
    expect(ttftLevel(slow.ttft!.ms, slow.running)).toBe("warn")
    expect(ttftLevel(16_000, true)).toBe("critical")
    expect(ttftLevel(16_000, false)).toBe("normal")
    expect(ttftLevel(4_999, true)).toBe("normal")
    const line = throughputLines(slow, SIDEBAR_WIDTH, th)[1]!
    expect(line.find((s) => s.t === "7 s")?.fg).toBe(PALETTE.amber)
    // Ausführung endet ohne Antwort: nichts läuft mehr, keine Warnfarbe
    m.apply({ type: "execution.ended", session: "a", at: T0 + 17_500, aborted: true })
    const done = m.view(fam, T0 + 18_000)
    expect(done.running).toBe(false)
    expect(done.ttft).toEqual({ ms: 1000, waiting: false })
  })
})

describe("Nachtragen aus dem Message-Cache", () => {
  test("abgeschlossene Steps vor dem Plugin-Start liefern Ø tok/s und TTFT; Event-Daten haben Vorrang", () => {
    const m = createMeter()
    expect(m.apply({ type: "seed", session: "a", message: "old", started: T0, firstToken: T0 + 1200, ended: T0 + 5200, tokens: 200 })).toBe(true)
    expect(m.apply({ type: "seed", session: "a", message: "old", started: T0, firstToken: T0 + 1200, ended: T0 + 5200, tokens: 200 })).toBe(false)
    m.apply({ type: "step.started", session: "a", message: "new", at: T0 + 10_000 })
    m.apply({ type: "delta", session: "a", message: "new", at: T0 + 10_500, chars: 35 })
    m.apply({ type: "step.ended", session: "a", message: "new", at: T0 + 12_500, tokens: 100 })
    expect(m.apply({ type: "seed", session: "a", message: "new", started: T0, firstToken: T0, ended: T0 + 99, tokens: 1 })).toBe(false)
    const st = m.view(members(["a", "dev"]), T0 + 20_000).stats.get("a")!
    expect(st.steps).toBe(2)
    expect(st.avgRate).toBeCloseTo(300 / 6, 9)
    expect(st.ttftMax).toBe(1200)
    expect(statsRateText(st)).toBe("Ø 50 tok/s (exakt) · 2 Steps")
  })
})

describe("Format", () => {
  test.each([
    [0.4, "0,4", "~0,4 tok/s"],
    [7, "7", "~7 tok/s"],
    [48, "48", "~48 tok/s"],
    [1234, "1.234", "~1.234 tok/s"],
    [0.96, "1", "~1 tok/s"],
    [0.04, "0", "~0 tok/s"],
    [12_345_678, "12.345.678", "~12.345.678 tok/s"],
  ])("%p tok/s → %p", (n, plain, live) => {
    expect(fmtRate(n)).toBe(plain)
    expect(liveRateText(n)).toBe(live)
  })

  test("Sekunden ohne „,0“", () => {
    expect(fmtSeconds(1800)).toBe("1,8 s")
    expect(fmtSeconds(2000)).toBe("2 s")
    expect(fmtSeconds(9960)).toBe("10 s")
    expect(fmtSeconds(15_400)).toBe("15 s")
    expect(fmtSeconds(0)).toBe("0 s")
  })

  test("Verlauf: auf das Maximum skaliert, Stufen ▁…▆", () => {
    expect(sparkLevels([0, 1, 2, 3, 4, 5, 6])).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(sparkText([1, 2, 4, 6, 6, 5, 3, 2, 4, 6, 5, 3])).toBe("▁▂▄▆▆▅▃▂▄▆▅▃")
    expect(sparkLevels([0, 0, 0])).toEqual([0, 0, 0])
  })
})

/** Ansicht wie die Vorlage: dev 31 · explorer ×2 17, ⏱ 1,8 s */
function sampleView(over: Partial<ThroughputView> = {}): ThroughputView {
  return {
    live: true,
    running: true,
    total: 48,
    history: [1, 2, 4, 6, 6, 5, 3, 2, 4, 6, 5, 3],
    agents: [
      { agent: "dev", count: 1, rate: 31 },
      { agent: "explorer", count: 2, rate: 17 },
    ],
    rates: new Map([["dev", 31]]),
    ttft: { ms: 1800, waiting: false },
    stats: new Map(),
    ...over,
  }
}

describe("Fuß: Layout in 37 Spalten", () => {
  test("unter Last: Verlauf ab Spalte 12 in T3, Zahl rechtsbündig in T1, Agents und ⏱", () => {
    const lines = throughputLines(sampleView(), SIDEBAR_WIDTH, th)
    expect(linesText(lines)).toEqual(["Durchsatz   ▁▂▄▆▆▅▃▂▄▆▅▃    ~48 tok/s", "dev 31 · explorer ×2 17 · ⏱ 1,8 s"])
    for (const l of lines) expect(width(linesText([l])[0]!)).toBeLessThanOrEqual(SIDEBAR_WIDTH)
    expect(width(linesText(lines)[0]!)).toBe(SIDEBAR_WIDTH)
    const num = lines[0]!.find((s) => s.t === "~48 tok/s")!
    expect(num.fg).toBe(th.t1)
    expect(lines[0]!.filter((s) => /[▁-▆]/.test(s.t)).every((s) => s.fg === th.t3 && !s.dim)).toBe(true)
  })

  test("höchstens 3 Agents; was nicht passt, wird mit … gekürzt, ⏱ bleibt", () => {
    const view = sampleView({
      total: 1234,
      agents: [
        { agent: "perf-analyst", count: 3, rate: 640 },
        { agent: "ui-checker", count: 2, rate: 310 },
        { agent: "explorer", count: 4, rate: 200 },
        { agent: "dev", count: 1, rate: 84 },
      ],
      ttft: { ms: 16_000, waiting: true },
    })
    const lines = throughputLines(view, SIDEBAR_WIDTH, th)
    const text = linesText(lines)
    expect(text[0]).toBe("Durchsatz   ▁▂▄▆▆▅▃▂▄▆▅▃ ~1.234 tok/s")
    expect(width(text[1]!)).toBeLessThanOrEqual(SIDEBAR_WIDTH)
    expect(text[1]).toContain("…")
    expect(text[1]!.endsWith(" · ⏱ 16 s")).toBe(true)
    expect(text[1]).not.toContain("dev")
    expect(text[1]).toBe("perf-analyst ×3 640 · ui-ch… · ⏱ 16 s")
    expect(lines[1]!.find((s) => s.t === "16 s")?.fg).toBe(PALETTE.red)
  })

  test("Leerlauf: „—“ statt Zahl, letzter Verlauf gedimmt, ⏱ neutral", () => {
    const view = sampleView({ live: false, running: false, total: undefined, agents: [], rates: new Map(), ttft: { ms: 6000, waiting: false } })
    const lines = throughputLines(view, SIDEBAR_WIDTH, th)
    const text = linesText(lines)
    expect(text[0]).toBe("Durchsatz   ▁▂▄▆▆▅▃▂▄▆▅▃            —")
    expect(text[0]).not.toContain("0 tok/s")
    expect(lines[0]!.filter((s) => /[▁-▆]/.test(s.t)).every((s) => s.dim)).toBe(true)
    expect(text[1]).toBe("⏱ 6 s")
    expect(lines[1]!.find((s) => s.t === "6 s")?.fg).toBe(th.t3)
  })

  test("ohne Daten: nur „Durchsatz … —“ mit leerem Gleis", () => {
    const text = linesText(throughputLines(undefined, SIDEBAR_WIDTH, th))
    expect(text).toEqual(["Durchsatz   ▁▁▁▁▁▁▁▁▁▁▁▁            —"])
    const fresh = linesText(throughputLines(createMeter().view(members(["a", "dev"]), T0), SIDEBAR_WIDTH, th))
    expect(fresh).toEqual(text)
  })

  test("Live-Rate eines Agents: ~24 tok/s; ohne Rate nichts", async () => {
    const { rateSeg } = await import("../src/ui/throughputLines.ts")
    expect(rateSeg(24.4, th)).toEqual({ t: "~24 tok/s", fg: th.t3 })
    expect(rateSeg(undefined, th)).toBeUndefined()
  })
})

describe("Uhr", () => {
  test("Versatz = kleinste Differenz Empfang − Server", () => {
    const c = createClockSync(3)
    c.observe(1000, 1250)
    c.observe(2000, 2040)
    c.observe(3000, 3100)
    expect(c.offset()).toBe(40)
    expect(c.server(5040)).toBe(5000)
    c.observe(4000, 4300)
    c.observe(5000, 5200)
    c.observe(6000, 6150)
    expect(c.offset()).toBe(150)
  })
})

// ---------- Golden ----------

/**
 * Aufzeichnungen aus `ctrl+x d` (AGENT_BOARD_DEBUG=1): `data.throughput` enthält die textfreie
 * Event-Folge, die Familie, den Zeitpunkt und den angezeigten Fuß. Nachgespielt muss derselbe Fuß
 * herauskommen. test/fixtures/ ist eingecheckt (anonymisiert), test/golden/ bleibt lokal.
 */
const goldenFiles = [path.join(import.meta.dir, "fixtures"), path.join(import.meta.dir, "golden")].flatMap((dir) => {
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => path.join(dir, f))
  } catch {
    return []
  }
})
const recordings = goldenFiles.map((file) => ({ file, rec: (JSON.parse(readFileSync(file, "utf8")) as { data?: { throughput?: Recording } }).data?.throughput })).filter((x): x is { file: string; rec: Recording } => !!x.rec?.footer && Array.isArray(x.rec.events))

describe("Golden: aufgezeichnete Event-Folge → Fuß", () => {
  test("mindestens eine eingecheckte Aufzeichnung", () => {
    expect(recordings.some((r) => r.file.includes(`${path.sep}fixtures${path.sep}`))).toBe(true)
  })
  for (const { file, rec } of recordings) {
    test(path.basename(file), () => {
      if (rec.truncated) return
      const view = replay(rec.events, rec.members, rec.now)
      expect(linesText(throughputLines(view, SIDEBAR_WIDTH, th))).toEqual(rec.footer!)
      // Live-Messung und Nachspielen stimmen auch in den Zahlen überein
      const live = viewFromJSON(rec.view)
      // (bis auf Rundung in der letzten Stelle)
      expect(view.total === undefined).toBe(live.total === undefined)
      if (view.total !== undefined) expect(view.total).toBeCloseTo(live.total!, 6)
      view.history.forEach((x, i) => {
        expect(x).toBeCloseTo(live.history[i]!, 6)
      })
      const stats = viewToJSON(view).stats
      expect(Object.keys(stats).sort()).toEqual(Object.keys(rec.view.stats).sort())
      for (const [id, s] of Object.entries(stats)) {
        expect(s.steps).toBe(rec.view.stats[id]!.steps)
        if (s.avgRate !== undefined) expect(s.avgRate).toBeCloseTo(rec.view.stats[id]!.avgRate!, 6)
        expect(s.ttftMax).toBe(rec.view.stats[id]!.ttftMax)
      }
    })
  }
})

describe("Stream-Ende und Tool-Aufrufe (aus einer echten Session)", () => {
  test("exakte Rate endet mit step.streamed, nicht erst nach den Tools (step.ended)", () => {
    const m = createMeter()
    m.apply({ type: "step.started", session: "a", message: "m1", at: T0 - 1000 })
    for (const ev of stream("a", "m1", T0, T0 + 2000, 50)) m.apply(ev)
    m.apply({ type: "step.streamed", session: "a", message: "m1", at: T0 + 2000 })
    // Task-Tool läuft noch 38 s, dann erst step.ended
    m.apply({ type: "step.ended", session: "a", message: "m1", at: T0 + 40_000, tokens: 100, finish: "tool-calls" })
    expect(m.view(members(["a", "dev"]), T0 + 41_000).stats.get("a")!.avgRate).toBeCloseTo(50, 9)
  })

  test("Steps mit Tool-Aufrufen korrigieren, kalibrieren aber nicht", () => {
    const m = createMeter()
    m.apply({ type: "step.started", session: "a", message: "m1", at: T0 - 1000, model: "p/x" })
    m.apply({ type: "delta", session: "a", message: "m1", at: T0, chars: 488 })
    m.apply({ type: "step.ended", session: "a", message: "m1", at: T0 + 1000, tokens: 377, finish: "tool-calls" })
    expect(m.factor("p/x")).toBe(CHARS_PER_TOKEN)
    expect(m.rate("a", T0 + 1000)!).toBeCloseTo(377, 9)
  })
})

describe("echte Session nachgespielt: Last mit parallelen Subagents", () => {
  const fixture = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", "throughput-live-parallel.json"), "utf8")) as { data: { throughput: Recording } }
  const rec = fixture.data.throughput
  const firstSub = rec.events.find((e): e is Extract<MeterEvent, { type: "delta" }> => e.type === "delta" && e.session !== "ses_root")!.at

  test("Gesamt = Summe der streamenden Sessions; gleiche Typen zusammengefasst; Fuß passt in 37 Spalten", () => {
    const at = firstSub + 1500
    const v = replay(rec.events, rec.members, at)
    expect(v.live).toBe(true)
    expect(v.rates.size).toBe(3)
    expect(v.total!).toBeCloseTo(
      [...v.rates.values()].reduce((a, b) => a + b, 0),
      9,
    )
    expect(v.agents.find((a) => a.agent === "explore")?.count).toBe(2)
    const text = linesText(throughputLines(v, SIDEBAR_WIDTH, th))
    expect(text[0]!.startsWith("Durchsatz   ")).toBe(true)
    expect(text[0]!.endsWith(" tok/s")).toBe(true)
    expect(text[1]!.startsWith("explore ×2 ")).toBe(true)
    expect(text[1]!.endsWith(" · ⏱ 21 s")).toBe(true)
    for (const l of text) expect(width(l)).toBeLessThanOrEqual(SIDEBAR_WIDTH)
  })

  test("während die Subagents aufs erste Token warten, läuft etwas → ⏱ rot (Gateway ~20 s)", () => {
    const at = firstSub - 2000
    const v = replay(rec.events, rec.members, at)
    expect(v.live).toBe(false)
    expect(v.running).toBe(true)
    expect(ttftLevel(v.ttft!.ms, v.running)).toBe("critical")
    // im echten Leerlauf am Ende: neutral
    const idle = replay(rec.events, rec.members, rec.now)
    expect(idle.running).toBe(false)
    expect(ttftLevel(idle.ttft!.ms, idle.running)).toBe("normal")
  })
})
