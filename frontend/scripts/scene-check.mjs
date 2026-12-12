// Run from frontend against a local Vite server. All instrumentation lives
// in fresh test pages. No counters, test routes or query flags ship.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string', default: 'http://localhost:5173' },
    out: { type: 'string', default: 'test-results/scenes' },
    baseline: { type: 'string' },
    phone: { type: 'boolean' },
    cdp: { type: 'string' },
    enforce: { type: 'boolean' },
  },
})
const scenes = {
  lim: { path: '/', ms: 12 },
  breath: { path: '/breathwork', ms: 8 },
  lab: { path: '/lab', ms: 10 },
  vinyl: { path: '/littlebite', calls: 36 },
  trips: { path: '/scene-fixture', calls: 12 },
}
const names = positionals.length ? positionals : Object.keys(scenes)
for (const name of names) if (!Object.hasOwn(scenes, name)) throw Error('Unknown scene ' + name)
if (args.cdp && args.phone) throw Error('Use the connected device at its native size')
if (args.baseline && resolve(args.out) === resolve(args.baseline)) throw Error('Choose a separate output directory')
await mkdir(args.out, { recursive: true })

// Measure the span of passes encoded in one synchronous batch. Passes can
// overlap on tile GPUs, so adding their durations would double count work.
function measure() {
  const stats = window.sceneStats = { spans: [], draws: [], errors: [], active: false, devices: 0 }
  let draws = 0
  const end = () => {
    if (stats.active && draws) stats.draws.push(draws)
    draws = 0
    requestAnimationFrame(end)
  }
  requestAnimationFrame(end)
  for (const kind of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!kind) continue
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const draw = kind.prototype[name]
      if (!draw) continue
      kind.prototype[name] = function (...params) {
        draws++
        return draw.apply(this, params)
      }
    }
  }
  if (!window.GPUAdapter) return
  const request = GPUAdapter.prototype.requestDevice
  GPUAdapter.prototype.requestDevice = async function (descriptor = {}) {
    const supported = this.features.has('timestamp-query')
    const requiredFeatures = [...new Set([...(descriptor.requiredFeatures ?? []), 'timestamp-query'])]
    const device = await request.call(this, supported ? { ...descriptor, requiredFeatures } : descriptor)
    stats.devices++
    device.addEventListener('uncapturederror', (e) => stats.errors.push(e.error.message))
    if (!supported) return device
    const queries = device.createQuerySet({ type: 'timestamp', count: 256 })
    const buffer = device.createBuffer({ size: 2048, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC })
    const read = device.createBuffer({ size: 2048, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    const create = device.createCommandEncoder.bind(device)
    let index = 0
    let busy = false
    async function collect() {
      const count = index
      index = 0
      busy = true
      try {
        const commands = create()
        commands.resolveQuerySet(queries, 0, count, buffer, 0)
        commands.copyBufferToBuffer(buffer, 0, read, 0, count * 8)
        device.queue.submit([commands.finish()])
        await read.mapAsync(GPUMapMode.READ)
        const times = Array.from(new BigUint64Array(read.getMappedRange(), 0, count), Number)
        read.unmap()
        const span = (Math.max(...times) - Math.min(...times)) / 1e6
        if (times.every((t) => t > 0) && span > 0) stats.spans.push(span)
      } catch (error) {
        if (stats.active) stats.errors.push(String(error))
      } finally {
        busy = false
      }
    }
    device.createCommandEncoder = (options) => {
      const encoder = create(options)
      for (const method of ['beginRenderPass', 'beginComputePass']) {
        const begin = encoder[method].bind(encoder)
        encoder[method] = (pass = {}) => {
          if (!stats.active || busy || index >= 256 || pass.timestampWrites) return begin(pass)
          if (!index) queueMicrotask(collect)
          return begin({ ...pass, timestampWrites: { querySet: queries, beginningOfPassWriteIndex: index++, endOfPassWriteIndex: index++ } })
        }
      }
      return encoder
    }
    return device
  }
}

// A synthetic itinerary on the development ground. No account, saved trip,
// access token or external imagery is involved.
async function city(still) {
  await import('/src/index.css')
  const { PhotorealScene } = await import('/src/pages/Trips/photoreal/scene.ts')
  const anchor = { lng: -9.135, lat: 38.71 }
  const stops = Array.from({ length: 24 }, (_, i) => ({
    title: 'Stop ' + (i + 1), label: String(i + 1), id: String(i), time: '16:30', category: 'museum',
    lng: anchor.lng + 0.0007 * (i % 6), lat: anchor.lat + 0.0008 * Math.floor(i / 6),
  }))
  const noop = () => {}
  const host = document.querySelector('#ground')
  const scene = await PhotorealScene.create({
    host, pinLayer: document.querySelector('#pins'), tokens: host, anchor, reducedMotion: still,
    timezone: 'Europe/Lisbon', date: '2026-09-20', insets: { top: 50, left: 60, bottom: 50, right: 60 },
    onSelect: noop, onReady: noop, onError: (error) => window.sceneStats.errors.push(String(error)),
    onYaw: noop, onTilt: noop, onAttribution: noop, onInteract: noop, onProgress: noop, onRefining: noop,
  }, stops)
  window.city = scene
}

async function compare(page, path, png) {
  const original = await readFile(path)
  return page.evaluate(async (files) => {
    const [a, b] = await Promise.all(files.map(async (data) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (s) => s.charCodeAt(0))], { type: 'image/png' }))
      const { width, height } = image
      const canvas = new OffscreenCanvas(width, height)
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0)
      return ctx.getImageData(0, 0, width, height)
    }))
    if (a.width !== b.width || a.height !== b.height) return 1
    let changed = 0
    for (let i = 0; i < a.data.length; i += 4) {
      if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 90) changed++
    }
    return changed / (a.width * a.height)
  }, [original, png].map((source) => source.toString('base64')))
}

const browser = args.cdp ? await chromium.connectOverCDP(args.cdp) :
  await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu'] })
const report = {}
const failures = []
async function run(name, still) {
  const scene = scenes[name]
  const context = await browser.newContext({
    viewport: args.cdp ? null : args.phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    ...(args.phone ? { deviceScaleFactor: 2, hasTouch: true, isMobile: true } : {}),
    colorScheme: 'light', reducedMotion: still && name !== 'vinyl' ? 'reduce' : 'no-preference',
  })
  try {
    const page = await context.newPage()
    page.on('pageerror', (error) => failures.push(name + ': ' + error.message))
    if (still) await page.clock.setFixedTime(new Date('2026-06-01T12:00:00'))
    await page.addInitScript(measure)
    if (name === 'trips') await page.route('**/scene-fixture', (route) => route.fulfill({
      contentType: 'text/html',
      body: '<meta name="viewport" content="width=device-width"><div class="trips"><div id="ground" style="position:absolute;inset:0"></div><div id="pins" style="position:absolute;inset:0;overflow:hidden;pointer-events:none"></div></div>',
    }))
    await page.goto(new URL(scene.path, args.url).href, { waitUntil: 'domcontentloaded' })
    if (name === 'trips') await page.evaluate(city, still)
    await page.waitForSelector(name === 'lim' ? '[data-stage="live"] canvas' : 'canvas', { timeout: 45000 })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(name === 'trips' || name === 'vinyl' ? 5500 : 3500)
    if (still) {
      if (name === 'trips') {
        await page.evaluate(() => window.city.select('10'))
        await page.waitForTimeout(600)
      }
      const png = await page.screenshot({ path: resolve(args.out, name + '.png'), animations: 'disabled' })
      if (args.baseline) {
        const fraction = await compare(page, resolve(args.baseline, name + '.png'), png)
        report[name].changed = fraction
        if (fraction > 0.015) failures.push(name + ': visual change ' + (fraction * 100).toFixed(2) + '%')
      }
    } else {
      await page.evaluate(() => {
        window.sceneStats.active = true
        window.city?.select('10')
      })
      if (name === 'vinyl') {
        const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
        const x = width * (width < 700 ? 0.39 : 0.68)
        const y = height * (width < 700 ? 0.76 : 0.68)
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + width * 0.12, y - height * 0.1, { steps: 40 })
        await page.mouse.up()
      }
      await page.waitForTimeout(3000)
      const result = await page.evaluate(() => {
        const stats = window.sceneStats
        stats.active = false
        const summary = (list) => {
          if (!list.length) return null
          list.sort((a, b) => a - b)
          return { n: list.length, median: list[Math.floor(list.length / 2)], p95: list[Math.floor(list.length * 0.95)] }
        }
        return {
          viewport: [innerWidth, innerHeight, devicePixelRatio],
          canvas: [...document.querySelectorAll('canvas')].map((c) => [c.width, c.height]),
          gpuMs: summary(stats.spans), draws: summary(stats.draws), devices: stats.devices,
        }
      })
      report[name] = result
      if (args.enforce && scene.ms && (!(result.gpuMs?.n >= 30) || result.gpuMs.p95 > scene.ms)) failures.push(name + ': GPU budget exceeded or insufficient timestamp samples')
      if (args.enforce && scene.calls && (!result.draws || result.draws.p95 > scene.calls)) failures.push(name + ': draw budget exceeded or no draws')
    }
    failures.push(...await page.evaluate(() => window.sceneStats.errors))
    if (name === 'trips') await page.evaluate(() => window.city.dispose())
  } finally {
    await context.close()
  }
}

try {
  for (const name of names) {
    await run(name, false)
    await run(name, true)
    console.log(name, report[name])
  }
} catch (error) {
  failures.push(String(error))
  throw error
} finally {
  await writeFile(resolve(args.out, 'report.json'), JSON.stringify({ profile: args.cdp ? 'connected' : args.phone ? 'emulated' : 'desktop', report, failures }, null, 2))
  await browser.close()
}
if (failures.length) throw Error(failures.join('\n'))
