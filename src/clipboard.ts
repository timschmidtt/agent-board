// In die Zwischenablage kopieren – gleiche Methode wie opencode-subagent-magazine 1.7.4
// (src/clipboard.ts): Systembefehl (macOS pbcopy, dann osascript; Linux wl-copy/xclip/xsel;
// Windows/WSL PowerShell), zuletzt OSC 52 ans Terminal. Keine Netzwerkzugriffe.
import { spawn } from "node:child_process"
import { platform, release } from "node:os"

export interface CopyResult {
  readonly copied: boolean
  readonly method: string
}

function runWithInput(command: string, args: string[], input: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true })
    child.once("error", reject)
    child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`${command} exited with code ${code}`))))
    child.stdin?.end(input)
  })
}

async function tryCommand(method: string, command: string, args: string[], text: string): Promise<CopyResult | undefined> {
  try {
    await runWithInput(command, args, text)
    return { copied: true, method }
  } catch {
    return undefined
  }
}

function writeOsc52(text: string): boolean {
  if (!process.stdout.isTTY) return false
  const payload = Buffer.from(text, "utf8").toString("base64")
  const sequence = `\x1b]52;c;${payload}\x07`
  const wrapped = process.env.TMUX || process.env.STY ? `\x1bPtmux;\x1b${sequence}\x1b\\` : sequence
  process.stdout.write(wrapped)
  return true
}

const POWERSHELL = ["-NonInteractive", "-NoProfile", "-Command", "[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard ([Console]::In.ReadToEnd())"]

export async function copyText(text: string): Promise<CopyResult> {
  if (!text) return { copied: false, method: "none" }
  const os = platform()
  const wsl = release().toLowerCase().includes("microsoft")
  const attempts: (() => Promise<CopyResult | undefined>)[] = []
  if (os === "darwin") {
    attempts.push(() => tryCommand("pbcopy", "pbcopy", [], text))
    attempts.push(() => tryCommand("osascript", "osascript", ["-e", 'set the clipboard to (read (POSIX file "/dev/stdin") as text)'], text))
  }
  if (os === "linux" && wsl) attempts.push(() => tryCommand("powershell", "powershell.exe", POWERSHELL, text))
  else if (os === "linux") {
    if (process.env.WAYLAND_DISPLAY) attempts.push(() => tryCommand("wl-copy", "wl-copy", [], text))
    attempts.push(() => tryCommand("xclip", "xclip", ["-selection", "clipboard"], text))
    attempts.push(() => tryCommand("xsel", "xsel", ["--clipboard", "--input"], text))
  }
  if (os === "win32") attempts.push(() => tryCommand("powershell", "powershell.exe", POWERSHELL, text))
  for (const attempt of attempts) {
    const r = await attempt()
    if (r) return r
  }
  try {
    if (writeOsc52(text)) return { copied: true, method: "osc52" }
  } catch {
    // ignorieren
  }
  return { copied: false, method: "none" }
}
