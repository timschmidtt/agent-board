// Demo-Modus: Szenarien aus demoData.ts (AGENT_BOARD_DEMO=1|session|audit|start|states), damit sich
// das Layout ohne Modellzugang prüfen lässt. Die offenen Segmente laufen mit der Uhr weiter;
// Stoppen wird nur simuliert.
import type { Options } from "./config.ts"
import { demoSnapshot, scenarioNow } from "./demoData.ts"
import { createTicker, createVersion } from "./model.ts"
import { type AgentStats, BUCKET_MS, BUCKETS, type ThroughputView } from "./throughput.ts"
import type { BoardSnapshot, Source } from "./types.ts"

const RATE_BASE = [31, 9, 8, 12, 22, 17]
const rateBase = (i: number) => RATE_BASE[i % RATE_BASE.length]!
/** gleichmäßig schwankende, deterministische Rate (tok/s) */
const wave = (i: number, t: number) => rateBase(i) * (0.7 + 0.35 * Math.sin(t / 4100 + i * 1.7) + 0.15 * Math.sin(t / 1300 + i))

/**
 * Durchsatz im Demo-Modus: laufende Agents streamen mit schwankender Rate, Werte je Agent aus den
 * Schritten. „start“ zeigt eine langsame erste Antwort (⏱ gelb).
 */
export function demoThroughput(snap: BoardSnapshot, now: number, scenario: string): ThroughputView {
  const rates = new Map<string, number>()
  const stats = new Map<string, AgentStats>()
  const byAgent = new Map<string, { count: number; rate: number }>()
  const running = snap.entries.filter((e) => e.state === "running")
  running.forEach((e, i) => {
    const r = wave(i, now)
    rates.set(e.id, r)
    const g = byAgent.get(e.agent) ?? { count: 0, rate: 0 }
    g.count++
    g.rate += r
    byAgent.set(e.agent, g)
  })
  snap.entries.forEach((e, i) => {
    if (e.steps > 0) stats.set(e.id, { steps: e.steps, avgRate: rateBase(i) * 1.15, ttftAvg: 1200 + (i % 4) * 350, ttftMax: 3100 + (i % 3) * 1900 })
  })
  const history = Array.from({ length: BUCKETS }, (_, k) => {
    const t = now - (BUCKETS - 1 - k) * BUCKET_MS - BUCKET_MS / 2
    return running.reduce((n, e, i) => n + (e.started <= t ? wave(i, t) : 0), 0)
  })
  const total = [...rates.values()].reduce((a, b) => a + b, 0)
  const live = rates.size > 0
  const slow = scenario === "start"
  return {
    live,
    running: live,
    total: live ? total : undefined,
    history,
    agents: [...byAgent.entries()].map(([agent, g]) => ({ agent, ...g })).sort((a, b) => b.rate - a.rate),
    rates,
    ttft: { ms: slow ? 6400 : 1800, waiting: slow },
    stats,
  }
}

export function createDemoSource(options: Options, onChange: (active: boolean) => void): Source & { version: () => number } {
  const name = options.demoScenario
  const t0 = Date.now() - scenarioNow(name) * 1000
  const v = createVersion()
  const tick = createTicker(500, () => true)
  /** simulierte Abbrüche: id → Zeitpunkt */
  const stopped = new Map<string, number>()

  onChange(true)
  return {
    version: v.version,
    snapshot(): BoardSnapshot {
      v.version()
      return demoSnapshot(name, t0, options, stopped)
    },
    watch() {},
    throughput() {
      tick.version()
      tick.kick()
      return demoThroughput(demoSnapshot(name, t0, options, stopped), Date.now(), name)
    },
    async stop(id) {
      // Demo: Abbruch nur simulieren (kein OpenCode-Aufruf)
      await new Promise((res) => setTimeout(res, 300))
      stopped.set(id, Date.now())
      v.bump()
      return true
    },
    debugReport() {
      const snap = demoSnapshot(name, t0, options, stopped)
      return {
        source: "demo",
        scenario: name,
        sessions: snap.entries.map((e) => ({
          id: e.id,
          agent: e.agent,
          displayed: { total: e.tokensRead + e.tokensWritten, context: e.context, limit: e.limit },
        })),
        total: snap.tokensTotal,
      }
    },
    dispose() {
      v.dispose()
      tick.dispose()
      onChange(false)
    },
  }
}
