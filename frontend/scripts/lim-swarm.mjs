// Lim's stage under many bodies: spawns N of them and records, per frame, the main thread's simulate step, the
// update after it (skins, proxies, instance buffers), the submit, the rAF interval, draw calls and long tasks.
// Run headed under Xvfb so SwiftShader can stand in for a GPU:
//
//   xvfb-run -a node scripts/lim-swarm.mjs <out-dir> [--base http://localhost:5190] [--vs http://localhost:5191]
//       [--counts 0,50,200,500,1000] [--mode pour|toys] [--window 8] [--webgl] [--size 960x600] [--shot]
//
// `--mode pour` drops N gumballs through `__lim.pour(n)` (the ball pit); `--mode toys` adds N gumball toys through
// `__lim.addItem`, each a full soft body (the stage keeps 6 of them unless its cap is lifted). Each count gets a fresh
// page. Sampling starts as the bodies arrive, so it covers the pour, the pile-up and the settle. Under SwiftShader the
// GPU is the CPU, so frame times mix GPU emulation in: read `simMs` (physics, main thread) as the physics cost and
// `frameMs` only relatively. `--vs` adds servers, run in alternation with the first.
import { chromium } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const [OUT, ...rest] = process.argv.slice(2)
if (!OUT) throw new Error('usage: lim-swarm.mjs <out-dir> [--base url] [--vs url] [--counts 0,50,...] [--mode pour|toys]')
const args = Object.fromEntries(rest.reduce((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]?.startsWith('--') ? true : (all[i + 1] ?? true)]] : pairs), []))
const SERVERS = [args.base ?? 'http://localhost:5190', ...(args.vs ? String(args.vs).split(',') : [])]
const COUNTS = String(args.counts ?? '0,50,200,500,1000').split(',').map(Number)
const MODE = args.mode ?? 'pour'
const WINDOW_S = Number(args.window ?? 8)
const [W, H] = String(args.size ?? '960x600').split('x').map(Number)
await mkdir(OUT, { recursive: true })

const browser = await chromium.launch({
  headless: false,
  executablePath: process.env.CHROMIUM ?? '/opt/pw-browsers/chromium',
  args: args.webgl
    ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'],
})

async function open(server) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
  await ctx.addInitScript((webgl) => {
    if (webgl) Object.defineProperty(navigator, 'gpu', { get: () => undefined })
    localStorage.setItem('lim-chat-night', '0')
    localStorage.removeItem('lim-world')
    localStorage.setItem('lim-graphics', 'high')
    localStorage.removeItem('lim-graphics-fit')
    const perf = (window.__swarm = { frames: [], long: [], on: false })
    window.__limFrame = (info, split) => {
      if (perf.on) perf.frames.push({ at: performance.now(), split, calls: info?.drawCalls ?? info?.calls ?? 0 })
    }
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (perf.on) perf.long.push(e.duration)
    }).observe({ type: 'longtask', buffered: false })
  }, Boolean(args.webgl))
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)))
  await page.goto(server + '/')
  await page.waitForFunction(() => Boolean(window.__lim), null, { timeout: 180_000 })
  await page.locator('[data-stage="live"]').waitFor({ timeout: 180_000 }).catch(() => {})
  // The entrance and the idle probe compiles (`warmProbes`) are over by now.
  await page.waitForTimeout(6000)
  return { page, errors }
}

const pct = (xs, p) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2)
}
const stats = (xs) => ({ n: xs.length, median: pct(xs, 0.5), p95: pct(xs, 0.95), max: pct(xs, 1) })

const results = []
for (const n of COUNTS) {
  for (const server of SERVERS) {
    const { page, errors } = await open(server)
    const spawned = await page.evaluate(
      async ([n, mode]) => {
        window.__swarm.on = true
        if (mode === 'pour') {
          if (!window.__lim.pour) return 'no pour'
          window.__lim.pour(n)
          return n
        }
        const { ITEMS } = await import('/src/chat/world/spec.ts')
        for (let i = 0; i < n; i++) window.__lim.addItem(ITEMS.gumball.spec)
        return n
      },
      [n, MODE],
    )
    await page.waitForTimeout(WINDOW_S * 1000)
    const s = await page.evaluate(() => {
      const perf = window.__swarm
      perf.on = false
      return { frames: perf.frames, long: perf.long }
    })
    if (args.shot) await page.screenshot({ path: path.join(OUT, `${MODE}-${n}-${SERVERS.indexOf(server)}.png`), timeout: 180_000 })
    const gaps = s.frames.slice(1).map((f, i) => f.at - s.frames[i].at)
    const row = {
      server, mode: MODE, n, spawned,
      simMs: stats(s.frames.map((f) => f.split[0])),
      updateMs: stats(s.frames.map((f) => f.split[1])),
      submitMs: stats(s.frames.map((f) => f.split[2])),
      frameMs: stats(gaps),
      drawCalls: stats(s.frames.map((f) => f.calls)),
      longTasks: { n: s.long.length, totalMs: Math.round(s.long.reduce((a, b) => a + b, 0)) },
      errors: errors.splice(0, 5),
    }
    results.push(row)
    console.log(JSON.stringify(row))
    await page.context().close()
  }
}
await writeFile(path.join(OUT, `swarm-${MODE}.json`), JSON.stringify({ servers: SERVERS, webgl: Boolean(args.webgl), size: [W, H], window: WINDOW_S, results }, null, 1))
await browser.close()
