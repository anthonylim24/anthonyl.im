import { describe, expect, it } from 'vitest'
import { FOOD_ORDER, FOODS, GOALS, STICK_IT_ON, TODAY_START } from '../../../foundation/content'
import { dayTotals, goalLine, goalLineText } from '../../../foundation/dayMath'
import type { FoodId } from '../../../foundation/stickers'
import {
  FIXED,
  canGrab,
  canReset,
  foodsOf,
  heading,
  initialStickState,
  isIdle,
  stackOf,
  statusOf,
  stickReducer,
  whereOf,
  type Release,
  type StickAction,
  type StickState,
  type Where,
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
const tap = (id: FoodId) => ({ type: 'toggle', id }) as const
const page = (state: StickState) => foodsOf(state.landed)
const kcal = (state: StickState) => dayTotals(page(state)).kcal
/** The sticker on top of the page. */
const top = (state: StickState) => stackOf(state)[state.landed.length - 1]
/** Touch down the move of this food that is in the air. */
const landOf = (state: StickState, id: FoodId) => {
  const move = state.air.find((candidate) => candidate.id === id)
  if (!move) throw new Error(`${id} is not in the air`)
  return stickReducer(state, { type: 'land', n: move.n })
}

const quiet = (state: StickState) => stickReducer(state, { type: 'quiet' })

/** Land everything, oldest first, until nothing is moving; then the page is quiet a moment. */
function drain(state: StickState): StickState {
  let next = state
  for (let guard = 0; next.air.length > 0; guard += 1) {
    if (guard > 200) throw new Error('the air never cleared')
    next = stickReducer(next, { type: 'land', n: next.air[0].n })
  }
  return quiet(next)
}

/** Pick a sticker up and let go of it. */
const drag = (state: StickState, id: FoodId, on: Release) => run(state, { type: 'grab', id }, { type: 'drop', id, on })

/** The sum of the page, worked out from the food table alone. */
function sumOf(ids: Iterable<FoodId>) {
  const totals = { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  for (const id of ids) {
    totals.kcal += FOODS[id].kcal
    totals.protein += FOODS[id].protein
    totals.carbs += FOODS[id].carbs
    totals.fat += FOODS[id].fat
  }
  return {
    kcal: totals.kcal,
    protein: Math.round(totals.protein),
    carbs: Math.round(totals.carbs),
    fat: Math.round(totals.fat),
  }
}

const sorted = (ids: Iterable<FoodId>) => [...ids].sort()

function checkInvariants(state: StickState) {
  // The two foods carried over from Scan never leave, and nothing is on the page twice.
  expect(page(state).slice(0, FIXED.length)).toEqual(FIXED)
  expect(new Set(page(state)).size).toBe(state.landed.length)
  // The stack holds exactly the foods on the page.
  expect(sorted(stackOf(state))).toEqual(sorted(page(state)))
  // No sticker is on two flights, and the one in the hand is on none.
  expect(new Set(state.air.map((move) => move.id)).size).toBe(state.air.length)
  if (state.held) expect(state.air.some((move) => move.id === state.held)).toBe(false)
  // What the page shows is what the foods on it add up to.
  expect(dayTotals(page(state))).toEqual(sumOf(page(state)))
}

describe('stickReducer', () => {
  it('starts at 517 with nothing moving and both foods at their spots', () => {
    expect(page(initialStickState)).toEqual(TODAY_START)
    expect(kcal(initialStickState)).toBe(517)
    expect(isIdle(initialStickState)).toBe(true)
    expect(canReset(initialStickState)).toBe(false)
    for (const id of FIXED) expect(whereOf(initialStickState, id)).toBe('spot')
  })

  it('counts a tapped sticker only when it touches down, at its composed spot', () => {
    const up = stickReducer(initialStickState, tap('pancake'))
    expect(up.air.map((move) => [move.id, move.from, move.to])).toEqual([['pancake', 'sheet', 'wall']])
    expect(kcal(up)).toBe(517)
    expect(up.said).toBeNull()
    expect(statusOf(up, 'pancake')).toBe('air')
    expect(heading(up, 'pancake')).toBe('wall')

    const down = drain(up)
    expect(kcal(down)).toBe(760)
    expect(down.said).toMatchObject({ reset: false, added: ['pancake'], removed: [], landed: [...TODAY_START, 'pancake'] })
    expect(goalLineText(760, GOALS.kcal)).toBe('1,240 left of 2,000')
    expect(statusOf(down, 'pancake')).toBe('wall')
    expect(whereOf(down, 'pancake')).toBe('spot')
  })

  it('sends every tapped sticker off at once, counts each as it lands, and says the burst once', () => {
    let state = run(initialStickState, ...LOOSE.map(tap))
    for (const id of LOOSE) {
      expect(statusOf(state, id)).toBe('air')
      expect(heading(state, id)).toBe('wall')
    }
    // They touch down in any order; the day grows by each as it lands.
    const order = [...LOOSE].reverse()
    for (const [index, id] of order.entries()) {
      // Quiet comes only once the air is clear.
      expect(quiet(state)).toBe(state)
      state = landOf(state, id)
      expect(sorted(page(state))).toEqual(sorted([...TODAY_START, ...order.slice(0, index + 1)]))
      expect(kcal(state)).toBe(sumOf(page(state)).kcal)
    }
    expect(kcal(state)).toBe(2369)
    expect(state.said).toBeNull()
    state = quiet(state)
    expect(state.said).toMatchObject({ reset: false, added: order, removed: [], landed: page(state) })
    expect(isIdle(state)).toBe(true)
  })

  it('says taps that each land before the next leaves in one word, if the page was not quiet between', () => {
    let state = landOf(stickReducer(initialStickState, tap('pancake')), 'pancake')
    state = landOf(stickReducer(state, tap('bacon')), 'bacon')
    state = quiet(state)
    expect(state.said).toMatchObject({ added: ['pancake', 'bacon'] })
    // Quiet again with nothing new: nothing more is said.
    expect(quiet(state)).toBe(state)
    // On and off again between two words: the day is as it was, so nothing is said.
    state = landOf(stickReducer(state, tap('rice')), 'rice')
    state = landOf(stickReducer(state, tap('rice')), 'rice')
    expect(quiet(state)).toBe(state)
  })

  it('ignores a tap on a sticker in the air, so a double tap is one tap', () => {
    const once = stickReducer(initialStickState, tap('pancake'))
    expect(stickReducer(once, tap('pancake'))).toBe(once)
    expect(whereOf(drain(run(initialStickState, tap('pancake'), tap('pancake'), tap('pancake'))), 'pancake')).toBe('spot')

    // On its way off the page, the same.
    const on = drain(once)
    const off = stickReducer(on, tap('pancake'))
    expect(heading(off, 'pancake')).toBe('sheet')
    expect(stickReducer(off, tap('pancake'))).toBe(off)
    expect(page(drain(off))).toEqual(TODAY_START)
  })

  it('takes stickers off while others fly on, and says it all in one word', () => {
    let state = drain(run(initialStickState, tap('pancake'), tap('rice')))
    state = run(state, tap('bacon'), tap('pancake'), tap('cupcake'), tap('rice'))
    expect(state.air.map((move) => [move.id, move.to])).toEqual([
      ['bacon', 'wall'],
      ['pancake', 'sheet'],
      ['cupcake', 'wall'],
      ['rice', 'sheet'],
    ])
    state = drain(state)
    expect(page(state)).toEqual([...TODAY_START, 'bacon', 'cupcake'])
    expect(state.said).toMatchObject({ reset: false, added: ['bacon', 'cupcake'], removed: ['pancake', 'rice'] })
  })

  it('lays a later landing on top, whichever left first', () => {
    let state = run(initialStickState, tap('pancake'), tap('bacon'))
    state = landOf(state, 'bacon')
    state = landOf(state, 'pancake')
    expect(top(state)).toBe('pancake')
    // The day keeps the order they landed in.
    expect(page(state)).toEqual([...TODAY_START, 'bacon', 'pancake'])
  })

  it('reads 2,369 and 369 over with all nine on', () => {
    const state = drain(run(initialStickState, ...LOOSE.map(tap)))
    expect(state.landed.length).toBe(9)
    expect(dayTotals(page(state))).toEqual({ kcal: 2369, protein: 92, carbs: 276, fat: 98 })
    expect(goalLine(kcal(state), GOALS.kcal)).toEqual({ strong: '369 over', rest: 'the 2,000 kcal goal' })
  })

  it('never takes off the two foods that were already on the page', () => {
    for (const id of FIXED) {
      expect(stickReducer(initialStickState, tap(id))).toBe(initialStickState)
      // Let go of over the sheet, or over nothing, it goes back where it was.
      for (const on of ['sheet', null] as const) {
        const back = drain(drag(initialStickState, id, on))
        expect(page(back)).toEqual(TODAY_START)
        expect(whereOf(back, id)).toBe('spot')
        expect(back.said).toBeNull()
      }
    }
  })

  it('presses a dragged sticker on where it is let go of', () => {
    const held = stickReducer(initialStickState, { type: 'grab', id: 'rice' })
    expect(statusOf(held, 'rice')).toBe('hand')
    expect(stickReducer(held, tap('rice'))).toBe(held)
    expect(stickReducer(held, { type: 'grab', id: 'bacon' })).toBe(held)

    const dropped = stickReducer(held, { type: 'drop', id: 'rice', on: { x: 0.3, y: 0.7 } })
    expect(dropped.air.map((move) => [move.id, move.from, move.to])).toEqual([['rice', 'hand', 'wall']])
    const down = drain(dropped)
    expect(kcal(down)).toBe(927)
    expect(whereOf(down, 'rice')).toEqual({ x: 0.3, y: 0.7 })
    expect(down.said).toMatchObject({ added: ['rice'] })

    // Thrown at the page, it goes to its composed spot.
    expect(whereOf(drain(drag(initialStickState, 'rice', 'spot')), 'rice')).toBe('spot')

    // Let go of over the sheet or over nothing, it goes home and nothing is said.
    for (const on of ['sheet', null] as const) {
      const home = drain(drag(initialStickState, 'rice', on))
      expect(page(home)).toEqual(TODAY_START)
      expect(home.said).toBeNull()
    }
  })

  it('lands a let-go sticker alongside tapped ones in the air', () => {
    let state = run(initialStickState, tap('pancake'), tap('bacon'))
    state = drag(state, 'rice', { x: 0.5, y: 0.5 })
    expect(state.air.map((move) => move.id)).toEqual(['pancake', 'bacon', 'rice'])
    state = landOf(state, 'rice')
    expect(page(state)).toEqual([...TODAY_START, 'rice'])
    state = drain(state)
    expect(page(state)).toEqual([...TODAY_START, 'rice', 'pancake', 'bacon'])
  })

  it('moves a sticker on the page without changing the day, and lays it on top', () => {
    let state = drain(run(initialStickState, tap('pancake'), tap('bacon')))
    const said = state.said
    expect(stackOf(state)).toEqual(['croissant', 'latte', 'pancake', 'bacon'])
    expect(canGrab(state, 'pancake')).toBe(true)
    expect(canGrab(state, 'croissant')).toBe(true)

    state = drag(state, 'pancake', { x: 0.8, y: 0.2 })
    expect(statusOf(state, 'pancake')).toBe('air')
    expect(canGrab(state, 'pancake')).toBe(false)
    state = drain(state)
    expect(whereOf(state, 'pancake')).toEqual({ x: 0.8, y: 0.2 })
    expect(top(state)).toBe('pancake')
    // The day and its landing order are as they were, and nothing is said.
    expect(page(state)).toEqual([...TODAY_START, 'pancake', 'bacon'])
    expect(state.said).toBe(said)

    // One of the two moves too, and comes to the top.
    state = drain(drag(state, 'croissant', { x: 0.1, y: 0.9 }))
    expect(whereOf(state, 'croissant')).toEqual({ x: 0.1, y: 0.9 })
    expect(top(state)).toBe('croissant')
    expect(page(state)).toEqual([...TODAY_START, 'pancake', 'bacon'])
  })

  it('moves a sticker at rest on the page by the arrow keys, and nothing in the air or off the page', () => {
    let state = drain(run(initialStickState, tap('pancake')))
    const said = state.said
    state = stickReducer(state, { type: 'nudge', id: 'pancake', at: { x: 0.4, y: 0.6 } })
    expect(whereOf(state, 'pancake')).toEqual({ x: 0.4, y: 0.6 })
    expect(page(state)).toEqual([...TODAY_START, 'pancake'])
    expect(canReset(state)).toBe(true)
    expect(quiet(state).said).toBe(said)

    const flying = run(state, tap('pancake'))
    expect(stickReducer(flying, { type: 'nudge', id: 'pancake', at: { x: 0.1, y: 0.1 } })).toBe(flying)
    expect(stickReducer(state, { type: 'nudge', id: 'bacon', at: { x: 0.1, y: 0.1 } })).toBe(state)
  })

  it('takes a sticker off the page when it is let go of over the sheet, and keeps it when over nothing', () => {
    let state = drain(drag(initialStickState, 'cupcake', { x: 0.4, y: 0.4 }))
    // Picked up, it still counts until it is let go of.
    const held = stickReducer(state, { type: 'grab', id: 'cupcake' })
    expect(statusOf(held, 'cupcake')).toBe('hand')
    expect(heading(held, 'cupcake')).toBe('wall')
    expect(kcal(held)).toBe(517 + FOODS.cupcake.kcal)

    state = drain(drag(state, 'cupcake', null))
    expect(whereOf(state, 'cupcake')).toEqual({ x: 0.4, y: 0.4 })

    state = drain(drag(state, 'cupcake', 'sheet'))
    expect(page(state)).toEqual(TODAY_START)
    expect(state.said).toMatchObject({ removed: ['cupcake'] })

    // Stuck on again by a tap, it goes to its composed spot.
    state = drain(stickReducer(state, tap('cupcake')))
    expect(whereOf(state, 'cupcake')).toBe('spot')
  })

  it('starts the day over as one wave, said once, with everything at its spot or on the sheet', () => {
    let state = drain(run(initialStickState, ...LOOSE.slice(0, 3).map(tap)))
    state = drain(drag(state, 'latte', { x: 0.2, y: 0.2 }))
    state = drain(drag(state, LOOSE[0], { x: 0.6, y: 0.6 }))
    expect(canReset(state)).toBe(true)
    const before = state.said
    state = stickReducer(state, { type: 'reset' })
    // In landing order: latte goes back to its spot, the three go back to the sheet.
    expect(state.air.map((move) => [move.id, move.to, move.wave])).toEqual([
      ['latte', 'wall', 0],
      [LOOSE[0], 'sheet', 1],
      [LOOSE[1], 'sheet', 2],
      [LOOSE[2], 'sheet', 3],
    ])
    // The wave lands in any order; nothing is said while any of it is in the air.
    for (const move of [...state.air].reverse().slice(0, 3)) {
      state = quiet(stickReducer(state, { type: 'land', n: move.n }))
      expect(state.said).toBe(before)
    }
    state = drain(state)
    expect(page(state)).toEqual(TODAY_START)
    for (const id of FIXED) expect(whereOf(state, id)).toBe('spot')
    expect(state.said).toMatchObject({ reset: true, added: [], removed: [], landed: TODAY_START })
    expect(isIdle(state)).toBe(true)
    expect(stickReducer(state, { type: 'reset' })).toBe(state)
  })

  it('has something to start over when only one of the two has moved', () => {
    let state = drain(drag(initialStickState, 'croissant', { x: 0.7, y: 0.3 }))
    expect(canReset(state)).toBe(true)
    state = drain(stickReducer(state, { type: 'reset' }))
    expect(whereOf(state, 'croissant')).toBe('spot')
    expect(state.said).toMatchObject({ reset: true, landed: TODAY_START })
  })

  it('brings home what was on its way when the day was started over', () => {
    let state = drain(stickReducer(initialStickState, tap('pancake')))
    state = run(state, tap('bacon'), tap('rice'))
    state = drag(state, 'croissant', { x: 0.9, y: 0.9 })
    state = stickReducer(state, { type: 'reset' })
    // Pancake was at rest and leaves in the wave; the three in the air are bound home already.
    expect(state.air.filter((move) => move.wave !== undefined).map((move) => move.id)).toEqual(['pancake'])
    for (const id of ['pancake', 'bacon', 'rice'] as const) expect(heading(state, id)).toBe('sheet')
    // Asked twice, it is the same: nothing more to do.
    expect(canReset(state)).toBe(false)
    expect(stickReducer(state, { type: 'reset' })).toBe(state)

    // Bacon lands, is pressed on, and goes straight back home.
    state = landOf(state, 'bacon')
    expect(page(state)).toContain('bacon')
    expect(statusOf(state, 'bacon')).toBe('air')
    state = drain(state)
    expect(page(state)).toEqual(TODAY_START)
    expect(whereOf(state, 'croissant')).toBe('spot')
    expect(state.said).toMatchObject({ reset: true, added: [] })
  })

  it('keeps a sticker tapped on while the day is being started over', () => {
    let state = drain(run(initialStickState, tap('pancake'), tap('bacon')))
    state = run(state, { type: 'reset' }, tap('cupcake'))
    expect(statusOf(state, 'cupcake')).toBe('air')
    state = drain(state)
    expect(page(state)).toEqual([...TODAY_START, 'cupcake'])
    expect(state.said).toMatchObject({ reset: true, added: ['cupcake'], removed: [] })
  })

  it.each([
    { first: 1, last: 25 },
    { first: 26, last: 50 },
    { first: 51, last: 75 },
    { first: 76, last: 100 },
  ])('agrees with the food table and the visitor after any sequence of taps, drags, landings and resets (seeds $first–$last)', ({ first, last }) => {
    for (let seed = first; seed <= last; seed += 1) {
      const random = seeded(seed)
      const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)]
      let state = initialStickState
      // What the visitor has asked for, kept apart from the reducer: where each food on the page lies.
      const wanted = new Map<FoodId, Where>(FIXED.map((id) => [id, 'spot']))
      let lastPressed: FoodId | null = null

      for (let step = 0; step < 80; step += 1) {
        const roll = random()
        const before = state
        if (roll < 0.36) {
          const id = pick(FOOD_ORDER)
          state = stickReducer(state, tap(id))
          // A tap is ignored only on one of the two, or on a sticker in the hand or the air.
          const spoken = FIXED.includes(id) || statusOf(before, id) === 'air' || statusOf(before, id) === 'hand'
          expect(state === before, `seed ${seed} step ${step} ${id}`).toBe(spoken)
          if (!spoken) {
            // And otherwise it is off at once.
            expect(statusOf(state, id)).toBe('air')
            if (wanted.has(id)) wanted.delete(id)
            else wanted.set(id, 'spot')
          }
        } else if (roll < 0.64) {
          // A touchdown: of something in the air, or (now and then) of a move that is not there.
          const n = state.air.length > 0 && random() < 0.9 ? pick(state.air).n : Math.floor(random() * 50)
          const move = state.air.find((candidate) => candidate.n === n)
          state = stickReducer(state, { type: 'land', n })
          if (move?.to === 'wall') lastPressed = move.id
        } else if (roll < 0.72) {
          state = quiet(state)
          if (state.air.length === 0) {
            // Quiet with the air clear: everything has been said, and the last word is the page as it is.
            expect(state.resetting).toBe(false)
            expect(sorted(state.said?.landed ?? FIXED)).toEqual(sorted(page(state)))
          } else {
            expect(state).toBe(before)
          }
        } else if (roll < 0.82) {
          state = stickReducer(state, { type: 'grab', id: pick(FOOD_ORDER) })
        } else if (roll < 0.94) {
          const id = state.held ?? pick(FOOD_ORDER)
          const at = { x: random(), y: random() }
          const on = pick<Release>([at, 'spot', 'sheet', null])
          state = stickReducer(state, { type: 'drop', id, on })
          if (state !== before) {
            if (on !== null && on !== 'sheet') wanted.set(id, on)
            else if (on === 'sheet' && !FIXED.includes(id)) wanted.delete(id)
          }
        } else {
          state = stickReducer(state, { type: 'reset' })
          if (state !== before) {
            for (const id of [...wanted.keys()]) {
              if (id === state.held) continue
              if (FIXED.includes(id)) wanted.set(id, 'spot')
              else wanted.delete(id)
            }
          }
        }

        checkInvariants(state)
        for (const id of LOOSE) expect(heading(state, id), `seed ${seed} step ${step} ${id}`).toBe(wanted.has(id) ? 'wall' : 'sheet')
        // The last sticker pressed on lies on top.
        if (lastPressed && state.landed !== before.landed && page(state).includes(lastPressed)) {
          expect(top(state), `seed ${seed} step ${step}`).toBe(lastPressed)
        }
        // A word is said only when the page is quiet, newer than the last, with the day as it then was.
        if (state.said !== before.said) {
          expect(roll >= 0.64 && roll < 0.72).toBe(true)
          expect(state.air).toEqual([])
          expect(state.said?.n).toBeGreaterThan(before.said?.n ?? 0)
          expect(state.said?.landed).toEqual(page(state))
        }
        lastPressed = null
      }

      // Let go over nothing, and let everything land: the page is exactly what was asked for.
      if (state.held) state = stickReducer(state, { type: 'drop', id: state.held, on: null })
      state = drain(state)
      checkInvariants(state)
      expect(isIdle(state)).toBe(true)
      expect(state.resetting).toBe(false)
      expect(sorted(state.said?.landed ?? FIXED), `seed ${seed}`).toEqual(sorted(page(state)))
      expect(new Map(state.landed.map((stuck) => [stuck.id, stuck.at])), `seed ${seed}`).toEqual(wanted)
      expect(dayTotals(page(state)), `seed ${seed}`).toEqual(sumOf(wanted.keys()))
    }
  })
})

describe('the live region', () => {
  const line = '1,240 left of 2,000'
  it('says one change as before, and a burst in one sentence', () => {
    expect(STICK_IT_ON.announce({ reset: false, added: ['Pancake'], removed: [] }, 760, line)).toBe(
      'Pancake added. Today is 760 kilocalories, 1,240 left of 2,000.',
    )
    expect(STICK_IT_ON.announce({ reset: false, added: [], removed: ['Pancake'] }, 760, line)).toBe(
      'Pancake removed. Today is 760 kilocalories, 1,240 left of 2,000.',
    )
    expect(STICK_IT_ON.announce({ reset: false, added: ['Pancake', 'Scrambled eggs', 'Rice'], removed: ['Cupcake'] }, 760, line)).toBe(
      'Pancake, scrambled eggs and rice added, cupcake removed. Today is 760 kilocalories, 1,240 left of 2,000.',
    )
    expect(STICK_IT_ON.announce({ reset: true, added: [], removed: [] }, 517, '1,483 left of 2,000')).toBe(
      'Day started over. Today is 517 kilocalories, 1,483 left of 2,000.',
    )
    expect(STICK_IT_ON.announce({ reset: true, added: ['Cupcake'], removed: [] }, 792, line)).toBe(
      'Day started over, cupcake added. Today is 792 kilocalories, 1,240 left of 2,000.',
    )
  })
})
