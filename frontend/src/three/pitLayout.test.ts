import { describe, expect, it } from 'vitest'
import { pitBallSize, pitColourOf, pitCountOf, pitLayout, pitMeshes, pitPalette } from './pitLayout'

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
