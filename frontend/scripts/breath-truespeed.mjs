/**
 * BreathFlow's session shot at true speed under a software GPU. SwiftShader
 * takes the better part of a second per frame and the stage caps a frame's
 * step at 1/30 s, so in wall-clock time the wet-paint bloom runs in slow
 * motion. Here a virtual clock moves 33 ms per tick (two 60 Hz frames) and
 * waits for them, from the first frame on, so the paint steps (and the
 * governor judges) as on a 60 Hz device. It shoots each
 * cycle mid-inhale, late in the inhale (the progress stroke nearly round),
 * at the inhale's peak, mid-exhale, late in the exhale and at its end.
 *
 * Needs the API on :3000 and Vite; run headed under Xvfb for WebGPU.
 *
 *   xvfb-run -a node scripts/breath-truespeed.mjs <out-dir> [--url http://localhost:5173] [--night] [--cycles 1] [--pace 450] [--viewport 700x620]
 *
 * `--pace` is the real milliseconds given to each tick's frame: raise it if
 * the shots lag the phase word. `--viewport 390x844@2` shoots a phone (touch,
 * at that pixel ratio).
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
const [, VW, VH, DPR] = /^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?$/.exec(flag("viewport", "700x620")) ?? []
if (!VW) throw new Error("--viewport is WxH or WxH@dpr")
const phone = DPR !== undefined
const ARGS = ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader", "--enable-unsafe-swiftshader"]

await mkdir(OUT, { recursive: true })
const browser = await chromium.launch({ headless: false, executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium", args: ARGS })
const ctx = await browser.newContext({
  viewport: { width: Number(VW), height: Number(VH) },
  deviceScaleFactor: phone ? Number(DPR) : 1,
  isMobile: phone,
  hasTouch: phone,
  colorScheme: NIGHT ? "dark" : "light",
})
const p = await ctx.newPage()
p.on("pageerror", (e) => console.log("pageerror", String(e).slice(0, 300)))
await p.clock.install()
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const tag = NIGHT ? "night" : "day"

await p.goto(new URL("/breathwork/session?technique=resonance_breathing&rounds=6", BASE).href)
// From here the page's clock moves only when this script moves it, so the
// stage's governor sees a 60 Hz device from the first frames. (Left on the
// wall clock through the warm-up, SwiftShader's slow frames make it shed the
// wet bloom before the session starts, and every shot shows the fallback.)
await p.clock.pauseAt((await p.evaluate(() => Date.now())) + 100)
const tick = async () => {
  await p.clock.runFor(33)
  await sleep(PACE)
}
const live = () => p.evaluate(() => [...document.querySelectorAll("canvas")].some((c) => c.parentElement && getComputedStyle(c.parentElement).opacity === "1"))
for (let i = 0; !(await live()); i++) {
  if (i > 400) throw new Error("the scene never showed")
  await tick()
}
for (let i = 0; i < 45; i++) await tick()
// A real click, so the bloom button's focus ring stays off as it would for a
// pointer (forced: the stability check waits on frames the paused clock holds).
await p.getByRole("button", { name: "Start", exact: true }).click({ force: true })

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
  for (let i = 0; i < 6; i++) await tick()
  ticks += 6
  const now = await phase()
  if (now && now !== last) {
    if (last === "Breathe In") await shot(`c${cycle}-in-peak`)
    if (last === "Breathe Out") await shot(`c${cycle++}-out-end`)
    last = now
    ticks = 0
  } else if (ticks === 84) await shot(`c${cycle}-mid-${now.replace(/ /g, "")}`)
  else if (ticks === 138) await shot(`c${cycle}-late-${now.replace(/ /g, "")}`)
}
await browser.close()
