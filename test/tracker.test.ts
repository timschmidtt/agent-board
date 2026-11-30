// Tracker-Tests: die echte Zustandsmaschine aus src/tracker.ts gegen eine synthetische
// Event-Folge und einen Fake-Context (keine Netzwerk-/Datei-Zugriffe, findings aus).
// Timing-Hinweis: createVersion drosselt Versionswechsel auf 100 ms — nach jeder Event-Dosis
// einmal `tick()` (150 ms), dann ist der Snapshot garantiert frisch.
import { describe, expect, test } from "bun:test"
import { readOptions } from "../src/config.ts"
import { createTrackerSource } from "../src/tracker.ts"
import type { AgentEntry, BoardSnapshot } from "../src/types.ts"

type Rec = Record<string, unknown>

/** Minimaler Plugin.Context: genau die Stellen, die der Tracker anfasst. */
function makeWorld() {
  const sessions = new Map<string, Rec>()
  const messages = new Map<string, Rec[]>()
  const status = new Map<string, string>()
  const perms = new Map<string, Rec[]>()
  const forms = new Map<string, Rec[]>()
  const interrupts: string[] = []
  const listeners: ((e: { details: unknown }) => void)[] = []
  const agents: Rec[] = []
  const modelList: Rec[] = []
  let syncCount = 0

  const ctx = {
    data: {
      listen(cb: (e: { details: unknown }) => void) {
        listeners.push(cb)
        return () => {
          const i = listeners.indexOf(cb)
          if (i >= 0) listeners.splice(i, 1)
        }
      },
      session: {
        get: (id: string) => sessions.get(id),
        sync: async () => {
          syncCount++
        },
        list: () => [...sessions.values()],
        family: (root: string) => [...sessions.values()].filter((s) => s.parentID === root).map((s) => s.id as string),
        root: (id: string) => {
          let cur = sessions.get(id)
          while (cur?.parentID) cur = sessions.get(cur.parentID as string)
          return (cur?.id as string) ?? id
        },
        status: (id: string) => status.get(id) ?? "idle",
        message: {
          sync: async () => {},
          list: (id: string) => messages.get(id) ?? [],
        },
        permission: {
          sync: async () => {},
          list: (id: string) => perms.get(id) ?? [],
        },
        form: {
          sync: async () => {},
          list: (id: string) => forms.get(id) ?? [],
        },
      },
      location: {
        model: { list: () => modelList },
        agent: { list: () => agents },
      },
    },
    client: {
      session: {
        interrupt: async ({ sessionID }: { sessionID: string }) => {
          interrupts.push(sessionID)
          return { interrupted: true }
        },
      },
    },
  }

  let eventSeq = 0
  const send = (type: string, data: Rec, created = Date.now()) => {
    emit({ id: `ev${++eventSeq}`, type, created, data })
  }
  /** Rohes Event direkt in die Listener (auch unsinnige Formen). */
  const emit = (details: unknown) => {
    for (const cb of [...listeners]) cb({ details })
  }

  const source = createTrackerSource(ctx as unknown as Parameters<typeof createTrackerSource>[0], readOptions({ findings: false }), () => {})
  return { ctx, source, sessions, messages, status, perms, forms, interrupts, agents, modelList, send, emit, syncCount: () => syncCount }
}

/** Root-Session plus ein Subagent, wie der Tracker sie vorfindet. */
function withFamily(w: ReturnType<typeof makeWorld>) {
  w.sessions.set("s_root", { id: "s_root", title: "Hauptsitz", agent: "dev", time: { created: Date.now() - 60_000 }, location: { directory: "/proj" } })
  w.sessions.set("s_sub", { id: "s_sub", parentID: "s_root", title: "such was", agent: "explorer", time: { created: Date.now() - 30_000 }, location: { directory: "/proj" } })
}

const tick = () => Bun.sleep(150)
const entry = (snap: BoardSnapshot | undefined, id: string): AgentEntry | undefined => snap?.entries.find((e) => e.id === id)

describe("tracker: Zustandsmaschine", () => {
  test("running → Freigabe abwarten → fertig; Root koordiniert solange", async () => {
    const w = makeWorld()
    withFamily(w)
    w.send("session.created", { sessionID: "s_sub", parentID: "s_root", agent: "explorer" })
    w.send("session.execution.started", { sessionID: "s_sub" })
    w.send("session.step.started", { sessionID: "s_sub", assistantMessageID: "m1", agent: "explorer" })
    await tick()
    let snap = w.source.snapshot("s_root")
    expect(entry(snap, "s_sub")?.state).toBe("running")
    // Root selbst idle, aber Kind aktiv → als „koordinierend“ (running) zeigen
    expect(entry(snap, "s_root")?.state).toBe("running")

    w.send("permission.asked", { sessionID: "s_sub", id: "p1", action: "shell", resources: ["rm -rf build/tmp"] })
    await tick()
    snap = w.source.snapshot("s_root")
    const wait = entry(snap, "s_sub")
    expect(wait?.state).toBe("waiting")
    expect(wait?.waitingFor).toBe("permission")
    expect(wait?.waitingDetail).toContain("rm -rf")

    w.send("permission.replied", { sessionID: "s_sub", requestID: "p1" })
    await tick()
    snap = w.source.snapshot("s_root")
    expect(entry(snap, "s_sub")?.state).toBe("running")
    expect(entry(snap, "s_sub")?.waitingFor).toBeUndefined()

    w.send("session.execution.succeeded", { sessionID: "s_sub" })
    await tick()
    snap = w.source.snapshot("s_root")
    expect(entry(snap, "s_sub")?.state).toBe("done")
    // kein aktives Kind mehr → Root fällt auf „done“ zurück
    expect(entry(snap, "s_root")?.state).toBe("done")
  })

  test("Frage (form) → waiting/form, Antwort löst sie", async () => {
    const w = makeWorld()
    withFamily(w)
    w.send("session.execution.started", { sessionID: "s_sub" })
    w.send("form.created", { sessionID: "s_sub", form: { id: "f1", sessionID: "s_sub", title: "Welche Route?" } })
    await tick()
    let snap = w.source.snapshot("s_root")
    expect(entry(snap, "s_sub")?.state).toBe("waiting")
    expect(entry(snap, "s_sub")?.waitingFor).toBe("form")

    w.send("form.replied", { sessionID: "s_sub", id: "f1" })
    await tick()
    snap = w.source.snapshot("s_root")
    expect(entry(snap, "s_sub")?.waitingFor).toBeUndefined()
  })

  test("interrupt: „superseded“ wird ignoriert, echtes Interrupt setzt interrupted", async () => {
    const w = makeWorld()
    withFamily(w)
    w.send("session.execution.started", { sessionID: "s_sub" })
    w.send("session.execution.interrupted", { sessionID: "s_sub", reason: "superseded" })
    await tick()
    expect(entry(w.source.snapshot("s_root"), "s_sub")?.state).toBe("running")

    w.send("session.execution.interrupted", { sessionID: "s_sub", reason: "stopped" })
    await tick()
    expect(entry(w.source.snapshot("s_root"), "s_sub")?.state).toBe("interrupted")
  })

  test("Schrittlimit: normal beendet bei maxSteps Schritten → limit", async () => {
    const w = makeWorld()
    withFamily(w)
    w.agents.push({ id: "explorer", name: "explorer", steps: 2 })
    w.messages.set("s_sub", [
      { id: "u1", type: "user", text: "such was", time: { created: Date.now() - 20_000 } },
      { id: "a1", type: "assistant", agent: "explorer", content: [], time: { created: Date.now() - 15_000, completed: Date.now() - 14_000 } },
      { id: "a2", type: "assistant", agent: "explorer", content: [], time: { created: Date.now() - 13_000, completed: Date.now() - 12_000 } },
    ])
    w.send("session.execution.started", { sessionID: "s_sub" })
    w.send("session.execution.succeeded", { sessionID: "s_sub" })
    await tick()
    expect(entry(w.source.snapshot("s_root"), "s_sub")?.state).toBe("limit")
  })

  test("stop(): Root nie, Subagent über client.session.interrupt", async () => {
    const w = makeWorld()
    withFamily(w)
    expect(await w.source.stop("s_root")).toBe(false)
    expect(w.interrupts).toEqual([])

    expect(await w.source.stop("s_sub")).toBe(true)
    expect(w.interrupts).toEqual(["s_sub"])
    await tick()
    expect(entry(w.source.snapshot("s_root"), "s_sub")?.state).toBe("interrupted")
  })

  test("session.deleted räumt Caches: Entry verschwindet, kein weiterer Sync", async () => {
    const w = makeWorld()
    withFamily(w)
    w.send("session.execution.started", { sessionID: "s_sub" })
    await tick()
    expect(entry(w.source.snapshot("s_root"), "s_sub")).toBeDefined()
    const syncsBefore = w.syncCount()

    w.send("session.deleted", { sessionID: "s_sub" })
    w.sessions.delete("s_sub")
    await tick()
    const snap = w.source.snapshot("s_root")
    expect(snap?.entries.map((e) => e.id)).toEqual(["s_root"])
    // F-11: gelöschte Session darf nie wieder den Nachrichten-Sync anstoßen
    await tick()
    expect(w.syncCount()).toBe(syncsBefore)
  })

  test("unbekannte Event-Formen und Doppel-Events überleben", async () => {
    const w = makeWorld()
    withFamily(w)
    w.send("session.execution.started", { sessionID: "s_sub" })
    // dasselbe Event (gleiche id) noch einmal: muss dedupliziert werden, ohne etwas zu ändern
    w.emit({ id: "ev1", type: "session.execution.started", created: Date.now(), data: { sessionID: "s_sub" } })
    // Formen, die der Tracker nicht kennt oder nicht zuordnen kann
    w.emit({ id: "evx", type: "was.weiß.nicht", data: { nothing: true } })
    w.emit({ id: "evy", type: "session.step.ended", data: { sessionID: undefined } })
    w.emit("kein objekt" as unknown as Record<string, unknown>)
    await tick()
    const snap = w.source.snapshot("s_root")
    expect(snap?.rootID).toBe("s_root")
    expect(entry(snap, "s_sub")?.state).toBe("running")
  })

  test("Token-Events: session.usage.updated liefert Leseverbrauch, Schritte zählen", async () => {
    const w = makeWorld()
    withFamily(w)
    w.messages.set("s_sub", [
      { id: "u1", type: "user", text: "mach was", time: { created: Date.now() - 20_000 } },
      {
        id: "a1",
        type: "assistant",
        agent: "explorer",
        tokens: { input: 1000, output: 50, cache: { read: 200, write: 0 }, reasoning: 10 },
        content: [{ type: "tool", id: "t1", name: "read", time: { created: Date.now() - 5_000, completed: Date.now() - 4_000 }, state: { status: "completed", input: { path: "a.ts" } } }],
        time: { created: Date.now() - 6_000, completed: Date.now() - 3_000 },
      },
    ])
    w.send("session.execution.started", { sessionID: "s_sub" })
    await tick()
    const e = entry(w.source.snapshot("s_root"), "s_sub")
    expect(e?.steps).toBe(1)
    expect(e?.tokensRead).toBeGreaterThanOrEqual(1200)
    expect(e?.tokensWritten).toBeGreaterThanOrEqual(60)
  })
})

describe("tracker: Durchsatz", () => {
  test("Text-/Reasoning-/Tool-Deltas zählen pro Session, Gesamt = Summe; Step-Ende korrigiert; kein Snapshot-Update pro Delta", async () => {
    const w = makeWorld()
    withFamily(w)
    const now = Date.now()
    w.send("session.step.started", { sessionID: "s_root", assistantMessageID: "d1", agent: "dev", model: { providerID: "p", id: "m" }, started: now - 2500 }, now - 2500)
    w.send("session.step.started", { sessionID: "s_sub", assistantMessageID: "e1", agent: "explorer", model: { providerID: "p", id: "m" }, started: now - 2200 }, now - 2200)
    // erstes Laden (Syncs) abwarten, bis der Snapshot stabil ist
    w.source.snapshot("s_root")
    await Bun.sleep(300)
    const before = w.source.snapshot("s_root")
    await Bun.sleep(200)
    expect(w.source.snapshot("s_root")).toBe(before)
    // 2 s lang: dev 35 Zeichen / 100 ms (= 100 tok/s), explorer 14 Zeichen / 100 ms (= 40 tok/s)
    for (let t = now - 2000; t <= now; t += 100) {
      w.send("session.text.delta", { sessionID: "s_root", assistantMessageID: "d1", ordinal: 0, delta: "x".repeat(21) }, t)
      w.send("session.reasoning.delta", { sessionID: "s_root", assistantMessageID: "d1", ordinal: 0, delta: "y".repeat(14) }, t)
      w.send("session.tool.input.delta", { sessionID: "s_sub", assistantMessageID: "e1", id: "t1", delta: "z".repeat(14) }, t)
    }
    await tick()
    // Deltas lösen keinen neuen Snapshot aus
    expect(w.source.snapshot("s_root")).toBe(before)
    const tp = w.source.throughput("s_root")!
    expect(tp.live).toBe(true)
    expect(tp.rates.get("s_root")!).toBeGreaterThan(80)
    expect(tp.rates.get("s_sub")!).toBeGreaterThan(30)
    expect(tp.total!).toBeCloseTo(tp.rates.get("s_root")! + tp.rates.get("s_sub")!, 9)
    expect(tp.agents.map((a) => a.agent)).toEqual(["dev", "explorer"])
    // TTFT: Step-Start bis erstes Delta (500 ms bzw. 200 ms) → Median der beiden
    expect(tp.ttft?.ms).toBe(350)

    // gleiche Event-ID zweimal → nicht doppelt
    const r0 = tp.rates.get("s_root")!
    w.emit({ id: "dup", type: "session.text.delta", created: now, data: { sessionID: "s_root", assistantMessageID: "d1", ordinal: 0, delta: "x".repeat(3500) } })
    w.emit({ id: "dup", type: "session.text.delta", created: now, data: { sessionID: "s_root", assistantMessageID: "d1", ordinal: 0, delta: "x".repeat(3500) } })
    await Bun.sleep(600)
    const r1 = w.source.throughput("s_root")!.rates.get("s_root")!
    expect(r1 - r0).toBeLessThan(600)

    w.send("session.step.ended", { sessionID: "s_root", assistantMessageID: "d1", finish: "stop", cost: 0, tokens: { input: 10, output: 150, reasoning: 50, cache: { read: 0, write: 0 } } }, now + 10)
    await Bun.sleep(600)
    const after = w.source.throughput("s_root")!
    const stats = after.stats.get("s_root")!
    expect(stats.steps).toBe(1)
    // exakt: 200 Tokens ÷ (Ende − erstes Token = 2,01 s)
    expect(stats.avgRate!).toBeCloseTo(200 / 2.01, 6)
    w.source.dispose()
  })

  test("Steps aus dem Message-Cache (vor dem Plugin-Start) liefern Werte für die Board-Details", async () => {
    const w = makeWorld()
    withFamily(w)
    const t = Date.now() - 50_000
    w.messages.set("s_sub", [
      { id: "u1", type: "user", text: "such", time: { created: t - 1000 } },
      { id: "a1", type: "assistant", agent: "explorer", model: { providerID: "p", id: "m" }, content: [], time: { created: t, firstToken: t + 1500, completed: t + 5500 }, tokens: { input: 5, output: 300, reasoning: 100, cache: { read: 0, write: 0 } } },
    ])
    w.source.snapshot("s_root")
    await Bun.sleep(600)
    const st = w.source.throughput("s_root")!.stats.get("s_sub")!
    expect(st.steps).toBe(1)
    expect(st.avgRate).toBe(100)
    expect(st.ttftAvg).toBe(1500)
    expect(w.source.throughput("s_root")!.live).toBe(false)
    w.source.dispose()
  })
})
