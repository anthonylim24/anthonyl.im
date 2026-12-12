// Run from frontend/ with Vite on localhost. Render the art from the
// same live scene code as the apps, with motion frozen and no personal data.
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'

const out = 'public/collection'
const origin = process.argv[2] ?? 'http://localhost:5173'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu'] })
try {
  for (const [name, path, x, y, size] of [
    ['lim', '/', 91, 226, 460],
    ['lab', '/lab', 703, 146, 510],
    ['breath', '/breathwork', 54, 57, 282],
  ]) {
    const phone = name === 'breath'
    const page = await browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      deviceScaleFactor: phone ? 2 : 1,
      colorScheme: 'light',
      reducedMotion: 'reduce',
    })
    await page.clock.setFixedTime(new Date('2026-06-01T12:00:00'))
    await page.addInitScript(() => localStorage.setItem('lim-graphics', 'high'))
    await page.goto(new URL(path, origin).href, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector(name === 'lim' ? '[data-stage="live"] canvas' : 'canvas', { timeout: 45000 })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(4000)
    await page.screenshot({
      path: out + '/' + name + '.jpg',
      clip: { x, y, width: size, height: size },
      quality: 88,
      animations: 'disabled',
    })
    await page.close()
  }
} finally {
  await browser.close()
}
