import { describe, expect, it } from 'vitest'
import { FOOD_ORDER, FOODS, GOALS, TODAY_START, WALL_SPOTS, sampleDays, sampleWeek } from '../content'
import { cellScale, dayTotals, goalLine, goalLineText, mealRows } from '../dayMath'
import { arcPoint, beats, springs, springsTimed } from '../motion'
import { FOOD_IDS, STICKERS, STREAK_IDS, stickerScale, stickerSide, stickerSrcSet } from '../stickers'
import { formatFigure } from '../figures'

describe('the sample day', () => {
  it('adds up as the direction says', () => {
    expect(dayTotals(TODAY_START).kcal).toBe(517)
    expect(dayTotals(FOOD_ORDER)).toEqual({ kcal: 2369, protein: 92, carbs: 276, fat: 98 })
    const days = sampleDays(new Date(2026, 11, 9))
    const sum = (key: 'today' | 'todayFull' | 'yesterday' | 'twoDaysAgo') =>
      dayTotals(days[key].meals.flatMap((meal) => meal.foods)).kcal
    expect(sum('today')).toBe(517)
    expect(sum('todayFull')).toBe(2369)
    expect(sum('yesterday')).toBe(1154)
    expect(sum('twoDaysAgo')).toBe(1743)
  })

  it('matches the meals, energy and rounded macros in both iPhone captures', () => {
    const { meals, goal } = sampleDays().yesterday
    expect(meals).toEqual([
      { name: 'Breakfast', foods: ['pancake', 'scrambled-eggs', 'bacon'] },
      { name: 'Dinner', foods: ['chicken-curry', 'rice'] },
    ])
    expect(meals.map((meal) => dayTotals(meal.foods).kcal)).toEqual([626, 528])
    const totals = dayTotals(meals.flatMap((meal) => meal.foods))
    expect(totals).toEqual({ kcal: 1154, protein: 51, carbs: 129, fat: 47 })
    expect(goalLineText(totals.kcal, goal)).toBe('846 left of 2,000')
    expect(sampleWeek().find((day) => day.key === 'yesterday')?.top).toBe('rice')
  })

  it('counts a food once however often it is listed, and ignores an unknown id', () => {
    expect(dayTotals(['croissant', 'croissant']).kcal).toBe(457)
    expect(dayTotals(['croissant', 'nothing' as never]).kcal).toBe(457)
    expect(dayTotals([])).toEqual({ kcal: 0, protein: 0, carbs: 0, fat: 0 })
  })

  it('names the days from the clock', () => {
    const days = sampleDays(new Date(2026, 11, 9)) // a Wednesday
    expect([days.today.weekday, days.yesterday.weekday, days.twoDaysAgo.weekday]).toEqual(['Wednesday', 'Tuesday', 'Monday'])
    expect([days.today.tone, days.yesterday.tone]).toEqual(['accent', 'ink'])
    const week = sampleWeek(new Date(2026, 11, 9), 'yesterday')
    expect(week.map((day) => day.numeral)).toEqual(['3', '4', '5', '6', '7', '8', '9'])
    expect(week.filter((day) => day.current).map((day) => day.key)).toEqual(['yesterday'])
    expect(week[week.length - 1].top).toBe('croissant')
  })

  it('agrees with the manifest the stickers were baked from', () => {
    for (const id of FOOD_IDS) {
      const meta = STICKERS[id]
      const food = FOODS[id]
      expect(meta, id).toBeDefined()
      expect([meta.name, meta.kcal, meta.protein, meta.carbs, meta.fat, meta.meal]).toEqual([
        food.name,
        food.kcal,
        food.protein,
        food.carbs,
        food.fat,
        food.meal,
      ])
    }
    for (const id of STREAK_IDS) expect(STICKERS[id], id).toBeDefined()
  })
})

describe('goalLine', () => {
  it('says what the figure counts toward on an empty day', () => {
    expect(goalLine(0, 2000)).toEqual({ rest: 'of 2,000 kcal' })
  })
  it('says what is left', () => {
    expect(goalLine(517, 2000)).toEqual({ rest: '1,483 left of 2,000' })
    expect(goalLine(457, 2000)).toEqual({ rest: '1,543 left of 2,000' })
    expect(goalLine(2000, 2000)).toEqual({ rest: '0 left of 2,000' })
  })
  it('says how far past the goal, the figure set apart', () => {
    expect(goalLine(2369, GOALS.kcal)).toEqual({ strong: '369 over', rest: 'the 2,000 kcal goal' })
    expect(goalLineText(2369, GOALS.kcal)).toBe('369 over the 2,000 kcal goal')
    expect(goalLineText(760, GOALS.kcal)).toBe('1,240 left of 2,000')
  })
  it('prints figures as the app does', () => {
    expect(formatFigure(1483)).toBe('1,483')
    expect(formatFigure(516.6)).toBe('517')
  })
})

describe('sticker sizes', () => {
  it('follows kilocalories between 0.8 and 1.25 of the base', () => {
    expect(stickerSide(250, 84)).toBe(84)
    expect(stickerSide(60, 100)).toBe(80)
    expect(stickerSide(457, 100)).toBe(125)
    expect(stickerSide(300, 100)).toBeCloseTo(109.54, 1)
  })
  it('lays the area out in the food’s own aspect', () => {
    for (const id of FOOD_IDS) {
      const meta = STICKERS[id]
      const width = stickerScale(id)
      const height = width / (meta.w / meta.h)
      expect(width * height, id).toBeCloseTo(stickerSide(meta.kcal ?? 0, 1) ** 2, 1)
      expect(cellScale(id) / (meta.w / meta.h), id).toBeLessThanOrEqual(1.2 + 1e-3)
      expect(cellScale(id), id).toBeLessThanOrEqual(width)
    }
  })
  it('names the baked files, honouring the formats flag', () => {
    const face = stickerSrcSet('croissant', 'face')
    expect(face.webp).toContain('/littlebite/stickers/croissant/face-320.webp')
    expect(face.webp).toContain('/littlebite/stickers/croissant/face-1040.webp')
    expect(face.webp.split(', ')).toHaveLength(STICKERS.croissant.widths.length)
    expect(face.png).toContain('/littlebite/stickers/croissant/face-320.png')
    expect(face.avif === undefined || face.avif.includes('face-1040.avif')).toBe(true)
    // The padded file is the die-cut box plus a tenth of the file on each side.
    expect(face.sizes).toEqual([400, 800, 1300])
    const lift = stickerSrcSet('croissant', 'lift')
    expect(lift.webp).toContain('/littlebite/stickers/croissant/lift-160.webp')
    expect(lift.avif).toBeUndefined()
    expect(lift.sizes).toEqual([200, 400, 650])
    expect(stickerSrcSet('streak-7', 'face').png).toContain('/stickers/streak-7/face-200.png')
  })
})

describe('the wall', () => {
  it('has one spot per food at each breakpoint, inside the box, with one tilt', () => {
    for (const spots of [WALL_SPOTS.small, WALL_SPOTS.large]) {
      expect([...spots.map((spot) => spot.id)].sort()).toEqual([...FOOD_IDS].sort())
      for (const spot of spots) {
        expect(spot.x).toBeGreaterThan(0)
        expect(spot.x).toBeLessThan(1)
        expect(spot.y).toBeGreaterThan(0)
        expect(spot.y).toBeLessThan(1)
        expect(spot.tilt).not.toBe(0)
        expect(Math.abs(spot.tilt)).toBeLessThanOrEqual(8)
      }
    }
    for (const spot of WALL_SPOTS.small) {
      expect(WALL_SPOTS.large.find((other) => other.id === spot.id)?.tilt).toBe(spot.tilt)
    }
  })
})

describe('mealRows', () => {
  it('takes the fewest rows and fills them evenly, longer rows first', () => {
    const sizes = (count: number) => mealRows(Array.from({ length: count }, (_, i) => i)).map((row) => row.length)
    expect(sizes(1)).toEqual([1])
    expect(sizes(2)).toEqual([2])
    expect(sizes(3)).toEqual([3])
    expect(sizes(4)).toEqual([2, 2])
    expect(sizes(5)).toEqual([3, 2])
    expect(sizes(7)).toEqual([3, 2, 2])
    expect(mealRows([1, 2, 3, 4, 5]).flat()).toEqual([1, 2, 3, 4, 5])
  })
})

describe('motion', () => {
  it('matches the app’s springs: stiffness (2π/d)², damping 4π(1 - b)/d', () => {
    for (const name of ['snappy', 'smooth', 'bouncy', 'gentle'] as const) {
      const { duration, bounce } = springsTimed[name]
      expect(springs[name].stiffness).toBeCloseTo((2 * Math.PI / duration) ** 2, -1)
      expect(Math.abs(springs[name].damping - (4 * Math.PI * (1 - bounce)) / duration)).toBeLessThan(0.3)
      expect(springs[name].mass).toBe(1)
    }
    expect(beats.flight).toEqual({ duration: 0.54, ease: [0.4, 0, 0.45, 1] })
    expect(beats.fade.duration).toBe(0.3)
  })

  it('flies an arc that starts and ends on its points and is lifted in between', () => {
    const from = { x: 0, y: 100 }
    const to = { x: 600, y: 100 }
    expect(arcPoint(from, to, 120, 0)).toEqual(from)
    expect(arcPoint(from, to, 120, 1)).toEqual(to)
    // A quadratic's middle is halfway between the chord and its control point.
    expect(arcPoint(from, to, 120, 0.5)).toEqual({ x: 300, y: 40 })
    expect(arcPoint(to, from, 120, 0.5)).toEqual({ x: 300, y: 40 })
    expect(arcPoint(from, to, 0, 0.25)).toEqual({ x: 150, y: 100 })
    // A vertical flight bows to the left, and a point is its own arc.
    expect(arcPoint({ x: 50, y: 0 }, { x: 50, y: 200 }, 60, 0.5)).toEqual({ x: 20, y: 100 })
    expect(arcPoint(from, from, 80, 0.5)).toEqual({ x: 0, y: 60 })
  })
})
