// Pictures of Lim popped into its minis (the poke combo, or "pop"), by day and by night, for one or more dev
// servers. Run headed under Xvfb so SwiftShader can stand in for a GPU:
//
//   xvfb-run -a node scripts/lim-minis.mjs <out-dir> [--base http://localhost:5190] [--vs http://localhost:5191]
//       [--frames 30,60] [--webgl] [--dpr 1]
//
// The stage's clock moves at most a 30th of a second a frame, and SwiftShader draws a few frames a second, so
// each picture is taken that many frames after the pop (`--frames`), not after a time: every server shows the
// minis at the same point of their flight. Each picture also lists the draw calls of that frame.
import { chromium } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const [OUT, ...rest] = process.argv.slice(2)
if (!OUT) throw new Error('usage: lim-minis.mjs <out-dir> [--base url] [--vs url] [--frames 30,60]')
const args = Object.fromEntries(rest.reduce((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]?.startsWith('--') ? true : (all[i + 1] ?? true)]] : pairs), []))
const SERVERS = [args.base ?? 'http://localhost:5190', ...(args.vs ? String(args.vs).split(',') : [])]
const FRAMES = String(args.frames ?? '30,60').split(',').map(Number)
await mkdir(OUT, { recursive: true })

const browser = await chromium.launch({
  headless: false,
  executablePath: process.env.CHROMIUM ?? '/opt/pw-browsers/chromium',
  args: args.webgl
    ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'],
})
const results = []
for (const night of [false, true]) {
  for (const [s, server] of SERVERS.entries()) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: Number(args.dpr ?? 1) })
    await ctx.addInitScript(([night, webgl]) => {
      if (webgl) Object.defineProperty(navigator, 'gpu', { get: () => undefined })
      localStorage.setItem('lim-chat-night', night ? '1' : '0')
      localStorage.removeItem('lim-world')
      localStorage.setItem('lim-graphics', 'high')
      localStorage.removeItem('lim-graphics-fit')
      window.__minis = { frames: 0, calls: 0 }
      window.__limFrame = (info) => {
        window.__minis.frames++
        window.__minis.calls = info?.drawCalls ?? 0
      }
    }, [night, Boolean(args.webgl)])
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)))
    await page.goto(server + '/')
    await page.waitForFunction(() => Boolean(window.__lim), null, { timeout: 180_000 })
    await page.locator('[data-stage="live"]').waitFor({ timeout: 180_000 }).catch(() => {})
    await page.waitForTimeout(6000)
    const start = await page.evaluate(() => {
      window.__lim.stunt('pop')
      return window.__minis.frames
    })
    for (const n of FRAMES) {
      await page.waitForFunction((at) => window.__minis.frames >= at, start + n, { timeout: 600_000, polling: 50 })
      const file = `${s ? 'vs' : 'base'}-${night ? 'night' : 'day'}-f${n}.png`
      await page.screenshot({ path: path.join(OUT, file), timeout: 180_000 })
      const calls = await page.evaluate(() => window.__minis.calls)
      const row = { server, night, frames: n, drawCalls: calls, shot: file, errors: errors.splice(0) }
      results.push(row)
      console.log(JSON.stringify(row))
    }
    await ctx.close()
  }
}
await writeFile(path.join(OUT, 'minis.json'), JSON.stringify(results, null, 1))
await browser.close()
