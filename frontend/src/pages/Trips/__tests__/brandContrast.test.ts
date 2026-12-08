import { describe, expect, it } from "vitest"
import indexCss from "../../../index.css?raw"
import { contrast, hexToLinear, luminance } from "../glass/palette"

// Signal orange's text tone sits on its own 10% tint ("Improve with AI", the
// accent chips, an on tool) as well as on the paper. Both must clear 4.5:1
// (WCAG 1.4.3), in each theme. Read from index.css, so the tokens are tested
// as shipped.

/** The declarations of the first rule whose selector list starts with `selector`. */
function block(selector: string): string {
  const at = indexCss.indexOf(`${selector}`)
  if (at < 0) throw new Error(`No rule for ${selector}`)
  const open = indexCss.indexOf("{", at)
  return indexCss.slice(open + 1, indexCss.indexOf("}", open))
}

function token(css: string, name: string): string {
  const found = new RegExp(`${name}:\\s*([^;]+);`).exec(css)
  if (!found) throw new Error(`No ${name}`)
  return found[1]!.trim()
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const toHex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`

/** `rgb(r g b / a)` laid over an opaque hex, the way the browser composites it (in sRGB). */
function over(tint: string, paper: string): string {
  const [r, g, b, a] = /rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/.exec(tint)!.slice(1).map(Number) as [number, number, number, number]
  return toHex(rgb(paper).map((p, i) => [r, g, b][i]! * a + p * (1 - a)))
}

const ratio = (a: string, b: string) => contrast(luminance(hexToLinear(a)), luminance(hexToLinear(b)))

describe("signal orange text", () => {
  const light = block(".trips {")
  const dark = block("html.dark .trips,")

  it.each([
    ["light", light, light],
    ["dark", dark, dark],
  ])("clears 4.5:1 on its tint over every %s paper", (_, theme) => {
    const brand = token(theme, "--brand")
    const soft = token(theme, "--brand-soft")
    for (const paper of ["--trips-canvas", "--trips-surface", "--trips-raised"]) {
      const ground = token(theme, paper)
      expect(ratio(brand, ground)).toBeGreaterThanOrEqual(4.5)
      expect(ratio(brand, over(soft, ground))).toBeGreaterThanOrEqual(4.5)
    }
  })

  it("is the trip accent's default too", () => {
    expect(token(light, "--ta")).toBe(token(light, "--brand"))
  })
})
