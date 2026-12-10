/**
 * BreathFlow's cat scene under a camera and a stopwatch: Home by day and by
 * night, session setup, and a live session caught mid-inhale and mid-exhale,
 * each with the scene's frame intervals.
 *
 * Needs the API on :3000 and Vite. Headless Chromium has no WebGPU here, so
 * run it headed under Xvfb; SwiftShader then emulates the GPU on the CPU, so
 * a frame takes the better part of a second and the intervals are a relative
 * GPU-cost proxy, not a frame rate. The steadier proxy is CPU time per frame
 * (`gpuMs`: the GPU process, which is SwiftShader's rasterising; `mainMs`:
 * the page's renderer process), since wall-clock intervals stretch with
 * whatever else the machine runs. Pass several URLs to interleave them run
 * by run (A, B, A, B …), so load from other processes hits every side alike.
 * A URL's query rides along on every page (`--url 'http://localhost:5173/?quality=base'`).
 * At SwiftShader's pace the wet-paint bloom runs in slow motion (the stage
 * caps a frame's step at 1/30 s); breath-truespeed.mjs shoots it at true
 * speed.
 *
 *   xvfb-run -a node scripts/breath-gfx.mjs <out-dir> [--url http://localhost:5173] [--url …] [--runs 1] [--ms 10000] [--shots 0]
 *
 * Writes <out-dir>/<side>/*.png (first run only) and <out-dir>/bench.json.
 */
import { chromium } from "@playwright/test"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const argv = process.argv.slice(2)
const OUT = argv[0]
if (!OUT || OUT.startsWith("--")) throw new Error("usage: breath-gfx.mjs <out-dir> [--url …] [--runs n] [--ms n]")
const flag = (name) => argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []))
const URLS = flag("url").length ? flag("url") : [process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173"]
const RUNS = Number(flag("runs")[0] ?? 1)
const MS = Number(flag("ms")[0] ?? 10000)
const SHOTS = flag("shots")[0] !== "0"
const ARGS = ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader", "--enable-unsafe-swiftshader"]
const browser = await chromium.launch({ headless: false, executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium", args: ARGS })

const cdp = await browser.newBrowserCDPSession()
/** Cumulative CPU seconds by process type. */
const cpu = async () => {
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo")
  const by = {}
  for (const { type, cpuTime } of processInfo) by[type] = (by[type] ?? 0) + cpuTime
  return by
}
/** Frame intervals for `ms`, and CPU time per frame. */
async function frames(p, ms) {
  const before = await cpu()
  const t = await rafs(p, ms)
  const after = await cpu()
  const per = (type) => +((((after[type] ?? 0) - (before[type] ?? 0)) * 1000) / (t.length - 1)).toFixed(1)
  return { ...stats(t), gpuMs: per("GPU"), mainMs: per("renderer") }
}
/** rAF timestamps for `ms`. */
const rafs = (p, ms) =>
  p.evaluate((ms) => new Promise((done) => {
    const t = []
    const start = performance.now()
    const tick = (now) => {
      t.push(now)
      if (now - start < ms) requestAnimationFrame(tick)
      else done(t)
    }
    requestAnimationFrame(tick)
  }), ms)
const stats = (t) => {
  const gaps = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b)
  const q = (k) => +gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * k))].toFixed(1)
  return { frames: gaps.length, p50: q(0.5), p95: q(0.95), max: +gaps.at(-1).toFixed(1) }
}

async function open(base, dark) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: dark ? "dark" : "light" })
  const p = await ctx.newPage()
  p.on("pageerror", (e) => console.log("  pageerror", String(e).slice(0, 300)))
  p.on("console", (m) => { if (m.type() === "error" && /THREE|WebGPU|TSL|bloom|shader|WGSL/i.test(m.text())) console.log("  console", m.text().slice(0, 400)) })
  return p
}
/** `path` on the side's origin, with the side's query added. */
const at = (side, path) => {
  const u = new URL(path, side)
  for (const [k, v] of new URL(side).searchParams) u.searchParams.set(k, v)
  return u.href
}
/** The scene has painted once the bloom host turns opaque. */
const live = (p) => p.waitForFunction(() => [...document.querySelectorAll("canvas")].some((c) => c.parentElement && getComputedStyle(c.parentElement).opacity === "1"), null, { timeout: 120000 })

async function side(base, dir, results, shots) {
  const shot = async (p, name) => { if (shots) await p.screenshot({ path: path.join(dir, `${name}.png`), timeout: 180000 }) }
  for (const dark of [false, true]) {
    const p = await open(base, dark)
    await p.goto(at(base, "/breathwork"))
    await live(p)
    await p.waitForTimeout(4000)
    const tag = dark ? "night" : "day"
    await shot(p, `bw-home-${tag}`)
    ;(results[`bw-home-${tag}`] ??= []).push(await frames(p, MS))
    await p.context().close()
  }
  const p = await open(base, false)
  await p.goto(at(base, "/breathwork/session?technique=resonance_breathing&rounds=6"))
  await live(p)
  await p.waitForTimeout(3000)
  await shot(p, "bw-setup")
  await p.getByRole("button", { name: "Start", exact: true }).click()
  // Mid-inhale and mid-exhale (resonance: 5.5 s each way). A screenshot waits
  // for a fresh frame, a second or more under SwiftShader, so a shot that
  // lands in the next phase is taken again a breath later, sooner.
  const word = (w) => p.waitForFunction((w) => document.body.innerText.includes(`\n${w}`), w, { timeout: 60000 })
  const during = async (w, name, wait) => {
    for (let ms = wait; ; ms = Math.max(0, ms - 1200)) {
      await word(w)
      await p.waitForTimeout(ms)
      await shot(p, name)
      if (!shots || ms === 0 || (await p.evaluate((w) => document.body.innerText.includes(`\n${w}`), w))) return
    }
  }
  await during("Breathe In", "bw-inhale", 2000)
  await during("Breathe Out", "bw-exhale", 2400)
  ;(results["bw-session"] ??= []).push(await frames(p, MS))
  await p.context().close()
}

const all = {}
for (let run = 0; run < RUNS; run++) {
  for (const base of URLS) {
    const u = new URL(base)
    const name = [u.port || u.host, ...[...u.searchParams].map(([k, v]) => `${k}-${v}`)].join("-")
    const dir = path.join(OUT, name)
    await mkdir(dir, { recursive: true })
    console.log(`run ${run + 1}/${RUNS} ${base}`)
    await side(base, dir, (all[name] ??= {}), SHOTS && run === 0)
    console.log("  ", JSON.stringify(all[name]))
  }
}
await writeFile(path.join(OUT, "bench.json"), JSON.stringify(all, null, 1))
await browser.close()
