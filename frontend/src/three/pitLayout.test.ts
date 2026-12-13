import { describe, expect, it } from 'vitest'
import { packPit, pitBallPx, pitBallSize, pitColourOf, pitCountOf, pitLayout, pitMeshes, pitPalette, pitPour, pitTopUp } from './pitLayout'

describe('the ball pit frame', () => {
  it('gives every ball of every colour a slot of its own', () => {
    const at = pitLayout(10, 3)
    expect(at.slots).toBe(4)
    // Colour 0's matrices, then its tints, then colour 1's: no two colours share a float.
    expect(at.matrices(0)).toBe(0)
    expect(at.tints(0)).toBe(4 * 16)
    expect(at.matrices(1)).toBe(4 * 19)
    expect(at.shadows).toBe(3 * 4 * 19)
    expect(at.length).toBe(3 * 4 * 19 + 10 * 16)
    expect([0, 1, 2].map((c) => pitCountOf(10, 3, c))).toEqual([4, 3, 3])
  })

  it('sizes a pour to the depth it should lie, however many balls it holds', () => {
    const deep = (n: number) => pitBallSize(n, 17.7, 0.4) ** 3 * n
    // Four times the balls, each a quarter of the volume: the same volume of gumballs either way.
    expect(deep(2500)).toBeCloseTo(deep(10000), 3)
    expect(pitBallSize(10, 17.7, 0.4)).toBe(1.2)
    expect(pitBallSize(1e7, 17.7, 0.4)).toBe(0.35)
  })

  it('pours fewer, bigger balls on a window too short to show a gumball as a thing', () => {
    // The stage a 640 x 420 window gives is 640 x 150 css px: 45 px to a world unit against 163 on a
    // 1280 x 800 one, so the same 5,000 balls came out 6.7 px across there. At that size a gumball is grain.
    const was = pitBallSize(5000, 22.43, 0.4)
    expect(pitBallPx(was, 44.57)).toBeLessThan(7)
    const short = pitPour(5000, 22.43, 0.4, 44.57, 12)
    expect(pitBallPx(short.size, 44.57)).toBeGreaterThan(10)
    expect(short.n).toBeLessThan(1500)
    // The same volume of gumballs: the bed lies as deep, in fewer and bigger balls, not in finer ones.
    expect((short.n * short.size ** 3) / (5000 * was ** 3)).toBeCloseTo(1, 2)
  })

  it('leaves a stage with room to show its gumballs the pour it was asked for', () => {
    // 1280 x 800, and the same at 390 x 844 and 1920 x 1080: `PIT_REACH` already keeps the ball's size
    // against Lim on any stage wide enough, so the band has nothing to say about those.
    for (const [area, perUnit] of [[17.67, 162.6], [19.13, 84.78], [21.39, 228.57]] as const) {
      const bed = pitPour(5000, area, 0.4, perUnit, 12)
      expect(bed).toEqual({ n: 5000, size: pitBallSize(5000, area, 0.4) })
    }
  })

  it('renews a full pit on a short window when asked again, rather than pouring nothing', () => {
    const first = pitTopUp(0, 0, 5000, 10000, 22.43, 0.4, 44.57, 12)
    // The first pour fills the bed, and lies there; the same ask again still brings balls down, and the pit
    // keeps to its bed, the new ones taking the old ones' places.
    const again = pitTopUp(first.pending, 0, 5000, 10000, 22.43, 0.4, 44.57, 12)
    expect(again.pending).toBeGreaterThan(first.pending / 2)
    expect(again.keep).toBeLessThan(first.pending * 1.2)
  })

  it('pours what was asked on a stage with room, up to the pit, as the roomy stage always did', () => {
    expect(pitTopUp(5000, 0, 5000, 10000, 17.67, 0.4, 162.6, 12)).toMatchObject({ pending: 5000, keep: 10000 })
    expect(pitTopUp(10000, 0, 5000, 10000, 17.67, 0.4, 162.6, 12)).toMatchObject({ pending: 5000, keep: 10000 })
  })
})

describe("a pour's own colour", () => {
  it('gives the pour one colour for a third of its balls and still draws every other colour', () => {
    const p = pitPalette(6, 3, 2)
    expect(p.filter((c) => c === 3)).toHaveLength(2)
    // Every one of the six shows, and the pour's own only in the meshes that are its own.
    expect(new Set(p).size).toBe(6)
    expect(p).toHaveLength(pitMeshes(6, 2))
    expect(p.slice(2).filter((c) => c === 3)).toEqual([])
    // Whatever index it is handed, including a fractional one out of Math.random and one past the end.
    expect(pitPalette(6, 5.7, 2).filter((c) => c === 5)).toHaveLength(2)
    expect(pitPalette(6, 7, 2).filter((c) => c === 1)).toHaveLength(2)
    expect(pitPalette(6, 0, 99).filter((c) => c === 0)).toHaveLength(5)
  })

  it('leaves no pastel off the stage, whichever colour the pour takes for its own', () => {
    // The whole point of the pit's palette: a six-colour ball pit shows six colours, every pour.
    for (let d = 0; d < 6; d++) {
      const p = pitPalette(6, d, 2)
      expect(new Set(p)).toEqual(new Set([0, 1, 2, 3, 4, 5]))
      expect(p[0]).toBe(d)
    }
    // And the mesh count the scene builds is the one the palette fills, for any dominance.
    for (const many of [1, 2, 3, 5]) expect(pitPalette(6, 2, many)).toHaveLength(pitMeshes(6, many))
  })

  it('reads the pit as the colour it shows most of, not as the mean of all of them', () => {
    const p = pitPalette(6, 4, 2)
    // An even draw: the pour's own colour holds two meshes of the seven, so it leads.
    expect(pitColourOf(p, [100, 100, 100, 100, 100, 100, 100, 700])).toBe(4)
    // A draw the camera left almost none of that colour in: the pit reads as what is actually on screen.
    expect(pitColourOf(p, [1, 1, 400, 2, 2, 2, 2, 410])).toBe(p[2])
    expect(pitColourOf(p, [0, 0, 0, 0, 0, 0, 0, 0])).toBe(4)
  })
})

it('packs only live slots and keeps palette order and crowd shading across empty batches', () => {
  const layout = pitLayout(6, 3)
  const frame = new Float32Array(layout.length).fill(NaN)
  frame.fill(1, layout.matrices(0), layout.matrices(0) + 16)
  frame.fill(2, layout.matrices(2), layout.matrices(2) + 32)
  frame.set([0.5, 0.5, 0.5], layout.tints(0))
  frame.set([1, 1, 1, 0.75, 0.75, 0.75], layout.tints(2))
  const pigments = [{ r: 1, g: 0, b: 0 }, { r: 0, g: 1, b: 1 }]
  const matrices = new Float32Array(48)
  const colours = new Float32Array(9)
  const pack = (counts: number[]) => packPit(layout, { frame, counts }, [1, 1, 0], pigments, matrices, colours)
  expect(pack([1, 0, 2, 3])).toBe(3)
  expect(matrices.every((v, i) => v === (i < 16 ? 1 : 2))).toBe(true)
  expect([...colours]).toEqual([0, 0.5, 0.5, 1, 0, 0, 0.75, 0, 0])
  expect(pack([])).toBe(0)
})
