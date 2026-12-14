import { projectToBox } from "../map/geo"
import { ACCENT_FILL } from "../meta"
import { formatTravelled, recapLine, type Recap } from "./recapModel"

// The recap as a picture to send: a 1200 × 630 sheet of atlas paper, the
// trip's name set like a map title, its figures, what was loved, and an
// engraved chart of where it went in the trip's accent. Drawn on a canvas,
// then handed to the share sheet or saved, as BreathFlow's week card is.

export const CARD_WIDTH = 1200
export const CARD_HEIGHT = 630

// The atlas faces (`--trips-display`, `--trips-mono` and the body in index.css).
const ATLAS_DISPLAY = '"Instrument Serif", "Cormorant Garamond", "Iowan Old Style", Georgia, serif'
const MONO = '"Fragment Mono", ui-monospace, "SF Mono", Menlo, monospace'
const SANS = '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif'

const ATLAS = {
  PAPER: "#faf9f6", INK: "#14171a", INK_2: "#4d5259", INK_3: "#696e75",
  LINE: "rgba(20, 23, 26, 0.16)", DISPLAY: ATLAS_DISPLAY, CHART_BASE: "#f1f0eb",
}
const ORBIT = {
  PAPER: "#050e1a", INK: "#edf6ff", INK_2: "#c2d6ed", INK_3: "#ffbc80",
  LINE: "rgba(172,209,255,.25)", DISPLAY: SANS, CHART_BASE: "#102a49",
}

const LEFT = 80
const TEXT_WIDTH = 600
const CHART = { x: 748, y: 64, w: 388, h: 502 }

export interface CardFigure {
  value: string
  label: string
}

/** What the card says, apart from the chart (also what the tests read; canvas has no text to query). */
export function recapCardLines(recap: Recap): { eyebrow: string; name: string; figures: CardFigure[]; loved: string | null; cities: string | null } {
  const figures: CardFigure[] = [
    { value: String(recap.days), label: recap.over ? (recap.days === 1 ? "day" : "days") : `of ${recap.totalDays} days` },
    { value: String(recap.places), label: recap.places === 1 ? "place" : "places" },
  ]
  if (recap.cities.length > 0) figures.push({ value: String(recap.cities.length), label: recap.cities.length === 1 ? "city" : "cities" })
  if (recap.distance >= 1000) {
    const [value, unit] = formatTravelled(recap.distance).split(" ")
    figures.push({ value: `≈${value}`, label: unit ?? "km" })
  }
  return {
    eyebrow: `Trip recap · ${recap.dates}`.toUpperCase(),
    name: recap.name,
    figures,
    loved: recap.loved.length > 0 ? recap.loved.map((stop) => stop.title).join("  ·  ") : null,
    cities: recap.cities.length > 0 ? recap.cities.join("  ·  ") : null,
  }
}

/** `text`, shortened with an ellipsis to fit `max` pixels in the current font, never splitting a character. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  const chars = Array.from(text)
  let lo = 0
  let hi = chars.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (ctx.measureText(`${chars.slice(0, mid).join("").trimEnd()}…`).width <= max) lo = mid
    else hi = mid - 1
  }
  return `${chars.slice(0, lo).join("").trimEnd()}…`
}

function tracked(ctx: CanvasRenderingContext2D, spacing: string) {
  // Letter spacing for the mono eyebrows where the canvas supports it.
  if ("letterSpacing" in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = spacing
}

/** The engraved chart: a slice of graticule, the route as a fine line, the places as accent dots. */
function drawChart(ctx: CanvasRenderingContext2D, recap: Recap, palette: typeof ATLAS) {
  const { PAPER, LINE, INK_2, CHART_BASE } = palette
  const { x, y, w, h } = CHART
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 18)
  ctx.clip()
  ctx.fillStyle = CHART_BASE
  ctx.fillRect(x, y, w, h)

  ctx.strokeStyle = LINE
  ctx.lineWidth = 1
  const cx = x + w * 0.42
  const cy = y + h * 1.85
  for (let i = 0; i < 6; i++) {
    const r = h * 1.15 + i * 62
    ctx.beginPath()
    ctx.arc(cx, cy, r, Math.PI, Math.PI * 2)
    ctx.stroke()
  }
  for (let i = -4; i <= 4; i++) {
    const spread = i * 58
    ctx.beginPath()
    ctx.moveTo(cx + spread * 0.25, y - 10)
    ctx.quadraticCurveTo(cx + spread * 1.4, y + h * 0.5, cx + spread * 2.2, y + h + 10)
    ctx.stroke()
  }

  const plotted = projectToBox(recap.points, w, h, 56).map((p) => ({ x: x + p.x, y: y + p.y }))
  const fill = ACCENT_FILL[recap.accent]
  if (plotted.length > 1) {
    ctx.strokeStyle = INK_2
    ctx.globalAlpha = 0.55
    ctx.lineWidth = 2
    ctx.lineJoin = "round"
    ctx.beginPath()
    plotted.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  for (const p of plotted) {
    ctx.beginPath()
    ctx.arc(p.x, p.y, 8, 0, Math.PI * 2)
    ctx.fillStyle = fill
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = PAPER
    ctx.stroke()
  }
  ctx.restore()

  ctx.strokeStyle = LINE
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 18)
  ctx.stroke()
}

/** The words of `text` that fit on one line of `width`, and the rest (empty when all fit). */
function splitLine(ctx: CanvasRenderingContext2D, text: string, width: number): [string, string] {
  const words = text.split(/\s+/).filter(Boolean)
  let line = ""
  let used = 0
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (line && ctx.measureText(next).width > width) break
    line = next
    used += 1
  }
  if (!line) return [fit(ctx, text, width), ""]
  return [ctx.measureText(line).width > width ? fit(ctx, line, width) : line, words.slice(used).join(" ")]
}

/** Paint the card. */
export function drawRecapCard(ctx: CanvasRenderingContext2D, recap: Recap, orbit = false) {
  const palette = orbit ? ORBIT : ATLAS
  const { PAPER, INK, INK_2, INK_3, LINE, DISPLAY } = palette
  const lines = recapCardLines(recap)
  ctx.fillStyle = PAPER
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)
  ctx.strokeStyle = LINE
  ctx.lineWidth = 1
  ctx.strokeRect(28.5, 28.5, CARD_WIDTH - 57, CARD_HEIGHT - 57)

  drawChart(ctx, recap, palette)

  ctx.textBaseline = "alphabetic"
  ctx.textAlign = "left"
  tracked(ctx, "3px")
  ctx.fillStyle = INK_3
  ctx.font = `400 20px ${MONO}`
  ctx.fillText(fit(ctx, lines.eyebrow, TEXT_WIDTH), LEFT, 120)
  tracked(ctx, "0px")

  // The name as a map title: as large as fits on one line, down to 64 px;
  // longer, two lines at 56 px, the second shortened if it must be.
  ctx.fillStyle = INK
  let size = 92
  ctx.font = `400 ${size}px ${DISPLAY}`
  while (size > 64 && ctx.measureText(lines.name).width > TEXT_WIDTH) {
    size -= 4
    ctx.font = `400 ${size}px ${DISPLAY}`
  }
  if (ctx.measureText(lines.name).width <= TEXT_WIDTH) {
    ctx.fillText(lines.name, LEFT - 4, 222)
  } else {
    ctx.font = `400 56px ${DISPLAY}`
    const [first, rest] = splitLine(ctx, lines.name, TEXT_WIDTH)
    ctx.fillText(first, LEFT - 3, 184)
    if (rest) ctx.fillText(fit(ctx, rest, TEXT_WIDTH), LEFT - 3, 246)
  }

  // Figures: serif numerals over mono labels, hairlines between.
  let x = LEFT
  lines.figures.forEach((figure, i) => {
    if (i > 0) {
      ctx.strokeStyle = LINE
      ctx.beginPath()
      ctx.moveTo(x - 28.5, 306)
      ctx.lineTo(x - 28.5, 402)
      ctx.stroke()
    }
    ctx.fillStyle = INK
    ctx.font = `400 ${orbit ? 48 : 72}px ${DISPLAY}`
    if (orbit) ctx.fillText(figure.value, x, 366, 120)
    else ctx.fillText(figure.value, x, 366)
    const valueWidth = ctx.measureText(figure.value).width
    ctx.fillStyle = INK_3
    tracked(ctx, "2px")
    ctx.font = `400 17px ${MONO}`
    const label = figure.label.toUpperCase()
    ctx.fillText(label, x, 400)
    const labelWidth = ctx.measureText(label).width
    tracked(ctx, "0px")
    x += orbit ? 150 : Math.max(valueWidth, labelWidth) + 56
  })

  let y = 476
  if (lines.loved) {
    ctx.fillStyle = INK_3
    tracked(ctx, "3px")
    ctx.font = `400 17px ${MONO}`
    ctx.fillText("LOVED", LEFT, y)
    tracked(ctx, "0px")
    ctx.fillStyle = INK_2
    ctx.font = `italic 400 32px ${DISPLAY}`
    ctx.fillText(fit(ctx, lines.loved, TEXT_WIDTH), LEFT, y + 40)
    y += 92
  }
  if (lines.cities) {
    ctx.fillStyle = INK_3
    ctx.font = `400 22px ${SANS}`
    ctx.fillText(fit(ctx, lines.cities, TEXT_WIDTH), LEFT, Math.min(y, 566))
  }
}

export type ShareOutcome = "shared" | "saved" | "cancelled" | "failed"

/** "winter-in-korea-recap.png"; any script survives, only what a file name can't hold goes. */
export function recapFileName(name: string): string {
  const slug = name
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\\/:*?"<>|#%&{}$!'@+`=\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
  return `${slug || "trip"}-recap.png`
}

/**
 * Draw the card and hand it to the system share sheet where files can be
 * shared (phones); otherwise save it as a PNG. Never throws.
 */
export async function shareRecapCard(recap: Recap, orbit = false): Promise<ShareOutcome> {
  const DISPLAY = orbit ? SANS : ATLAS_DISPLAY
  try {
    await Promise.all([document.fonts.load(`400 92px ${DISPLAY}`), document.fonts.load(`400 20px ${MONO}`)]).catch(() => undefined)
    const canvas = document.createElement("canvas")
    canvas.width = CARD_WIDTH
    canvas.height = CARD_HEIGHT
    const ctx = canvas.getContext("2d")
    if (!ctx) return "failed"
    drawRecapCard(ctx, recap, orbit)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
    if (!blob) return "failed"

    const fileName = recapFileName(recap.name)
    const file = new File([blob], fileName, { type: "image/png" })
    if (typeof navigator.share === "function" && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: recap.name, text: `${recap.name}: ${recapLine(recap)}` })
        return "shared"
      } catch (error) {
        // `name`, not `instanceof DOMException`: the error may come from another realm.
        if ((error as { name?: unknown } | null)?.name === "AbortError") return "cancelled"
        // Fall through and save the file instead.
      }
    }
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = fileName
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    return "saved"
  } catch {
    return "failed"
  }
}
