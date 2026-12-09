import { describe, expect, it } from 'vitest'
import { WALL_SPOTS } from '../../../foundation/content'
import { cellScale } from '../../../foundation/dayMath'
import { FOOD_IDS, STICKERS } from '../../../foundation/stickers'
import { BAR, clampToWall, stageFloor, stageLayout, wallSize, type Box, type StageLayout } from '../stage'

/** The screens the stage is judged at, and the ones it must stay sane at. */
const JUDGED = [
  [1440, 900],
  [1280, 720],
  [390, 800],
] as const
const SANE = [
  [360, 640],
  [1920, 1080],
  [1024, 768],
  [768, 1024],
  [430, 932],
] as const

/** Every width from a small phone to a wide desktop, at heights from short to tall. */
const SWEEP: [number, number][] = []
for (let width = 320; width <= 2560; width += 37) {
  for (let height = 560; height <= 1440; height += 41) SWEEP.push([width, height])
}

const EPS = 0.5
const bottom = (box: Box) => box.y + box.height
const right = (box: Box) => box.x + box.width

function overlaps(a: Box, b: Box): boolean {
  return a.x < right(b) - EPS && b.x < right(a) - EPS && a.y < bottom(b) - EPS && b.y < bottom(a) - EPS
}

/** Each sticker on the wall as it lies: its die-cut at its spot, turned by its tilt. */
function wallStickers(layout: StageLayout): { id: string; box: Box }[] {
  const spots = layout.mode === 'side' ? WALL_SPOTS.large : WALL_SPOTS.small
  return spots.map((spot) => {
    const width = layout.base * cellScale(spot.id)
    const height = (width * STICKERS[spot.id].h) / STICKERS[spot.id].w
    const turn = (Math.abs(spot.tilt) * Math.PI) / 180
    const w = width * Math.cos(turn) + height * Math.sin(turn)
    const h = width * Math.sin(turn) + height * Math.cos(turn)
    const cx = layout.wall.x + spot.x * layout.wall.width
    const cy = layout.wall.y + spot.y * layout.wall.height
    return { id: spot.id, box: { x: cx - w / 2, y: cy - h / 2, width: w, height: h } }
  })
}

/** What holds at every size where the stage is no taller than the screen. */
function expectOneStage(width: number, height: number) {
  const layout = stageLayout(width, height)
  const at = `${width}×${height}`

  // One screen tall: the stage is the screen, and the field's edge lies inside it.
  expect(layout.height, at).toBe(height)
  expect(layout.edge, at).toBeGreaterThan(BAR)
  expect(layout.edge, at).toBeLessThan(layout.height)

  // The words sit under the bar, on the field, and the figure fits their width.
  expect(layout.words.y, at).toBeGreaterThanOrEqual(BAR)
  expect(bottom(layout.words), at).toBeLessThanOrEqual(layout.edge + EPS)
  expect(layout.figure * 2.2, at).toBeLessThanOrEqual(layout.words.width + EPS)

  // The field's edge crosses the wall.
  expect(layout.wall.y, at).toBeLessThan(layout.edge)
  expect(bottom(layout.wall), at).toBeGreaterThan(layout.edge)

  // The sheet lies on the paper, inside the stage, clear of the wall.
  expect(layout.tray.y, at).toBeGreaterThanOrEqual(layout.edge - EPS)
  expect(bottom(layout.tray), at).toBeLessThanOrEqual(layout.height + EPS)
  expect(overlaps(layout.tray, layout.wall), at).toBe(false)

  // Every sticker on the wall is on screen, under the bar, and off the words and the sheet.
  for (const { id, box } of wallStickers(layout)) {
    const where = `${at} ${id}`
    expect(box.x, where).toBeGreaterThanOrEqual(0)
    expect(right(box), where).toBeLessThanOrEqual(width)
    expect(box.y, where).toBeGreaterThanOrEqual(BAR)
    expect(bottom(box), where).toBeLessThanOrEqual(layout.height)
    if (layout.mode === 'side') expect(box.x, where).toBeGreaterThanOrEqual(right(layout.words))
    expect(overlaps(box, layout.tray), where).toBe(false)
  }

  // Cells are a thumb's size, and every cell and the reset lie inside the sheet.
  const { sheet } = layout
  expect(sheet.cell, at).toBeGreaterThanOrEqual(44)
  const rows = Math.ceil(7 / sheet.across)
  const lastRow = sheet.across === 7 ? 7 : 4
  expect(lastRow * sheet.cell + (lastRow - 1) * sheet.columnGap, at).toBeLessThanOrEqual(layout.tray.width + EPS)
  expect(sheet.cells.y + rows * (sheet.cell + sheet.caption) + (rows - 1) * sheet.rowGap, at).toBeLessThanOrEqual(layout.tray.height + EPS)
  expect(sheet.reset.height, at).toBeGreaterThanOrEqual(44)
  // As wide as "Start the day over" on one line.
  expect(sheet.reset.width, at).toBeGreaterThanOrEqual(184)
  expect(right(sheet.reset), at).toBeLessThanOrEqual(layout.tray.width + EPS)
  expect(bottom(sheet.reset), at).toBeLessThanOrEqual(layout.tray.height + EPS)
  return layout
}

/** A food's die-cut at a point of the wall, turned by its tilt, as a box on the stage. */
function stuckBox(layout: StageLayout, id: (typeof FOOD_IDS)[number], tilt: number, at: { x: number; y: number }): Box {
  const { width, height } = wallSize(layout, id)
  const turn = (Math.abs(tilt) * Math.PI) / 180
  const w = width * Math.cos(turn) + height * Math.sin(turn)
  const h = width * Math.sin(turn) + height * Math.cos(turn)
  const cx = layout.wall.x + at.x * layout.wall.width
  const cy = layout.wall.y + at.y * layout.wall.height
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h }
}

describe('clampToWall', () => {
  it('keeps a sticker let go of anywhere whole on the page, under the bar and off the words and the sheet', () => {
    const points = [-0.6, -0.1, 0, 0.2, 0.5, 0.8, 1, 1.1, 1.7]
    for (const [width, height] of [...JUDGED, ...SANE]) {
      const layout = stageLayout(width, height)
      for (const id of FOOD_IDS) {
        for (const x of points) {
          for (const y of points) {
            const box = stuckBox(layout, id, 8, clampToWall(layout, id, 8, { x, y }))
            const where = `${width}×${height} ${id} ${x},${y}`
            expect(box.x, where).toBeGreaterThanOrEqual(layout.wall.x - EPS)
            expect(right(box), where).toBeLessThanOrEqual(right(layout.wall) + EPS)
            expect(box.y, where).toBeGreaterThanOrEqual(layout.wall.y - EPS)
            expect(bottom(box), where).toBeLessThanOrEqual(bottom(layout.wall) + EPS)
            expect(box.y, where).toBeGreaterThanOrEqual(BAR)
            expect(overlaps(box, layout.words), where).toBe(false)
            expect(overlaps(box, layout.tray), where).toBe(false)
          }
        }
      }
    }
  })

  it('leaves a point that already fits where it is, and moves one that does not only as far as it must', () => {
    // Every composed spot already fits, so a sticker picked up and put back stays where it was.
    for (const [width, height] of [...JUDGED, ...SANE]) {
      const layout = stageLayout(width, height)
      for (const spot of layout.mode === 'side' ? WALL_SPOTS.large : WALL_SPOTS.small) {
        expect(clampToWall(layout, spot.id, spot.tilt, spot), `${width}×${height} ${spot.id}`).toEqual({ x: spot.x, y: spot.y })
      }
    }
    const layout = stageLayout(1440, 900)
    const edge = clampToWall(layout, 'latte', -4, { x: 1.4, y: 0.5 })
    expect(edge.y).toBe(0.5)
    expect(right(stuckBox(layout, 'latte', -4, edge))).toBeCloseTo(right(layout.wall), 6)
  })
})

describe('stageLayout', () => {
  it.each(JUDGED)('holds the whole stage in one screen at %i×%i', (width, height) => {
    expectOneStage(width, height)
  })

  it.each(SANE)('stays whole at %i×%i', (width, height) => {
    expectOneStage(width, height)
  })

  it('stays whole at every size the stage fits', () => {
    for (const [width, height] of SWEEP) {
      if (height >= stageFloor(width)) expectOneStage(width, height)
    }
  })

  it('fits a small phone without growing past the screen', () => {
    expect(stageFloor(360)).toBeLessThanOrEqual(640)
    expect(stageFloor(375)).toBeLessThanOrEqual(667)
  })

  it('grows only as far as it must on a screen too short for it', () => {
    const layout = stageLayout(1280, 400)
    expect(layout.height).toBe(stageFloor(1280))
    expect(layout.height).toBeGreaterThan(400)
    expect(bottom(layout.tray)).toBeLessThanOrEqual(layout.height + EPS)
  })

  it('puts the wall beside the words on a wide screen and under them on a phone', () => {
    const desk = stageLayout(1440, 900)
    expect(desk.mode).toBe('side')
    expect(desk.wall.x).toBeGreaterThanOrEqual(right(desk.words))

    const phone = stageLayout(390, 800)
    expect(phone.mode).toBe('stacked')
    expect(phone.wall.y).toBeGreaterThanOrEqual(bottom(phone.words))
    expect(phone.tray.y).toBeGreaterThanOrEqual(bottom(phone.wall))
  })

  it('gives the stickers room: bigger cells and a bigger wall as the screen grows', () => {
    const small = stageLayout(1280, 720)
    const large = stageLayout(1440, 900)
    expect(large.sheet.cell).toBeGreaterThanOrEqual(small.sheet.cell)
    expect(large.base).toBeGreaterThanOrEqual(small.base)
    expect(stageLayout(390, 800).sheet.cell).toBeGreaterThanOrEqual(64)
  })
})
