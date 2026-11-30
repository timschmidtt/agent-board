// Echte Daten: Session-Baum der aktuellen Root-Session aus OpenCode-Events und dem
// Daten-Cache des Hosts. Nur lesend – einzige Ausnahme: Subagent stoppen (session.interrupt).
//
// Spur: Tool-Parts in message.list haben time.created/time.completed, Assistant-Nachrichten
// time.created/time.completed. Daraus wird die Spur rekonstruiert – auch für Agents, die vor dem
// Laden des Plugins liefen. Freigaben und Fragen haben in den Typen keinen Zeitstempel: „wartet
// auf dich“ wird ab Plugin-Start aus permission.*/form.* mitgeschrieben.
import type { Plugin } from "@opencode/plugin/tui"
import type { ModelRef, OpenCodeEvent, SessionInfo, SessionMessageInfo, TokenUsageInfo } from "@opencode/client"
import path from "node:path"
import { untrack } from "solid-js"
import { describeTool, isAgentWorkPath, permissionLabel, toolPaths } from "./activity.ts"
import type { Options } from "./config.ts"
import { FindingsReader } from "./findings.ts"
import { buildHistory, cleanPrompt, type ToolCall } from "./history.ts"
import { agentStart, rootHistory, stepLimitReached } from "./derive.ts"
import { flatten, laneKindOf, type LaneSegment } from "./lane.ts"
import { agentUsage, contextOf, contextTotal, countedContext, messageUsage, treeTotal, usageOf, type MessageLike } from "./tokens.ts"
import { basename, firstLine } from "./format.ts"
import { createTicker, createVersion, finalize, isActive } from "./model.ts"
import { createClockSync, createMeter, type MeterEvent, type Member, type Recording, type ThroughputView, viewToJSON } from "./throughput.ts"
import type { AgentEntry, AgentState, BoardSnapshot, Source } from "./types.ts"

type Ctx = Plugin.Context
type Input = Record<string, unknown> | undefined

/** Offene Freigabe oder Frage */
interface Pending {
  /** Freigabe: Aktion (shell, edit …); Frage: Titel */
  label: string
  /** Freigabe: angefragte Ressource (z. B. der Befehl) */
  resource?: string
  /** Tool-Part, der die Freigabe auslöste (für den Beginn der Wartezeit) */
  toolID?: string
  start: number
}

/** Live-Zustand einer Session aus Events (überlagert den Nachrichten-Cache). */
interface Live {
  parentID?: string
  agent?: string
  title?: string
  model?: ModelRef
  state?: AgentState
  execStarted?: number
  endedAt?: number
  perms: Map<string, Pending>
  forms: Map<string, Pending>
  /** abgeschlossene Wartezeiten (Freigabe/Frage) seit Plugin-Start */
  waits: { start: number; end: number }[]
  tool?: ToolCall
  tools: Map<string, ToolCall>
  stepActive: boolean
  stepIDs: Set<string>
  /** Tokens des zuletzt beendeten Schritts (step.ended / step.failed mit Tokens), bis die Message im Cache steht */
  stepTokens?: { messageID: string; tokens: TokenUsageInfo; model?: ModelRef }
  /** Serversumme aus session.usage.updated – nur genutzt, solange SessionInfo fehlt */
  usage?: TokenUsageInfo
  seeded: boolean
  lastSync: number
  syncTimer?: ReturnType<typeof setTimeout>
}

interface Analysis {
  key: string
  assistantIDs: string[]
  /** Assistant-Schritte seit der letzten Eingabe (für das Schrittlimit) */
  runSteps: number
  model?: ModelRef
  agent?: string
  tools: ToolCall[]
  firstText?: string
  firstTextAt?: number
  lastUserAt?: number
  lastCompleted?: number
  inFlight: boolean
  /** Antwortzeiten der Assistant-Nachrichten (Spur: „denkt nach“, wo kein Tool läuft) */
  spans: { start: number; end?: number }[]
}

const MAX_LIVE_SESSIONS = 300
const MAX_TOOLS = 400
const SYNC_INTERVAL = 2000
/** Durchsatz: höchstens 2 Neuzeichnungen pro Sekunde */
const THROUGHPUT_TICK = 500
/** Debug-Aufzeichnung (nur mit AGENT_BOARD_DEBUG=1): so viele Events, ältere fallen heraus */
const MAX_RECORDING = 20_000

const modelKey = (m: ModelRef | undefined) => (m ? `${m.providerID}/${m.id}` : undefined)

/** gelesen = input + cache.read + cache.write, geschrieben = output + reasoning (zusammen die fünf Felder) */
const readOf = (t: TokenUsageInfo | undefined) => (t ? (t.input ?? 0) + (t.cache?.read ?? 0) + (t.cache?.write ?? 0) : 0)
const writtenOf = (t: TokenUsageInfo | undefined) => (t ? (t.output ?? 0) + (t.reasoning ?? 0) : 0)

const asInput = (v: unknown): Input => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined)

/** Nachrichten einer Session auswerten (Ergebnis wird über einen günstigen Schlüssel gecacht). */
function analyze(messages: readonly SessionMessageInfo[]): Analysis {
  const a: Analysis = { key: "", assistantIDs: [], runSteps: 0, tools: [], inFlight: false, spans: [] }
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!
    if ((m.type === "user" || m.type === "synthetic") && m.text) {
      if (a.firstText === undefined && m.type === "user") {
        a.firstText = m.text
        a.firstTextAt = m.time.created
      }
      if (m.type === "user") a.lastUserAt = m.time.created
    }
    // neue Eingabe → neue Ausführung, Schrittzähler beginnt neu (wie SessionRunner)
    if (m.type === "user" || m.type === "synthetic") a.runSteps = 0
    if (m.type !== "assistant") continue
    a.assistantIDs.push(m.id)
    a.runSteps++
    a.model = m.model
    a.agent = m.agent
    if (m.time.completed) a.lastCompleted = m.time.completed
    a.inFlight = m.time.completed === undefined && m.error === undefined
    a.spans.push({ start: m.time.created, end: m.time.completed ?? (a.inFlight ? undefined : m.time.created) })
    for (const part of m.content) {
      if (part.type !== "tool") continue
      const st = part.state
      a.tools.push({
        id: part.id,
        name: part.name,
        input: st.status === "streaming" ? undefined : asInput(st.input),
        started: part.time.created,
        ended: part.time.completed,
        status: st.status,
      })
    }
  }
  if (a.firstText === undefined) {
    const syn = messages.find((m) => m.type === "synthetic" && m.text)
    if (syn && syn.type === "synthetic") {
      a.firstText = syn.text
      a.firstTextAt = syn.time.created
    }
  }
  return a
}

/** Message-Liste mit dem zuletzt beendeten Schritt (falls der Cache ihn noch nicht hat). */
function withStep(messages: readonly SessionMessageInfo[], step: Live["stepTokens"]): readonly MessageLike[] {
  if (!step) return messages
  const i = messages.findIndex((m) => m.id === step.messageID)
  if (i === -1) return [...messages, { id: step.messageID, type: "assistant", tokens: step.tokens, model: step.model }]
  const m = messages[i]!
  if (m.type !== "assistant" || m.tokens !== undefined) return messages
  const copy: MessageLike[] = [...messages]
  copy[i] = { id: m.id, type: "assistant", tokens: step.tokens, model: m.model }
  return copy
}

function analysisKey(messages: readonly SessionMessageInfo[]): string {
  const last = messages[messages.length - 1]
  if (!last) return "0"
  let parts = 0
  let done = 0
  if (last.type === "assistant") {
    parts = last.content.length
    for (const p of last.content) if (p.type === "tool" && (p.state.status === "completed" || p.state.status === "error")) done++
  }
  const completed = last.type === "assistant" ? (last.time.completed ?? 0) : 0
  return `${messages.length}:${last.id}:${parts}:${done}:${completed}`
}

export function createTrackerSource(ctx: Ctx, options: Options, onActive: (active: boolean) => void): Source {
  const v = createVersion(100)
  const live = new Map<string, Live>()
  const seen = new Set<string>()
  const analyses = new Map<string, Analysis>()
  const synced = new Set<string>()
  const findings = new FindingsReader(() => v.bump())
  let cache: { root: string; version: number; snap: BoardSnapshot | undefined } | undefined
  let disposed = false
  let lastActive: boolean | undefined

  // Durchsatz: eigene Messung (src/throughput.ts), eigener Takt – Deltas lösen keinen Snapshot aus
  const meter = createMeter()
  const serverClock = createClockSync()
  const tick = createTicker(THROUGHPUT_TICK, () => meter.active(serverClock.server(Date.now())))
  const recording: MeterEvent[] = []
  let recordingTruncated = false
  /** Deltas sind häufig: eigene, kleine Dublettenliste, damit `seen` die übrigen Events behält */
  const deltaSeen = new Set<string>()
  const feed = (ev: MeterEvent, live = true) => {
    if (!meter.apply(ev)) return
    if (options.debug) {
      recording.push(ev)
      if (recording.length > MAX_RECORDING) {
        recording.shift()
        recordingTruncated = true
      }
    }
    if (live || !tick.running()) tick.kick()
  }
  /** abgeschlossene Steps aus dem Message-Cache nachtragen (auch von vor dem Plugin-Start) */
  const seedSteps = (id: string, messages: readonly SessionMessageInfo[]) => {
    for (const m of messages) {
      if (m.type !== "assistant" || m.time.completed === undefined) continue
      feed(
        {
          type: "seed",
          session: id,
          message: m.id,
          started: m.time.created,
          firstToken: m.time.firstToken,
          streamed: m.time.streamed,
          ended: m.time.completed,
          tokens: m.tokens ? (m.tokens.output ?? 0) + (m.tokens.reasoning ?? 0) : undefined,
          failed: m.error !== undefined,
          model: modelKey(m.model),
        },
        false,
      )
    }
  }

  const liveOf = (id: string): Live => {
    let l = live.get(id)
    if (!l) {
      if (live.size >= MAX_LIVE_SESSIONS) {
        const oldest = live.keys().next().value
        if (oldest !== undefined) {
          const o = live.get(oldest)
          if (o?.syncTimer) clearTimeout(o.syncTimer)
          live.delete(oldest)
        }
      }
      l = { perms: new Map(), forms: new Map(), waits: [], tools: new Map(), stepActive: false, stepIDs: new Set(), seeded: false, lastSync: 0 }
      live.set(id, l)
    }
    return l
  }

  const safe = <T>(fn: () => T, fallback: T): T => {
    try {
      return fn()
    } catch {
      return fallback
    }
  }

  /** Nachrichten-Cache des Hosts auffrischen (gedrosselt pro Session). */
  const scheduleSync = (id: string, immediate = false) => {
    const l = liveOf(id)
    if (l.syncTimer || disposed) return
    const wait = immediate ? 0 : Math.max(0, SYNC_INTERVAL - (Date.now() - l.lastSync))
    l.syncTimer = setTimeout(() => {
      l.syncTimer = undefined
      l.lastSync = Date.now()
      ctx.data.session.message
        .sync(id)
        .then(() => v.bump())
        .catch(() => {})
    }, wait)
  }

  /** Erstes Laden einer Session: Info, Nachrichten, offene Freigaben/Fragen. */
  const ensure = (id: string) => {
    if (synced.has(id) || disposed) return
    synced.add(id)
    const l = liveOf(id)
    const tasks: Promise<unknown>[] = []
    if (!safe(() => ctx.data.session.get(id), undefined)) tasks.push(ctx.data.session.sync(id))
    tasks.push(ctx.data.session.message.sync(id))
    tasks.push(
      ctx.data.session.permission.sync(id).then(() => {
        for (const p of safe(() => ctx.data.session.permission.list(id), undefined) ?? []) if (!l.perms.has(p.id)) l.perms.set(p.id, { label: p.action, resource: p.resources.join(" ") || undefined, toolID: p.source?.id, start: Date.now() })
      }),
    )
    tasks.push(
      ctx.data.session.form.sync(id).then(() => {
        for (const f of safe(() => ctx.data.session.form.list(id), undefined) ?? []) if (!l.forms.has(f.id)) l.forms.set(f.id, { label: f.title, start: Date.now() })
      }),
    )
    l.seeded = true
    for (const t of tasks) t.then(() => v.bump()).catch(() => {})
  }

  const trackWrites = (id: string, info: SessionInfo | undefined, tools: Iterable<ToolCall>, refresh: boolean) => {
    if (!options.findings || !info) return
    const projectDir = info.location?.directory
    if (!projectDir) return
    const cwd = info.subpath ? path.join(projectDir, info.subpath) : projectDir
    for (const t of tools) {
      const d = describeTool(t.name, t.input)
      if (d.kind !== "write-report") continue
      for (const p of toolPaths(t.input)) if (isAgentWorkPath(p)) findings.track(id, p, cwd, projectDir, refresh)
    }
  }

  // ---------- Events ----------

  const closeWait = (l: Live, start: number, end: number) => {
    l.waits.push({ start, end })
    if (l.waits.length > 200) l.waits.shift()
  }

  const sessionOf = (ev: OpenCodeEvent): string | undefined => {
    if (ev.type === "form.created") return ev.data.form.sessionID
    const d = (ev as { data?: { sessionID?: unknown } }).data
    return typeof d?.sessionID === "string" ? d.sessionID : undefined
  }

  const handle = (ev: OpenCodeEvent) => {
    const id = sessionOf(ev)
    if (!id) return
    // Stream-Deltas (ephemer): nur zählen, kein Snapshot-Update
    if (ev.type === "session.text.delta" || ev.type === "session.reasoning.delta" || ev.type === "session.tool.input.delta") {
      if (deltaSeen.has(ev.id)) return
      deltaSeen.add(ev.id)
      if (deltaSeen.size > 1024) deltaSeen.delete(deltaSeen.values().next().value!)
      const received = Date.now()
      const created = typeof ev.created === "number" ? ev.created : received
      serverClock.observe(created, received)
      feed({ type: "delta", session: id, message: ev.data.assistantMessageID, at: created, chars: typeof ev.data.delta === "string" ? ev.data.delta.length : 0 })
      return
    }
    if (seen.has(ev.id)) return
    seen.add(ev.id)
    if (seen.size > 2000) seen.delete(seen.values().next().value!)
    const l = liveOf(id)
    const created = (ev as { created?: unknown }).created
    const at = typeof created === "number" ? created : Date.now()
    switch (ev.type) {
      case "session.created":
        l.parentID = ev.data.parentID
        l.agent = ev.data.agent ?? l.agent
        l.title = ev.data.title ?? l.title
        l.model = ev.data.model ?? l.model
        break
      case "session.renamed":
        l.title = ev.data.title
        break
      case "session.deleted": {
        const old = live.get(id)
        if (old?.syncTimer) clearTimeout(old.syncTimer)
        live.delete(id)
        // F-11: Mit der Session auch ihre Cache-Einträge fallen lassen, sonst wachsen die Sets unbounded.
        synced.delete(id)
        analyses.delete(id)
        findings.forget(id)
        feed({ type: "forget", session: id }, false)
        break
      }
      case "session.execution.started":
        l.state = "running"
        l.execStarted = at
        l.endedAt = undefined
        break
      case "session.execution.succeeded":
        feed({ type: "execution.ended", session: id, at, aborted: false })
        l.state = "done"
        l.endedAt = at
        l.tool = undefined
        l.stepActive = false
        scheduleSync(id, true)
        break
      case "session.execution.failed":
        feed({ type: "execution.ended", session: id, at, aborted: true })
        l.state = "failed"
        l.endedAt = at
        l.tool = undefined
        l.stepActive = false
        scheduleSync(id, true)
        break
      case "session.execution.interrupted":
        if (ev.data.reason === "superseded") return
        feed({ type: "execution.ended", session: id, at, aborted: true })
        l.state = "interrupted"
        l.endedAt = at
        l.tool = undefined
        l.stepActive = false
        scheduleSync(id, true)
        break
      case "session.step.started":
        feed({ type: "step.started", session: id, message: ev.data.assistantMessageID, at: typeof ev.data.started === "number" ? ev.data.started : at, model: modelKey(ev.data.model) })
        l.stepActive = true
        l.stepIDs.add(ev.data.assistantMessageID)
        l.agent = ev.data.agent ?? l.agent
        l.model = ev.data.model ?? l.model
        if (l.state !== "running") {
          l.state = "running"
          l.endedAt = undefined
          l.execStarted ??= at
        }
        break
      case "session.step.first-token":
        feed({ type: "first-token", session: id, message: ev.data.assistantMessageID, at })
        return
      case "session.step.streamed":
        feed({ type: "step.streamed", session: id, message: ev.data.assistantMessageID, at })
        return
      case "session.step.ended":
        feed({ type: "step.ended", session: id, message: ev.data.assistantMessageID, at, tokens: (ev.data.tokens?.output ?? 0) + (ev.data.tokens?.reasoning ?? 0), finish: ev.data.finish })
        l.stepActive = false
        l.stepTokens = { messageID: ev.data.assistantMessageID, tokens: ev.data.tokens, model: l.model }
        scheduleSync(id)
        break
      case "session.step.failed":
        feed({ type: "step.failed", session: id, message: ev.data.assistantMessageID, at })
        l.stepActive = false
        // ein fehlgeschlagener Schritt mit Tokens zählt mit, einer ohne nicht
        if (ev.data.tokens) l.stepTokens = { messageID: ev.data.assistantMessageID, tokens: ev.data.tokens, model: l.model }
        scheduleSync(id)
        break
      case "session.tool.input.started": {
        const t: ToolCall = { id: ev.data.id, name: ev.data.name, input: undefined, started: at, status: "streaming" }
        l.tool = t
        l.tools.set(t.id, t)
        if (l.tools.size > MAX_TOOLS) l.tools.delete(l.tools.keys().next().value!)
        break
      }
      case "session.tool.called": {
        const t = l.tools.get(ev.data.id)
        if (t) {
          t.input = asInput(ev.data.input)
          t.status = "running"
        }
        break
      }
      case "session.tool.success":
      case "session.tool.failed": {
        const t = l.tools.get(ev.data.id)
        if (t) {
          t.ended = at
          t.status = ev.type === "session.tool.success" ? "completed" : "error"
          if (ev.type === "session.tool.success")
            trackWrites(
              id,
              safe(() => ctx.data.session.get(id), undefined),
              [t],
              true,
            )
        }
        if (l.tool?.id === ev.data.id) l.tool = undefined
        break
      }
      case "session.usage.updated":
        l.usage = ev.data.tokens
        break
      case "permission.asked":
        l.perms.set(ev.data.id, { label: ev.data.action, resource: ev.data.resources.join(" ") || undefined, toolID: ev.data.source?.id, start: at })
        break
      case "permission.replied": {
        const p = l.perms.get(ev.data.requestID)
        if (p) closeWait(l, p.start, at)
        l.perms.delete(ev.data.requestID)
        break
      }
      case "form.created":
        l.forms.set(ev.data.form.id, { label: ev.data.form.title, start: at })
        break
      case "form.replied":
      case "form.cancelled": {
        const f = l.forms.get(ev.data.id)
        if (f) closeWait(l, f.start, at)
        l.forms.delete(ev.data.id)
        break
      }
      default:
        return
    }
    v.bump()
  }

  const unlisten = ctx.data.listen(({ details }) => {
    try {
      handle(details)
    } catch {
      // unbekannte Event-Formen dürfen nichts kaputt machen
    }
  })

  // ---------- Snapshot ----------

  const familyOf = (root: string): string[] => {
    const ids = new Set<string>([root])
    for (const id of safe(() => ctx.data.session.family(root), [] as string[])) ids.add(id)
    for (const s of safe(() => ctx.data.session.list(), [] as SessionInfo[])) {
      if (s.parentID && safe(() => ctx.data.session.root(s.id), "") === root) ids.add(s.id)
    }
    // Kinder, die bisher nur per Event bekannt sind
    let grew = true
    while (grew) {
      grew = false
      for (const [id, l] of live) {
        if (!ids.has(id) && l.parentID && ids.has(l.parentID)) {
          ids.add(id)
          grew = true
        }
      }
    }
    return [...ids]
  }

  /** Modell aus der Config (gleiche Zuordnung wie OpenCodes Kontext-Anzeige: providerID + id). */
  const modelInfo = (info: SessionInfo | undefined, model: ModelRef | undefined) => {
    if (!model) return undefined
    const models = safe(() => ctx.data.location.model.list(info?.location), undefined) ?? []
    return models.find((x) => x.providerID === model.providerID && x.id === model.id)
  }

  const stepsFor = (info: SessionInfo | undefined, agent: string): number | undefined => {
    const agents = safe(() => ctx.data.location.agent.list(info?.location), undefined) ?? []
    const a = agents.find((x) => x.id === agent || x.name === agent)
    return a?.steps
  }

  const entryFor = (id: string, root: string, childActive: boolean, fill: readonly LaneSegment[] = []): AgentEntry | undefined => {
    ensure(id)
    const info = safe(() => ctx.data.session.get(id), undefined)
    const l = liveOf(id)
    const messages = safe(() => ctx.data.session.message.list(id), [] as SessionMessageInfo[]) ?? []
    const key = analysisKey(messages)
    let an = analyses.get(id)
    if (!an || an.key !== key) {
      an = { ...analyze(messages), key }
      analyses.set(id, an)
      trackWrites(id, info, an.tools, false)
      seedSteps(id, messages)
    }
    if (!info && messages.length === 0 && !l.agent && !l.usage) return undefined

    const isRoot = id === root
    const agent = info?.agent ?? an.agent ?? l.agent ?? (isRoot ? "dev" : "agent")

    // Tools: Nachrichten + per Event gesehene (noch nicht synchronisiert)
    const known = new Set(an.tools.map((t) => t.id))
    const tools = [...an.tools, ...[...l.tools.values()].filter((t) => !known.has(t.id))].sort((a, b) => a.started - b.started)

    // Zustand
    let state: AgentState
    let waitingFor: AgentEntry["waitingFor"]
    let waitingDetail: string | undefined
    let waitingRequest: string | undefined
    const status = safe(() => ctx.data.session.status(id), "idle")
    const startOf = (p: Pending) => (p.toolID ? tools.find((t) => t.id === p.toolID)?.started : undefined) ?? p.start
    const perm = [...l.perms.values()].pop()
    const form = [...l.forms.values()].pop()
    if (perm) {
      state = "waiting"
      waitingFor = "permission"
      const res = perm.resource ? cleanPrompt(perm.resource) : ""
      const shell = /^(shell|bash|execute)$/i.test(perm.label)
      // Board-Kurzinfo: bei Shell-Befehlen Programm + Unterbefehl, sonst die Art der Freigabe
      const short = shell && res ? res.split(" ").slice(0, 2).join(" ") : res || permissionLabel(perm.label)
      waitingDetail = `Freigabe: ${short}`
      waitingRequest = [permissionLabel(perm.label), res].filter(Boolean).join(" ")
    } else if (form) {
      state = "waiting"
      waitingFor = "form"
      waitingDetail = form.label ? `Frage: ${firstLine(form.label, 60)}` : "Frage offen"
      waitingRequest = form.label || "Frage offen"
    } else if (l.state) state = l.state
    else if (status === "running") state = "running"
    else if (info?.outcome === "failed") state = "failed"
    else if (info?.outcome === "interrupted") state = "interrupted"
    else state = "done"
    // Schrittlimit: normal beendet, aber so viele Schritte seit der letzten Eingabe wie erlaubt
    const maxSteps = stepsFor(info, agent)
    if (state === "done" && stepLimitReached({ finishedNormally: true, maxSteps, stepsInRun: an.runSteps })) state = "limit"
    // Haupt-Agent wartet idle auf laufende Subagents → als koordinierend zeigen
    const coordinating = isRoot && !isActive(state) && childActive
    if (coordinating) state = "running"

    // Tätigkeit
    const current = l.tool ?? tools.filter((t) => t.status === "running" || t.status === "streaming").pop()
    const currentDesc = current && current.ended === undefined ? describeTool(current.name, current.input) : undefined
    let activity: string
    const writes = tools.map((t) => describeTool(t.name, t.input)).filter((d) => d.kind === "write-report" && d.target)
    const resultFile = writes.length ? writes[writes.length - 1]!.target : undefined
    const lastTool = tools[tools.length - 1]
    const lastKind = lastTool ? describeTool(lastTool.name, lastTool.input).kind : undefined
    if (state === "waiting") activity = waitingFor === "permission" ? "wartet auf Freigabe" : "wartet auf Antwort"
    else if (state === "done") activity = "fertig"
    else if (state === "limit") activity = "Schrittlimit erreicht"
    else if (state === "failed") activity = lastKind === "build" ? "Build fehlgeschlagen" : lastKind === "test" ? "Tests fehlgeschlagen" : "Fehler"
    else if (state === "interrupted") activity = "abgebrochen"
    else if (coordinating) activity = "koordiniert Subagents"
    else if (currentDesc) activity = currentDesc.kind === "delegate" && isRoot && childActive ? "koordiniert Subagents" : currentDesc.activity
    else activity = isRoot && childActive ? "koordiniert Subagents" : "denkt nach"
    const toolHint = state === "running" && currentDesc && ["build", "test", "lint"].includes(currentDesc.kind) ? currentDesc.target : undefined

    // Kontext wie OpenCodes contextUsage; Limit aus dem Modell der Message (vom Server). Ein gerade
    // beendeter Schritt, der noch nicht im Message-Cache steht, wird als seine Message eingesetzt.
    const model = info?.model ?? an.model ?? l.model
    const mi = modelInfo(info, model)
    const ctxMessages = withStep(messages, l.stepTokens)
    const ctxUsage = contextOf(ctxMessages, (m) => modelInfo(info, m ?? model)?.limit?.context, info?.revert?.messageID)
    // Verbrauch: SessionInfo.tokens (Serversumme); solange keine Info da ist, das letzte
    // usage.updated-Event, sonst die Summe der Messages
    const usage = agentUsage(info ?? (l.usage ? { tokens: l.usage } : undefined), messages)
    const usageRead = readOf(usage)
    const usageWritten = writtenOf(usage)

    const title = l.title ?? info?.title
    const task = isRoot ? firstLine(title || an.firstText, 40) : firstLine(title && !/^new session/i.test(title) ? title : an.firstText, 40)
    const stepIDs = new Set([...an.assistantIDs, ...l.stepIDs])
    // Haupt-Agent: Laufzeit = jetzt minus Start der Root-Session; Subagent: Start bis Ende
    const started = agentStart({ isRoot, sessionCreated: info?.time.created, firstTextAt: an.firstTextAt ?? l.execStarted, fallback: Date.now() })
    const ended = isActive(state) ? undefined : (l.endedAt ?? an.lastCompleted ?? info?.time.updated)

    // Spur: Antwortzeiten = „denkt nach“, darüber Tools, darüber Wartezeiten; beim Haupt-Agent
    // füllen laufende Subagents die Lücken als „delegiert“ (niedrigster Vorrang).
    const raw: LaneSegment[] = [
      ...an.spans.map((x) => ({ start: x.start, end: x.end, kind: "think" as const })),
      ...tools.map((t) => ({
        start: t.started,
        end: t.ended ?? (t.status === "running" || t.status === "streaming" ? undefined : t.started),
        kind: laneKindOf(describeTool(t.name, t.input).kind),
      })),
      ...l.waits.map((w) => ({ start: w.start, end: w.end, kind: "wait" as const })),
      ...[...l.perms.values(), ...l.forms.values()].map((p) => ({ start: startOf(p), kind: "wait" as const })),
      ...fill,
    ]
    const stopAt = ended ?? Date.now()
    const lane = flatten(isActive(state) ? raw : raw.map((x) => (x.end === undefined ? { ...x, end: Math.max(x.start, stopAt) } : x)))
    const history = buildHistory(tools, isActive(state))
    const pending = perm ?? form
    if (state === "waiting" && pending)
      history.push({
        kind: "wait",
        activity: perm ? "wartet auf deine Freigabe" : "wartet auf deine Antwort",
        short: "wartet",
        start: startOf(pending),
        detail: perm?.resource ? cleanPrompt(perm.resource) : form?.label,
      })

    return {
      id,
      parentID: info?.parentID ?? l.parentID,
      isRoot,
      agent,
      label: agent,
      color: "",
      state,
      waitingFor,
      waitingDetail,
      waitingRequest,
      task,
      prompt: (isRoot ? an.firstText : (an.firstText ?? title)) ?? "",
      activity,
      started,
      ended: ended !== undefined ? Math.max(ended, started) : undefined,
      context: ctxUsage?.tokens ?? 0,
      limit: ctxUsage?.limit ?? (mi?.limit?.context || undefined),
      tokensRead: usageRead,
      tokensWritten: usageWritten,
      steps: stepIDs.size,
      maxSteps,
      model: mi?.name || model?.id,
      variant: model?.variant,
      history,
      lane,
      toolHint,
      findings: options.findings ? findings.get(id) : undefined,
      resultFile,
    }
  }

  const compute = (root: string): BoardSnapshot | undefined => {
    const ids = familyOf(root)
    const rootInfo = safe(() => ctx.data.session.get(root), undefined)
    // erst Kinder (für „koordiniert“ beim Root), dann Root
    const children = ids
      .filter((id) => id !== root)
      .map((id) => entryFor(id, root, false))
      .filter((e): e is AgentEntry => !!e)
    const childActive = children.some((e) => isActive(e.state))
    const fill: LaneSegment[] = children.map((c) => ({ start: c.started, end: c.ended, kind: "delegate", prio: 0 }))
    const rootEntry = entryFor(root, root, childActive, fill)
    const finalized = finalize([...(rootEntry ? [rootEntry] : []), ...children], options)
    if (finalized.length === 0) return undefined
    // Verlauf des Haupt-Agents: „startet …“ mit der Aufgabe der Subagents statt „delegiert an …“
    const subs = finalized.filter((e) => !e.isRoot)
    const entries = finalized.map((e) => (e.isRoot ? { ...e, history: rootHistory(e.history, subs) } : e))
    const anyActive = entries.some((e) => isActive(e.state))
    // Gesamt: Summe der aktuellen Kontexte (jede Session einmal), nicht die kumulierte Serversumme
    const tokensTotal = contextTotal(entries)
    const ends = entries.map((e) => e.ended ?? 0)
    return {
      rootID: root,
      title: rootInfo?.title || "Session",
      project: rootInfo?.location?.directory ? basename(rootInfo.location.directory) : "",
      sessionStarted: rootInfo?.time.created ?? Math.min(...entries.map((e) => e.started)),
      sessionEnded: anyActive ? undefined : Math.max(...ends),
      entries,
      tokensTotal,
      limit: rootEntry?.limit,
    }
  }

  let tpCache: { root: string; version: number; view: ThroughputView } | undefined
  const membersOf = (sessionID: string, root: string): Member[] => {
    const snap = untrack(() => source.snapshot(sessionID))
    return snap ? snap.entries.map((e) => ({ id: e.id, agent: e.agent })) : [{ id: root, agent: liveOf(root).agent ?? "dev" }]
  }

  const source: Source = {
    snapshot(sessionID) {
      const version = v.version()
      return untrack(() => {
        const root = safe(() => ctx.data.session.root(sessionID), sessionID) || sessionID
        if (cache && cache.root === root && cache.version === version) return cache.snap
        let snap: BoardSnapshot | undefined
        try {
          snap = compute(root)
        } catch {
          snap = cache?.root === root ? cache.snap : undefined
        }
        cache = { root, version, snap }
        const active = !!snap?.entries.some((e) => isActive(e.state))
        if (active !== lastActive) {
          lastActive = active
          queueMicrotask(() => onActive(active))
        }
        return snap
      })
    },
    watch(sessionID) {
      ensure(sessionID)
    },
    throughput(sessionID) {
      const version = tick.version()
      return untrack(() => {
        const root = safe(() => ctx.data.session.root(sessionID), sessionID) || sessionID
        if (tpCache && tpCache.root === root && tpCache.version === version) return tpCache.view
        const view = meter.view(membersOf(sessionID, root), serverClock.server(Date.now()))
        tpCache = { root, version, view }
        return view
      })
    },
    debugReport(sessionID) {
      // Nur Zahlen und IDs – keine Prompt- oder Antworttexte
      const root = safe(() => ctx.data.session.root(sessionID), sessionID) || sessionID
      const snap = compute(root)
      const sessions = familyOf(root).map((id) => {
        const info = safe(() => ctx.data.session.get(id), undefined)
        const messages = safe(() => ctx.data.session.message.list(id), [] as SessionMessageInfo[]) ?? []
        const assistants = messages.filter((m) => m.type === "assistant")
        const lastWithUsage = [...assistants].reverse().find((m) => m.type === "assistant" && m.tokens)
        const e = snap?.entries.find((x) => x.id === id)
        return {
          id,
          parentID: info?.parentID,
          agent: info?.agent ?? e?.agent,
          outcome: info?.outcome,
          sessionInfoTokens: info?.tokens,
          sessionInfoTotal: usageOf(info?.tokens),
          eventUsage: liveOf(id).usage,
          messageTokens: messageUsage(messages),
          messageTotal: usageOf(messageUsage(messages)),
          assistantMessages: assistants.length,
          lastMessageUsage: lastWithUsage && lastWithUsage.type === "assistant" ? { id: lastWithUsage.id, tokens: lastWithUsage.tokens, model: lastWithUsage.model, finish: lastWithUsage.finish } : undefined,
          revert: info?.revert?.messageID,
          displayed: e
            ? {
                state: e.state,
                label: e.label,
                context: e.context,
                limit: e.limit,
                // so geht der Agent in „Kontext gesamt“ ein (höchstens das Limit)
                contextCounted: countedContext(e.context, e.limit),
                steps: e.steps,
                maxSteps: e.maxSteps,
                // kumuliert (nur zum Vergleich)
                serverTotal: e.tokensRead + e.tokensWritten,
              }
            : undefined,
        }
      })
      // Durchsatz: textfreie Event-Folge der Familie zum Nachspielen (Golden-Test), dazu die Anzeige
      const members = membersOf(sessionID, root)
      const ids = new Set(members.map((m) => m.id))
      const now = serverClock.server(Date.now())
      const throughput: Recording = {
        now,
        members,
        truncated: recordingTruncated,
        events: recording.filter((e) => ids.has(e.session)),
        view: viewToJSON(meter.view(members, now)),
      }
      return {
        source: "opencode",
        rootID: root,
        throughput,
        clockOffset: serverClock.offset(),
        // angezeigt: Summe der aktuellen Kontexte
        displayedTotal: snap?.tokensTotal,
        // zum Vergleich: kumulierte Serversummen (jeder Schritt zählt den ganzen Kontext neu)
        serverCumulativeTotal: treeTotal(sessions.map((s) => ({ id: s.id, tokens: s.sessionInfoTokens }))),
        sessions,
      }
    },
    async stop(sessionID) {
      // Einziger schreibende Aufruf des Plugins, ausdrücklich gewünscht: genau die API, mit der
      // opencode-subagent-magazine abbricht (context.client.session.interrupt).
      const info = safe(() => ctx.data.session.get(sessionID), undefined)
      if (!info?.parentID) return false // Root (dev) nie über das Plugin stoppen
      const res = await ctx.client.session.interrupt({ sessionID })
      if (res?.interrupted) {
        const l = liveOf(sessionID)
        l.state = "interrupted"
        l.endedAt = Date.now()
        l.tool = undefined
        l.stepActive = false
        scheduleSync(sessionID, true)
        v.bump()
      }
      return res?.interrupted === true
    },
    dispose() {
      disposed = true
      unlisten()
      v.dispose()
      tick.dispose()
      findings.dispose()
      for (const l of live.values()) if (l.syncTimer) clearTimeout(l.syncTimer)
      live.clear()
      onActive(false)
    },
  }
  return source
}
