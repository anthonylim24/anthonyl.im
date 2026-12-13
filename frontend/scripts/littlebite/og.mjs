/**
 * Render the Little Bite link-preview card (direction 6.4 item 5) from og.html, so the real
 * Bricolage Grotesque is used. Run after the stickers are baked:
 *   node scripts/littlebite/og.mjs            (from frontend/; writes public/og-littlebite.jpg)
 * Google Fonts must be reachable; behind a proxy, HTTPS_PROXY is passed to the browser.
 * LB_CHROMIUM=<path> uses that browser binary when the repo's Playwright has none downloaded.
 */
import { chromium } from "@playwright/test"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))
const out = process.argv[2] ?? path.join(here, "../../public/og-littlebite.jpg")
const proxy = process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {}

const executable = process.env.LB_CHROMIUM ? { executablePath: process.env.LB_CHROMIUM } : {}

const browser = await chromium.launch({ ...proxy, ...executable })
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
await page.goto(pathToFileURL(path.join(here, "og.html")).href, { waitUntil: "networkidle" })
const loaded = await page.evaluate(async () => {
  const faces = await document.fonts.load('800 136px "Bricolage Grotesque"')
  await document.fonts.ready
  await Promise.all([...document.images].map((img) => img.decode()))
  return faces.length > 0 && document.fonts.check('800 136px "Bricolage Grotesque"')
})
if (!loaded) throw new Error("Bricolage Grotesque did not load: the card would be set in the fallback face")
await page.screenshot({ path: out, type: "jpeg", quality: 86 })
await browser.close()
console.log(out)
