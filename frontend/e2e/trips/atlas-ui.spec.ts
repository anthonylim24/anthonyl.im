import { expect, test, type Page } from '@playwright/test'

const today = new Date('2026-12-15T12:00:00Z')
const lisbon = {
  id: 'lisbon', name: 'Lisbon', destinations: ['Lisbon, Portugal'], startDate: '2027-01-02', endDate: '2027-01-05',
  timezone: 'UTC', status: 'active', tags: [], collaborators: [], dayCount: 4, itemCount: 12, placeCount: 9,
  center: { lat: 38.7223, lng: -9.1393 }, points: [[-9.1393, 38.7223]], access: 'owner', updatedAt: today.toISOString(),
}

async function checkPaper(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  const issues = await page.locator('.trips-shell').evaluate(root => {
    const failures: string[] = []
    const palette = getComputedStyle(root)
    const probe = document.createElement('span')
    probe.style.transitionProperty = 'none'
    root.append(probe)
    function resolve(value: string) {
      probe.style.color = value
      return getComputedStyle(probe).color
    }
    const colors = new Set(['canvas', 'surface', 'raised', 'sunken', 'ink', 'ink-secondary', 'ink-tertiary', 'line',
      'line-strong', 'wash', 'danger', 'danger-soft'].map(key => resolve('var(--trips-' + key + ')')))
    for (const key of ['brand', 'brand-soft', 'brand-fill']) colors.add(resolve('var(--' + key + ')'))
    const paper = resolve('var(--trips-canvas)')
    const typefaces = [palette.fontFamily, palette.getPropertyValue('--trips-display'), palette.getPropertyValue('--trips-mono')]
      .map(font => font.split(',')[0].trim().replaceAll('"', ''))
    const corners = new Set(['0px', '4px', '6px', '8px', '10px', '12px', '14px', '16px', '22px', '32px', '50%', '999px', '9999px'])
    function luminance(color: string) {
      const [r, g, b] = color.match(/[0-9]+/g)!.map(value => {
        const v = Number(value) / 255
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    if (document.documentElement.scrollWidth > innerWidth) failures.push('horizontal overflow')
    for (const el of root.querySelectorAll<HTMLElement>('*')) {
      const box = el.getBoundingClientRect()
      if (box.width <= 1 || box.height <= 1 || el.closest('svg, [role="region"]:has(> .trips-map-canvas), .cl-userButton-root')) continue
      const css = getComputedStyle(el)
      const label = el.innerText?.trim().slice(0, 22) || el.tagName
      const report = (issue: string) => failures.push(label + ' — ' + issue)
      const font = css.fontFamily.split(',')[0]!.replaceAll('"', '')
      if (!typefaces.includes(font)) report(font)
      const swatches = new Set(colors)
      for (const key of ['--ta', '--ta-fill', '--ta-soft', '--ta-on']) {
        swatches.add(resolve(css.getPropertyValue(key)))
      }
      if (!swatches.has(css.color)) report('ink ' + css.color)
      const bg = css.backgroundColor
      if (bg !== 'rgba(0, 0, 0, 0)' && !swatches.has(bg)) report('surface ' + bg)
      if (!corners.has(css.borderTopLeftRadius)) report('radius ' + css.borderTopLeftRadius)
      if (css.boxShadow !== 'none' && !el.matches(':focus-within') && !el.closest('[role="dialog"]')) report('static shadow')
      if (el.matches('article') && ['3px', '4px'].includes(css.borderLeftWidth)) report('accent stripe')
      const text = [...el.childNodes].filter(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())
      if (!text.length) continue
      if (text.some(node => /\p{Extended_Pictographic}/u.test(node.textContent!))) report('emoji')
      if (css.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1) report('text clipped horizontally')
      if (css.overflowY !== 'visible' && el.scrollHeight > el.clientHeight + 1) report('text clipped vertically')
      let backdrop: Element | null = el
      while (backdrop && getComputedStyle(backdrop).backgroundColor === 'rgba(0, 0, 0, 0)') backdrop = backdrop.parentElement
      const a = luminance(css.color) + 0.05
      const b = luminance(backdrop ? getComputedStyle(backdrop).backgroundColor : paper) + 0.05
      if (Math.max(a, b) / Math.min(a, b) < (parseFloat(css.fontSize) >= 24 ? 3 : 4.5)) report('low contrast')
    }
    probe.remove()
    return [...new Set(failures)]
  })
  expect(issues).toEqual([])
}

test('phone preview frames both destinations clear of attribution', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/trips/new', { waitUntil: 'domcontentloaded' })
  const destination = page.getByRole('combobox', { name: 'Destinations' })
  await destination.fill('Lisbon')
  await page.getByRole('option', { name: /^Lisbon .*Portugal$/ }).first().click()
  const preview = page.getByRole('region', { name: /Map showing Lisbon/ })
  await expect(preview.getByRole('button', { name: 'Lisbon', exact: true })).toBeVisible()
  await destination.fill('Paris')
  await page.getByRole('option', { name: /^Paris .*France$/ }).first().click()
  await expect(preview).toHaveAccessibleName(/Lisbon, Paris/)
  await expect(preview.getByRole('button', { name: 'Lisbon', exact: true })).toHaveText('1')
  await expect(preview.getByRole('button', { name: 'Paris', exact: true })).toHaveText('2')
  await expect(page.locator('.trips-stop-number')).toHaveText(['1', '2'])
  const clearPins = () => preview.evaluate(map => {
    const bounds = map.getBoundingClientRect()
    const attribution = map.querySelector('.maplibregl-ctrl-attrib')?.getBoundingClientRect()
    if (!attribution) return 0
    return [...map.querySelectorAll('.atlas-pin')].filter(pin => {
      const dot = pin.getBoundingClientRect()
      return pin.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        dot.left >= bounds.left && dot.right <= bounds.right &&
        dot.top >= bounds.top && dot.bottom <= bounds.bottom &&
        (dot.bottom <= attribution.top || dot.left >= attribution.right)
    }).length
  })
  await expect.poll(clearPins).toBe(2)
  await preview.locator('.maplibregl-ctrl-attrib-button').click()
  await expect(preview.locator('.maplibregl-ctrl-attrib[open]')).toBeVisible()
  await expect.poll(clearPins).toBe(2)
  await page.getByRole('button', { name: 'Remove Lisbon' }).click()
  await expect(preview).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Map showing Paris' }).getByRole('button', { name: 'Paris' })).toHaveText('Paris')
})

for (const fallback of [false, true]) {
  test(`nearby cities keep distinct numbers on the ${fallback ? 'fallback' : 'live'} map`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    if (fallback) await page.addInitScript(() => Reflect.deleteProperty(window, 'WebGL2RenderingContext'))
    const cities = [
      { id: 1, name: 'Paris', latitude: 48.86, longitude: 2.35 },
      { id: 2, name: 'Versailles', latitude: 48.8, longitude: 2.13 },
      { id: 3, name: 'Lisbon', latitude: 38.72, longitude: -9.14 },
    ]
    await page.route('https://geocoding-api.open-meteo.com/**', route => {
      const query = new URL(route.request().url()).searchParams.get('name')
      return route.fulfill({ json: { results: cities.filter(city => city.name === query) } })
    })
    await page.goto('/trips/new', { waitUntil: 'domcontentloaded' })
    await page.addStyleTag({ content: 'html { font-size: 14px }' })
    for (const city of cities) {
      await page.getByRole('combobox', { name: 'Destinations' }).fill(city.name)
      await page.getByRole('option', { name: city.name }).first().click()
    }
    const map = page.getByRole('region', { name: 'Map showing Paris, Versailles, Lisbon' })
    // Even with small browser text, reserve five columns by three rows above the credits.
    await expect.poll(() => map.evaluate(el =>
      Math.floor(el.clientWidth / 24) * Math.floor((el.clientHeight - 56) / 24))).toBeGreaterThanOrEqual(15)
    const markers = map.locator(fallback ? 'svg g:has(text)' : '.atlas-pin')
    await expect(markers).toHaveText(['1', '2', '3'])
    const separated = () => markers.evaluateAll(pins => {
      const bounds = pins[0]?.closest('[role="region"]')?.getBoundingClientRect()
      if (!bounds || pins.length !== 3) return false
      const boxes = pins.map(pin => pin.getBoundingClientRect())
      return boxes.every((a, i) =>
        a.width >= 20 && a.height >= 20 &&
        a.left >= bounds.left && a.right <= bounds.right && a.top >= bounds.top && a.bottom <= bounds.bottom &&
        boxes.slice(i + 1).every(b => a.bottom <= b.top || b.bottom <= a.top || a.right <= b.left || b.right <= a.left))
    })
    await expect.poll(separated).toBe(true)
    if (fallback) {
      const matchesRoute = () => map.evaluate(region => {
        const route = region.querySelector('polyline')
        const badges = [...region.querySelectorAll<SVGGElement>('svg g:has(text)')]
        return route?.points.length === badges.length && badges.every((badge, i) => {
          const point = route.points.getItem(i)
          const center = badge.transform.baseVal.getItem(0).matrix
          return Math.hypot(center.e - point.x, center.f - point.y) < 0.1
        })
      })
      await expect.poll(matchesRoute).toBe(true)
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    if (!fallback) await expect(markers).toHaveText(cities.map(city => city.name))
    await expect.poll(separated).toBe(true)
  })
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe('Atlas ' + viewport.width, () => {
    test.use({ viewport, reducedMotion: 'reduce', serviceWorkers: 'block', timezoneId: 'UTC' })
    test('new trip fits all fields, length choices and submit in the first viewport', async ({ page }) => {
      await page.clock.setFixedTime(today)
      await page.goto('/trips/new', { waitUntil: 'domcontentloaded' })
      const destination = page.getByRole('combobox', { name: 'Destinations' })
      await expect(destination).toBeFocused({ timeout: 15000 })
      await expect(page.getByRole('button', { name: 'Create trip', exact: true })).toBeInViewport({ ratio: 1 })
      const draft = page.getByRole('switch', { name: /Draft the itinerary/ })
      await expect(draft).toBeInViewport({ ratio: 1 })
      await checkPaper(page)
      const choices = page.getByRole('group', { name: 'Trip length' }).getByRole('button')
      const rows = await choices.evaluateAll(items => items.map(item => item.getBoundingClientRect().top))
      expect(new Set(rows).size).toBe(1)
      const dates = page.getByRole('button', { name: /5 days.*Change dates/ })
      await expect(page.getByRole('region', { name: 'Dates · 2027' })).toBeVisible()
      await expect(dates).toBeVisible()
      await expect(dates).not.toContainText('5 days')
      await draft.click()
      const pace = page.getByRole('radio', { name: 'Balanced' })
      await expect(pace).toBeInViewport({ ratio: 1 })
      // Trial clicks also detect a sticky footer intercepting the visible option.
      await pace.click({ trial: true })
      await page.getByRole('button', { name: 'Create and draft itinerary' }).click()
      await expect(destination).toBeFocused()
      await expect(page.getByText('Add at least one place to plan around.')).toBeInViewport()
      await draft.click()
      await page.getByRole('button', { name: '1 week', exact: true }).click()
      await expect(page.getByRole('button', { name: /7 days.*Change dates/ })).toBeVisible()
      await destination.fill('서울에서시작하는아주긴여행'.repeat(5))
      // Commit the literal text without waiting for the geocoder.
      await destination.press('Escape')
      await destination.press('Enter')
      await expect(page.getByRole('button', { name: /Remove 서울/ })).toBeVisible()
      await checkPaper(page)
    })

    test('postcards keep the first destination and search in reach', async ({ page }) => {
      test.setTimeout(90_000)
      await page.clock.setFixedTime(today)
      await page.addInitScript(() => localStorage.setItem('korea-theme', 'light'))
      let trips = [lisbon]
      let unlock!: () => void
      const loading = new Promise<void>(resolve => { unlock = resolve })
      await page.route('**/api/trips', async route => {
        await loading
        await route.fulfill({ json: { trips } })
      })
      await page.goto('/trips', { waitUntil: 'domcontentloaded' })
      const heading = page.getByRole('heading', { name: 'Your trips', exact: true })
      await expect(page.getByRole('status', { name: 'Loading trips' })).toBeVisible({ timeout: 30000 })
      await expect(page.getByRole('heading', { name: 'Opening your trips' })).toBeHidden()
      await checkPaper(page)
      const before = await heading.boundingBox()
      unlock()
      const search = page.getByRole('searchbox', { name: 'Search trips' })
      await expect(search).toBeVisible()
      await checkPaper(page)
      expect(Math.abs((await heading.boundingBox())!.y - before!.y)).toBeLessThan(2)
      await expect(page.getByRole('heading', { name: 'Lisbon' })).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('/')
      await expect(search).toBeFocused()
      await expect(search.locator('..')).toHaveCSS('outline-style', 'solid')
      const name = '한국에서출발하는아주긴여행이름'.repeat(6)
      trips = [{ ...lisbon, name, destinations: [name] }]
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('heading', { name })).toBeVisible()
      await checkPaper(page)
      trips = []
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('heading', { name: 'A blank map.' })).toBeVisible()
      await checkPaper(page)
    })
  })
}
