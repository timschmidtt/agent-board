// Token-Rechnung, rein und ohne OpenCode-Importe (testbar mit `bun test`).
//
// Was OpenCode 2.4.1 selbst macht (sst/opencode):
// - usage.ts normalisiert jeden Schritt: input = nicht gecachte Eingabe, output ohne Reasoning,
//   reasoning, cache.read, cache.write getrennt → die Summe der fünf Felder zählt nichts doppelt.
// - Eine Assistant-Message ist ein Schritt; message.tokens gelten pro Schritt.
// - Der Server führt pro Session Summen (auch Titel, Compaction, Generate) → SessionInfo.tokens,
//   live als session.usage.updated. Die Summe eines Parents enthält seine Kinder nicht.
// - Kontext (tui/util/session.ts, contextUsage): letzte Assistant-Message mit Usage nach der letzten
//   abgeschlossenen Compaction und vor der Revert-Grenze; fünf Felder; Limit aus dem Modell der
//   Message; Prozent gerundet. Ohne solche Message (oder Summe 0): keine Anzeige.

export interface Usage {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cache: { readonly read: number; readonly write: number }
}

export const ZERO: Usage = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0)

/** Summe der fünf Felder (Reasoning steht getrennt neben output, nichts doppelt). */
export function usageOf(t: Usage | undefined): number {
  if (!t) return 0
  return num(t.input) + num(t.output) + num(t.reasoning) + num(t.cache?.read) + num(t.cache?.write)
}

export function addUsage(a: Usage, b: Usage | undefined): Usage {
  if (!b) return a
  return {
    input: a.input + num(b.input),
    output: a.output + num(b.output),
    reasoning: a.reasoning + num(b.reasoning),
    cache: { read: a.cache.read + num(b.cache?.read), write: a.cache.write + num(b.cache?.write) },
  }
}

/** Aufschlüsselung: gelesen (input), aus Cache (read + write), geschrieben (output), Denken (reasoning). */
export function breakdown(t: Usage | undefined): { read: number; cache: number; written: number; reasoning: number } {
  return {
    read: num(t?.input),
    cache: num(t?.cache?.read) + num(t?.cache?.write),
    written: num(t?.output),
    reasoning: num(t?.reasoning),
  }
}

/** Minimale Message-Form (strukturell kompatibel zu SessionMessageInfo). */
export interface MessageLike {
  readonly id: string
  readonly type: string
  /** nur bei type === "compaction" */
  readonly status?: string
  /** nur bei type === "assistant" */
  readonly tokens?: Usage
  readonly model?: { readonly providerID: string; readonly id: string }
}

/** Assistant-Messages, je ID genau einmal (spätere Updates ersetzen frühere, Reihenfolge bleibt). */
export function uniqueMessages<M extends MessageLike>(messages: readonly M[]): M[] {
  const byID = new Map<string, M>()
  for (const m of messages) byID.set(m.id, m)
  return [...byID.values()]
}

/** Summe der Message-Tokens (jede Message einmal; Messages ohne Tokens zählen nicht). */
export function messageUsage(messages: readonly MessageLike[]): Usage {
  let sum = ZERO
  for (const m of uniqueMessages(messages)) if (m.type === "assistant" && m.tokens) sum = addUsage(sum, m.tokens)
  return sum
}

/**
 * Verbrauch eines Agents. Maßgeblich ist SessionInfo.tokens (Serversumme, enthält auch Titel und
 * Compaction). Die Summe der Messages ist nur ein Fallback, solange keine Info da ist.
 */
export function agentUsage(info: { readonly tokens?: Usage } | undefined, messages: readonly MessageLike[]): Usage {
  if (info?.tokens) return info.tokens
  return messageUsage(messages)
}

/** Gesamt über den Baum: jede Session genau einmal (nach ID), Rohwerte summiert. */
export function treeTotal(infos: readonly { readonly id: string; readonly tokens?: Usage }[]): number {
  const byID = new Map<string, Usage | undefined>()
  for (const i of infos) byID.set(i.id, i.tokens)
  let n = 0
  for (const t of byID.values()) n += usageOf(t)
  return n
}

export interface ContextUsage {
  readonly tokens: number
  readonly percent?: number
  readonly limit?: number
  /** Message, aus der der Wert stammt */
  readonly messageID: string
}

/**
 * Kontext wie OpenCodes contextUsage: letzte Assistant-Message mit Usage nach der letzten
 * abgeschlossenen Compaction und vor der Revert-Grenze. Fehlt die Grenz-Message, gibt es (wie bei
 * OpenCode) keinen Wert. `limit` ist eine Zahl oder eine Funktion, die das Limit zum Modell der
 * Message liefert.
 */
export function contextOf(messages: readonly MessageLike[], limit: number | undefined | ((model: NonNullable<MessageLike["model"]> | undefined) => number | undefined), boundary?: string): ContextUsage | undefined {
  const b = boundary ? messages.findIndex((m) => m.id === boundary) : -1
  if (boundary && b === -1) return undefined
  const upto = b === -1 ? messages.length : b
  let compaction = -1
  for (let i = 0; i < upto; i++) {
    const m = messages[i]!
    if (m.type === "compaction" && m.status === "completed") compaction = i
  }
  for (let i = upto - 1; i > compaction; i--) {
    const m = messages[i]!
    if (m.type !== "assistant" || m.tokens === undefined) continue
    const tokens = usageOf(m.tokens)
    if (tokens <= 0) return undefined
    const lim = typeof limit === "function" ? limit(m.model) : limit
    return { tokens, limit: lim || undefined, percent: percent(tokens, lim), messageID: m.id }
  }
  return undefined
}

// ---------- Ereignisse in beliebiger Reihenfolge ----------

/** Anteil an einem Grenzwert in Prozent (ungerundet); undefined ohne gültige Grenze. */
export function percent(value: number, limit: number | undefined): number | undefined {
  if (!limit || limit <= 0) return undefined
  return Math.round((value / limit) * 100)
}

/** Stand pro Session aus Events/Infos; Updates ersetzen, sie addieren nie. */
export interface Ledger {
  readonly sessions: Map<string, { parentID?: string; tokens?: Usage }>
}

export type LedgerEvent =
  | { readonly type: "session.created"; readonly sessionID: string; readonly parentID?: string }
  | { readonly type: "session.usage.updated"; readonly sessionID: string; readonly tokens: Usage }
  | { readonly type: "session.info"; readonly sessionID: string; readonly parentID?: string; readonly tokens?: Usage }

export const createLedger = (): Ledger => ({ sessions: new Map() })

export function applyLedger(l: Ledger, ev: LedgerEvent): Ledger {
  const cur = l.sessions.get(ev.sessionID) ?? {}
  switch (ev.type) {
    case "session.created":
      l.sessions.set(ev.sessionID, { ...cur, parentID: ev.parentID ?? cur.parentID })
      break
    case "session.usage.updated":
      l.sessions.set(ev.sessionID, { ...cur, tokens: ev.tokens })
      break
    case "session.info":
      l.sessions.set(ev.sessionID, { parentID: ev.parentID ?? cur.parentID, tokens: ev.tokens ?? cur.tokens })
      break
  }
  return l
}

/** IDs des Baums unter `root` (inklusive), jede genau einmal. */
export function ledgerTree(l: Ledger, root: string): string[] {
  const out = new Set<string>([root])
  let grew = true
  while (grew) {
    grew = false
    for (const [id, s] of l.sessions) {
      if (!out.has(id) && s.parentID && out.has(s.parentID)) {
        out.add(id)
        grew = true
      }
    }
  }
  return [...out]
}

export function ledgerTotal(l: Ledger, root: string): number {
  return treeTotal(ledgerTree(l, root).map((id) => ({ id, tokens: l.sessions.get(id)?.tokens })))
}

// ---------- Anzeige ----------

function oneDecimal(x: number): string {
  const s = x.toFixed(1).replace(".", ",")
  return s.endsWith(",0") ? s.slice(0, -2) : s
}

/**
 * Zahlenformat: 999 · 1k · 1,1k · 9,9k · 10k · 99k · 100k · 999k · 1M · 1,1M · 21,2M. Nie „,0“.
 * Gesamtwerte immer aus der Summe der Rohwerte formatieren, nie gerundete Werte addieren.
 */
export function fmt(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0"
  if (Math.round(n) < 1000) return String(Math.round(n))
  const k1 = Math.round(n / 100) / 10
  if (k1 < 10) return `${oneDecimal(k1)}k`
  const k = Math.round(n / 1000)
  if (k < 1000) return `${k}k`
  return `${oneDecimal(Math.round(n / 100_000) / 10)}M`
}

/** Sekunden → „0:59“, „14:40“, „1:00:00“ */
export function fmtDuration(sec: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, "0")
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`
}

/**
 * Gesamt der Anzeige: Summe der Tokens, die gerade in den Kontextfenstern stehen – pro Session der
 * aktuelle Kontext (bei beendeten der letzte Stand), jede Session genau einmal. Ein Agent kann so
 * höchstens sein Kontextlimit beitragen. Die kumulierte Serversumme (SessionInfo.tokens) zählt
 * dagegen jeden Schritt den ganzen Kontext neu und wird nur im Debug-Report geführt.
 */
export function contextTotal(contexts: readonly { readonly id: string; readonly context: number; readonly limit?: number }[]): number {
  const byID = new Map<string, number>()
  for (const c of contexts) byID.set(c.id, countedContext(c.context, c.limit))
  let n = 0
  for (const v of byID.values()) n += v
  return n
}

/**
 * Wert eines Agents für die Summen: laufend der aktuelle Kontext, beendet der Kontext der letzten
 * Antwort („beim Ende“), höchstens das Modell-Limit. Ohne Antwort 0 (Anzeige „–“).
 */
export function countedContext(context: number, limit?: number): number {
  if (!Number.isFinite(context) || context <= 0) return 0
  return limit && limit > 0 ? Math.min(context, limit) : context
}

/** Zusammenfassung für Sidebar-Fuß, Board-Kopf und Gesamt-Zeile – überall dieselben Rohwerte. */
export interface ContextSummary {
  readonly total: number
  readonly root: number
  readonly subs: number
  readonly rootName: string
}

export function contextSummary(entries: readonly { readonly id: string; readonly isRoot: boolean; readonly label: string; readonly context: number; readonly limit?: number }[]): ContextSummary {
  const roots = entries.filter((e) => e.isRoot)
  const subsList = entries.filter((e) => !e.isRoot)
  return {
    total: contextTotal(entries),
    root: contextTotal(roots),
    subs: contextTotal(subsList),
    rootName: roots[0]?.label ?? "dev",
  }
}

/** „Kontext gesamt 912k“ */
export const totalLabel = (s: ContextSummary) => `Kontext gesamt ${fmt(s.total)}`
/** „dev 33k · Subagents 879k“ */
export const splitLabel = (s: ContextSummary) => `${s.rootName} ${fmt(s.root)} · Subagents ${fmt(s.subs)}`
/** „Kontext gesamt 912k · dev 33k · Subagents 879k“ */
export const summaryLabel = (s: ContextSummary) => `${totalLabel(s)} · ${splitLabel(s)}`

/** Anteil am Gesamt in % (gerundet; die Anteile müssen nicht auf 100 kommen). */
export function shareOf(part: number, total: number): number | undefined {
  return total > 0 ? Math.round((part / total) * 100) : undefined
}
