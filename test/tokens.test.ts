// Teil 1c: Token-Rechnung absichern. `bun test`
import { describe, expect, test } from "bun:test"
import { agentUsage, applyLedger, breakdown, contextOf, contextSummary, contextTotal, countedContext, splitLabel, summaryLabel, totalLabel, createLedger, fmt, fmtDuration, ledgerTotal, messageUsage, shareOf, treeTotal, usageOf, type MessageLike, type Usage } from "../src/tokens.ts"

const u = (input: number, output = 0, reasoning = 0, read = 0, write = 0): Usage => ({ input, output, reasoning, cache: { read, write } })
const model = { providerID: "lm", id: "qwen" }
const asst = (id: string, tokens?: Usage, m = model): MessageLike => ({ id, type: "assistant", tokens, model: m })
const user = (id: string): MessageLike => ({ id, type: "user" })
const compaction = (id: string, status = "completed"): MessageLike => ({ id, type: "compaction", status })

/**
 * Referenz: OpenCode 2.4.1 contextUsage (tui/util/session.ts) – aus dem ausgelieferten Bundle
 * übernommen (Funktionen jr + Ree), nur umbenannt. Damit prüfen wir unser contextOf gegen dasselbe Verhalten.
 */
function openCodeContextUsage(messages: readonly MessageLike[], models: { providerID: string; id: string; limit: { context: number } }[], boundary?: string) {
  const d = boundary ? messages.findIndex((p) => p.id === boundary) : -1
  if (boundary && d === -1) return undefined
  const up = d === -1 ? messages.length : d
  const l = messages.findLastIndex((p, b) => p.type === "compaction" && p.status === "completed" && b < up)
  const msg = messages.findLast((p, b) => p.type === "assistant" && p.tokens !== undefined && b > l && b < up)
  if (!msg) return undefined
  const t = msg.tokens!
  const sum = t.input + t.output + t.reasoning + t.cache.read + t.cache.write
  if (sum <= 0) return undefined
  const m = models.find((x) => x.providerID === msg.model!.providerID && x.id === msg.model!.id)
  return { tokens: sum, percent: m?.limit.context ? Math.round((sum / m.limit.context) * 100) : undefined }
}

describe("Summen", () => {
  test("fünf Felder werden summiert, Reasoning nicht doppelt", () => {
    expect(usageOf(u(100, 20, 5, 1000, 50))).toBe(1175)
    // output enthält das Reasoning NICHT (usage.ts normalisiert) → beide Felder zählen je einmal
    expect(usageOf(u(0, 30, 70))).toBe(100)
  })

  test("drei Schritte = Summe der drei Assistant-Messages", () => {
    const msgs = [user("u1"), asst("a1", u(10, 1, 0, 100)), asst("a2", u(20, 2, 0, 200)), asst("a3", u(30, 3, 1, 300, 5))]
    expect(usageOf(messageUsage(msgs))).toBe(111 + 222 + 339)
  })

  test("dieselbe Message mehrfach (Streaming, step.ended, Neuladen) zählt einmal", () => {
    const msgs = [asst("a1", u(10)), asst("a1", u(10, 5)), asst("a2", u(1)), asst("a1", u(10, 5, 0, 100))]
    // a1 zuletzt mit 115 ersetzt, nicht addiert
    expect(usageOf(messageUsage(msgs))).toBe(115 + 1)
  })

  test("step.failed mit Tokens zählt, ohne Tokens nicht", () => {
    const msgs = [asst("ok", u(100)), asst("failedWithTokens", u(40)), asst("failedNoTokens", undefined)]
    expect(usageOf(messageUsage(msgs))).toBe(140)
  })

  test("Compaction/Titel: SessionInfo.tokens ist größer als die Messages und wird gezeigt", () => {
    const msgs = [asst("a1", u(100)), asst("a2", u(200))]
    const info = { tokens: u(300, 0, 0, 0, 0 + 80) } // + 80 aus Titel/Compaction (session.usage.recorded)
    expect(usageOf(agentUsage(info, msgs))).toBe(380)
    expect(usageOf(agentUsage(info, msgs))).toBeGreaterThan(usageOf(messageUsage(msgs)))
    // ohne Info: Fallback auf die Messages
    expect(usageOf(agentUsage(undefined, msgs))).toBe(300)
  })

  test("Plugin startet mitten in der Session: Summe sofort aus SessionInfo, nicht 0", () => {
    expect(usageOf(agentUsage({ tokens: u(1_234_000) }, []))).toBe(1_234_000)
  })
})

describe("Baum", () => {
  const dev = { id: "dev", tokens: u(400_000, 21_400) }
  const a = { id: "a", tokens: u(1_000_000) }
  const b = { id: "b", tokens: u(2_000_000) }
  const enkel = { id: "e", tokens: u(500_000) }

  test("dev, zwei Kinder, ein Enkel: jede Session genau einmal", () => {
    expect(treeTotal([dev, a, b, enkel])).toBe(421_400 + 1_000_000 + 2_000_000 + 500_000)
  })

  test("Kind zusätzlich als Job im Parent / doppelt gemeldet: nicht doppelt gezählt", () => {
    expect(treeTotal([dev, a, a, b, enkel, b])).toBe(treeTotal([dev, a, b, enkel]))
  })

  test("ausgeblendete, abgebrochene, fehlgeschlagene, am Schrittlimit beendete zählen mit", () => {
    // Der Zustand spielt für die Summe keine Rolle: alle Sessions im Baum gehen ein
    const states = ["hidden", "interrupted", "failed", "limit"].map((s, i) => ({ id: s, tokens: u(1000 * (i + 1)) }))
    expect(treeTotal([dev, ...states])).toBe(421_400 + 1000 + 2000 + 3000 + 4000)
  })

  test("Ereignisse in anderer Reihenfolge ergeben dasselbe", () => {
    const inOrder = createLedger()
    applyLedger(inOrder, { type: "session.created", sessionID: "dev" })
    applyLedger(inOrder, { type: "session.created", sessionID: "a", parentID: "dev" })
    applyLedger(inOrder, { type: "session.created", sessionID: "e", parentID: "a" })
    applyLedger(inOrder, { type: "session.usage.updated", sessionID: "dev", tokens: dev.tokens })
    applyLedger(inOrder, { type: "session.usage.updated", sessionID: "a", tokens: u(1) })
    applyLedger(inOrder, { type: "session.usage.updated", sessionID: "a", tokens: a.tokens }) // ersetzt, nicht addiert
    applyLedger(inOrder, { type: "session.usage.updated", sessionID: "e", tokens: enkel.tokens })

    const shuffled = createLedger()
    applyLedger(shuffled, { type: "session.usage.updated", sessionID: "e", tokens: enkel.tokens }) // usage vor created
    applyLedger(shuffled, { type: "session.usage.updated", sessionID: "a", tokens: a.tokens })
    applyLedger(shuffled, { type: "session.created", sessionID: "e", parentID: "a" })
    applyLedger(shuffled, { type: "session.info", sessionID: "dev", tokens: dev.tokens })
    applyLedger(shuffled, { type: "session.created", sessionID: "a", parentID: "dev" })

    expect(ledgerTotal(shuffled, "dev")).toBe(ledgerTotal(inOrder, "dev"))
    expect(ledgerTotal(inOrder, "dev")).toBe(421_400 + 1_000_000 + 500_000)
  })
})

describe("Kontext", () => {
  const models = [
    { ...model, limit: { context: 131_072 } },
    { providerID: "lm", id: "small", limit: { context: 32_768 } },
  ]
  const limitFor = (m?: { providerID: string; id: string }) => models.find((x) => x.providerID === m?.providerID && x.id === m?.id)?.limit.context
  const fixtures: { name: string; msgs: MessageLike[]; boundary?: string }[] = [
    { name: "einfach", msgs: [user("u"), asst("a1", u(1000, 10, 0, 20_000)), asst("a2", u(2000, 20, 5, 40_000, 100))] },
    { name: "letzte ohne Tokens", msgs: [asst("a1", u(5000)), asst("a2", undefined)] },
    { name: "nach Compaction ohne neue Antwort", msgs: [asst("a1", u(90_000)), compaction("c1")] },
    { name: "nach Compaction mit Antwort", msgs: [asst("a1", u(90_000)), compaction("c1"), asst("a2", u(8000))] },
    { name: "laufende Compaction zählt nicht", msgs: [asst("a1", u(90_000)), compaction("c1", "running")] },
    { name: "Revert-Grenze", msgs: [asst("a1", u(1000)), user("u2"), asst("a2", u(9000))], boundary: "u2" },
    { name: "Revert-Grenze fehlt", msgs: [asst("a1", u(1000))], boundary: "weg" },
    { name: "Modellwechsel", msgs: [asst("a1", u(10_000)), asst("a2", u(16_384), { providerID: "lm", id: "small" })] },
    { name: "Summe 0", msgs: [asst("a1", u(0))] },
  ]
  for (const f of fixtures) {
    test(`gleich wie contextUsage: ${f.name}`, () => {
      const ours = contextOf(f.msgs, limitFor, f.boundary)
      const ref = openCodeContextUsage(f.msgs, models, f.boundary)
      expect(ours ? { tokens: ours.tokens, percent: ours.percent } : undefined).toEqual(ref)
    })
  }

  test("„–“ solange keine Assistant-Message mit Usage existiert", () => {
    expect(contextOf([user("u")], 131_072)).toBeUndefined()
    expect(contextOf([user("u"), asst("a", undefined)], 131_072)).toBeUndefined()
  })

  test("Revert-Grenze wird beachtet", () => {
    const msgs = [asst("a1", u(1000)), user("u2"), asst("a2", u(9000))]
    expect(contextOf(msgs, 131_072)?.tokens).toBe(9000)
    expect(contextOf(msgs, 131_072, "u2")?.tokens).toBe(1000)
  })

  test("fertiger Agent zeigt den Kontext seiner letzten Message", () => {
    const msgs = [user("u"), asst("a1", u(20_000)), asst("a2", u(79_000, 1000))]
    expect(contextOf(msgs, 131_072)).toEqual({ tokens: 80_000, limit: 131_072, percent: 61, messageID: "a2" })
  })
})

describe("Gesamt = Summe der aktuellen Kontexte", () => {
  const LIMIT = 131_072
  // Werte wie im Screenshot (dev 28k · 22 %, explorer 43 %, explore 60 %, drei Analysten 31/31/24 %)
  const agents = [
    { id: "dev", context: 28_249 },
    { id: "explorer", context: Math.round(0.43 * LIMIT) },
    { id: "explore", context: Math.round(0.6 * LIMIT) },
    { id: "pa", context: Math.round(0.31 * LIMIT) },
    { id: "pb", context: Math.round(0.31 * LIMIT) },
    { id: "pc", context: Math.round(0.24 * LIMIT) },
  ]

  test("Summe der Kontextfenster, nicht der kumulierte Verbrauch", () => {
    const total = contextTotal(agents)
    expect(total).toBe(agents.reduce((n, a) => n + a.context, 0))
    expect(fmt(total)).toBe("276k")
  })

  test("jede Session höchstens ihr Kontextlimit → Gesamt höchstens Agents × Limit", () => {
    expect(contextTotal(agents)).toBeLessThanOrEqual(agents.length * LIMIT)
    // 6 Agents können nie auf 1M kommen
    expect(contextTotal(agents)).toBeLessThan(1_000_000)
  })

  test("jede Session einmal; ohne Antwort zählt 0; beendete mit letztem Stand", () => {
    expect(
      contextTotal([
        { id: "a", context: 1000 },
        { id: "a", context: 1000 },
        { id: "b", context: 0 },
        { id: "c", context: Number.NaN },
      ]),
    ).toBe(1000)
  })

  test("der Serverwert wäre viel größer: jeder Schritt zählt den ganzen Kontext neu", () => {
    // 50 Schritte, Kontext wächst von 10k auf 80k → kumuliert ≈ 2,25M, Kontextfenster am Ende 80k
    const steps = Array.from({ length: 50 }, (_, i) => asst(`s${i}`, u(10_000 + Math.round((70_000 * i) / 49))))
    expect(usageOf(messageUsage(steps))).toBeGreaterThan(2_000_000)
    expect(contextOf(steps, LIMIT)!.tokens).toBe(80_000)
    expect(contextTotal([{ id: "x", context: contextOf(steps, LIMIT)!.tokens }])).toBe(80_000)
  })
})

describe("Kontext gesamt: Regeln", () => {
  test("Summe der Rohwerte je Agent, erst dann fmt", () => {
    const parts = [
      { id: "a", context: 449_600 },
      { id: "b", context: 449_600 },
    ]
    // gerundet einzeln wären es 450k + 450k = 900k; richtig ist fmt(899_200)
    expect(fmt(contextTotal(parts))).toBe("899k")
    expect(fmt(contextTotal(parts))).not.toBe(`${parseInt(fmt(449_600), 10) * 2}k`)
  })

  test("eine Gruppe ergibt die Summe ihrer Mitglieder", () => {
    const group = [
      { id: "pa", context: 65_000 },
      { id: "pb", context: 80_000 },
      { id: "pc", context: 64_000 },
    ]
    expect(contextTotal(group)).toBe(65_000 + 80_000 + 64_000)
  })

  test("Begrenzung auf das Modell-Limit", () => {
    expect(countedContext(140_000, 131_072)).toBe(131_072)
    expect(countedContext(50_000, 131_072)).toBe(50_000)
    expect(countedContext(50_000, undefined)).toBe(50_000)
    expect(
      contextTotal([
        { id: "a", context: 200_000, limit: 131_072 },
        { id: "b", context: 1000, limit: 131_072 },
      ]),
    ).toBe(132_072)
  })

  test("Agent ohne Antwort zählt 0", () => {
    expect(countedContext(0, 131_072)).toBe(0)
    expect(
      contextTotal([
        { id: "neu", context: 0 },
        { id: "x", context: 5000 },
      ]),
    ).toBe(5000)
  })

  test("Beschriftung: „Kontext gesamt 912k · dev 33k · Subagents 879k“", () => {
    const s = contextSummary([
      { id: "dev", isRoot: true, label: "dev", context: 33_000 },
      { id: "a", isRoot: false, label: "a", context: 479_000 },
      { id: "b", isRoot: false, label: "b", context: 400_000 },
    ])
    expect(totalLabel(s)).toBe("Kontext gesamt 912k")
    expect(splitLabel(s)).toBe("dev 33k · Subagents 879k")
    expect(summaryLabel(s)).toBe("Kontext gesamt 912k · dev 33k · Subagents 879k")
  })
})

describe("Anzeige", () => {
  test.each([
    [999, "999"],
    [1000, "1k"],
    [1050, "1,1k"],
    [9_949, "9,9k"],
    [9_950, "10k"],
    [99_499, "99k"],
    [99_500, "100k"],
    [999_499, "999k"],
    [999_500, "1M"],
    [1_049_999, "1M"],
    [1_050_000, "1,1M"],
    [21_171_000, "21,2M"],
  ])("fmt(%p) = %p", (n: number, s: string) => {
    expect(fmt(n)).toBe(s)
  })

  test("nie „,0“", () => {
    for (let n = 1000; n < 30_000_000; n += 997) expect(fmt(n)).not.toContain(",0")
  })

  test("Gesamt = fmt(Summe der Rohwerte), nicht Summe gerundeter Werte", () => {
    expect(fmt(421_400 + 20_749_600)).toBe("21,2M")
    expect(
      fmt(
        treeTotal([
          { id: "dev", tokens: u(421_400) },
          { id: "subs", tokens: u(20_749_600) },
        ]),
      ),
    ).toBe("21,2M")
  })

  test("Anteil vom Gesamt ist gerundet, Anteile müssen nicht 100 ergeben", () => {
    const parts = [1, 1, 1]
    const shares = parts.map((p) => shareOf(p, 3))
    expect(shares).toEqual([33, 33, 33])
    expect(shareOf(2_800_000, 21_171_000)).toBe(13)
    expect(shareOf(5, 0)).toBeUndefined()
  })

  test.each([
    [59, "0:59"],
    [880, "14:40"],
    [3600, "1:00:00"],
  ])("fmtDuration(%p) = %p", (sec: number, s: string) => {
    expect(fmtDuration(sec)).toBe(s)
  })

  test("Aufschlüsselung: gelesen, aus Cache, geschrieben, Denken", () => {
    expect(breakdown(u(100, 20, 5, 1000, 50))).toEqual({ read: 100, cache: 1050, written: 20, reasoning: 5 })
  })
})
