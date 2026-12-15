type Linear = readonly [number, number, number]

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
/** `#rrggbb` (or `#rgb`) to linear-light RGB in 0..1. Anything unreadable is mid gray. */
export function hexToLinear(hex: string): Linear {
  let h = hex.trim().replace(/^#/, "")
  if (h.length === 3) h = h.replace(/./g, (d) => d + d)
  if (!/^[0-9a-f]{6}$/i.test(h)) return [0.2, 0.2, 0.2]
  const n = parseInt(h, 16)
  return [toLinear(((n >> 16) & 255) / 255), toLinear(((n >> 8) & 255) / 255), toLinear((n & 255) / 255)]
}

/** WCAG relative luminance. */
export function luminance([r, g, b]: Linear): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio between two luminances. */
export function contrast(a: number, b: number): number {
  const [hi, lo] = a > b ? [a, b] : [b, a]
  return (hi + 0.05) / (lo + 0.05)
}
