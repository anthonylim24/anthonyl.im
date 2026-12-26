/**
 * Paints the stills that stand in for the live meadow before it starts and where it cannot run, with the page's own
 * renderer. From frontend/, with Vite running and Pillow installed:
 *
 *   node scripts/littlebite/stills.mjs [http://localhost:5173] [wide|tall|side]      → public/littlebite/stills/*.avif, *.webp
 */
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const base = process.argv[2] ?? 'http://localhost:5173'
const out = fileURLToPath(new URL('../../public/littlebite/stills/', import.meta.url))
const COAT = ['fried-egg', 'strawberry', 'salmon', 'croissant', 'beets', 'chicken-curry', 'blueberries', 'taco', 'orange', 'salmon', 'watermelon', 'cupcake']
/** What each still shows. The first four are the opening through the day; the last two stand in for the rest of the page. */
const STILLS = {
  dawn: { hour: 7.2 }, day: { hour: 12 }, dusk: { hour: 17.6 }, night: { hour: 21.5 },
  grown: { hour: 11, coat: COAT, mood: 'thriving' }, asleep: { hour: 22.5, coat: COAT, mood: 'sleep' },
}
const SHAPES = { wide: [1440, 900, 1.4], tall: [390, 760, 2], side: [780, 440, 2] }
/** The opening on a phone is painted past every edge, because the page moves it to where the live creature will be. */
const PHONE = { width: 600, height: 1230, x: 300, y: 738, R: 117 }
/** So is every still for a phone on its side. */
const SIDE = { width: 780, height: 440, x: 560, y: 200, R: 80 }

const work = await mkdtemp(join(tmpdir(), 'stills-'))
const browser = await chromium.launch({ channel: 'chromium', args: ['--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] })
for (const [shape, [width, height, scale]] of Object.entries(SHAPES).filter(([shape]) => shape === (process.argv[3] ?? shape))) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale, reducedMotion: 'reduce' })
  // It looks about at random while it waits, and a still should have it facing front.
  await page.addInitScript(() => { Math.random = () => 0.3 })
  // The real page says where the creature stands at this size; a bare one draws it there without words or food.
  await page.goto(`${base}/littlebite`)
  await page.waitForFunction(() => document.querySelector('.littlebite')?.style.getPropertyValue('--nib-r'))
  await page.waitForTimeout(1500)
  const opening = await page.evaluate(() => {
    const { style } = document.querySelector('.littlebite')
    const px = (name) => parseFloat(style.getPropertyValue(name))
    return { x: px('--nib-x'), y: px('--nib-y'), R: px('--nib-r') }
  })
  // Past the opening a phone's panel takes the lower half, so the creature stands above it.
  const later = shape === 'tall' ? { x: width / 2, y: 178, R: 96 } : shape === 'side' ? SIDE : opening
  await page.route('**/__still', (route) => route.fulfill({ contentType: 'text/html', body: '<body style="margin:0"><canvas style="display:block;width:100vw;height:100vh">' }))
  for (const [name, { hour, coat, mood }] of Object.entries(STILLS)) {
    const phone = shape === 'tall' && !coat
    await page.setViewportSize(phone ? { width: PHONE.width, height: PHONE.height } : { width, height })
    await page.goto(`${base}/__still`)
    await page.evaluate(async ([place, hour, coat, mood]) => {
      const { Stage } = await import('/src/pages/LittleBite/nib/stage.ts')
      const quiet = () => {}
      const stage = await Stage.create(document.querySelector('canvas'), { say: quiet, eaten: quiet, photo: quiet, lost: quiet }, { calm: true, hour })
      stage.fit(innerWidth, innerHeight, [place])
      stage.stand(place)
      if (coat) {
        const { FOODS } = await import('/src/pages/LittleBite/foods.ts')
        stage.wear(coat.map((id, i) => ({ id: `${i}`, coat: FOODS[id].coat, fur: FOODS[id].fur, kcal: 260 })), 7, false)
        stage.feel({ mood })
      }
      stage.show(true)
      stage.settle()
    }, [coat ? later : phone ? PHONE : shape === 'side' ? SIDE : opening, hour, coat ?? null, mood ?? null])
    await page.waitForTimeout(900)
    await page.screenshot({ path: join(work, `${name}-${shape}.png`) })
  }
  await page.close()
}
await browser.close()

execFileSync(process.env.PYTHON ?? 'python3', ['-c', `
import glob, os, sys
from PIL import Image
for f in glob.glob(sys.argv[1] + '/*.png'):
    im, name = Image.open(f).convert('RGB'), sys.argv[2] + os.path.basename(f)[:-4]
    im.save(name + '.avif', quality=50, speed=2)
    im.save(name + '.webp', quality=68, method=6)
`, work, out], { stdio: 'inherit' })
await rm(work, { recursive: true })
