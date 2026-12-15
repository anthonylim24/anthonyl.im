import type { Locator, Page } from '@playwright/test'
import { deleteTrip, expect, place, seedTrip, test, type Trip } from './fixtures'

test.describe.configure({ timeout: 90_000 })

const korea = { lat: 37.5665, lng: 126.978 }
const longTitle = '서울의 오래된 시장과 골목을 천천히 둘러보는 여행 '.repeat(3).trim()
const longStop = '경복궁에서창덕궁까지이어지는오래된골목길'.repeat(5)
const spacedStop = '서울의 시장을 천천히 둘러보고 골목을 천천히 걸으며 공원을 천천히 산책하는 여행'
const longNote = '오래된 건축물을 천천히 둘러본 다음 시장에서 점심을 먹고 골목길을 산책합니다. '.repeat(3).trim()
const dayUrl = (trip: Trip, index = 0) => `/trips/${trip.id}/day/${trip.days[index].id}`

function dateAhead(days: number) {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

async function target44(locator: Locator) {
  await expect(locator).toBeVisible()
  const box = await locator.boundingBox()
  expect(box!.width).toBeGreaterThanOrEqual(44)
  expect(box!.height).toBeGreaterThanOrEqual(44)
}

test.describe('narrow touch itinerary', () => {
  test.use({ viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' })

  test('all Atlas overview tabs fit without swiping', async ({ page, request }) => {
    const trip = await seedTrip(request, { name: longTitle })
    try {
      await page.goto(`/trips/${trip.id}`)
      const list = page.getByRole('tablist', { name: 'Trip overview' })
      const tabs = list.getByRole('tab')
      await expect(tabs).toHaveCount(6)
      await page.evaluate(() => document.fonts.ready)
      expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
      for (const tab of await tabs.all()) await target44(tab)
      await tabs.first().press('End')
      await expect(tabs.last()).toBeFocused()
      await tabs.last().press('Enter')
      await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
    } finally {
      await deleteTrip(request, trip.id)
    }
  })

  test('reaches the last day of a 600-stop trip and wraps long Korean text', async ({ page, request }, info) => {
    await page.addInitScript(() => Reflect.deleteProperty(window, 'WebGL2RenderingContext'))
    const trip = await seedTrip(request, {
      destinations: ['서울', '부산'],
      center: korea,
      timezone: 'Asia/Seoul',
      startDate: '2025-10-01',
      endDate: '2025-10-30',
      patch: (trip) => ({
        days: trip.days.map((day, i) => ({
          ...day,
          title: longTitle,
          city: i < 18 ? '서울' : '부산',
          items: Array.from({ length: 20 }, (_, k) => place(
            i === 29 && k === 0 ? longStop : i === 29 && k === 1 ? spacedStop : `여행의 장소 ${i + 1}.${k + 1}`,
            (i < 18 ? korea.lat : 35.18) + Math.sin(k) * 0.02,
            (i < 18 ? korea.lng : 129.076) + Math.cos(k) * 0.02,
            i === 29 && k === 1 ? { notes: longNote } : {},
          )),
        })),
      }),
    })
    try {
      expect(trip.days.flatMap((day) => day.items)).toHaveLength(600)
      await page.goto(dayUrl(trip))
      const rail = page.getByRole('navigation', { name: 'Days' })
      const last = rail.getByRole('link', { name: /^Day 30,/ })
      await expect(rail.getByRole('link', { name: /^Day \d+,/ })).toHaveCount(30, { timeout: 20_000 })
      await target44(last)
      await last.tap()
      await expect(last).toHaveAttribute('aria-current', 'page')
      const plan = page.getByRole('region', { name: 'Day 30 plan' })
      const title = page.getByRole('textbox', { name: 'Day title' })
      const stop = plan.getByText(longStop, { exact: true })
      await expect(title).toHaveValue(longTitle)
      await expect(stop).toBeVisible()
      await expect(plan.getByText('여행의 장소 30.20', { exact: true })).toBeVisible()
      expect(await title.evaluate((el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))).toBeGreaterThan(2)
      expect(await stop.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return [...range.getClientRects()].length
      })).toBeGreaterThan(1)
      const spaced = plan.getByText(spacedStop, { exact: true })
      const notes = plan.getByText(longNote, { exact: true })
      await expect(spaced).toBeVisible()
      await expect(notes).toBeVisible()
      const wrapping = await spaced.evaluate((el) => {
        const node = el.firstChild!
        const range = document.createRange()
        range.selectNodeContents(el)
        const lines = range.getClientRects().length
        const words = [...(node.textContent ?? '').matchAll(/천천히/g)].map(({ index }) => {
          range.setStart(node, index!)
          range.setEnd(node, index! + '천천히'.length)
          return range.getClientRects().length
        })
        return { lines, words }
      })
      expect(wrapping.lines).toBeGreaterThan(1)
      expect(wrapping.words).toEqual([1, 1, 1])
      expect(await notes.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return range.getClientRects().length
      })).toBeGreaterThan(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
      await info.attach('narrow Korean itinerary', { body: await page.screenshot(), contentType: 'image/png' })
    } finally {
      await deleteTrip(request, trip.id)
    }
  })

  test('an unanswered weather archive does not move the plan under a touch', async ({ page, request }) => {
    let release!: () => void
    const response = new Promise<void>((resolve) => { release = resolve })
    await page.route('https://archive-api.open-meteo.com/**', async (route) => {
      await response
      await route.fulfill({ status: 429 })
    })
    const trip = await seedTrip(request, {
      center: korea,
      startDate: dateAhead(45),
      endDate: dateAhead(45),
      patch: (trip) => ({ days: [{ ...trip.days[0], items: [place('경복궁', korea.lat, korea.lng)] }] }),
    })
    try {
      await page.goto(dayUrl(trip))
      await expect(page.getByLabel('Loading weather')).toBeVisible()
      const plan = page.getByRole('region', { name: 'Day 1 plan' })
      await expect(plan).toBeVisible()
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      const top = () => plan.evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
      const loading = await top()
      release()
      await expect(page.getByText('Not available right now')).toBeVisible()
      expect(Math.abs((await top()) - loading)).toBeLessThanOrEqual(1)
    } finally {
      release()
      await deleteTrip(request, trip.id)
    }
  })

  test('keeps both lodging prompt actions visible on a narrow map', async ({ page, request }) => {
    await page.setViewportSize({ width: 320, height: 400 })
    await stubTiles(page)
    await page.route('**/api/places/search?*', (route) => route.fulfill({ json: { places: [] } }))
    await page.route('https://photon.komoot.io/api/**', (route) => route.fulfill({
      json: { features: [{
        geometry: { coordinates: [korea.lng, korea.lat] },
        properties: { name: 'Palace Hotel', osm_type: 'N', osm_id: 42, osm_key: 'tourism', osm_value: 'hotel' },
      }] },
    }))
    const trip = await seedTrip(request, {
      patch: (trip) => ({ days: trip.days.map((day, i) => ({
        ...day,
        items: i === 0 ? [place('Market', korea.lat, korea.lng)] : [],
      })) }),
    })
    try {
      await page.goto(dayUrl(trip))
      await page.getByRole('combobox', { name: 'Add a place, note or link' }).fill('Palace Hotel')
      await page.getByRole('option', { name: /Palace Hotel/, exact: false }).filter({ hasNotText: 'without a pin' }).first().tap()
      const adjust = page.getByRole('button', { name: 'Adjust plan' })
      const dismiss = page.getByRole('button', { name: 'Not now' })
      await expect(adjust).toBeVisible()
      await page.getByRole('radio', { name: 'Map' }).tap()
      await expect(adjust).toBeInViewport({ ratio: 1 })
      await expect(dismiss).toBeInViewport({ ratio: 1 })
      await dismiss.tap()
      await expect(adjust).toHaveCount(0)
    } finally {
      await deleteTrip(request, trip.id)
    }
  })
})

async function stubTiles(page: Page) {
  await page.route('https://tiles.openfreemap.org/planet', (route) => route.fulfill({
    json: { tilejson: '3.0.0', tiles: ['https://tiles.example.test/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 14 },
  }))
  await page.route('https://tiles.openfreemap.org/fonts/**', (route) => route.fulfill({ status: 204 }))
  await page.route('https://tiles.example.test/**', (route) => route.fulfill({ status: 204 }))
}

test('only mapped days have numbers and the hotel mark clears its stop number', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await stubTiles(page)
  const stay = place('Shinjuku Hotel', 35.6949, 139.7019, {
    kind: 'reservation',
    status: 'booked',
    reservation: { type: 'hotel', status: 'confirmed', endDate: '2027-03-03' },
  })
  const trip = await seedTrip(request, {
    patch: (trip) => ({
      days: trip.days.map((day, index) => index === 1 ? { ...day, items: [stay] } : day),
    }),
  })
  try {
    await page.goto(`/trips/${trip.id}`)
    const days = page.getByRole('region', { name: 'Day by day' })
    await expect(days.getByRole('img', { name: /on the map/ })).toHaveText(['2'])
    await days.getByRole('link').nth(1).click()
    const pin = page.locator('.atlas-pin__body:has(.atlas-pin__mark)')
    await expect(pin).toHaveText('1')
    const gap = await pin.evaluate(el =>
      el.getBoundingClientRect().top - el.querySelector('.atlas-pin__mark')!.getBoundingClientRect().bottom,
    )
    expect(gap).toBeGreaterThan(0)
  } finally {
    await deleteTrip(request, trip.id)
  }
})

test('the focused map keeps arrows, with 44px controls and no entrance fade in reduced motion', async ({ page, request }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await stubTiles(page)
  const trip = await seedTrip(request, {
    startDate: '2025-10-01',
    endDate: '2025-10-02',
    patch: (trip) => ({ days: trip.days.map((day) => ({ ...day, items: [place('Market', korea.lat, korea.lng)] })) }),
  })
  try {
    await page.goto(dayUrl(trip))
    const map = page.locator('.trips-map-canvas')
    const canvas = map.locator('canvas')
    const zoom = page.getByRole('button', { name: 'Zoom in' })
    for (const name of ['Zoom in', 'Zoom out', '3D tilt', 'Fit all stops']) {
      await target44(page.getByRole('button', { name }))
    }
    const transition = (el: Locator) => el.evaluate((node) => parseFloat(getComputedStyle(node).transitionDuration))
    expect(await transition(map)).toBeLessThan(0.001)
    expect(await transition(zoom)).toBeLessThan(0.001)
    await expect(canvas).toHaveAttribute('tabindex', '0')
    await canvas.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('region', { name: 'Day 1 plan' })).toBeVisible()
    await expect(canvas).toBeFocused()
    await expect(canvas).toHaveCSS('outline-style', 'solid')
    await info.attach('keyboard map focus', { body: await page.screenshot(), contentType: 'image/png' })
    await zoom.focus()
    const before = await map.getAttribute('data-camera')
    await page.keyboard.press('Enter')
    await expect(map).not.toHaveAttribute('data-camera', before ?? '')
    const pin = map.getByRole('button', { name: 'Market', exact: true })
    await pin.focus()
    await page.keyboard.press('Enter')
    const card = page.getByRole('complementary', { name: 'Selected place' })
    await expect(card).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0)
    await expect(pin).toBeFocused()
    await page.getByRole('link', { name: /^Day 1,/ }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('region', { name: 'Day 2 plan' })).toBeVisible()
  } finally {
    await deleteTrip(request, trip.id)
  }
})

test.describe('short landscape map', () => {
  test.use({ viewport: { width: 640, height: 320 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' })

  test('can tap the camera and wishlist controls with a long label and an Undo toast', async ({ page, request }) => {
    await stubTiles(page)
    const trip = await seedTrip(request, {
      startDate: '2025-10-01',
      endDate: '2025-10-01',
      patch: (trip) => ({
        days: trip.days.map((day) => ({
          ...day,
          city: '서울특별시 종로구 오래된 시장과 골목길 '.repeat(3).trim(),
          items: [place('Market', korea.lat, korea.lng)],
        })),
        ideas: [place('Palace', korea.lat, korea.lng)],
      }),
    })
    try {
      await page.goto(dayUrl(trip))
      await page.getByRole('button', { name: 'More for Market' }).tap({ timeout: 20_000 })
      await page.getByRole('menuitem', { name: 'Save for later' }).tap()
      const toast = page.getByRole('status').filter({ hasText: 'Saved “Market” for later' })
      await expect(toast.getByRole('button', { name: 'Undo' })).toBeVisible()
      await page.getByRole('radio', { name: 'Map' }).tap({ timeout: 20_000 })
      await expect(page.getByRole('button', { name: 'Fit all stops' })).toBeVisible()
      const camera = page.locator('.trips-map-canvas')
      const before = await camera.getAttribute('data-camera')
      await page.getByRole('button', { name: 'Zoom in', exact: true }).tap()
      await expect(camera).not.toHaveAttribute('data-camera', before ?? '')
      const wishlist = page.getByRole('button', { name: 'Wishlist places on the map: 2' })
      await target44(wishlist)
      const toastBox = await toast.boundingBox()
      const wishlistBox = await wishlist.boundingBox()
      expect(toastBox!.x + toastBox!.width).toBeLessThanOrEqual(wishlistBox!.x)
      await expect(wishlist).toHaveAttribute('aria-pressed', 'true')
      await wishlist.tap()
      await expect(wishlist).toHaveAttribute('aria-pressed', 'false')
      await expect(toast.getByRole('button', { name: 'Undo' })).toBeVisible()
    } finally {
      await deleteTrip(request, trip.id)
    }
  })
})
