// model.ts: gedrosselter Versionszähler und Animationstakt. Echte Zeitmessung mit kleinen
// Intervallen (Konvention wie in selftest.test.ts), kein Fake-Timer.
import { describe, expect, test } from "bun:test"
import { createClock, createTicker, createVersion } from "../src/model.ts"

const wait = (ms: number) => new Promise((res) => setTimeout(res, ms))

describe("createVersion", () => {
  test("erster bump feuert sofort, weitere innerhalb der Drossel kommen gebündelt an", async () => {
    const v = createVersion(50)
    expect(v.version()).toBe(0)
    v.bump()
    await wait(20)
    expect(v.version()).toBe(1)
    v.bump()
    v.bump()
    v.bump()
    await wait(20)
    expect(v.version(), "drei bumps in einem Drossel-Fenster zählen eins").toBe(1)
    await wait(60)
    expect(v.version(), "nach dem Fenster kommt das Update").toBe(2)
    v.dispose()
  })

  test("dispose räumt den ausstehenden Timer auf (letzter Stand bleibt, double-dispose ist harmlos)", async () => {
    const v = createVersion(1000)
    v.bump() // erster Bump feuert sofort (last = 0)
    await wait(20)
    expect(v.version()).toBe(1)
    v.bump() // zweiter Bump: Timer läuft ~1 s
    v.dispose()
    await wait(30)
    expect(v.version(), "der ausstehende Timer wurde aufgelöst").toBe(1)
    v.dispose()
  })
})

describe("createClock", () => {
  test("aktiv → frame zählt hoch, inaktiv → Timer steht", async () => {
    const c = createClock()
    expect(c.frame()).toBe(0)
    c.setActive(true)
    await wait(250) // 80-ms-Takt
    expect(c.frame()).toBeGreaterThan(0)
    c.setActive(false)
    const stopped = c.frame()
    await wait(200)
    expect(c.frame()).toBe(stopped)
    c.dispose()
  })

  test("setActive ist idempotent und dispose ohne aktiven Takt geht", async () => {
    const c = createClock()
    c.setActive(false) // nie gestartet
    c.dispose()
    c.setActive(true)
    const f = c.frame()
    await wait(250)
    expect(c.frame()).toBeGreaterThan(f)
    c.dispose()
    c.dispose()
  })
})

describe("createTicker (Durchsatz-Takt)", () => {
  test("höchstens 2 Schläge pro Sekunde, egal wie oft gekickt wird; stoppt im Leerlauf", async () => {
    let active = true
    const t = createTicker(500, () => active)
    const start = t.version()
    // 1,2 s lang alle 5 ms ein Delta
    const end = Date.now() + 1200
    while (Date.now() < end) {
      t.kick()
      await Bun.sleep(5)
    }
    const beats = t.version() - start
    expect(beats).toBeGreaterThanOrEqual(1)
    expect(beats).toBeLessThanOrEqual(3)
    expect(t.running()).toBe(true)
    // nichts läuft mehr: ein letzter Schlag (Wechsel in den Leerlauf), dann kein Timer
    active = false
    await Bun.sleep(1100)
    expect(t.running()).toBe(false)
    const idle = t.version()
    await Bun.sleep(700)
    expect(t.version()).toBe(idle)
    t.dispose()
  })
})
