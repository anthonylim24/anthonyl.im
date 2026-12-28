import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { onPainted, paintedAt, photoRoom, placeFor, whereabouts, WIDE, type Chapter } from '../chapters'
import { MENU, PHOTO_FOODS, SAMPLE_WEEKS, SECTION_IDS, WEEK_FOODS, type ChapterId } from '../content'
import { FOODS } from '../foods'
import { greeting, nearestHour, openingHour, skyInk, skyTime } from '../hours'
import scan from '../scan.manifest.json'
import { SCREENS } from '../screens'
import { pageAddress, sharePage } from '../share'
import { forgetVisit, keepVisit, lastVisit, readVisit, type Visit } from '../visit'

const onDisk = (path: string) => existsSync(resolve(process.cwd(), 'public', path.replace(/^\//, '')))

describe('the food', () => {
  it('has a picture and a relief on disk for every food the page can show', () => {
    for (const food of Object.values(FOODS)) {
      expect(onDisk(food.picture), food.picture).toBe(true)
      expect(onDisk(food.relief), food.relief).toBe(true)
    }
  })

  it('gives each meal of the sample weeks a food that exists, and no day the same food twice', () => {
    expect(WEEK_FOODS).toHaveLength(7)
    for (const day of WEEK_FOODS) {
      expect(new Set(day).size).toBe(3)
      for (const id of day) expect(FOODS[id]).toBeDefined()
    }
    for (const week of SAMPLE_WEEKS) {
      expect(week.kcal).toHaveLength(7)
      for (const id of week.foods) expect(FOODS[id]).toBeDefined()
    }
    for (const { id } of MENU) expect(FOODS[id]).toBeDefined()
  })

  it('names everything it cuts out of the photo, inside the photo', () => {
    const named = new Set(PHOTO_FOODS.map((f) => f.id))
    for (const { id, food, box: [left, top, right, bottom] } of scan) {
      expect(named.has(food)).toBe(true)
      expect(onDisk(`littlebite/scan/${id}.webp`) && onDisk(`littlebite/scan/${id}-relief.webp`)).toBe(true)
      expect(0 <= left && left < right && right <= 1 && 0 <= top && top < bottom && bottom <= 1).toBe(true)
    }
    expect(new Set(scan.map((f) => f.food))).toEqual(named)
  })
})

describe('screenshots', () => {
  it('shows only pictures that are there', () => {
    for (const { image } of SCREENS) {
      expect(onDisk(`littlebite/screens/${image.file}`) && onDisk(`littlebite/screens/${image.darkFile}`)).toBe(true)
      expect(image.alt).not.toBe('')
    }
  })
})

describe('the light', () => {
  it('has a painted still for every time of day, in both shapes', () => {
    for (let hour = 0; hour < 24; hour += 0.5) {
      for (const shape of ['wide', 'tall']) {
        for (const ext of ['avif', 'webp']) expect(onDisk(`littlebite/stills/${skyTime(openingHour(hour))}-${shape}.${ext}`)).toBe(true)
      }
    }
  })

  it('has stills for the rest of the page too', () => {
    for (const name of ['grown', 'asleep']) {
      for (const shape of ['wide', 'tall']) expect(onDisk(`littlebite/stills/${name}-${shape}.avif`) && onDisk(`littlebite/stills/${name}-${shape}.webp`)).toBe(true)
    }
  })

  it('keeps the opening out of the minutes when no ink reads on the sky', () => {
    for (let hour = 0; hour < 24; hour += 0.1) {
      const lit = openingHour(hour)
      expect(Math.abs(lit - hour)).toBeLessThanOrEqual(1.1)
      expect(lit <= 5 || lit >= 6.9).toBe(true)
      expect(lit <= 17.9 || lit >= 19.9).toBe(true)
      expect(skyInk(lit)).toBe(skyTime(lit) === 'night' ? '#FFF8EA' : '#10243F')
    }
  })

  it('goes round the clock the short way', () => {
    expect(nearestHour(22.5, 7)).toBe(31)
    expect(nearestHour(7, 22.5)).toBe(-1.5)
    expect(nearestHour(10, 17)).toBe(17)
  })

  it('greets for the hour', () => {
    expect(new Set([3, 8, 13, 19].map(greeting)).size).toBe(4)
    expect(greeting(23)).toBe(greeting(3))
    for (let hour = 0; hour < 11; hour += 0.1) {
      const lit = openingHour(hour)
      expect(greeting(lit) === greeting(8)).toBe(skyTime(lit) !== 'night')
    }
  })
})

describe('where the page is', () => {
  const chapters = [
    { id: 'hero' as const, top: 0, height: 800 },
    { id: 'photo' as const, top: 800, height: 1600 },
    { id: 'week' as const, top: 2400, height: 3200 },
  ]

  it('takes up a chapter once it fills half the screen, and measures how far through it is', () => {
    expect(whereabouts(chapters, 0, 800)).toEqual({ id: 'hero', index: 0, progress: 0 })
    expect(whereabouts(chapters, 399, 800)?.id).toBe('hero')
    expect(whereabouts(chapters, 400, 800)).toEqual({ id: 'photo', index: 1, progress: 0 })
    expect(whereabouts(chapters, 3600, 800)).toEqual({ id: 'week', index: 2, progress: 0.5 })
    expect(whereabouts(chapters, 9999, 800)?.progress).toBe(1)
    expect(whereabouts([], 0, 800)).toBeNull()
  })
})

describe('where the creature stands', () => {
  const ids = Object.keys(SECTION_IDS) as ChapterId[]
  const sizes = [[320, 568], [390, 750], [430, 860], [820, 1100], [960, 700], [1440, 900], [2560, 1300]]
  const panelFor = (w: number, h: number, id: ChapterId): Chapter['panel'] => {
    if (id === 'hero') return { left: 0, top: 54, width: w >= WIDE ? w * 0.48 : w, height: h * 0.32 }
    if (w >= WIDE) return { left: id === 'week' || id === 'grow' ? w * 0.58 - 60 : 60, top: 80, width: w * 0.4, height: h - 160 }
    return { left: 12, top: h * 0.45, width: w - 24, height: h * 0.55 - 12 }
  }

  it.each(sizes.filter(([w]) => w >= WIDE))('stands beside the screenshots on a %i × %i screen', (w, h) => {
    const width = Math.min(w * 0.66, 1080)
    const { x, R } = placeFor({ id: 'app', panel: { left: 48, top: 32, width, height: h - 64 } }, { width: w, height: h, canvas: h })
    expect(R).toBeGreaterThan(48)
    expect(x - R).toBeGreaterThan(48 + width)
    expect(x + R).toBeLessThan(w)
  })

  it.each(sizes)('keeps the whole face on a %i × %i screen, clear of the words', (w, h) => {
    for (const id of ids.filter((i) => i !== 'app')) {
      const panel = panelFor(w, h, id)
      const { x, y, R } = placeFor({ id, panel }, { width: w, height: h, canvas: h })
      expect(R).toBeGreaterThan(30)
      expect(x - R, id).toBeGreaterThanOrEqual(-1)
      expect(x + R, id).toBeLessThanOrEqual(w + 1)
      expect(y - R).toBeGreaterThan(-R * 0.4)
      if (id === 'grow') {
        expect(y - R * 3, 'the elder topknot at the top of a stretch').toBeGreaterThan(0)
        expect(x - R * 1.81, 'its arms as it dances').toBeGreaterThan(-1)
      }
      if (w >= WIDE) {
        const clear = panel.left + panel.width / 2 < w / 2 ? x - R - (panel.left + panel.width) : panel.left - x - R
        expect(clear, id).toBeGreaterThan(0)
      } else if (id !== 'hero') {
        expect(y + R * 0.9, id).toBeLessThanOrEqual(panel.top)
      }
    }
  })

  it('stands beside the words wherever the styles put them there, scrollbar or not', () => {
    const panel = { left: 47, top: 120, width: 414, height: 440 }
    const { x, R } = placeFor({ id: 'hero', panel }, { width: 945, height: 600, canvas: 600, wide: true })
    expect(x - R).toBeGreaterThan(panel.left + panel.width)
    expect(R).toBeGreaterThan(120)
  })

  it.each([[568, 320], [667, 375], [844, 390], [932, 430]])('stands beside the words on a phone on its side, %i × %i', (w, h) => {
    const screen = { width: w, height: h, canvas: h, wide: true, sideways: true }
    for (const id of ids) {
      const panel = id === 'hero' ? { left: 0, top: 58, width: w * 0.54, height: 260 } : { left: 20, top: 12, width: w * 0.54, height: 480 }
      const { x, y, R } = placeFor({ id, panel }, screen)
      expect(x - R - (panel.left + panel.width), id).toBeGreaterThan(0)
      expect(x - R * 1.3, id).toBeGreaterThan(-1)
      expect(x + R * 1.3, id).toBeLessThan(w + 1)
      expect(y - R * (id === 'grow' ? 3 : 1.75), id).toBeGreaterThan(0)
      expect(y + R * 1.3, id).toBeLessThanOrEqual(h)
    }
  })

  it('stands the photo on the screen, behind it', () => {
    for (const [w, h] of sizes) {
      const panel = panelFor(w, h, 'photo')
      const screen = { width: w, height: h, canvas: h }
      const place = placeFor({ id: 'photo', panel }, screen)
      const room = photoRoom({ panel }, place, screen, 4 / 3)
      expect(room.width).toBeGreaterThan(80)
      expect(room.x - room.width / 2).toBeGreaterThanOrEqual(0)
      expect(room.x + room.width / 2).toBeLessThanOrEqual(w)
      expect(room.y - room.width / (4 / 3) / 2).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('sharePage', () => {
  const data = { title: 'Little Bite', url: 'https://example.test/littlebite' }

  it('uses the share sheet where there is one, and copies nothing', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ share, writeText }, data)).toBe('shared')
    expect(share).toHaveBeenCalledWith(data)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('does nothing more when the visitor closes the sheet', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('closed'), { name: 'AbortError' }))
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ share, writeText }, data)).toBe('dismissed')
    expect(writeText).not.toHaveBeenCalled()
  })

  it('copies the address when the sheet refuses', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('no'), { name: 'NotAllowedError' }))
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ share, writeText }, data)).toBe('copied')
    expect(writeText).toHaveBeenCalledWith(data.url)
  })

  it('copies the address where there is no share sheet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    expect(await sharePage({ writeText }, data)).toBe('copied')
  })

  it('falls back to the old copy, and says so when nothing worked', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('blocked'))
    expect(await sharePage({ writeText, legacyCopy: () => true }, data)).toBe('copied')
    expect(await sharePage({ writeText, legacyCopy: () => false }, data)).toBe('failed')
    expect(await sharePage({}, data)).toBe('failed')
  })
})

describe('pageAddress', () => {
  it('drops the hash and the query', () => {
    expect(pageAddress({ origin: 'https://example.test', pathname: '/preview/pr/7/littlebite' })).toBe(
      'https://example.test/preview/pr/7/littlebite',
    )
  })
})

describe('coming back', () => {
  it('picks a visit up where it was left', () => {
    const visit = { y: 4200, fed: ['strawberry', 'donut'], tasted: ['eggs'], age: 1, wearable: 'hat' }
    expect(readVisit(JSON.stringify(visit))).toEqual({ ...visit, tasted: PHOTO_FOODS.map((f) => f.id) })
  })

  it('drops what the page no longer knows, and starts over from nonsense', () => {
    expect(readVisit(JSON.stringify({ y: -5, fed: ['gravel', 'taco', 7], tasted: ['spoon'], age: 9, wearable: 'cape' }))).toEqual({
      y: 0, fed: ['taco'], tasted: [], age: 3, wearable: 'scarf',
    })
    for (const raw of [null, '', '{', '[]', '{"y":"top"}']) expect(readVisit(raw)).toBeNull()
  })
})

describe('lastVisit', () => {
  it('resumes after Back or a reload, and starts a fresh arrival over', () => {
    const visit = { y: 900, fed: ['strawberry'], tasted: [], age: 3, wearable: 'scarf' } satisfies Visit
    keepVisit(visit)
    const arrived = vi.spyOn(performance, 'getEntriesByType')
    for (const [type, kept] of [['back_forward', visit], ['reload', visit], ['navigate', null]] as const) {
      arrived.mockReturnValue([{ type }] as unknown as PerformanceEntryList)
      expect(lastVisit()).toEqual(kept)
    }
    arrived.mockRestore()
    forgetVisit()
  })
})

describe('onPainted', () => {
  it('counts the body and the topknot, and not the sky beside it', () => {
    const nib = { x: 1066, y: 508, R: 239 }
    const { x, y, R } = nib
    const at = (across: number, up: number) => onPainted(nib, x + across * R, y - up * R)
    expect([at(0, 0), at(-1.15, -0.2), at(0.6, 1.05), at(-0.6, 1.05), at(0, 1.7)]).toEqual([true, true, true, true, true])
    expect([at(0.6, 1.3), at(-0.6, 1.3), at(0, 1.95), at(1.3, 0)]).toEqual([false, false, false, false])
  })
})

describe('paintedAt', () => {
  it('follows the still as it is scaled and cropped from the top', () => {
    const live = { x: 195, y: 602, R: 117 }
    expect(paintedAt({ width: 1440, height: 900 }, live)).toEqual({ x: 1066, y: 508, R: 239 })
    const { x, y, R } = paintedAt({ width: 2880, height: 900 }, live)
    expect([x, y, R]).toEqual([2132, 116, 478])
  })

  it('covers a phone on its side with the still, and puts its creature where the live one will be', () => {
    for (const [width, height] of [[568, 320], [667, 375], [844, 390], [932, 430]]) {
      const live = placeFor({ id: 'hero', panel: { left: 0, top: 58, width: width * 0.54, height: 260 } }, { width, height, canvas: height, wide: true, sideways: true })
      const { x, y, R } = paintedAt({ width, height, wide: true, sideways: true }, live)
      expect([x, y]).toEqual([live.x, live.y])
      expect(R / live.R).toBeLessThan(1.2)
      expect(x - R * 7).toBeLessThanOrEqual(0.01)
      expect(x + R * 2.75).toBeGreaterThanOrEqual(width - 0.01)
      expect(y - R * 2.5).toBeLessThanOrEqual(0.01)
      expect(y + R * 3).toBeGreaterThanOrEqual(height - 0.01)
    }
  })

  it('puts the phone still where the live creature will be, whatever the browser bars take', () => {
    for (const [width, height, canvas] of [[390, 844, 844], [393, 660, 745], [375, 640, 667], [430, 932, 932]]) {
      const live = placeFor({ id: 'hero', panel: { left: 16, top: 80, width: width - 32, height: 190 } }, { width, height, canvas })
      expect(paintedAt({ width, height: canvas }, live)).toEqual({ x: live.x, y: live.y, R: live.R })
    }
  })
})
