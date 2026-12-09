import { describe, expect, it, vi } from 'vitest'
import { LEAN_MAX, leanFor, pageSeen, type SeenEnv } from '../heroLogic'

describe('leanFor', () => {
  it('leans toward the travel, two hundredths of a degree per px/s', () => {
    expect(leanFor(100)).toBe(2)
    expect(leanFor(-250)).toBe(-5)
    expect(leanFor(0)).toBe(0)
  })
  it('never leans past ten degrees either way', () => {
    expect(leanFor(5000)).toBe(LEAN_MAX)
    expect(leanFor(-5000)).toBe(-LEAN_MAX)
  })
  it('stands level for a velocity that is not a number', () => {
    expect(leanFor(Number.NaN)).toBe(0)
    expect(leanFor(Number.POSITIVE_INFINITY)).toBe(0)
    expect(Object.is(leanFor(-0), 0)).toBe(true)
  })
})

function fakeEnv(covered: boolean) {
  const state = { covered, done: null as null | (() => void), stopped: false }
  const env: SeenEnv = {
    covered: () => state.covered,
    watch: (done) => {
      state.done = done
      return () => {
        state.stopped = true
      }
    },
    setTimeout: (run, ms) => setTimeout(run, ms),
  }
  return { env, state }
}

describe('pageSeen', () => {
  it('waits the beat from the call when nothing covers the page', async () => {
    vi.useFakeTimers()
    const { env } = fakeEnv(false)
    const seen = vi.fn()
    void pageSeen(env, 350).then(seen)
    await vi.advanceTimersByTimeAsync(349)
    expect(seen).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(seen).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('starts the beat only once the boot screen has gone', async () => {
    vi.useFakeTimers()
    const { env, state } = fakeEnv(true)
    const seen = vi.fn()
    void pageSeen(env, 350, 4000).then(seen)
    await vi.advanceTimersByTimeAsync(1000)
    // Something else changed in the document: still covered.
    state.done?.()
    await vi.advanceTimersByTimeAsync(400)
    expect(seen).not.toHaveBeenCalled()
    state.covered = false
    state.done?.()
    expect(state.stopped).toBe(true)
    await vi.advanceTimersByTimeAsync(349)
    expect(seen).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(seen).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('does not wait for ever on a cover that never goes', async () => {
    vi.useFakeTimers()
    const { env } = fakeEnv(true)
    const seen = vi.fn()
    void pageSeen(env, 350, 4000).then(seen)
    await vi.advanceTimersByTimeAsync(4349)
    expect(seen).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(seen).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})
