// node scripts/pit-check.mjs http://localhost:5173 3
// High graphics, 1280 × 800. Requires Chromium WebGPU timestamp queries.
// Fresh positions use changes in cumulative simulation time. Display frame
// intervals alone conceal late worker replies. Refill is a separate stress run.
import { chromium } from 'playwright'
import { measure } from './scene-timing.mjs'

const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu'] })
try {
  for (let i = 0; i < Number(process.argv[3] ?? 3); i++) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.on('pageerror', e => {
      console.error(e)
      process.exitCode = 1
    })
    await page.addInitScript(measure)
    await page.addInitScript(() => {
      localStorage.setItem('lim-graphics', 'high')
      window.samples = []
      window.__limFrame = (_, split) => {
        if (window.sceneStats.active) window.samples.push([performance.now(), ...split])
      }
    })
    await page.goto(process.argv[2] ?? 'http://localhost:5173/')
    await page.waitForFunction(() => window.__lim?.pour)
    await page.waitForTimeout(5000)
    await page.evaluate(() => {
      window.sceneStats.active = true
      window.__lim.pour(5000)
    })
    for (const phase of ['pour', 'pile', 'refill']) {
      if (phase === 'refill') await page.evaluate(() => window.__lim.pour(5000))
      await page.waitForTimeout(phase === 'pour' ? 1750 : 5700)
      const result = await page.evaluate(() => {
        const frames = window.samples.splice(0)
        const updates = frames.filter((r, i) => r[7] && (!i || r[7] !== frames[i - 1][7]))
        const p95 = a => a.sort((a, b) => a - b)[Math.floor(a.length * 0.95)] ?? null
        const gap = a => p95(a.slice(1).map((r, i) => r[0] - a[i][0]))
        const delta = k => updates.at(-1)[k] - updates[0][k]
        return {
          gpu: p95(window.sceneStats.spans.splice(0)), display: gap(frames), updates: gap(updates),
          coverage: 1000 * delta(7) / delta(0), n: frames.at(-1)[6], pending: frames.at(-1)[8],
          errors: window.sceneStats.errors.slice(0, 2),
        }
      })
      console.log(JSON.stringify({ trial: i, phase, ...result }))
      if (result.errors.length || result.gpu == null || result.display == null || result.updates == null || !Number.isFinite(result.coverage)) {
        throw Error('Invalid sample. Check WebGPU timestamps and use a development build.')
      }
      if (phase === 'refill') continue // Stress beyond the 5k acceptance test.
      if (result.gpu >= 10 || result.display >= 19 || result.updates >= 35 || result.coverage < 0.95 ||
        (phase === 'pile' && (result.n !== 5000 || result.pending))) process.exitCode = 1
    }
    await page.context().close()
  }
} finally {
  await browser.close()
}
