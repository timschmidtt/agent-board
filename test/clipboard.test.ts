// clipboard.ts: copyText probiert echte Systembefehle (pbcopy & Co.) und schreibt im Fehlerfall
// OSC-52 aufs Terminal. Getestet wird bewusst nur der nebenwirkungsfreie Leerfall — ein echter
// Kopiertest würde die Zwischenablage des Rechners verändern.
import { expect, test } from "bun:test"
import { copyText } from "../src/clipboard.ts"

test("leerer Text wird gar nicht erst versucht", async () => {
  expect(await copyText("")).toEqual({ copied: false, method: "none" })
})
