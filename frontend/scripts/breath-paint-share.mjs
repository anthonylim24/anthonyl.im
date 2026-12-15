/**
 * How much of a BreathFlow session shot is painted, and how heavily: the
 * yardstick for "the bloom fills as long as the breath". Reads screenshots
 * from breath-truespeed.mjs (full-screen session, edge vignette on) and
 * prints, per shot:
 *
 *  - share: the percentage of pixels that are not bare paper;
 *  - density: the mean absorbance against the paper (×1000), over the frame;
 *  - the same two inside the scene's box (x 15–85%, y 0–68%: around the cat
 *    and its bloom, above the instructions), where the bloom's swing shows.
 *    `--box x0,x1,y0,y1` (fractions of the frame) frames another layout,
 *    such as a phone, where the scene sits lower and narrower.
 *
 * Bare paper is the median of the two bottom corners. A pixel is paint when
 * it absorbs more than the paper's tooth does, or (by day) when its hue moves
 * off the paper's; by night, when it glows or darkens past the tooth. The
 * session's vignette is divided out first.
 *
 *   node scripts/breath-paint-share.mjs <png…> [--masks <dir>] [--json <file>] [--box 0.15,0.85,0,0.68]
 *
 * `--masks` writes each shot's paint mask (black = paint) for checking;
 * `--json` writes the rows.
 */
import { chromium } from "@playwright/test"
import { readFile, writeFile, mkdir } from "node:fs/promises"
import path from "node:path"

const argv = process.argv.slice(2)
const opt = (name) => {
  const i = argv.indexOf(`--${name}`)
  return i < 0 ? null : argv[i + 1]
}
const MASKS = opt("masks")
const JSON_OUT = opt("json")
const BOX = (opt("box") ?? "0.15,0.85,0,0.68").split(",").map(Number)
if (BOX.length !== 4 || BOX.some((v) => !(v >= 0 && v <= 1))) throw new Error("--box is x0,x1,y0,y1, each 0…1")
const files = argv.filter((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"))
if (!files.length) throw new Error("usage: breath-paint-share.mjs <png…> [--masks dir] [--json file]")
if (MASKS) await mkdir(MASKS, { recursive: true })

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium" })
const page = await browser.newPage()

const measure = (dataUrl, wantMask, box) =>
  page.evaluate(
    async ({ dataUrl, wantMask, box: [bx0, bx1, by0, by1] }) => {
      const img = await createImageBitmap(await (await fetch(dataUrl)).blob())
      const { width: W, height: H } = img
      const cv = new OffscreenCanvas(W, H)
      const g = cv.getContext("2d")
      g.drawImage(img, 0, 0)
      const px = g.getImageData(0, 0, W, H)
      const d = px.data
      const lin = new Float32Array(256)
      for (let i = 0; i < 256; i++) {
        const c = i / 255
        lin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }
      let lum = 0
      for (let i = 0; i < d.length; i += 4) lum += 0.2126 * lin[d[i]] + 0.7152 * lin[d[i + 1]] + 0.0722 * lin[d[i + 2]]
      const night = lum / (W * H) < 0.08
      const smooth = (a, b, x) => Math.min(1, Math.max(0, (x - a) / (b - a))) ** 2 * (3 - 2 * Math.min(1, Math.max(0, (x - a) / (b - a))))
      const vig = (x, y) => {
        const u = (x + 0.5) / W - 0.5
        const v = ((y + 0.5) / H - 0.5) * 0.9
        return 1 - (night ? 0.22 : 0.1) * smooth(0.42, 0.98, Math.hypot(u, v))
      }
      // Linear, vignette divided out.
      const L = new Float32Array(W * H * 3)
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x
          const k = vig(x, y)
          for (let c = 0; c < 3; c++) L[i * 3 + c] = Math.max(lin[d[i * 4 + c]], 1e-4) / k
        }
      // Bare paper: the median of the bottom corners.
      const S = Math.max(8, Math.round(Math.min(W, H) * 0.05))
      const ref = [0, 1, 2].map((c) => {
        const v = []
        for (let y = H - S; y < H; y++) for (const x0 of [0, W - S]) for (let x = x0; x < x0 + S; x++) v.push(L[(y * W + x) * 3 + c])
        v.sort((a, b) => a - b)
        return v[v.length >> 1]
      })
      let painted = 0
      let density = 0
      let boxN = 0
      let boxPainted = 0
      let boxDensity = 0
      const mask = wantMask ? g.createImageData(W, H) : null
      for (let i = 0; i < W * H; i++) {
        // Absorbance against the paper (negative where it glows).
        const a = [0, 1, 2].map((c) => Math.log(ref[c] / L[i * 3 + c]))
        const mean = (a[0] + a[1] + a[2]) / 3
        // The paints are cool: they take red out before blue.
        const hue = a[0] - a[2]
        const isPaint = night ? mean < -0.5 || mean > 0.45 : mean > 0.16 || hue > 0.07
        density += Math.abs(mean)
        if (isPaint) painted++
        const x = i % W
        const y = (i - x) / W
        if (x >= W * bx0 && x < W * bx1 && y >= H * by0 && y < H * by1) {
          boxN++
          boxDensity += Math.abs(mean)
          if (isPaint) boxPainted++
        }
        if (mask) {
          const v = isPaint ? 0 : 255
          mask.data.set([v, v, v, 255], i * 4)
        }
      }
      let maskUrl = null
      if (mask) {
        g.putImageData(mask, 0, 0)
        const blob = await cv.convertToBlob({ type: "image/png" })
        const bytes = new Uint8Array(await blob.arrayBuffer())
        let s = ""
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
        maskUrl = btoa(s)
      }
      const pct = (n, of) => +((100 * n) / of).toFixed(1)
      return {
        night,
        share: pct(painted, W * H),
        density: Math.round((1000 * density) / (W * H)),
        boxShare: pct(boxPainted, boxN),
        boxDensity: Math.round((1000 * boxDensity) / boxN),
        maskUrl,
      }
    },
    { dataUrl, wantMask, box: BOX },
  )

const rows = []
for (const file of files) {
  const dataUrl = `data:image/png;base64,${(await readFile(file)).toString("base64")}`
  const { maskUrl, ...r } = await measure(dataUrl, !!MASKS, BOX)
  if (maskUrl) await writeFile(path.join(MASKS, path.basename(file)), Buffer.from(maskUrl, "base64"))
  rows.push({ file: path.basename(file), ...r })
  const n = (v, w) => String(v).padStart(w)
  console.log(`${path.basename(file).padEnd(30)} share ${n(r.share, 5)}%  density ${n(r.density, 4)}  box ${n(r.boxShare, 5)}%  box density ${n(r.boxDensity, 4)}${r.night ? "  (night)" : ""}`)
}
if (JSON_OUT) await writeFile(JSON_OUT, JSON.stringify(rows, null, 1))
await browser.close()
