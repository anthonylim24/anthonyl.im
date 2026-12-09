import { describe, expect, it } from 'vitest'
import { FOOD_ORDER, FOODS, GOALS, TODAY_START } from '../../../foundation/content'
import { dayTotals, goalLine, goalLineText } from '../../../foundation/dayMath'
import type { FoodId } from '../../../foundation/stickers'
import {
  FIXED,
  canGrab,
  canReset,
  initialStickState,
  intended,
  isIdle,
  statusOf,
  stickReducer,
  type StickAction,
  type StickState,
} from '../stickState'

const LOOSE = FOOD_ORDER.filter((id) => !FIXED.includes(id))

/** A small seeded generator, so a failure can be replayed. */
function seeded(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const run = (state: StickState, ...actions: StickAction[]) => actions.reduce(stickReducer, state)

/** Land everything, oldest first, until nothing is moving. */
function drain(state: StickState): StickState {
  let next = state
  for (let guard = 0; next.air.length > 0; guard += 1) {
    if (guard > 200) throw new Error('the air never cleared')
    next = stickReducer(next, { type: 'land', n: next.air[0].n })
  }
  return next
}

/** The sum of the page, worked out from the food table alone. */
function sumOf(ids: Iterable<FoodId>) {
  const totals = { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  for (const id of ids) {
    totals.kcal += FOODS[id].kcal
    totals.protein += FOODS[id].protein
    totals.carbs += FOODS[id].carbs
    totals.fat += FOODS[id].fat
  }
  return totals
}

function checkInvariants(state: StickState) {
  // The two foods carried over from Scan never leave, and nothing is on the page twice.
  expect(state.landed.slice(0, FIXED.length)).toEqual(FIXED)
  expect(new Set(state.landed).size).toBe(state.landed.length)
  // One sticker in the air at a time: a reset's wave and a snap home are the only company.
  const flights = state.air.filter((move) => !move.reset && !(move.from === 'hand' && move.to === 'sheet'))
  expect(flights.length).toBeLessThanOrEqual(1)
  // No sticker has two moves in the air, or two waiting.
  expect(new Set(state.air.map((move) => move.id)).size).toBe(state.air.length)
  expect(new Set(state.queue.map((move) => move.id)).size).toBe(state.queue.length)
  // Nothing waits while the air is clear.
  if (state.air.length === 0) expect(state.queue.length).toBe(0)
  // The held sticker lies on the sheet and has no move.
  if (state.held) {
    expect(state.landed).not.toContain(state.held)
    expect([...state.air, ...state.queue].some((move) => move.id === state.held)).toBe(false)
  }
  // What the page shows is what the foods on it add up to.
  expect(dayTotals(state.landed)).toEqual(sumOf(state.landed))
}

describe('stickReducer', () => {
  it('starts at 517 with nothing moving', () => {
    expect(initialStickState.landed).toEqual(TODAY_START)
    expect(dayTotals(initialStickState.landed).kcal).toBe(517)
    expect(isIdle(initialStickState)).toBe(true)
    expect(canReset(initialStickState)).toBe(false)
  })

  it('counts a sticker only when it touches down', () => {
    const up = run(initialStickState, { type: 'toggle', id: 'pancake' })
    expect(up.air.map((move) => [move.id, move.from, move.to])).toEqual([['pancake', 'sheet', 'wall']])
    expect(dayTotals(up.landed).kcal).toBe(517)
    expect(up.said).toBeNull()
    expect(statusOf(up, 'pancake')).toBe('air')
    expect(intended(up, 'pancake')).toBe('wall')

    const down = drain(up)
    expect(dayTotals(down.landed).kcal).toBe(760)
    expect(down.said).toMatchObject({ kind: 'added', id: 'pancake' })
    expect(goalLineText(760, GOALS.kcal)).toBe('1,240 left of 2,000')
    expect(statusOf(down, 'pancake')).toBe('wall')
  })

  it('keeps one sticker in the air and sends the next as it touches down', () => {
    let state = run(
      initialStickState,
      { type: 'toggle', id: 'pancake' },
      { type: 'toggle', id: 'bacon' },
      { type: 'toggle', id: 'rice' },
    )
    expect(state.air.map((move) => move.id)).toEqual(['pancake'])
    expect(state.queue.map((move) => move.id)).toEqual(['bacon', 'rice'])
    state = stickReducer(state, { type: 'land', n: state.air[0].n })
    expect(state.air.map((move) => move.id)).toEqual(['bacon'])
    expect(state.landed).toEqual([...TODAY_START, 'pancake'])
    state = drain(state)
    expect(state.landed).toEqual([...TODAY_START, 'pancake', 'bacon', 'rice'])
  })

  it('takes a waiting request back on a second tap, and reverses one already in the air', () => {
    let state = run(initialStickState, { type: 'toggle', id: 'pancake' }, { type: 'toggle', id: 'bacon' })
    state = stickReducer(state, { type: 'toggle', id: 'bacon' })
    expect(state.queue).toEqual([])
    // Pancake is in the air: it lands, then comes straight back.
    state = stickReducer(state, { type: 'toggle', id: 'pancake' })
    expect(state.queue.map((move) => [move.id, move.to])).toEqual([['pancake', 'sheet']])
    expect(intended(state, 'pancake')).toBe('sheet')
    state = drain(state)
    expect(state.landed).toEqual(TODAY_START)
    expect(state.said).toMatchObject({ kind: 'removed', id: 'pancake' })
  })

  it('reads 2,369 and 369 over with all nine on', () => {
    const state = drain(run(initialStickState, ...LOOSE.map((id) => ({ type: 'toggle', id }) as const)))
    expect(state.landed.length).toBe(9)
    expect(dayTotals(state.landed)).toEqual({ kcal: 2369, protein: 90, carbs: 275, fat: 99 })
    expect(goalLine(dayTotals(state.landed).kcal, GOALS.kcal)).toEqual({ strong: '369 over', rest: 'the 2,000 kcal goal' })
  })

  it('never moves the two foods that were already on the page', () => {
    for (const id of FIXED) {
      expect(stickReducer(initialStickState, { type: 'toggle', id })).toBe(initialStickState)
      expect(canGrab(initialStickState, id)).toBe(false)
    }
  })

  it('lands a dragged sticker, or sends it home, without a tap', () => {
    const held = stickReducer(initialStickState, { type: 'grab', id: 'rice' })
    expect(held.held).toBe('rice')
    expect(statusOf(held, 'rice')).toBe('hand')
    expect(stickReducer(held, { type: 'toggle', id: 'rice' })).toBe(held)
    expect(stickReducer(held, { type: 'grab', id: 'bacon' })).toBe(held)

    const thrown = stickReducer(held, { type: 'drop', id: 'rice', stick: true })
    expect(thrown.air.map((move) => [move.id, move.from, move.to])).toEqual([['rice', 'hand', 'wall']])
    expect(dayTotals(drain(thrown).landed).kcal).toBe(927)

    const back = stickReducer(held, { type: 'drop', id: 'rice', stick: false })
    expect(back.air.map((move) => [move.id, move.from, move.to])).toEqual([['rice', 'hand', 'sheet']])
    const home = drain(back)
    expect(home.landed).toEqual(TODAY_START)
    // Nothing changed, so nothing is said.
    expect(home.said).toBeNull()
  })

  it('starts the day over as one wave, announced once', () => {
    let state = drain(run(initialStickState, ...LOOSE.slice(0, 4).map((id) => ({ type: 'toggle', id }) as const)))
    const before = state.said
    state = stickReducer(state, { type: 'reset' })
    expect(state.air.map((move) => move.wave)).toEqual([0, 1, 2, 3])
    expect(state.said).toBe(before)
    // The wave lands in any order; nothing is said until the last is down.
    for (const move of [...state.air].reverse().slice(0, 3)) {
      state = stickReducer(state, { type: 'land', n: move.n })
      expect(state.said).toBe(before)
    }
    state = drain(state)
    expect(state.landed).toEqual(TODAY_START)
    expect(state.said).toMatchObject({ kind: 'reset', id: null, landed: TODAY_START })
    expect(isIdle(state)).toBe(true)
    expect(stickReducer(state, { type: 'reset' })).toBe(state)
  })

  it('brings back a sticker that was on its way when the day was started over', () => {
    let state = drain(run(initialStickState, { type: 'toggle', id: 'pancake' }))
    state = run(state, { type: 'toggle', id: 'bacon' }, { type: 'toggle', id: 'rice' }, { type: 'reset' })
    // Bacon is in the air and lands; rice had not left and stays; pancake goes back in the wave.
    expect(state.queue.map((move) => [move.id, move.to])).toEqual([['bacon', 'sheet']])
    state = drain(state)
    expect(state.landed).toEqual(TODAY_START)
    expect(state.said?.kind).toBe('reset')
  })

  it('agrees with the food table after any sequence of taps, drags, landings and resets', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = seeded(seed)
      const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)]
      let state = initialStickState
      // What the visitor has asked for, kept apart from the reducer: a tap flips a sticker.
      const wanted = new Set<FoodId>()
      let said = 0

      for (let step = 0; step < 80; step += 1) {
        const roll = random()
        const before = state
        if (roll < 0.42) {
          const id = pick(FOOD_ORDER)
          state = stickReducer(state, { type: 'toggle', id })
          if (state !== before) {
            if (wanted.has(id)) wanted.delete(id)
            else wanted.add(id)
          }
        } else if (roll < 0.8) {
          // A touchdown: of something in the air, or (now and then) of a move that is not there.
          const n = state.air.length > 0 && random() < 0.9 ? pick(state.air).n : Math.floor(random() * 50)
          state = stickReducer(state, { type: 'land', n })
        } else if (roll < 0.88) {
          state = stickReducer(state, { type: 'grab', id: pick(FOOD_ORDER) })
        } else if (roll < 0.96) {
          const id = state.held ?? pick(FOOD_ORDER)
          const stick = random() < 0.5
          state = stickReducer(state, { type: 'drop', id, stick })
          if (state !== before && stick) wanted.add(id)
        } else {
          state = stickReducer(state, { type: 'reset' })
          if (state !== before) wanted.clear()
        }

        checkInvariants(state)
        for (const id of LOOSE) expect(intended(state, id), `seed ${seed} step ${step} ${id}`).toBe(wanted.has(id) ? 'wall' : 'sheet')
        // Each change of the page is said once, with the page as it then was.
        if (state.said !== before.said) {
          said += 1
          expect(state.said?.n).toBeGreaterThan(before.said?.n ?? 0)
          expect(state.said?.landed).toBe(state.landed)
        } else if (state.landed !== before.landed) {
          // The only silent landings are a reset's.
          expect(state.resetting).toBe(true)
        }
      }

      // Let go, and let everything land: the page is exactly what was asked for.
      if (state.held) {
        state = stickReducer(state, { type: 'drop', id: state.held, stick: false })
      }
      state = drain(state)
      checkInvariants(state)
      expect(isIdle(state)).toBe(true)
      expect(state.resetting).toBe(false)
      expect(new Set(state.landed)).toEqual(new Set([...FIXED, ...wanted]))
      expect(dayTotals(state.landed), `seed ${seed}`).toEqual(sumOf([...FIXED, ...wanted]))
      expect(said).toBeGreaterThanOrEqual(0)
    }
  })
})
