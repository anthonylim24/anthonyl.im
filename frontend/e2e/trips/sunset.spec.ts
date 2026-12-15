import { test, expect, seedTrip, deleteTrip, place, readTrip } from './fixtures'

for (const width of [390, 1280]) {
  test(`Lisbon sunset stays in sync at ${width}px`, async ({ page, request }, info) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const date = '2026-12-15'
    await page.clock.setFixedTime(new Date(date + 'T16:05:00Z'))
    await page.route('https://api.open-meteo.com/**', route => route.fulfill({
      json: { daily: { time: [date], temperature_2m_max: [17], temperature_2m_min: [8], sunset: [date + 'T17:16'] } },
    }))
    const trip = await seedTrip(request, {
      name: 'Lisbon Long Weekend', destinations: ['Lisbon'], timezone: 'Europe/Lisbon',
      startDate: date, endDate: date, center: { lat: 38.72, lng: -9.14 },
      patch: t => ({ days: [{ ...t.days[0], city: 'Lisbon', items: [
        place('LX Factory', 38.7036, -9.1786, { time: '14:00' }),
        place('Miradouro da Graça', 38.7163, -9.1307, { time: '17:30', intent: 'sunset' }),
        place('Tasca do Chico', 38.7117, -9.1446, { time: '22:30' }),
      ] }] }),
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const move = button('Move visit to 4:55 PM')
    const day = '/trips/' + trip.id + '/day/' + trip.days[0].id
    try {
      await page.goto(day)
      await expect(move).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('Sunset · 5:16 PM', { exact: true })).toBeVisible()
      await move.scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath('atlas.png') })
      if (width === 1280) await move.click()
      await page.getByRole('link', { name: 'Overview', exact: true }).click()
      await button('Orbit experimental view').click()
      await button('Go').click()
      const brief = page.locator('.voy-sunset')
      await expect(brief).toContainText('Leave in 20 min', { timeout: 20_000 })
      await expect(brief).toContainText('Miradouro da Graça')
      await expect(brief).toContainText('Leave 4:25 PM')
      await expect(brief).toContainText('Arrive 4:55 PM')
      await expect(brief).toContainText('Sunset 5:16 PM')
      await expect(brief).toContainText('21 min before sunset')
      await expect(brief).toContainText('Tasca do Chico stays at 10:30 PM')
      await brief.scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath('orbit.png') })
      await button('+15').click()
      await expect(brief).toContainText('Leave 4:40 PM')
      await expect(brief).toContainText('Arrive 5:10 PM')
      await expect(brief).toContainText('6 min before sunset')
      await expect(button('Move visit to 5:10 PM')).toBeVisible()
      await button('+15').click()
      if (width === 390) await move.click()
      await expect(move).toHaveCount(0)
      await expect.poll(async () => (await readTrip(request, trip.id)).days[0].items.map(i => i.time))
        .toEqual(['14:00', '16:55', '22:30'])
      await page.getByRole('link', { name: 'Open day →' }).click()
      await button('Orbit experimental view').click()
      await expect(page.getByRole('region', { name: 'Day 1 plan' })).toContainText('Miradouro da Graça')
      await expect(page.getByText('Catch the sunset?')).toHaveCount(0)
    } finally {
      await deleteTrip(request, trip.id)
    }
  })
}
