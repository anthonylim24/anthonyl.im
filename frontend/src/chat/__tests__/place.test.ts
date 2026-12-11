import { describe, expect, it } from 'vitest'
import { createPlaceUniforms, easePlace } from '../scene/env'
import { PLACES } from '../world/spec'

describe('easePlace', () => {
  it('takes the place look at once when arriving from the studio, and fades it in by its share alone', () => {
    const u = createPlaceUniforms()
    const beach = PLACES.beach.spec
    easePlace(u, beach, 0.1)
    expect(u.amount.value).toBeCloseTo(0.1)
    expect(`#${u.skyTop.value.getHexString()}`).toBe(beach.sky[0].toLowerCase())
    expect(`#${u.orbColor.value.getHexString()}`).toBe(beach.orbColor.toLowerCase())
    expect(u.sun.value).toBe(1)
  })

  it('blends from one place to the next', () => {
    const u = createPlaceUniforms()
    easePlace(u, PLACES.beach.spec, 1)
    easePlace(u, PLACES.meadow.spec, 0.1)
    expect(`#${u.skyTop.value.getHexString()}`).not.toBe(PLACES.meadow.spec.sky[0].toLowerCase())
  })
})
