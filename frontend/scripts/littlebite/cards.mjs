/**
 * Renders the pictures that stand for Little Bite elsewhere, with the page's own renderer: the link preview, the app
 * icons, the home page's cover and the document pages' banners. From frontend/, with Vite running and Pillow installed:
 *
 *   node scripts/littlebite/cards.mjs [http://localhost:5173]
 */
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const base = process.argv[2] ?? 'http://localhost:5173'
const root = fileURLToPath(new URL('../../public/', import.meta.url))
const COAT = ['fried-egg', 'strawberry', 'salmon', 'croissant', 'beets', 'chicken-curry', 'blueberries', 'taco', 'orange', 'salmon', 'watermelon', 'cupcake']
const FACE = { width: 512, height: 512, x: 256, y: 300, R: 176, hour: 10.5, mood: 'well', look: 0, plants: 0 }
const PICTURES = {
  og: { width: 1200, height: 630, x: 872, y: 372, R: 205, hour: 10.5, mood: 'thriving', look: -0.25, plants: 8, words: true },
  icon: FACE,
  cover: { width: 510, height: 510, x: 252, y: 285, R: 150, hour: 10.5, mood: 'thriving', look: 0.1, plants: 8 },
  'banner-day': { width: 1600, height: 420, x: 1190, y: 372, R: 196, hour: 11, mood: 'well', look: -0.5, plants: 6 },
  'banner-night': { width: 1600, height: 420, x: 1190, y: 372, R: 196, hour: 22, mood: 'well', look: -0.5, plants: 6 },
}

const work = await mkdtemp(join(tmpdir(), 'cards-'))
const browser = await chromium.launch({ channel: 'chromium', args: ['--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] })
for (const [name, shot] of Object.entries(PICTURES)) {
  const page = await browser.newPage({ viewport: { width: shot.width, height: shot.height }, deviceScaleFactor: 2 })
  await page.route('**/__card', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,800&display=block">
      <style>body{margin:0;font-family:"Bricolage Grotesque";color:#10243F;letter-spacing:-.045em}canvas{display:block;width:100vw;height:100vh}
      h1{position:absolute;left:58px;top:40px;margin:0;font-size:104px;line-height:1}p{position:absolute;left:62px;top:152px;margin:0;font-size:48px;line-height:1.04;letter-spacing:-.035em}</style>
      <canvas></canvas>${shot.words ? '<h1>Little Bite</h1><p>Nib is made of<br>what you eat.</p>' : ''}`,
  }))
  await page.goto(`${base}/__card`)
  await page.evaluate(async ([shot, coat]) => {
    const { Stage } = await import('/src/pages/LittleBite/nib/stage.ts')
    const { FOODS } = await import('/src/pages/LittleBite/foods.ts')
    const quiet = () => {}
    const stage = await Stage.create(document.querySelector('canvas'), { say: quiet, eaten: quiet, photo: quiet, lost: quiet }, { calm: true, hour: shot.hour })
    stage.fit(innerWidth, innerHeight, [shot])
    stage.stand(shot)
    stage.wear(coat.map((id, i) => ({ id: `${i}`, coat: FOODS[id].coat, fur: FOODS[id].fur, kcal: 260 })), shot.plants, false)
    stage.feel({ mood: shot.mood })
    stage.nib.lookX = shot.look
    stage.show(true)
    stage.settle()
    await document.fonts.load('800 108px "Bricolage Grotesque"')
  }, [shot, COAT])
  await page.waitForTimeout(1200)
  await page.screenshot({ path: join(work, `${name}.png`) })
  await page.close()
}
await browser.close()

execFileSync(process.env.PYTHON ?? 'python3', ['-c', `
import sys
from PIL import Image
work, root = sys.argv[1:3]
at = lambda name, size: Image.open(f'{work}/{name}.png').convert('RGB').resize(size, Image.LANCZOS)
at('og', (1200, 630)).save(root + 'og-littlebite.jpg', quality=86, optimize=True)
at('cover', (510, 510)).save(root + 'collection/littlebite.jpg', quality=84, optimize=True)
at('icon', (192, 192)).save(root + 'icons/littlebite-192.png', optimize=True)
at('icon', (180, 180)).save(root + 'apple-touch-icon-littlebite.png', optimize=True)
for time in ('day', 'night'):
    at('banner-' + time, (1600, 420)).save(root + f'littlebite/banner-{time}.webp', quality=74, method=6)
`, work, root], { stdio: 'inherit' })
await rm(work, { recursive: true })
