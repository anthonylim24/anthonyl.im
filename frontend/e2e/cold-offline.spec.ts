import { expect as baseExpect, test, seedTrip, patchTrip, deleteTrip, place, uniqueName } from './trips/fixtures'

const expect = baseExpect.configure({ timeout: 20_000 })
test.describe.configure({ timeout: 90_000 })

test.describe('Trips cold offline smoke (Service Worker + IndexedDB)', () => {
  test('opens a previously viewed trip and /trips index cold in a brand-new tab while offline', async ({
    context,
    page,
    request,
  }) => {
    const seeded = await seedTrip(request, { name: uniqueName('cold offline') })
    const stop = place('Meiji Jingu', 35.6764, 139.6993, { time: '09:00', notes: 'Forest shrine walk' })
    const trip = await patchTrip(request, seeded.id, {
      days: [{ ...seeded.days[0], items: [stop] }, ...seeded.days.slice(1)],
    })

    try {
      // 1. First visit installs and activates the real Service Worker (/sw.js).
      await page.goto('/trips')
      await expect(page.getByRole('heading', { name: trip.name })).toBeVisible()
      const controlled = await page.evaluate(async () => {
        if (!('serviceWorker' in navigator)) return false
        const reg = await navigator.serviceWorker.ready
        return Boolean(reg.active)
      })
      expect(controlled).toBe(true)

      // Reload /trips under the active SW so the SW caches the /trips route chunk and assets,
      // then open the trip so both the workspace chunk and IndexedDB trip copy are cached.
      await page.reload()
      await expect(page.getByRole('heading', { name: trip.name })).toBeVisible()
      await page.goto(`/trips/${trip.id}`)
      await expect(page.getByText('Meiji Jingu').first()).toBeVisible()

      // Wait for the debounced device-copy write (KEEP_COPY_MS = 1500ms) to land in IndexedDB.
      await expect
        .poll(async () =>
          page.evaluate(async (id) => {
            const dbs = await indexedDB.databases()
            if (!dbs.some((d) => d.name === 'trips-device')) return false
            return new Promise<boolean>((resolve) => {
              const req = indexedDB.open('trips-device')
              req.onerror = () => resolve(false)
              req.onsuccess = () => {
                const db = req.result
                if (!db.objectStoreNames.contains('kv')) {
                  db.close()
                  resolve(false)
                  return
                }
                const tx = db.transaction('kv', 'readonly')
                const all = tx.objectStore('kv').getAllKeys()
                all.onsuccess = () => {
                  const found = (all.result as string[]).some((k) => k.endsWith(`:trip:${id}`))
                  db.close()
                  resolve(found)
                }
                all.onerror = () => {
                  db.close()
                  resolve(false)
                }
              }
            })
          }, trip.id),
        )
        .toBe(true)

      // Close the online tab so the next navigation is genuinely cold.
      await page.close()

      // 2. Go completely offline and open a brand-new tab cold to /trips/<id>.
      await context.setOffline(true)
      const coldTripPage = await context.newPage()
      const pageErrors: string[] = []
      coldTripPage.on('pageerror', (err) => pageErrors.push(err.message))

      await coldTripPage.goto(`/trips/${trip.id}`, { waitUntil: 'domcontentloaded' })
      await expect(coldTripPage.getByRole('heading', { name: trip.name }).first()).toBeVisible()
      await expect(coldTripPage.getByText('Meiji Jingu').first()).toBeVisible()
      await expect(coldTripPage.getByRole('status').filter({ hasText: /offline|saved copy|device/i }).first()).toBeVisible()
      expect(pageErrors).toEqual([])

      // 3. Cold-load the /trips index while still offline.
      const coldIndexPage = await context.newPage()
      coldIndexPage.on('pageerror', (err) => pageErrors.push(err.message))
      await coldIndexPage.goto('/trips', { waitUntil: 'domcontentloaded' })
      await expect(coldIndexPage.getByRole('heading', { name: trip.name })).toBeVisible()
      expect(pageErrors).toEqual([])

      await coldTripPage.close()
      await coldIndexPage.close()
    } finally {
      await context.setOffline(false)
      await deleteTrip(request, trip.id)
    }
  })
})
