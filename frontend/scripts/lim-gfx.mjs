// Lim's lit look, side by side: screenshots and GPU time per frame for one or more dev servers, by day
// and by night, with and without toys. Run headed under Xvfb so SwiftShader can stand in for a GPU:
//
//   xvfb-run -a node scripts/lim-gfx.mjs <out-dir> [--base http://localhost:5173] [--vs http://localhost:5174]
//       [--graphics high|auto] [--rung lit|ao|ssr[,...]] [--rounds 1] [--frames 12] [--settle 20] [--webgl] [--hop 6 [--stunt flip]]
//       [--scenes day,day-toys,night,night-toys] [--toys duck,rocket] [--still] [--mood happy] [--eat] [--place meadow] [--dpr 2]
//
// `--vs` adds more servers (comma-separated), run in alternation with the first so all see the same machine. `--rung`
// starts Auto on that rung (its remembered fit); several rungs alternate like servers do. `--webgl` hides WebGPU, so the stage falls back to WebGL2.
// `--still` asks for reduced motion: the stage freezes in the same pose every run (on the `lit` rung), for pictures to
// compare. It draws only on a change, so the sample redraws that one pose `--frames` times (after 3 unmeasured), each
// once the GPU has finished the last: every run measures the same pixels, with no motion in the spread.
// `--mood` sets Lim's mood before each shot (`happy` shuts the eyes in a smile, which shows the lids).
// `--toys` names the catalog items (`ITEMS` keys in `spec.ts`) added to the starter toys for a `-toys` scene.
// `--eat` has Lim eat the starter bean first, so its tint shows. `--place` takes the stage to one of the places in `spec.ts`.
// `--dpr` sets the device pixel ratio (1 by default), for pictures at a phone's or a laptop's density.
// `--hop <s>` also shoots each scene that many seconds into a hop (or `--stunt flip`), Lim's shadow clear of its body.
// Under SwiftShader the GPU is the CPU: `gpuCpuMs` is the CPU time the browser's GPU process spends per
// frame drawn, which other work on the machine does not inflate the way it does wall-clock frame times.
// Read it as a relative cost, never as what a real GPU would take. `frameMs` is the rAF interval.
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const [OUT, ...rest] = process.argv.slice(2)
if (!OUT) throw new Error('usage: lim-gfx.mjs <out-dir> [--base url] [--vs url] ...')
const args = Object.fromEntries(rest.reduce((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]?.startsWith('--') ? true : (all[i + 1] ?? true)]] : pairs), []))
const SERVERS = [args.base ?? 'http://localhost:5173', ...(args.vs ? String(args.vs).split(',') : [])]
const RUNGS = args.rung ? String(args.rung).split(',') : [null]
/** Every server on every rung asked for, alternated round by round. */
const SIDES = SERVERS.flatMap((server, s) => RUNGS.map((rung) => ({ server, rung, tag: `${s ? `vs${SERVERS.length > 2 ? s : ''}` : 'base'}${rung ? `-${rung}` : ''}` })))
const ROUNDS = Number(args.rounds ?? 1)
const FRAMES = Number(args.frames ?? 12)
const SETTLE_S = Number(args.settle ?? 20)
const TOYS = args.toys ? String(args.toys).split(',') : ['duck', 'rocket', 'lantern', 'watermelon']
const SCENES = (args.scenes ?? 'day,day-toys,night,night-toys').split(',')
await mkdir(OUT, { recursive: true })

// Marks this run's browser, so its GPU process can be told from any other on the machine.
const MARK = `--class=lim-gfx-${process.pid}`
const browser = await chromium.launch({
  headless: false,
  executablePath: process.env.CHROMIUM ?? '/opt/pw-browsers/chromium',
  args: [
    MARK,
    ...(args.webgl
      ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
      : ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader']),
  ],
})

/** The GPU process under this browser, and its CPU time so far (ms). */
function gpuProcess() {
  const rows = execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
  const parent = new Map(rows.map(([, pid, ppid]) => [Number(pid), Number(ppid)]))
  const main = rows.find(([, , , cmd]) => cmd.includes(MARK) && !cmd.includes('--type='))
  const under = (pid) => (pid === Number(main?.[1]) ? true : parent.has(pid) && pid > 1 ? under(parent.get(pid)) : false)
  const gpu = rows.find(([, pid, , cmd]) => cmd.includes('--type=gpu-process') && under(Number(pid)))
  return gpu ? Number(gpu[1]) : null
}
async function cpuMs(pid) {
  if (!pid) return 0
  const stat = (await readFile(`/proc/${pid}/stat`, 'utf8')).split(') ')[1].split(' ')
  return ((Number(stat[11]) + Number(stat[12])) * 1000) / 100
}

async function open(server, night, rung) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: Number(args.dpr ?? 1), reducedMotion: args.still ? 'reduce' : 'no-preference' })
  await ctx.addInitScript(
    ([night, graphics, rung, webgl]) => {
      if (webgl) Object.defineProperty(navigator, 'gpu', { get: () => undefined })
      localStorage.setItem('lim-chat-night', night ? '1' : '0')
      localStorage.removeItem('lim-world')
      if (rung) {
        localStorage.removeItem('lim-graphics')
        localStorage.setItem('lim-graphics-fit', JSON.stringify({ look: 'lit', rung, at: Date.now() }))
      } else {
        localStorage.setItem('lim-graphics', graphics)
        localStorage.removeItem('lim-graphics-fit')
      }
      const perf = (window.__gfx = { gpu: [], calls: [], renderer: null, tier: null })
      // With the queue idle at submit, the wait for it after a frame's render is that frame's GPU work.
      if (globalThis.GPUAdapter) {
        const request = GPUAdapter.prototype.requestDevice
        GPUAdapter.prototype.requestDevice = async function (...a) {
          const device = await request.apply(this, a)
          window.__limFrame = (info) => {
            perf.calls.push(info?.drawCalls ?? 0)
            const t0 = performance.now()
            perf.done = device.queue.onSubmittedWorkDone().then(() => perf.gpu.push(performance.now() - t0))
          }
          return device
        }
      }
    },
    [night, args.graphics ?? 'high', rung, Boolean(args.webgl)],
  )
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)))
  await page.goto(server + '/')
  await page.waitForFunction(() => Boolean(window.__lim), null, { timeout: 180_000 })
  await page.locator('[data-stage="live"]').waitFor({ timeout: 180_000 }).catch(() => {})
  return { page, errors }
}

/** GPU ms per frame (WebGPU), rAF intervals and the GPU process's CPU time per frame, over the next `n` frames. */
async function sample(page, n, night) {
  const pid = gpuProcess()
  // A still stage draws only on a change: setting the same night again redraws the same pose.
  const redraw = (count) =>
    page.evaluate(async ([count, night]) => {
      const perf = window.__gfx
      for (let i = 0; i < count; i++) {
        await new Promise((r) => requestAnimationFrame(r))
        perf.done = null
        window.__lim.setNight(night)
        await perf.done
      }
    }, [count, night])
  if (args.still) await redraw(3)
  const before = await cpuMs(pid)
  const s = await page.evaluate(async (n) => {
    const perf = window.__gfx
    perf.gpu.length = 0
    const frames = []
    await new Promise((done) => {
      const tick = (now) => {
        frames.push(now)
        if (frames.length > n) done()
        else requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    const gaps = frames.slice(1).map((t, i) => t - frames[i])
    return { gpu: perf.gpu.slice(), gaps, calls: perf.calls.at(-1) ?? null }
  }, args.still ? 0 : n)
  if (args.still) await redraw(n)
  const after = await cpuMs(pid)
  const gpu = args.still ? await page.evaluate(() => window.__gfx.gpu.slice()) : s.gpu
  return { ...s, gpu, gpuCpuMs: (after - before) / n }
}

const summary = (xs) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return { n: s.length, mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(1), median: +s[s.length >> 1].toFixed(1), min: +s[0].toFixed(1), max: +s.at(-1).toFixed(1) }
}

const results = []
for (let round = 0; round < ROUNDS; round++) {
  for (const night of [false, true]) {
    if (!SCENES.some((s) => s.startsWith(night ? 'night' : 'day'))) continue
    // Alternate which server goes first, so drift over the run favours neither.
    const order = round % 2 ? [...SIDES].reverse() : SIDES
    for (const { server, rung, tag: side } of order) {
      const tag = `${side}-${night ? 'night' : 'day'}`
      const { page, errors } = await open(server, night, rung)
      for (const toys of [false, true]) {
        const scene = `${night ? 'night' : 'day'}${toys ? '-toys' : ''}`
        if (!SCENES.includes(scene)) continue
        if (toys) {
          await page.evaluate(async (ids) => {
            const { ITEMS } = await import('/src/chat/world/spec.ts')
            for (const id of ids) {
              if (!ITEMS[id]) throw new Error(`no catalog item ${id}`)
              window.__lim.addItem(ITEMS[id].spec)
            }
          }, TOYS)
        }
        if (args.mood) await page.evaluate((mood) => window.__lim.setMood(mood), args.mood)
        if (args.place) {
          await page.evaluate(async (id) => {
            const { PLACES } = await import('/src/chat/world/spec.ts')
            window.__lim.setPlace(PLACES[id].spec)
          }, args.place)
        }
        if (args.eat) await page.evaluate(() => window.__lim.act('eat', 'jelly bean'))
        // Temporal passes converge over frames, and SwiftShader draws about one a second.
        await page.waitForTimeout(SETTLE_S * 1000)
        // A still stage draws only on a change, and a catalog toy's model arrives after the change that added it:
        // without a redraw the picture showed the stage before the toys (the measured frames had them).
        if (args.still) await page.evaluate((night) => window.__lim.setNight(night), night)
        if (args.still) await page.waitForTimeout(3000)
        const file = `${tag}${toys ? '-toys' : ''}${ROUNDS > 1 ? `-r${round}` : ''}.png`
        await page.screenshot({ path: path.join(OUT, file), timeout: 180_000 })
        const s = await sample(page, FRAMES, night)
        // The rig's state as the stage reports it (`data-light`): a cue other than calm draws more per pixel.
        const light = await page.evaluate(() => document.querySelector('canvas[data-light]')?.dataset.light ?? null)
        const row = { server, rung, scene, round, light, gpuCpuMs: +s.gpuCpuMs.toFixed(0), frameMs: summary(s.gaps), gpuMs: summary(s.gpu), drawCalls: s.calls, shot: file, errors: errors.splice(0) }
        results.push(row)
        console.log(JSON.stringify(row))
        if (args.hop) {
          await page.evaluate((stunt) => (stunt ? window.__lim.stunt(stunt) : window.__lim.hop()), args.stunt ?? null)
          await page.waitForTimeout(Number(args.hop) * 1000)
          await page.screenshot({ path: path.join(OUT, file.replace('.png', '-hop.png')), timeout: 180_000 })
        }
      }
      await page.context().close()
    }
  }
}
await writeFile(path.join(OUT, 'bench.json'), JSON.stringify({ servers: SERVERS, graphics: args.graphics ?? 'high', rungs: RUNGS, webgl: Boolean(args.webgl), note: 'SwiftShader: GPU ms is a relative CPU-emulated cost proxy', results }, null, 1))
await browser.close()
