import { readFile } from 'node:fs/promises'
import { DEV_BEARER, deleteTrip, expect, note, place, readTrip, seedTrip, test } from './fixtures'

test.describe('Orbit journey', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('trips-orbit', 'on'))
  })

  test('keeps the seven calendar columns independently tappable on a narrow phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 })
    await page.goto('/trips/new')
    await page.getByRole('combobox', { name: 'Destinations' }).fill('Lisbon')
    await page.getByRole('option', { name: /^Lisbon Lisbon District, Portugal$/ }).click()
    const field = page.getByRole('combobox', { name: 'Destinations' })
    await expect(field).toBeFocused()
    expect(await field.evaluate(input => input.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: /Change dates/ }).click()
    const calendar = page.getByRole('dialog', { name: /Choose dates/i })
    await expect(calendar).toBeVisible()
    const days = calendar.locator('[data-day]')
    await expect(days.first()).toBeVisible()
    const boxes = await days.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()))
    for (const [i, box] of boxes.entries()) {
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(box.left).toBeGreaterThanOrEqual(0)
      expect(box.right).toBeLessThanOrEqual(320)
      if (i && box.top === boxes[i - 1].top) expect(box.left).toBeGreaterThanOrEqual(boxes[i - 1].right)
    }
    await days.first().click()
    await days.first().press('ArrowRight')
    await expect(days.nth(1)).toBeFocused()
    await days.nth(1).press('Enter')
    await expect(calendar).toBeHidden()
  })

  test('keeps the selected date clear of the day rail fade', async ({ page, request }) => {
    const trip = await seedTrip(request, { startDate: '2026-12-10', endDate: '2026-12-14' })
    try {
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 })
        await page.goto(`/trips/${trip.id}/day/${trip.days[0].id}`)
        const rail = page.locator('.orbit-day-scroll')
        await expect(rail.getByRole('link')).toHaveCount(5)
        const rows = await rail.getByRole('link').evaluateAll(links => links.map(link => link.getBoundingClientRect().top))
        expect(new Set(rows).size).toBe(1)
        await rail.getByRole('link', { name: /^Day 5,/ }).click()
        const selected = rail.locator('[aria-current="page"] .orbit-day-link')
        await expect(selected).toContainText('Dec 14')
        await page.evaluate(() => document.fonts.ready)
        await expect.poll(() => rail.evaluate(scroller => {
          const date = scroller.querySelector('[aria-current="page"] .orbit-day-link')!.getBoundingClientRect()
          const bounds = scroller.getBoundingClientRect()
          const atEnd = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 1
          const fade = atEnd ? 0 : parseFloat(getComputedStyle(scroller).scrollPaddingInlineEnd)
          return date.left >= bounds.left && date.right <= bounds.right - fade
        })).toBe(true)
      }
    } finally {
      await deleteTrip(request, trip.id)
    }
  })

  test('keeps keyboard focus on a dial stop when an earlier neighbor returns', async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const trip = await seedTrip(request, {
      patch: trip => ({
        days: trip.days.map((day, i) => i ? day : { ...day, items: [
          place('Bakery', 38.71, -9.14, { time: '08:40' }),
          place('Castle', 38.72, -9.13, { time: '09:10' }),
          place('Garden', 38.73, -9.12, { time: '14:45' }),
        ] }),
      }),
    })
    try {
      await page.goto(`/trips/${trip.id}?experience=go`)
      await page.getByRole('button', { name: 'Time travel', exact: true }).click()
      const clock = page.getByRole('slider', { name: 'Time travel' })
      await clock.press('End')
      await page.getByRole('button', { name: 'Previous timed stop' }).click()
      await expect(clock).toHaveAttribute('aria-valuetext', '14:45')
      const castle = page.getByRole('button', { name: 'Jump to Castle · 09:10' })
      await castle.press('Enter')
      await expect(clock).toHaveAttribute('aria-valuetext', '09:10')
      await expect(castle).toBeFocused()
    } finally {
      await deleteTrip(request, trip.id)
    }
  })

  test('builds a trip step by step and keeps edits when revisiting dates', async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/trips/new')
    const next = page.getByRole('button', { name: 'Continue', exact: true })
    await next.click()
    await expect(page.getByText('Add at least one place to plan around.')).toBeVisible()
    await page.getByRole('combobox', { name: 'Destinations' }).fill('Lisbon')
    await page.getByRole('option', { name: /^Lisbon Lisbon District, Portugal$/ }).click()
    await next.click()
    await page.getByRole('button', { name: '1 week' }).click()
    await next.click()
    const title = page.getByRole('textbox', { name: /^Name/ })
    await title.fill('A week in Lisbon')
    await page.getByRole('button', { name: 'Suggest an itinerary' }).click()
    await page.getByRole('button', { name: 'Plan myself' }).click()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page.getByRole('button', { name: '1 week' })).toHaveAttribute('aria-pressed', 'true')
    await next.click()
    await expect(title).toHaveValue('A week in Lisbon')
    const created = page.waitForResponse(r => new URL(r.url()).pathname === '/api/trips' && r.status() === 201)
    await page.getByRole('button', { name: 'Create trip', exact: true }).click()
    const { trip } = await (await created).json()
    try {
      await expect(page.getByRole('textbox', { name: 'Trip name' })).toHaveValue('A week in Lisbon')
      expect((await readTrip(request, trip.id)).days).toHaveLength(7)
    } finally {
      await deleteTrip(request, trip.id)
    }
  })

  test('edits a stop alongside the map and returns to the schedule', async ({ page, request }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const trip = await seedTrip(request, {
      patch: trip => ({ days: trip.days.map((day, i) => i ? day : { ...day, items: [place('Castle', 38.71, -9.13)] }) }),
    })
    try {
      await page.goto(`/trips/${trip.id}/day/${trip.days[0].id}`)
      await page.getByRole('button', { name: /^Castle/ }).first().click()
      const editor = page.getByRole('dialog', { name: /Edit stop/ })
      await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Castle tour')
      await editor.getByRole('button', { name: 'Add status' }).click()
      await expect(editor.getByRole('combobox', { name: 'Status' })).toBeVisible()
      await editor.getByRole('button', { name: 'Done' }).click()
      await expect(editor).toBeHidden()
      await expect.poll(async () => (await readTrip(request, trip.id)).days[0].items[0]?.title).toBe('Castle tour')
    } finally {
      await deleteTrip(request, trip.id)
    }
  })

  test('downloads a day postcard with a private caption without editing the trip', async ({ page, request }) => {
    const trip = await seedTrip(request)
    try {
      await page.goto(`/trips/${trip.id}`)
      await page.getByRole('button', { name: 'More trip options' }).click()
      await page.getByRole('menuitem', { name: 'Make a postcard' }).click()
      const studio = page.getByRole('dialog', { name: 'Make a postcard' })
      await studio.getByRole('combobox', { name: 'Illustration' }).click()
      await page.getByRole('option', { name: /^Day 2/ }).click()
      await studio.getByRole('textbox', { name: 'Caption' }).fill('See you next summer')
      await studio.getByRole('checkbox', { name: 'Include dates' }).check()
      await expect(studio.getByRole('img')).toHaveAccessibleName(/See you next summer.*2027/)
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        studio.getByRole('button', { name: 'Save PNG' }).click(),
      ])
      expect(download.suggestedFilename()).toBe('orbit-day-2.png')
      const png = await readFile(await download.path())
      expect(png.readUInt32BE(16)).toBe(1800)
      expect(png.readUInt32BE(20)).toBe(1200)
      expect((await readTrip(request, trip.id)).updatedAt).toBe(trip.updatedAt)
    } finally {
      await deleteTrip(request, trip.id)
    }
  })

  for (const width of [390, 1366]) {
    test(`filters days, traces a route across days and opens the selected stop at ${width}px`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 860 })
      const trip = await seedTrip(request, {
        patch: trip => ({
          ideas: [place('Viewpoint', 38.7, -9.15)],
          days: trip.days.map((day, i) => ({
            ...day,
            title: i === 0 ? 'Alfama from above and the old town' : day.title,
            items: i === 0 ? [place('Castle', 38.71, -9.13), note('Buy tickets')] :
              i === 1 ? [place('Tower', 38.69, -9.21)] : [],
          })),
        }),
      })
      try {
        await page.goto(`/trips/${trip.id}`)
        const search = page.getByRole('searchbox', { name: 'Find a day or stop' })
        await search.fill('tickets')
        const days = page.getByRole('navigation', { name: 'Days' })
        await expect(days.getByRole('article')).toHaveCount(1)
        await expect(days.getByText('Buy tickets')).toBeVisible()
        await page.getByRole('button', { name: 'Clear search' }).click()
        await expect(days.getByRole('article')).toHaveCount(trip.days.length)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        await page.getByRole('button', { name: 'Trace route', exact: true }).click()
        const card = page.getByRole('complementary', { name: 'Selected place' })
        await expect(card.getByRole('heading', { name: 'Castle' })).toBeVisible()
        const wishlist = page.getByRole('button', { name: /Wishlist places on the map/ })
        await expect(wishlist).toBeVisible()
        await expect.poll(() => wishlist.evaluate(button => {
          const { left, top, height } = button.getBoundingClientRect()
          return button.contains(document.elementFromPoint(left + 12, top + height / 2))
        })).toBe(true)
        const slider = card.getByRole('slider')
        await slider.press('End')
        await expect(card.getByRole('heading', { name: 'Tower' })).toBeVisible()
        await card.getByRole('button', { name: 'Previous stop' }).click()
        await expect(slider).toHaveValue('1')
        await card.getByRole('button', { name: 'Next stop' }).click()
        await card.getByRole('link', { name: 'Open day 2' }).click()
        await expect(page).toHaveURL(new RegExp('/day/' + trip.days[1].id + '#item-'))
      } finally {
        await deleteTrip(request, trip.id)
      }
    })
  }

  test('compares days with gaps, collisions and overnight stops, then starts a new plan', async ({ page, request }) => {
    const trip = await seedTrip(request, {
      patch: trip => ({
        days: [
          { ...trip.days[0], items: [
            place('Market', 38.71, -9.13, { time: '09:00', endTime: '10:00' }),
            place('Picnic', 38.71, -9.13, { time: '12:00', endTime: '13:00' }),
          ] },
          { ...trip.days[1], items: [
            place('Dinner', 38.7, -9.1, { time: '21:00', endTime: '23:00' }),
            place('Music', 38.7, -9.1, { time: '22:30', endTime: '01:00' }),
          ] },
          ...trip.days.slice(2),
        ],
      }),
    })
    try {
      await page.goto(`/trips/${trip.id}`)
      await page.getByRole('button', { name: 'Compare pace' }).click()
      const days = page.getByRole('navigation', { name: 'Days' })
      await expect(days.getByText(/2 h.*free/)).toBeVisible()
      await expect(days.getByText('Overlaps Dinner')).toBeVisible()
      await expect(days.getByText(/1:00 AM \(\+1\)/)).toBeVisible()
      await expect(days.getByText('No timed stops').first()).toBeVisible()
      await page.getByRole('button', { name: 'Day cards' }).click()
      await days.getByRole('link', { name: 'Add to day 3', exact: true }).click()
      await expect(page.getByRole('combobox', { name: 'Add a place, note or link' })).toBeFocused()
    } finally {
      await deleteTrip(request, trip.id)
    }
  })
})

test.describe('Orbit experiences', () => {
  for (const width of [390, 1440]) {
    test(`moves an idea, votes, replans and records the journey at ${width}px`, async ({page,request})=>{
      test.setTimeout(90_000)
      await page.setViewportSize({width,height:860})
      await page.emulateMedia({reducedMotion:'reduce'})
      await page.addInitScript(()=>localStorage.setItem('trips-orbit','on'))
      const trip = await seedTrip(request, {
        patch: t => ({
          days: t.days.map((day,i)=>i ? day : {...day,items:[place('Sunrise walk',38.71,-9.14,{time:'09:00',endTime:'09:30'})]}),
          ideas: [place('Garden view',38.71,-9.141)],
        }),
      })
      const button=(name:string)=>page.getByRole('button',{name,exact:true})
      try {
        await page.goto('/trips/'+trip.id)
        await button('Dream').click()
        await button('Together').click()
        const heart=button('Vote for Garden view')
        await heart.click()
        await expect(page.getByText('1 here now')).toBeVisible()
        await expect(heart).toHaveAttribute('aria-pressed','true')
        await button('Canvas').click()
        await page.getByRole('button',{name:/place Garden view/i}).click()
        await button('Move here').first().click()
        await expect.poll(async ()=>(await readTrip(request,trip.id)).days[0].items.length).toBe(2)
        await button('Go').click()
        await button('Time travel').click()
        const clock = page.getByRole('slider', { name: 'Time travel' })
        await clock.press('Home')
        await expect(clock).toHaveAttribute('aria-valuetext', '00:00')
        await clock.press('End')
        await expect(clock).toHaveAttribute('aria-valuetext', '23:59')
        await button('Previous timed stop').click()
        await clock.press('ArrowRight')
        await expect(clock).toHaveAttribute('aria-valuetext', '09:01')
        await button('Jump to Sunrise walk · 09:00').click()
        await expect(clock).toHaveValue('540')
        await button('Replan').click()
        await button('Apply new times').click()
        await expect.poll(async ()=>(await readTrip(request,trip.id)).days[0].items[0]?.time).toBe('09:30')
        await button('Relive').click()
        await page.getByRole('region',{name:'Trip journal'}).getByRole('textbox').fill('A brilliant morning.')
        await expect.poll(async ()=>(await readTrip(request,trip.id)).days[0].journal).toBe('A brilliant morning.')
        await button('Film').click()
        await expect(page.getByRole('slider',{name:'Film scene'})).toBeVisible()
        await expect(page.getByRole('region',{name:'Trip film'})).toHaveAttribute('data-playing','false')
        await button('Plan').click()
        await expect(page.getByRole('searchbox',{name:'Find a day or stop'})).toBeVisible()
      } finally { await deleteTrip(request,trip.id) }
    })
  }
})

test('Orbit experiences restore private travel style, journal photos and a day link across reloads', async ({page,request}) => {
  test.setTimeout(90_000)
  const id = 'dev-orbit-' + Date.now()
  const headers = { Authorization: 'Bearer ' + DEV_BEARER + ':' + id }
  const created = await request.post('/api/trips', {headers, data:{
    name:'Porto', destinations:['Porto'], timezone:'Europe/Lisbon', startDate:'2027-03-01', endDate:'2027-03-03',
  }})
  expect(created.ok()).toBeTruthy()
  const {trip} = await created.json()
  const button = (name:string) => page.getByRole('button',{name,exact:true})
  await page.addInitScript(user=>{
    sessionStorage.setItem('trips:dev-user',JSON.stringify({id:user,name:'Test'}))
    localStorage.setItem('trips-orbit','on')
  },id)
  try {
    await page.goto('/trips/'+trip.id+'?experience=dream&tool=travel-style')
    await button('Early mornings').click()
    await button('Late starts').click()
    await expect(button('Early mornings')).toHaveAttribute('aria-pressed','false')
    await button('Art').click()
    await button('Save travel style').click()
    await expect(page.getByText('Saved to your account')).toBeVisible()
    await page.evaluate(user=>localStorage.removeItem('orbit-tastes:'+user),id)
    await page.reload()
    await expect(button('Art')).toHaveAttribute('aria-pressed','true')
    await button('Go').click()
    await button('Time travel').click()
    const day = page.getByRole('button',{name:/Day 2 /i})
    await day.click()
    await expect(page).toHaveURL(/date=2027-03-02/)
    await page.reload()
    await expect(day).toHaveAttribute('aria-pressed','true',{timeout:15000})
    await button('Relive').click()
    await page.locator('.reel-upload input[type=file]').setInputFiles('public/apple-touch-icon-trips.png')
    await button('Sync to my account').click()
    await expect(button('Delete account copy')).toBeVisible()
    await button('View browser copy').click()
    await button('Remove photo').click()
    await button('Confirm').click()
    await expect(button('Add browser copy')).toBeVisible()
    await page.reload()
    await expect(page.getByAltText('Your day photograph')).toBeVisible()
    await expect(page.locator('.reel-frame.ph-no-capture img[alt="Your day photograph"]')).toBeVisible()
    await button('Film').click()
    await expect(page.locator('.reel-plate.ph-no-capture img[alt="Your day photograph"]')).toBeVisible()
    await button('Dream').click()
    await page.getByLabel('Local inspiration photos').setInputFiles('public/apple-touch-icon-trips.png')
    await expect(page.locator('.dream-photos.ph-no-capture img').first()).toBeVisible()
    await button('Relive').click()
    await button('Delete account copy').click()
    await button('Confirm').click()
    await expect(button('Add photo')).toBeVisible()
  } finally {
    await request.delete('/api/trips/'+trip.id,{headers})
  }
})

test('Orbit Wallet opens saved email locally and waits for review', async ({page,request}) => {
  const trip = await seedTrip(request)
  const calls: string[] = []
  page.on('request', req => {
    if (/bookings\/parse|track-this-email/.test(req.url())) calls.push(req.url())
  })
  try {
    await page.setViewportSize({width:390,height:844})
    await page.addInitScript(()=>localStorage.setItem('trips-orbit','on'))
    await page.goto('/trips/'+trip.id+'?experience=go&tool=wallet')
    await page.getByRole('button',{name:'Import confirmations'}).click()
    const dialog = page.getByRole('dialog',{name:'Import confirmations'})
    const text = dialog.getByLabel('Confirmation email or page')
    await text.fill('Train to Porto')
    await dialog.locator('input[type=file]').setInputFiles({
      name:'demo.eml',mimeType:'message/rfc822',buffer:Buffer.from([
        'Subject: Flight receipt','To: secret@example.com','Content-Type: text/html; charset=utf-8','',
        '<img src="https://example.org/track-this-email"><p>Departure at 09:45</p>',
      ].join('\r\n')),
    })
    await expect(text).toHaveValue('Train to Porto\n\nFlight receipt\n\nDeparture at 09:45')
    const dataTransfer = await page.evaluateHandle(() => {
      const transfer = new DataTransfer()
      transfer.items.add(new File(['Arrival at 12:30'], 'arrival.txt', { type: 'text/plain' }))
      return transfer
    })
    await dialog.getByRole('button', { name: 'Open email or text file' }).dispatchEvent('drop', { dataTransfer })
    await expect(text).toHaveValue('Train to Porto\n\nFlight receipt\n\nDeparture at 09:45\n\nArrival at 12:30')
    await expect(dialog.getByRole('button',{name:'Extract bookings'})).toBeEnabled()
    expect(calls).toEqual([])
    await dialog.getByRole('button',{name:'Cancel'}).click()
    await expect(dialog).not.toBeVisible()
  } finally { await deleteTrip(request,trip.id) }
})

test('Orbit experiences keeps GPS local across chapters, pauses, persists and clears it', async ({ page, request }) => {
  const id = 'dev-orbit-trail-' + Date.now()
  const headers = { Authorization: 'Bearer ' + DEV_BEARER + ':' + id }
  const created = await request.post('/api/trips', { headers, data: {
    name: 'Oslo', destinations: ['Oslo'], timezone: 'Europe/Oslo', startDate: '2027-03-01', endDate: '2027-03-03',
  } })
  expect(created.ok()).toBeTruthy()
  const { trip } = await created.json()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const leaked: string[] = []
  page.on('request', req => {
    if (/59\.9123456|10\.7987654/.test(req.url() + (req.postData() ?? ''))) leaked.push(req.url())
  })
  await page.addInitScript(user => {
    sessionStorage.setItem('trips:dev-user', JSON.stringify({ id: user, name: 'Test' }))
    localStorage.setItem('trips-orbit', 'on')
    let count = 0
    Object.defineProperty(navigator, 'geolocation', { value: {
      watchPosition(emit: PositionCallback) {
        document.documentElement.dataset.watches = String(++count)
        return window.setTimeout(() => emit({
          coords: { latitude: 59.9123456, longitude: 10.7987654, accuracy: 6 },
          timestamp: Date.now(),
        } as GeolocationPosition), 20)
      },
      clearWatch(watch: number) { window.clearTimeout(watch) },
    } })
  }, id)
  try {
    await page.goto('/trips/' + trip.id + '?experience=relive&tool=history')
    await button('Record path').click()
    await expect(page.locator('html')).not.toHaveAttribute('data-watches', '1')
    await button('Start recording').click()
    const marker = page.getByRole('slider', { name: 'History position' })
    await expect(marker).toBeVisible()
    await button('Pause GPS').click()
    await button('Resume GPS').click()
    await expect(page.locator('html')).toHaveAttribute('data-watches', '2')
    await button('Plan').click()
    await expect(page.getByRole('searchbox', { name: 'Find a day or stop' })).toBeVisible()
    await button('Stop GPS').click()
    await button('Relive').click()
    await button('History').click()
    await page.reload()
    await expect(marker).toBeVisible()
    await expect(button('Stop GPS')).toHaveCount(0)
    await button('Clear history').click()
    await button('Delete history').click()
    await expect(page.getByText('History cleared from this browser.')).toBeVisible()
    await page.reload()
    await expect(button('Record path')).toBeEnabled()
    await expect(marker).toHaveCount(0)
    expect(leaked).toEqual([])
  } finally { await request.delete('/api/trips/' + trip.id, { headers }) }
})

test('Orbit Wallet syncs headers, opens only the chosen message and revokes access', async ({page, request}) => {
  test.skip(!!process.env.E2E_BASE_URL, 'Requires the test-only Google client ID')
  const trip = await seedTrip(request)
  const calls: string[] = []
  const button = (name: string) => page.getByRole('button', {name, exact:true})
  try {
    await page.addInitScript(() => localStorage.setItem('trips-orbit', 'on'))
    await page.route('https://accounts.google.com/**', route => {
      calls.push('identity')
      return route.fulfill({contentType:'application/javascript', body:`
        window.google = {accounts:{oauth2:{
          initTokenClient: config => ({requestAccessToken: () => config.callback({
            access_token: 'fixture-only', scope: config.scope, expires_in: 3600
          })}),
          revoke: (token, done) => done({successful: token === 'fixture-only'})
        }}}
      `})
    })
    await page.route('https://gmail.googleapis.com/**', route => {
      const url = new URL(route.request().url())
      const format = url.searchParams.get('format') ?? 'list'
      calls.push(format)
      expect(route.request().headers().authorization).toBe('Bearer fixture-only')
      expect(url.href).not.toContain('fixture-only')
      const payload = format === 'metadata'
        ? { headers: [{name:'Subject', value:'Osaka hotel reservation'}] }
        : { mimeType:'text/html', body:{ data:Buffer.from('<p>Osaka · 9 AM</p><img src="https://tracker.invalid/pixel">').toString('base64url') } }
      return route.fulfill({json:format === 'list' ? {messages:[{id:'sample'}]} : {id:'sample',payload}})
    })
    await page.route('https://tracker.invalid/**', route => { calls.push('tracker'); return route.abort() })
    await page.goto('/trips/'+trip.id+'?experience=go&tool=wallet')
    await expect(button('Set up Gmail sync')).toBeVisible()
    expect(calls).toEqual([])
    await button('Set up Gmail sync').click()
    await expect(button('Choose Google account')).toBeEnabled()
    expect(calls).toEqual(['identity'])
    await button('Choose Google account').click()
    await expect(page.getByText('Osaka hotel reservation')).toBeVisible()
    expect(calls).toEqual(['identity','list','metadata'])
    await button('Review').click()
    await expect(page.getByLabel('Confirmation email or page')).toHaveValue('Osaka · 9 AM')
    await button('Cancel').click()
    await button('Disconnect and revoke').click()
    await expect(page.getByText(/Access revoked/)).toBeVisible()
    await expect(page.getByText('Osaka hotel reservation')).toHaveCount(0)
    await button('Import confirmations').click()
    await expect(page.getByLabel('Confirmation email or page')).toHaveValue('')
    expect(calls).toEqual(['identity','list','metadata','full'])
  } finally { await deleteTrip(request,trip.id) }
})

test('Orbit Wallet tracks a saved flight on request and omits private details', async ({page, request}) => {
  const date = new Date().toISOString().slice(0,10)
  const trip = await seedTrip(request, {
    startDate:date, endDate:date,
    patch: t => ({days:t.days.map(day=>({...day,items:[note('Tokyo to Osaka',{
      kind:'reservation', status:'booked', reservation:{type:'flight', status:'confirmed', number:'JL 101', seat:'12A', from:'HND', to:'ITM'},
    })]}))}),
  })
  const calls: unknown[] = []
  try {
    await page.setViewportSize({width:390,height:844})
    await page.addInitScript(() => localStorage.setItem('trips-orbit', 'on'))
    await page.route('**/api/trips/*/flight-status', route => {
      calls.push(route.request().postDataJSON())
      return route.fulfill({json:{flight:{status:'active',checked:Date.now(),
        departure:{code:'HND',gate:'19'},arrival:{code:'ITM',delay:12},
      }}})
    })
    await page.goto('/trips/'+trip.id+'?experience=go&tool=wallet')
    const track = page.getByRole('button',{name:'Track flight'})
    await expect(track).toBeEnabled()
    expect(calls).toEqual([])
    await track.click()
    await expect(page.getByText('Gate 19')).toBeVisible()
    await expect(page.getByText('Delayed 12 min')).toBeVisible()
    expect(calls).toEqual([{date,dayId:trip.days[0].id,itemId:trip.days[0].items[0].id,number:'JL101'}])
    await page.getByRole('button',{name:'Stop tracking'}).click()
    await expect(page.getByText('Gate 19')).toHaveCount(0)
  } finally { await deleteTrip(request,trip.id) }
})
