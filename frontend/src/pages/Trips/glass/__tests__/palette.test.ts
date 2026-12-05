import { describe, expect, it } from "vitest"
import { ACCENT_FILL, TRIP_ACCENTS } from "../../meta"
import {
  WALL_DARK_MAX,
  WALL_LIGHT_MIN,
  contrast,
  hexToLinear,
  inBand,
  isCoolHue,
  luminance,
  wallPalette,
} from "../palette"

const L = (hex: string) => luminance(hexToLinear(hex))
const BRAND_FILL = "#f0582b"

describe("colour arithmetic", () => {
  it("matches WCAG for black and white", () => {
    expect(L("#ffffff")).toBeCloseTo(1, 5)
    expect(L("#000")).toBe(0)
    expect(contrast(1, 0)).toBeCloseTo(21, 5)
    expect(contrast(0.2, 0.2)).toBe(1)
  })


  it("reads unreadable colours as a mid grey rather than throwing", () => {
    expect(hexToLinear("tomato")).toEqual([0.2, 0.2, 0.2])
  })
})

describe("the wallpaper band", () => {
  const accents = [...TRIP_ACCENTS.map((a) => ACCENT_FILL[a]), BRAND_FILL]

  it.each(accents)("keeps every colour for %s inside the band, in both themes", (accent) => {
    const light = wallPalette(accent, false)
    for (const c of [light.base, ...light.fields]) expect(luminance(c)).toBeGreaterThanOrEqual(WALL_LIGHT_MIN - 1e-9)
    const dark = wallPalette(accent, true)
    for (const c of [dark.base, ...dark.fields]) expect(luminance(c)).toBeLessThanOrEqual(WALL_DARK_MAX + 1e-9)
  })

  it("keeps the colour: a field is still visibly the accent's hue, not grey", () => {
    const [field] = wallPalette(ACCENT_FILL.rose, false).fields
    const [r, g, b] = field!
    expect(r).toBeGreaterThan(g + 0.05)
    expect(r).toBeGreaterThan(b + 0.05)
  })

  it("pairs warm accents with cool companions and cool accents with warm ones", () => {
    expect(isCoolHue(20)).toBe(false)
    expect(isCoolHue(216)).toBe(true)
    expect(isCoolHue(255)).toBe(true)
    const sky = wallPalette(ACCENT_FILL.sky, false).fields
    const [r, , b] = sky[2]!
    expect(r).toBeGreaterThan(b)
  })

  it("leaves in-band colours alone", () => {
    const c = hexToLinear("#f4f6fb")
    expect(inBand(c, false)).toEqual(c)
    const d = hexToLinear("#101420")
    expect(inBand(d, true)).toEqual(d)
  })

  // The inks glass.css sets, checked against the worst wallpaper the band allows.
  it.each([
    ["ink", "#14171a"],
    ["secondary ink", "#4d5259"],
    ["glass tertiary ink", "#4f545b"],
    ["glass brand text", "#9a3409"],
    ["glass ok", "#086048"],
    ["danger", "#b3261e"],
    ["rose --ta-strong", "#9b2530"],
    ["amber --ta-strong", "#704600"],
    ["emerald --ta-strong", "#086048"],
    ["sky --ta-strong", "#164b9c"],
    ["violet --ta-strong", "#4730a8"],
  ])("light: %s clears 4.5:1 on the palest wallpaper", (_, hex) => {
    expect(contrast(L(hex), WALL_LIGHT_MIN)).toBeGreaterThanOrEqual(4.5)
  })

  it.each([
    ["ink", "#eceae4"],
    ["secondary ink", "#b0b4ba"],
    ["glass tertiary ink", "#9a9fa6"],
    ["brand text", "#ff9166"],
  ])("dark: %s clears 4.5:1 on the brightest wallpaper", (_, hex) => {
    expect(contrast(L(hex), WALL_DARK_MAX)).toBeGreaterThanOrEqual(4.5)
  })

  it("is needed: the atlas text tones fail on the wallpaper, which is why glass deepens them", () => {
    expect(contrast(L("#b8400f"), WALL_LIGHT_MIN)).toBeLessThan(4.5)
    expect(contrast(L("#8f5a00"), WALL_LIGHT_MIN)).toBeLessThan(4.5)
  })
})

// The tints in glass.css, over a busy blurred backdrop, blended in linear
// light (what the compositor does, near enough).
describe("glass tints", () => {
  const over = (tint: string, alpha: number, backdrop: number) => L(tint) * alpha + backdrop * (1 - alpha)

  it("light bar and pill tints keep secondary ink at 4.5:1 over a dark backdrop", () => {
    expect(contrast(L("#4d5259"), over("#ffffff", 0.56, 0.15))).toBeGreaterThanOrEqual(4.5)
  })

  it("dark bar tint keeps tertiary ink at 4.5:1 over a lit backdrop", () => {
    expect(contrast(L("#9a9fa6"), over("#1e212a", 0.72, 0.06))).toBeGreaterThanOrEqual(4.5)
  })
})
