// Takt und Versionszähler (solid-js). Die reine Nachbearbeitung steht in entries.ts.
import { createSignal, type Accessor } from "solid-js"

export { counts, countParts, finalize, isActive, isFinished, type Counts } from "./entries.ts"

/** Gedrosselter Versionszähler: höchstens alle `ms` ein Update (Standard 100 ms = 10/s). */
export function createVersion(ms = 100): { version: Accessor<number>; bump: () => void; dispose: () => void } {
  const [version, setVersion] = createSignal(0)
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = 0
  const fire = () => {
    timer = undefined
    last = Date.now()
    setVersion((v) => v + 1)
  }
  return {
    version,
    bump() {
      if (timer) return
      const wait = Math.max(0, ms - (Date.now() - last))
      timer = setTimeout(fire, wait)
    },
    dispose() {
      if (timer) clearTimeout(timer)
      timer = undefined
    },
  }
}

/**
 * Takt für schnell wechselnde Werte (Durchsatz): `kick()` startet ein Intervall von `ms`, das bei
 * jedem Schlag die Version erhöht und sich selbst beendet, sobald `active()` false liefert (nach
 * einem letzten Schlag für den Wechsel in den Leerlauf). Höchstens 1000/ms Neuzeichnungen pro
 * Sekunde, im Leerlauf kein Timer.
 */
export function createTicker(ms: number, active: () => boolean): { version: Accessor<number>; kick: () => void; running: () => boolean; dispose: () => void } {
  const [version, setVersion] = createSignal(0)
  let timer: ReturnType<typeof setInterval> | undefined
  const stop = () => {
    if (timer) clearInterval(timer)
    timer = undefined
  }
  return {
    version,
    kick() {
      if (timer) return
      timer = setInterval(() => {
        setVersion((v) => (v + 1) % 1_000_000)
        if (!active()) stop()
      }, ms)
    },
    running: () => timer !== undefined,
    dispose: stop,
  }
}

/**
 * Animationstakt: Spinner-Frame (80 ms) und Uhr (1 s). Läuft nur, solange etwas aktiv ist –
 * im Leerlauf keine Timer, keine CPU-Last.
 */
export function createClock(): {
  frame: Accessor<number>
  now: Accessor<number>
  setActive: (active: boolean) => void
  dispose: () => void
} {
  const [frame, setFrame] = createSignal(0)
  const [now, setNow] = createSignal(Date.now())
  let timer: ReturnType<typeof setInterval> | undefined
  let lastNow = 0
  const stop = () => {
    if (timer) clearInterval(timer)
    timer = undefined
  }
  return {
    frame,
    now,
    setActive(active) {
      if (active && !timer) {
        setNow(Date.now())
        timer = setInterval(() => {
          setFrame((f) => (f + 1) % 1_000_000)
          const t = Date.now()
          if (t - lastNow >= 1000) {
            lastNow = t
            setNow(t)
          }
        }, 80)
      } else if (!active && timer) {
        stop()
        setNow(Date.now())
      }
    },
    dispose: stop,
  }
}
