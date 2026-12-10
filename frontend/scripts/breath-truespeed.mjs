/**
 * BreathFlow's session shot at true speed under a software GPU. SwiftShader
 * takes the better part of a second per frame and the stage caps a frame's
 * step at 1/30 s, so in wall-clock time the wet-paint bloom runs in slow
 * motion. Here a virtual clock moves 1/30 s per tick and waits for the frame,
 * so every frame steps the paint as a 30 fps device would. It shoots each
 * cycle mid-inhale, at the inhale's peak, mid-exhale and at the exhale's end.
 *
 * Needs the API on :3000 and Vite; run headed under Xvfb for WebGPU.
 *
 *   xvfb-run -a node scripts/breath-truespeed.mjs <out-dir> [--url http://localhost:5173] [--night] [--cycles 1] [--pace 450]
 *
 * `--pace` is the real milliseconds given to each tick's frame: raise it if
 * the shots lag the phase word.
 */
import { chromium } from "@playwright/test"
import { mkdir } from "node:fs/promises"
import path from "node:path"

const argv = process.argv.slice(2)
const OUT = argv[0]
if (!OUT || OUT.startsWith("--")) throw new Error("usage: breath-truespeed.mjs <out-dir> [--url …] [--night] [--cycles n] [--pace ms]")
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i < 0 ? fallback : argv[i + 1]
}
const BASE = flag("url", process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173")
const NIGHT = argv.includes("--night")
const CYCLES = Number(flag("cycles", 1))
const PACE = Number(flag("pace", 450))
const ARGS = ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader", "--enable-unsafe-swiftshader"]

await mkdir(OUT, { recursive: true })
const browser = await chromium.launch({ headless: false, executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium", args: ARGS })
const ctx = await browser.newContext({ viewport: { width: 700, height: 620 }, deviceScaleFactor: 1, colorScheme: NIGHT ? "dark" : "light" })
const p = await ctx.newPage()
p.on("pageerror", (e) => console.log("pageerror", String(e).slice(0, 300)))
await p.clock.install()
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const tag = NIGHT ? "night" : "day"

await p.goto(new URL("/breathwork/session?technique=resonance_breathing&rounds=6", BASE).href)
await p.waitForFunction(() => [...document.querySelectorAll("canvas")].some((c) => c.parentElement && getComputedStyle(c.parentElement).opacity === "1"), null, { timeout: 180000 })
await sleep(2500)
// A real click, so the bloom button's focus ring stays off as it would for a pointer.
await p.getByRole("button", { name: "Start", exact: true }).click()
await p.clock.pauseAt(new Date(Date.now() + 200))

const phase = () => p.evaluate(() => (document.body.innerText.match(/\n(Breathe In|Breathe Out|Hold)/) || [])[1] ?? "")
const shot = async (name) => {
  await sleep(2500)
  await p.screenshot({ path: path.join(OUT, `${tag}-${name}.png`), timeout: 180000 })
  console.log(name)
}
let last = ""
let cycle = 0
let ticks = 0
while (cycle < CYCLES) {
  for (let i = 0; i < 6; i++) {
    await p.clock.runFor(33)
    await sleep(PACE)
  }
  ticks += 6
  const now = await phase()
  if (now && now !== last) {
    if (last === "Breathe In") await shot(`c${cycle}-in-peak`)
    if (last === "Breathe Out") await shot(`c${cycle++}-out-end`)
    last = now
    ticks = 0
  } else if (ticks === 84) await shot(`c${cycle}-mid-${now.replace(/ /g, "")}`)
}
await browser.close()
