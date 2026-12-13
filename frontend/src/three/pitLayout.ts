/**
 * The parts of the ball pit the scene needs without loading the simulation (`swarmHost.ts`, a lazy chunk):
 * where a frame keeps each thing, and how big a pour's balls are.
 *
 * Per colour, `slots` matrices (16 floats) then `slots` tints (3 floats); then one shadow matrix per ball.
 * Ball i is colour `i % colours`, slot `floor(i / colours)`.
 */
export const pitLayout = (cap: number, colours: number) => {
  const slots = Math.ceil(cap / colours)
  const per = slots * 19
  return { slots, matrices: (c: number) => c * per, tints: (c: number) => c * per + slots * 16, shadows: colours * per, length: colours * per + cap * 16 }
}

/** Balls of colour c among the first `count`. */
export const pitCountOf = (count: number, colours: number, c: number) => Math.max(0, Math.ceil((count - c) / colours))

/**
 * Which colour each worker batch carries: `many` of them the pour's own, then every other colour once.
 * So there are `pitMeshes(colours, many)` batches, not `colours` of them.
 *
 * Equal parts of six pastels is a pit with no colour. Its mean is the beige left over once the six cancel,
 * and that beige's hue is noise -- drop any one of the six and it swings 350 degrees -- so a fill gelled
 * towards it carried the same tint whatever the pit. A pour takes one of the six for a third of its balls
 * instead, and the fill carries that colour (`pitColourOf`).
 *
 * The dominant's extra batches are its own, never another colour's: fitted into `colours` batches, `many` of
 * them the dominant's, only `colours - many` were left for the `colours - 1` others and the last of them was
 * bound to no batch at all, so a six-colour pit drew five of its pastels and the sixth could tint the fill
 * only on the one pour in six where it was itself the dominant.
 */
export const pitPalette = (colours: number, dominant: number, many: number) => {
  const d = ((Math.floor(dominant) % colours) + colours) % colours
  const own = pitOwn(colours, many)
  const rest = Array.from({ length: colours - 1 }, (_, i) => (d + 1 + i) % colours)
  return [...Array.from({ length: own }, () => d), ...rest]
}

const pitOwn = (colours: number, many: number) => Math.max(1, Math.min(colours - 1, Math.floor(many)))

/** How many batches the worker writes for `colours` colours, `many` of them the pour's own colour. */
export const pitMeshes = (colours: number, many: number) => pitOwn(colours, many) + colours - 1

/** The pit's colour: the one whose batches hold the most of the balls the frame draws. A tie goes to the
 * pour's own colour, which `pitPalette` puts first. */
export const pitColourOf = (palette: readonly number[], drawn: readonly number[]) => {
  const by = new Map<number, number>()
  palette.forEach((c, m) => by.set(c, (by.get(c) ?? 0) + (drawn[m] ?? 0)))
  let best = palette[0] ?? 0
  let most = -1
  for (const [c, n] of by) {
    if (n <= most) continue
    most = n
    best = c
  }
  return best
}

/** Depth of the pour's solid volume over its floor. Leave room for
 * refills on large stages. Replacing the oldest balls in an overfilled
 * bed otherwise disturbs the whole pile. Live radii stay fixed. */
export const pitFill = (total: number, cap: number) =>
  0.3 * Math.min(1, Math.max(5000, total) / Math.min(8000, cap))

/** A ball's radius runs from `BALL_R` to `BALL_R + BALL_SPREAD`, times the pour's `size`. */
export const BALL_R = 0.085
export const BALL_SPREAD = 0.03
/** One ball's mean volume at `size` 1. */
const BALL_VOLUME = ((4 / 3) * Math.PI * ((BALL_R + BALL_SPREAD) ** 4 - BALL_R ** 4)) / (4 * BALL_SPREAD)
/** Balls never grow past this (a handful of them would be beach balls) nor shrink past it (a pit of grit). */
const MIN_SIZE = 0.35
const MAX_SIZE = 1.2

/**
 * The `size` to pour `n` balls whose own volume would lie `fill` deep over `area` of pit floor, so a pour of
 * any size settles to the same depth on the same stage.
 */
export const pitBallSize = (n: number, area: number, fill: number) =>
  Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.cbrt((area * fill) / (Math.max(1, n) * BALL_VOLUME))))

/** A ball of this `size` is this many css pixels across, on a stage of `perUnit` pixels to the world unit. */
export const pitBallPx = (size: number, perUnit: number) => 2 * (BALL_R + BALL_SPREAD / 2) * size * perUnit

/**
 * How many balls of what size to pour: `n` of them sized to lie `fill` deep over `area`, then held to cover
 * at least `leastPx` of the picture, spending the balls that no longer fit on the depth of the bed instead of
 * the fineness of its grain.
 *
 * `area` bounds how wide a pour spreads, so on a stage with room the ball keeps its size against Lim however
 * big the window is. It says nothing about a *short* window, where the whole picture shrinks: the stage a
 * 640 x 420 window gives is 640 x 150 css pixels, and the same 5,000 balls came out 6.7 px across there
 * against 22.5 px on a 1280 x 800 one. At 6.7 px a gumball is not a thing any more, it is grain, and the
 * pit's whole charm is that each ball is a thing. The same volume of gumballs, fewer and bigger, is a pit;
 * five thousand of them is a texture.
 */
export const pitPour = (n: number, area: number, fill: number, perUnit: number, leastPx: number) => {
  const want = pitBallSize(n, area, fill)
  const size = Math.min(MAX_SIZE, Math.max(want, leastPx / Math.max(1e-6, pitBallPx(1, perUnit))))
  return { size, n: Math.max(1, Math.min(n, Math.round(n * (want / size) ** 3))) }
}

/**
 * A request for `n` more balls on a pit holding `count` with `pending` still to fall: the size they come at, the
 * balls the bed holds at that size (`keep`, past which each new ball takes the oldest one's place) and the balls
 * still to pour. On a short window `pitPour` pours a share of what was asked; the request is cut by that share
 * rather than by the balls already down, so asking again on a full pit renews it instead of pouring nothing.
 */
export const pitTopUp = (count: number, pending: number, n: number, cap: number, area: number, fill: number, perUnit: number, leastPx: number) => {
  const total = Math.max(1, Math.min(cap, count + pending + n))
  const bed = pitPour(total, area, fill, perUnit, leastPx)
  return { size: bed.size, keep: bed.n, pending: Math.min(bed.n, pending + Math.round(n * (bed.n / total))) }
}

/** Compact the visible instances, preserving each worker batch's colour and occlusion. */
export function packPit(
  layout: ReturnType<typeof pitLayout>,
  { frame, counts }: { frame: Float32Array; counts: readonly number[] },
  palette: readonly number[],
  pigments: readonly { r: number; g: number; b: number }[],
  matrices: Float32Array,
  colours: Float32Array,
) {
  let total = 0
  for (let c = 0; c < palette.length; c++) {
    const n = counts[c] ?? 0
    if (!n) continue
    const start = layout.matrices(c)
    matrices.set(frame.subarray(start, start + n * 16), total * 16)
    const tint = pigments[palette[c]]
    const shades = layout.tints(c)
    for (let i = 0; i < n; i++) {
      const k = (total + i) * 3
      const shade = frame[shades + 3 * i]
      colours[k] = tint.r * shade
      colours[k + 1] = tint.g * shade
      colours[k + 2] = tint.b * shade
    }
    total += n
  }
  return total
}
