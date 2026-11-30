// Datenmodell des Boards. Beide Quellen (echte Sessions in tracker.ts, Demo in demo.ts)
// liefern genau diese Struktur; die Ansichten kennen nur sie.

import type { LaneKind, LaneSegment } from "./lane.ts"
import type { ThroughputView } from "./throughput.ts"

/** limit = am Schrittlimit beendet (OpenCode erzwingt dann eine letzte Antwort ohne Tools) */
export type AgentState = "running" | "waiting" | "done" | "limit" | "failed" | "interrupted"

export type Severity = "critical" | "high" | "medium-high" | "medium" | "low-medium" | "low"

export interface HistoryItem {
  /** Art in der Spur (Zeichen im Verlauf) */
  readonly kind: LaneKind
  /** Tätigkeit, z. B. "sucht Informationen" */
  readonly activity: string
  /** Kurzform für Chips im Board, z. B. "sucht" */
  readonly short: string
  readonly start: number
  /** Ende (ms); fehlt beim laufenden Eintrag */
  readonly end?: number
  /** Zählung oder Ziel, z. B. "14 Dateien gelesen · 6 Suchen" oder "analyst-1.md" */
  readonly detail?: string
}

export interface FindingsSummary {
  readonly total: number
  readonly bySeverity: Readonly<Partial<Record<Severity, number>>>
  readonly confirmed: number
  readonly partly: number
  readonly rejected: number
  readonly review: Readonly<{ critical: number; important: number; minor: number }>
  /** die letzten Funde (neueste zuletzt) */
  readonly recent: readonly { readonly severity: string; readonly title: string }[]
}

export interface AgentEntry {
  readonly id: string
  readonly parentID?: string
  readonly isRoot: boolean
  readonly agent: string
  /** Name + Buchstabe bei mehreren Instanzen, z. B. "perf-analyst A" */
  readonly label: string
  readonly color: string
  readonly state: AgentState
  /** nur bei state === "waiting" */
  readonly waitingFor?: "permission" | "form"
  /** Kurzform fürs Board, z. B. "Freigabe: git diff" */
  readonly waitingDetail?: string
  /** volle Anfrage für die Detailspalte, z. B. "Shell-Befehl git diff --stat" */
  readonly waitingRequest?: string
  /** Kurzbeschreibung des Auftrags (max. ~40 Zeichen) */
  readonly task: string
  /** voller Auftrag (Detailansicht) */
  readonly prompt: string
  readonly activity: string
  /** Startzeit für die Laufzeit-Anzeige */
  readonly started: number
  /** Ende, wenn nicht mehr aktiv */
  readonly ended?: number
  /** aktuelle Kontextgröße in Tokens (OpenCode-Formel); 0 = noch keine Antwort */
  readonly context: number
  readonly limit?: number
  readonly tokensRead: number
  readonly tokensWritten: number
  readonly steps: number
  readonly maxSteps?: number
  readonly model?: string
  readonly variant?: string
  readonly history: readonly HistoryItem[]
  /** Spur: überlappungsfreie Segmente (start, ende, art) */
  readonly lane: readonly LaneSegment[]
  /** Werkzeug der laufenden Build/Test-Tätigkeit, z. B. "xcodebuild" (Kurzinfo im Board) */
  readonly toolHint?: string
  readonly findings?: FindingsSummary
  /** zuletzt geschriebene Datei unter .agent-work/ (nur Dateiname) */
  readonly resultFile?: string
}

export interface BoardSnapshot {
  readonly rootID: string
  readonly title: string
  readonly project: string
  /** Start der Root-Session (Gesamtlaufzeit) */
  readonly sessionStarted: number
  /** Ende, wenn nichts mehr läuft */
  readonly sessionEnded?: number
  /** Einträge: Haupt-Agent zuerst, dann die Subagents nach Startzeit */
  readonly entries: readonly AgentEntry[]
  /** Summe der aktuellen Kontexte aller Agents im Baum (jede Session einmal) */
  readonly tokensTotal: number
  readonly limit?: number
}

export interface Source {
  /** Snapshot für den Baum, zu dem sessionID gehört. Reaktiv über version(). */
  snapshot(sessionID: string): BoardSnapshot | undefined
  /** Für eine Session aktiv beobachten (lädt fehlende Daten nach). */
  watch(sessionID: string): void
  /**
   * Subagent stoppen. Echt: `client.session.interrupt({ sessionID })` – dieselbe API wie
   * opencode-subagent-magazine. Demo: nur simuliert. Liefert, ob OpenCode den Abbruch annahm.
   */
  stop(sessionID: string): Promise<boolean>
  /**
   * Debug (AGENT_BOARD_DEBUG=1, ctrl+x d): Token-Rohdaten pro Session im Baum, ohne Prompt- oder
   * Antworttexte. Wird als JSON unter ~/OpenCode-Reports/ abgelegt.
   */
  debugReport(sessionID: string): unknown
  /**
   * Durchsatz der Familie, zu der sessionID gehört (Live-Raten, Verlauf, TTFT, Werte je Agent).
   * Reaktiv über einen eigenen Takt (höchstens 2×/s, nur solange etwas streamt).
   */
  throughput(sessionID: string): ThroughputView | undefined
  dispose(): void
}
