import type { Locator } from '@playwright/test'
import { deleteTrip, expect, place, seedTrip, test, type Trip } from './fixtures'

test.describe.configure({ timeout: 90_000 })

const korea = { lat: 37.5665, lng: 126.978 }
const longTitle = '서울의 오래된 시장과 골목을 천천히 둘러보는 여행 '.repeat(3).trim()
const longStop = '경복궁에서창덕궁까지이어지는오래된골목길'.repeat(5)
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
            i === 29 && k === 0 ? longStop : `여행의 장소 ${i + 1}.${k + 1}`,
            (i < 18 ? korea.lat : 35.18) + Math.sin(k) * 0.02,
            (i < 18 ? korea.lng : 129.076) + Math.cos(k) * 0.02,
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
})

test('the focused map keeps arrows, with 44px controls and no entrance fade in reduced motion', async ({ page, request }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('https://tiles.openfreemap.org/planet', (route) => route.fulfill({
    json: { tilejson: '3.0.0', tiles: ['https://tiles.example.test/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 14 },
  }))
  await page.route('https://tiles.openfreemap.org/fonts/**', (route) => route.fulfill({ status: 204 }))
  await page.route('https://tiles.example.test/**', (route) => route.fulfill({ status: 204 }))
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
    await page.getByRole('link', { name: /^Day 1,/ }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('region', { name: 'Day 2 plan' })).toBeVisible()
  } finally {
    await deleteTrip(request, trip.id)
  }
})
