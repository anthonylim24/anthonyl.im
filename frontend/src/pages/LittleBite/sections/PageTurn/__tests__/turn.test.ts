import { describe, expect, it } from 'vitest'
import { FOOD_ORDER, PAGE_TURN, TODAY_START, sampleDays, sampleWeek, visitorToday } from '../../../foundation/content'
import { dayTotals } from '../../../foundation/dayMath'
import {
  ANGLE_SWING,
  COMPLETE_DEPTH,
  FLICK,
  FOLD_ANGLE,
  INVITE_DEPTH,
  LET_GO_S,
  PAGE_COUNT,
  PAGE_KEYS,
  PHONE_MARGINS,
  PHONE_RESERVE,
  SWEEP_S,
  TURNED,
  WIDE_LEAST,
  WIDE_RESERVE,
  canTurn,
  completesTurn,
  dragDepth,
  dragFold,
  dragIntent,
  foldingPage,
  inviteCorner,
  isPageShown,
  leanFor,
  pointerVelocity,
  reachAt,
  restDepths,
  restOpacities,
  sheetSize,
  sweep,
  swipeShare,
  turnPlan,
  turnSpeed,
  turnedIndex,
} from '../turn'

const SHEET = { w: 300, h: 620 }
const CORNER = { x: 300, y: 620 }

describe('the days of the stack', () => {
  const now = new Date(2026, 11, 9)
  const days = sampleDays(now)

  it('is today in accent, then two days gone by in ink', () => {
    expect(PAGE_KEYS.map((key) => days[key].tone)).toEqual(['accent', 'ink', 'ink'])
  })

  it('prints 517, 1,154 and 1,743', () => {
    const kcal = PAGE_KEYS.map((key) =>
      dayTotals(key === 'today' ? TODAY_START : days[key].meals.flatMap((meal) => meal.foods)).kcal,
    )
    expect(kcal).toEqual([517, 1154, 1743])
  })

  it('prints the visitor’s day as today: its meals in the app’s order, each in landing order', () => {
    const today = visitorToday(now, ['croissant', 'latte', 'cupcake', 'rice', 'pancake', 'chicken-curry'])
    expect(today.meals).toEqual([
      { name: 'Breakfast', foods: ['croissant', 'latte', 'pancake'] },
      { name: 'Dinner', foods: ['rice', 'chicken-curry'] },
      { name: 'Snack', foods: ['cupcake'] },
    ])
    expect([today.key, today.tone, today.eyebrow, today.weekday]).toEqual(['today', 'accent', 'Today', 'Wednesday'])
    expect(visitorToday(now, TODAY_START).meals).toEqual(days.today.meals)
    const all = visitorToday(now, FOOD_ORDER)
    expect(dayTotals(all.meals.flatMap((meal) => meal.foods)).kcal).toBe(2369)
  })

  it('shows the visitor’s largest food as today in the week strip', () => {
    const top = (foods?: readonly (typeof FOOD_ORDER)[number][]) => sampleWeek(now, 'today', foods).find((day) => day.key === 'today')?.top
    expect(top(['latte', 'rice', 'cupcake'])).toBe('rice')
    expect(top(TODAY_START)).toBe('croissant')
    expect(sampleWeek(now, 'today', ['latte', 'rice']).filter((day) => day.key !== 'today')).toEqual(
      sampleWeek(now, 'today').filter((day) => day.key !== 'today'),
    )
  })

  it('marks each page’s own day in its week strip', () => {
    for (const key of PAGE_KEYS) {
      const current = sampleWeek(now, days[key].key).filter((day) => day.current)
      expect(current.map((day) => day.key)).toEqual([days[key].key])
    }
  })

  it('announces the day on show', () => {
    expect(PAGE_TURN.announce(days.yesterday.eyebrow, days.yesterday.weekday, 1154)).toBe('Yesterday, Tuesday. 1,154 kilocalories.')
  })

  it('names a day in the week strip as it reads', () => {
    expect(PAGE_TURN.dayLabel(days.yesterday.eyebrow, days.yesterday.weekday, '8')).toBe('Yesterday, Tuesday 8')
  })

  it('has a page for each of the last three days of the week strip, and none before', () => {
    const keys = new Set(PAGE_KEYS.map((key) => days[key].key))
    const week = sampleWeek(now)
    expect(week.slice(-3).every((day) => keys.has(day.key))).toBe(true)
    expect(week.slice(0, -3).some((day) => keys.has(day.key))).toBe(false)
  })
})

describe('which day is shown', () => {
  it('cannot go later than today or earlier than the last page', () => {
    expect(canTurn(0, -1)).toBe(false)
    expect(canTurn(0, 1)).toBe(true)
    expect(canTurn(PAGE_COUNT - 1, 1)).toBe(false)
    expect(canTurn(PAGE_COUNT - 1, -1)).toBe(true)
  })

  it('stays put at either end', () => {
    expect(turnedIndex(0, -1)).toBe(0)
    expect(turnedIndex(2, 1)).toBe(2)
    expect(turnedIndex(0, 1)).toBe(1)
    expect(turnedIndex(2, -1)).toBe(1)
  })

  it('walks there and back through every day', () => {
    let index = 0
    const seen = [index]
    for (const direction of [1, 1, 1, -1, -1, -1] as const) {
      index = turnedIndex(index, direction)
      seen.push(index)
    }
    expect(seen).toEqual([0, 1, 2, 2, 1, 0, 0])
  })

  it('folds the page on show going earlier and un-folds the one above it coming back', () => {
    expect(foldingPage(0, 1)).toBe(0)
    expect(foldingPage(1, 1)).toBe(1)
    expect(foldingPage(1, -1)).toBe(0)
    expect(foldingPage(2, -1)).toBe(1)
  })

  it('rests every page above the day on show folded away', () => {
    expect(restDepths(0)).toEqual([0, 0, 0])
    expect(restDepths(1)).toEqual([TURNED, 0, 0])
    expect(restDepths(2)).toEqual([TURNED, TURNED, 0])
    expect(restOpacities(1)).toEqual([0, 1, 1])
  })

  it('rests today’s corner a little lifted until the sheet is used, and only today’s', () => {
    expect(restDepths(0, true)).toEqual([INVITE_DEPTH, 0, 0])
    expect(restDepths(1, true)).toEqual([TURNED, 0, 0])
    expect(INVITE_DEPTH).toBeGreaterThan(0)
    expect(INVITE_DEPTH).toBeLessThan(0.15)
  })

  it('draws the top page and the one beneath it at rest', () => {
    expect([0, 1, 2].map((page) => isPageShown(page, 0, null))).toEqual([true, true, false])
    expect([0, 1, 2].map((page) => isPageShown(page, 2, null))).toEqual([false, false, true])
  })

  it('draws only the page in the hand and the page under it while one moves', () => {
    // Back from the last page to today in one turn: today comes down over two days ago.
    expect([0, 1, 2].map((page) => isPageShown(page, 0, turnPlan(2, 0)))).toEqual([true, false, true])
    expect([0, 1, 2].map((page) => isPageShown(page, 1, dragFold(1, 1)))).toEqual([false, true, true])
  })
})

describe('a turn by a button, a key or the week strip', () => {
  it('crosses the sheet in 0.8 to 0.9 seconds, then lets the page go', () => {
    expect(SWEEP_S).toBeGreaterThanOrEqual(0.8)
    expect(SWEEP_S).toBeLessThanOrEqual(0.9)
    const away = sweep(0, TURNED)
    expect(away.keyframes).toEqual([0, 1, TURNED])
    expect(away.duration).toBeCloseTo(SWEEP_S + LET_GO_S, 9)
    expect(away.times[1] * away.duration).toBeCloseTo(SWEEP_S, 9)
  })

  it('takes the page up, then lays it down across the sheet, coming back', () => {
    const back = sweep(TURNED, 0)
    expect(back.keyframes).toEqual([TURNED, 1, 0])
    expect((1 - back.times[1]) * back.duration).toBeCloseTo(SWEEP_S, 9)
  })

  it('keeps its pace from wherever the page is', () => {
    expect(sweep(INVITE_DEPTH, TURNED).duration).toBeCloseTo(SWEEP_S * (1 - INVITE_DEPTH) + LET_GO_S, 9)
    expect(sweep(0.5, 0)).toMatchObject({ keyframes: [0.5, 0], duration: SWEEP_S / 2 })
    expect(sweep(1.1, TURNED).keyframes).toEqual([1.1, TURNED])
    expect(sweep(0, 0).duration).toBe(0)
  })
})

describe('turning to any day', () => {
  it('moves one page, however far', () => {
    expect(turnPlan(0, 1)).toEqual({ page: 0, under: 1, target: TURNED })
    expect(turnPlan(0, 2)).toEqual({ page: 0, under: 2, target: TURNED })
    expect(turnPlan(1, 0)).toEqual({ page: 0, under: 1, target: 0 })
    expect(turnPlan(2, 0)).toEqual({ page: 0, under: 2, target: 0 })
    expect(turnPlan(2, 1)).toEqual({ page: 1, under: 2, target: 0 })
  })

  it('ends with the stack the day on show has, in either order', () => {
    for (const [from, to] of [
      [0, 2],
      [2, 0],
      [1, 2],
      [2, 1],
    ]) {
      const plan = turnPlan(from, to)
      // Every page but the moving one is laid at rest at once; the moving one ends on its target.
      const end = restDepths(to).map((depth, page) => (page === plan.page ? plan.target : depth))
      expect(end).toEqual(restDepths(to))
    }
  })

  it('drags the page on show going earlier and the page above it coming back', () => {
    expect(dragFold(0, 1)).toEqual({ page: foldingPage(0, 1), under: 1 })
    expect(dragFold(2, -1)).toEqual({ page: foldingPage(2, -1), under: 2 })
  })
})

describe('the sheet', () => {
  it('is 350 × 620 on a phone with room for it', () => {
    expect(sheetSize(390, 844)).toEqual({ w: 350, h: 620 })
    expect(sheetSize(390, 800)).toEqual({ w: 350, h: 620 })
  })

  it('shares one phone screen with its buttons, shortening down to 480', () => {
    for (const [width, height] of [
      [390, 664],
      [393, 659],
      [360, 640],
      [375, 667],
    ]) {
      const size = sheetSize(width, height)
      expect(size.h + PHONE_RESERVE).toBeLessThanOrEqual(height)
      expect(size.w + PHONE_MARGINS).toBeLessThanOrEqual(width)
      expect(size.h).toBeGreaterThanOrEqual(480)
    }
    expect(sheetSize(390, 500).h).toBe(480)
  })

  it('is as wide as columns 9 to 12 from 900px, as Scan’s page is, and held clear of the top bar in a shorter viewport', () => {
    // 1312px of content, 24px gutters: four columns and three gutters.
    expect(sheetSize(1440, 900)).toEqual({ w: 421, h: 695 })
    expect(sheetSize(1920, 1200)).toEqual({ w: 421, h: 695 })
    expect(sheetSize(1280, 720).h + WIDE_RESERVE).toBeLessThanOrEqual(720)
    expect(sheetSize(1280, 720).w).toBe(368)
    expect(sheetSize(1440, 400)).toEqual({ w: 421, h: 520 })
    // Four columns at 900px are narrower than a page can be.
    expect(sheetSize(900, 800)).toEqual({ w: WIDE_LEAST, h: 561 })
  })

  it('knows where the resting corner shows the page under it and where its flap lies', () => {
    for (const size of [SHEET, sheetSize(1440, 900)]) {
      const { under, flap } = inviteCorner(size)
      const span = reachAt(size, { x: 0, y: 0 })
      // The crease lies at the resting depth; the flap's tip is the corner mirrored over it.
      expect(reachAt(size, under[1]) / span).toBeCloseTo(INVITE_DEPTH, 5)
      expect(reachAt(size, under[2]) / span).toBeCloseTo(INVITE_DEPTH, 5)
      expect(reachAt(size, flap[2]) / span).toBeCloseTo(2 * INVITE_DEPTH, 5)
      expect(under[0]).toEqual({ x: size.w, y: size.h })
    }
  })
})

describe('starting a drag', () => {
  const rightThird = { x: 270, y: 400 }
  const leftThird = { x: 40, y: 400 }
  const middle = { x: 150, y: 400 }

  it('turns earlier on a sideways drag from the right third', () => {
    expect(dragIntent(SHEET, rightThird, { x: 255, y: 398 }, 'touch', 0)).toBe(1)
    expect(dragIntent(SHEET, rightThird, { x: 255, y: 398 }, 'mouse', 0)).toBe(1)
  })

  it('waits for the pointer to travel', () => {
    expect(dragIntent(SHEET, rightThird, { x: 266, y: 400 }, 'touch', 0)).toBeNull()
  })

  it('leaves a finger moving mostly up or down to the page’s scroll', () => {
    expect(dragIntent(SHEET, rightThird, { x: 258, y: 340 }, 'touch', 0)).toBeNull()
    expect(dragIntent(SHEET, rightThird, { x: 268, y: 520 }, 'touch', 0)).toBeNull()
  })

  it('lets a mouse pull the corner up along the fold', () => {
    expect(dragIntent(SHEET, { x: 290, y: 610 }, { x: 284, y: 590 }, 'mouse', 0)).toBe(1)
  })

  it('turns from anywhere on the sheet, either way', () => {
    expect(dragIntent(SHEET, middle, { x: 100, y: 400 }, 'touch', 1)).toBe(1)
    expect(dragIntent(SHEET, middle, { x: 200, y: 400 }, 'touch', 1)).toBe(-1)
    expect(dragIntent(SHEET, { x: 150, y: 600 }, { x: 120, y: 590 }, 'touch', 0)).toBe(1)
    expect(dragIntent(SHEET, { x: 150, y: 40 }, { x: 175, y: 50 }, 'mouse', 2)).toBe(-1)
  })

  it('does nothing toward a day that has no page', () => {
    expect(dragIntent(SHEET, rightThird, { x: 295, y: 400 }, 'touch', 0)).toBeNull()
    expect(dragIntent(SHEET, middle, { x: 100, y: 400 }, 'touch', PAGE_COUNT - 1)).toBeNull()
  })

  it('lets only a mouse pull the corner up; a finger going up scrolls', () => {
    expect(dragIntent(SHEET, { x: 290, y: 610 }, { x: 286, y: 580 }, 'mouse', 0)).toBe(1)
    expect(dragIntent(SHEET, { x: 290, y: 610 }, { x: 286, y: 580 }, 'touch', 0)).toBeNull()
  })

  it('brings a later day back from the left third, but never past today', () => {
    expect(dragIntent(SHEET, leftThird, { x: 60, y: 402 }, 'touch', 1)).toBe(-1)
    expect(dragIntent(SHEET, leftThird, { x: 60, y: 402 }, 'touch', 0)).toBeNull()
  })

  it('has nothing earlier than the last page', () => {
    expect(dragIntent(SHEET, rightThird, { x: 240, y: 400 }, 'touch', PAGE_COUNT - 1)).toBeNull()
  })
})

describe('the fold under a dragging pointer', () => {
  it('measures reach from the lower right corner along the fold normal', () => {
    expect(reachAt(SHEET, CORNER)).toBeCloseTo(0)
    const rad = (FOLD_ANGLE * Math.PI) / 180
    expect(reachAt(SHEET, { x: 0, y: 0 })).toBeCloseTo(300 * Math.cos(rad) + 620 * Math.sin(rad))
  })

  it('keeps the crease under a finger that took the corner, 1:1', () => {
    const span = reachAt(SHEET, { x: 0, y: 0 })
    for (const point of [
      { x: 250, y: 560 },
      { x: 150, y: 400 },
      { x: 40, y: 120 },
    ]) {
      expect(dragDepth(SHEET, CORNER, point, 1)).toBeCloseTo(reachAt(SHEET, point) / span)
    }
  })

  it('does not jump when the page is taken away from the corner', () => {
    const start = { x: 270, y: 300 }
    expect(dragDepth(SHEET, start, start, 1)).toBe(0)
    expect(dragDepth(SHEET, start, { x: 262, y: 300 }, 1)).toBeLessThan(0.03)
  })

  it('has the crease under the finger once it has travelled', () => {
    const start = { x: 270, y: 300 }
    const point = { x: 60, y: 260 }
    expect(dragDepth(SHEET, start, point, 1)).toBeCloseTo(reachAt(SHEET, point) / reachAt(SHEET, { x: 0, y: 0 }))
  })

  it('only deepens as the pointer travels toward the turn', () => {
    const start = { x: 280, y: 330 }
    let last = -1
    for (let x = 280; x >= 0; x -= 10) {
      const depth = dragDepth(SHEET, start, { x, y: 330 }, 1)
      expect(depth).toBeGreaterThanOrEqual(last)
      last = depth
    }
  })

  it('never leaves 0..TURNED', () => {
    for (const point of [
      { x: 900, y: 900 },
      { x: -900, y: -900 },
    ]) {
      for (const direction of [1, -1] as const) {
        const depth = dragDepth(SHEET, { x: 270, y: 300 }, point, direction)
        expect(depth).toBeGreaterThanOrEqual(0)
        expect(depth).toBeLessThanOrEqual(TURNED)
      }
    }
  })

  it('starts from a corner that rests lifted, and only deepens', () => {
    const start = { x: 280, y: 330 }
    expect(dragDepth(SHEET, start, start, 1, INVITE_DEPTH)).toBeCloseTo(INVITE_DEPTH)
    let last = INVITE_DEPTH
    for (let x = 280; x >= -200; x -= 20) {
      const depth = dragDepth(SHEET, start, { x, y: 330 }, 1, INVITE_DEPTH)
      expect(depth).toBeGreaterThanOrEqual(last - 1e-9)
      expect(depth).toBeLessThanOrEqual(TURNED)
      last = depth
    }
  })

  it('un-folds from turned, without a jump, to the finger', () => {
    const start = { x: 30, y: 400 }
    expect(dragDepth(SHEET, start, start, -1)).toBe(TURNED)
    const point = { x: 260, y: 520 }
    expect(dragDepth(SHEET, start, point, -1)).toBeCloseTo(reachAt(SHEET, point) / reachAt(SHEET, { x: 0, y: 0 }))
  })
})

describe('letting go', () => {
  it('completes past the threshold and lays back under it', () => {
    expect(completesTurn(COMPLETE_DEPTH + 0.01, 1, 0)).toBe(true)
    expect(completesTurn(COMPLETE_DEPTH - 0.01, 1, 0)).toBe(false)
    expect(completesTurn(COMPLETE_DEPTH, 1, 0)).toBe(false)
  })

  it('completes on a fast flick toward the turn, however shallow', () => {
    expect(completesTurn(0.05, 1, FLICK + 1)).toBe(true)
    expect(completesTurn(0.05, 1, FLICK)).toBe(false)
  })

  it('lays back on a fast flick the other way, however deep', () => {
    expect(completesTurn(0.9, 1, -FLICK - 1)).toBe(false)
  })

  it('completes a swipe that crossed a third of the sheet, however low it ran', () => {
    const start = { x: 270, y: 600 }
    const point = { x: 150, y: 604 }
    const depth = dragDepth(SHEET, start, point, 1)
    // Low on the page the crease is still near the corner...
    expect(depth).toBeLessThan(COMPLETE_DEPTH)
    // ...but the finger has gone 40 percent of the way.
    expect(swipeShare(SHEET, start, point, 1)).toBeCloseTo(0.4, 6)
    expect(completesTurn(depth, 1, 0, swipeShare(SHEET, start, point, 1))).toBe(true)
    expect(completesTurn(depth, 1, 0, swipeShare(SHEET, start, { x: 200, y: 600 }, 1))).toBe(false)
  })

  it('measures the share of the sheet crossed toward the turn only', () => {
    expect(swipeShare(SHEET, { x: 100, y: 0 }, { x: 250, y: 0 }, -1)).toBeCloseTo(0.5, 6)
    expect(swipeShare(SHEET, { x: 100, y: 0 }, { x: 250, y: 0 }, 1)).toBe(0)
  })

  it('measures a page coming back from where it lay turned', () => {
    expect(completesTurn(TURNED - COMPLETE_DEPTH - 0.01, -1, 0)).toBe(true)
    expect(completesTurn(TURNED - 0.1, -1, 0)).toBe(false)
    expect(completesTurn(TURNED - 0.05, -1, FLICK + 1)).toBe(true)
  })

  it('reads speed from the recent samples only', () => {
    const samples = [
      { x: 300, y: 0, t: 0 },
      { x: 200, y: 0, t: 500 },
      { x: 150, y: 0, t: 550 },
    ]
    expect(pointerVelocity(samples)).toEqual({ x: -1000, y: 0 })
    expect(pointerVelocity([])).toEqual({ x: 0, y: 0 })
    // A finger that stopped before lifting has no speed.
    expect(pointerVelocity([...samples, { x: 150, y: 0, t: 900 }])).toEqual({ x: 0, y: 0 })
  })

  it('counts speed toward the turn as positive in both directions', () => {
    expect(turnSpeed(SHEET, { x: -1000, y: 0 }, 1)).toBeGreaterThan(FLICK)
    expect(turnSpeed(SHEET, { x: -1000, y: 0 }, -1)).toBeLessThan(-FLICK)
    expect(turnSpeed(SHEET, { x: 1000, y: 0 }, -1)).toBeGreaterThan(FLICK)
  })

  it('counts a level flick in full', () => {
    expect(turnSpeed(SHEET, { x: -600, y: 0 }, 1)).toBe(600)
    expect(turnSpeed(SHEET, { x: -300, y: -800 }, 1)).toBeGreaterThan(600)
  })
})

describe('the crease’s lean', () => {
  it('is the fold angle at rest and stays within its swing', () => {
    expect(leanFor(0)).toBe(FOLD_ANGLE)
    expect(leanFor(100)).toBe(FOLD_ANGLE - ANGLE_SWING)
    expect(leanFor(-100)).toBe(FOLD_ANGLE + ANGLE_SWING)
  })
})
