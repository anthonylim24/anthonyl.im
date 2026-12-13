// node scripts/pit-check.mjs http://localhost:5173 3
// High graphics, 1280 × 800. Requires Chromium WebGPU timestamp queries.
// Fresh positions use changes in cumulative simulation time. Display frame
// intervals alone conceal late worker replies. Test both a mixed-size refill
// and a full-capacity pour from empty. Keep the regular 2,500/s rate.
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
    for (const [phase, add, duration, expected] of [
      ['first', 5000, 2350, 5000],
      ['pile', 0, 2400, 5000],
      ['refill', 5000, 2350, 10000],
      ['mixed', 0, 2400, 10000],
      ['overflow', 5000, 2350, 12000],
      ['recycled', 0, 2400, 12000],
      ['deep', 12000, 2400, 0],
      ['cascade', 0, 2750, 12000],
      ['full', 0, 2400, 12000],
    ]) {
      if (phase === 'deep') {
        await page.evaluate(() => window.__lim.clear('all'))
        await page.waitForTimeout(250)
      }
      await page.evaluate(count => {
        window.samples.length = 0
        window.sceneStats.spans.length = 0
        window.sceneStats.active = true
        if (count === 5000) window.__lim.stunt('pit')
        else if (count) window.__lim.pour(count)
      }, add)
      await page.waitForTimeout(duration)
      const result = await page.evaluate(() => {
        const frames = window.samples
        const updates = frames.filter((r, i) => !i || r[7] !== frames[i - 1][7] || i === frames.length - 1)
        const p95 = a => a.sort((a, b) => a - b)[Math.floor(a.length * 0.95)] ?? null
        const gap = a => p95(a.slice(1).map((r, i) => r[0] - a[i][0]))
        const delta = k => frames.at(-1)[k] - frames[0][k]
        return {
          gpu: p95(window.sceneStats.spans), display: gap(frames), updates: gap(updates),
          coverage: 1000 * delta(7) / delta(0), n: frames.at(-1)[6], pending: frames.at(-1)[8],
          size: frames.at(-1)[9], capacity: frames.at(-1)[10],
          peakAwake: Math.max(...frames.map(r => r[5])), minLive: Math.min(...frames.map(r => r[6])),
          errors: window.sceneStats.errors.slice(0, 2),
        }
      })
      console.log(JSON.stringify({ trial: i, phase, ...result }))
      if (result.errors.length || result.gpu == null || result.display == null || result.updates == null || !Number.isFinite(result.coverage)) {
        throw Error('Invalid sample. Check WebGPU timestamps and use a development build.')
      }
      const capacity = expected || 12000
      if (!(result.size > 0 && result.size < 1) || result.capacity !== capacity ||
        result.gpu >= 10 || result.display >= 19 || result.updates >= 35 || result.coverage < 0.95 ||
        (expected && (result.n !== expected || result.pending)) ||
        (['pile', 'mixed', 'recycled', 'full'].includes(phase) && result.minLive !== expected)) process.exitCode = 1
    }
    await page.context().close()
  }
  // The very first still pour must work with a cold worker chunk. No
  // animation loop is available to send it or pick up a late reply.
  for (const webgl of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
    page.on('pageerror', e => {
      console.error(e)
      process.exitCode = 1
    })
    await page.addInitScript(force => {
      if (force) Object.defineProperty(navigator, 'gpu', { get: () => undefined })
      localStorage.setItem('lim-graphics', 'high')
      window.__limFrame = (_, split) => { window.lastPit = split }
    }, webgl)
    await page.goto(process.argv[2] ?? 'http://localhost:5173/')
    await page.waitForFunction(() => window.__lim?.pour)
    await page.evaluate(() => window.__lim.pour(12000))
    const expected = webgl ? 4000 : 12000
    await page.waitForFunction(n => window.lastPit?.[5] === n && window.lastPit[4] === 0, expected, { timeout: 20000 })
    const time = await page.evaluate(() => window.lastPit[6])
    await page.waitForTimeout(1200)
    const [, , , worker, awake, n, sim, pending] = await page.evaluate(() => window.lastPit)
    console.log(JSON.stringify({ reducedMotion: true, webgl, n, awake, pending, worker }))
    if (n !== expected || awake || pending || sim !== time || !(time > 0)) throw Error('Still pit changed after placement')
    await page.context().close()
  }
} finally {
  await browser.close()
}
