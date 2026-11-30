// format.ts: reine Formatierungs-Helfer. Bisher nur mittelbar über selftest (tokens/contextLevel/
// duration) abgedeckt; hier width/clip/pad/Uhrzeiten/firstLine/basename direkt.
import { describe, expect, test } from "bun:test"
import { basename, clip, clock, clockHM, firstLine, padEnd, padStart, width } from "../src/format.ts"

describe("width", () => {
  test("ASCII = 1, CJK und Emoji = 2", () => {
    expect(width("abc")).toBe(3)
    expect(width("")).toBe(0)
    expect(width("中文")).toBe(4)
    expect(width("🔥")).toBe(2)
    expect(width("a中🔥")).toBe(5)
  })

  test("Steuer- und Combining-Zeichen zählen 0", () => {
    expect(width("a\u0007b")).toBe(2)
    expect(width("e\u0301")).toBe(1) // é als e + Akzent
    expect(width("\u007f")).toBe(0)
  })

  test("volle Breite (U+FF00–FF60) zählt 2", () => {
    expect(width("Ａ")).toBe(2)
  })
})

describe("clip", () => {
  test("passt → unverändert; sonst gekürzt mit …, Breite nie überschritten", () => {
    expect(clip("abc", 5)).toBe("abc")
    expect(clip("abc", 3)).toBe("abc")
    expect(clip("abcdef", 4)).toBe("abc…")
    expect(clip("abcdefgh", 3)).toBe("ab…")
    expect(clip("中文中文", 5)).toBe("中文…") // 2+2 passt nicht in 5−1
    expect(width(clip("中文中文", 5))).toBeLessThanOrEqual(5)
  })

  test("max <= 0 → leer", () => {
    expect(clip("abc", 0)).toBe("")
    expect(clip("abc", -1)).toBe("")
  })
})

describe("padEnd / padStart", () => {
  test("füllt auf sichtbare Breite auf, auch bei CJK", () => {
    expect(padEnd("ab", 5)).toBe("ab   ")
    expect(padStart("ab", 5)).toBe("   ab")
    expect(width(padEnd("中", 5))).toBe(5)
    expect(width(padStart("中", 5))).toBe(5)
  })

  test("schon breit genug → unverändert (auch überzählig)", () => {
    expect(padEnd("abc", 2)).toBe("abc")
    expect(padStart("abc", 2)).toBe("abc")
  })
})

describe("Uhrzeiten", () => {
  // aus lokalen Komponenten gebaut → zeitzonenunabhängig
  const ts = new Date(2026, 10, 26, 9, 5, 7).getTime()
  test("clockHM = HH:MM, clock = HH:MM:SS, jeweils führenden Null", () => {
    expect(clockHM(ts)).toBe("09:05")
    expect(clock(ts)).toBe("09:05:07")
  })
})

describe("firstLine", () => {
  test("erste nicht-leere Zeile, Markdown-Präfixe weg, gekürzt", () => {
    expect(firstLine("\n\n## Titel\nRest")).toBe("Titel")
    expect(firstLine("> - * x")).toBe("x")
    expect(firstLine("zeige\nzweite")).toBe("zeige")
    expect(firstLine(undefined)).toBe("")
    expect(firstLine("   \n\t")).toBe("")
    expect(firstLine("abcdefghij", 5)).toBe("abcd…")
  })
})

describe("basename", () => {
  test("unix, windows und ohne Trenner", () => {
    expect(basename("a/b/c.ts")).toBe("c.ts")
    expect(basename("a\\b\\c.ts")).toBe("c.ts")
    expect(basename("c.ts")).toBe("c.ts")
    expect(basename("a/")).toBe("")
  })
})
