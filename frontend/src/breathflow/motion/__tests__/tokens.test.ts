import { describe, expect, it } from 'vitest'
import { BREATH_PHASES } from '@/lib/constants'
import { breathEase, EASE_EXHALE, EASE_INHALE, EASE_SETTLE } from '../tokens'

describe('breathEase', () => {
  it('uses fill-then-settle for inhales and a longer release for exhales', () => {
    expect(breathEase(BREATH_PHASES.INHALE)).toEqual(EASE_INHALE)
    expect(breathEase(BREATH_PHASES.DEEP_INHALE)).toEqual(EASE_INHALE)
    expect(breathEase(BREATH_PHASES.EXHALE)).toEqual(EASE_EXHALE)
    expect(breathEase(BREATH_PHASES.HOLD_IN)).toEqual(EASE_SETTLE)
    expect(EASE_INHALE).not.toEqual(EASE_EXHALE)
  })
})
