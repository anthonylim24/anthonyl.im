import type { Browser, BrowserContext, Page } from '@playwright/test'
import {
  DEV_BEARER,
  deleteTrip,
  expect as baseExpect,
  patchTrip,
  place,
  readTrip,
  seedTrip,
  test,
  uniqueName,
} from './fixtures'

const expect = baseExpect.configure({ timeout: 15_000 })
test.describe.configure({ timeout: 120_000 })

type Request = Parameters<typeof seedTrip>[0]

const authFor = (userId?: string) => ({
  Authorization: `Bearer ${userId ? `${DEV_BEARER}:${userId}` : DEV_BEARER}`,
})

/** Open an isolated browser context authenticated as a distinct dev persona. */
async function openAs(browser: Browser, id: string, name: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext()
  await context.addInitScript(
    ({ key, payload }) => {
      sessionStorage.setItem(key, JSON.stringify(payload))
    },
    { key: 'trips:dev-user', payload: { id, name } },
  )
  const page = await context.newPage()
  // Block external paid/AI endpoints the same way the default fixture does.
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort('blockedbyclient'))
  return { context, page }
}

/** Open the Share dialog from the workspace header. */
async function openShare(page: Page) {
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Share this trip' })
  await expect(dialog).toBeVisible()
  return dialog
}

/** Open a stop's inline editor on Day 1 and return the plan region. */
async function openDayOneStop(page: Page, title: string) {
  const plan = page.getByRole('region', { name: 'Day 1 plan' })
  await expect(plan).toBeVisible()
  await plan.getByRole('button').filter({ hasText: title }).first().click()
  return plan
}

/** Create an invite link for `role` through the Share dialog and return its `/trips/join/...` path. */
async function createLinkInDialog(dialog: ReturnType<Page['getByRole']>, role: 'Can view' | 'Can edit'): Promise<string> {
  await dialog.getByRole('radio', { name: role }).click()
  await dialog.getByRole('button', { name: /Copy invite link|Link copied/ }).click()
  const field = dialog.getByRole('textbox', { name: 'Invite link' })
  await expect(field).toBeVisible()
  const raw = await field.inputValue()
  return new URL(raw).pathname
}

async function createInviteApi(request: Request, tripId: string, role: 'viewer' | 'editor'): Promise<string> {
  const res = await request.post(`/api/trips/${tripId}/invites`, { headers: authFor(), data: { role } })
  if (!res.ok()) throw new Error(`POST invites answered ${res.status()}`)
  return ((await res.json()) as { invite: { token: string } }).invite.token
}

async function joinInviteApi(request: Request, token: string, userId: string, name: string): Promise<void> {
  const res = await request.post(`/api/trips/join/${token}`, { headers: authFor(userId), data: { name } })
  if (!res.ok()) throw new Error(`POST join answered ${res.status()}`)
}

test.describe('Trips real multi-user sharing and collaboration', () => {
  test('owner, viewer, and editor lifecycle: join, permissions, role downgrade, removal, and old-link invalidation', async ({
    browser,
    page: ownerPage,
    request,
  }) => {
    const seeded = await seedTrip(request, { name: uniqueName('shared lifecycle') })
    const stop = place('Senso-ji', 35.7148, 139.7967, { time: '09:30', notes: 'Morning temple walk' })
    const trip = await patchTrip(request, seeded.id, {
      days: [{ ...seeded.days[0], items: [stop] }, ...seeded.days.slice(1)],
    })

    const viewer = await openAs(browser, 'dev-e2e-viewer-1', 'Hana')
    const editor = await openAs(browser, 'dev-e2e-editor-1', 'Mina')

    try {
      // 1. Owner creates both viewer and editor invite links in the Share dialog.
      await ownerPage.goto(`/trips/${trip.id}`)
      await expect(ownerPage.getByRole('button', { name: 'Share', exact: true })).toBeVisible()
      const ownerShare = await openShare(ownerPage)
      const viewerJoinPath = await createLinkInDialog(ownerShare, 'Can view')
      const editorJoinPath = await createLinkInDialog(ownerShare, 'Can edit')
      await ownerShare.getByRole('button', { name: 'Close' }).click()

      // 2. Viewer joins via viewer link -> read-only view, cannot edit or manage links.
      await viewer.page.goto(viewerJoinPath)
      await expect(viewer.page).toHaveURL(new RegExp(`/trips/(${trip.slug ?? trip.id}|${trip.id})`))
      await viewer.page.getByRole('link', { name: /^Day 1,/ }).click()
      const viewerPlan = viewer.page.getByRole('region', { name: 'Day 1 plan' })
      await expect(viewerPlan.getByText('Senso-ji', { exact: true })).toBeVisible()
      // Read-only: no add-place combobox or editable Name input.
      await expect(viewer.page.getByRole('combobox', { name: 'Add a place, note or link' })).toHaveCount(0)
      await expect(viewerPlan.getByRole('textbox', { name: 'Name', exact: true })).toHaveCount(0)
      // Server enforces read-only on PATCH.
      const viewerPatch = await request.patch(`/api/trips/${trip.id}`, {
        headers: authFor('dev-e2e-viewer-1'),
        data: { name: 'Viewer hijack' },
      })
      expect(viewerPatch.status()).toBe(403)
      // Viewer Share dialog shows People and Leave, never invite link management.
      const viewerShare = await openShare(viewer.page)
      await expect(viewerShare.getByText('You')).toBeVisible()
      await expect(viewerShare.getByRole('button', { name: 'Leave this trip' })).toBeVisible()
      await expect(viewerShare.getByRole('button', { name: /Copy invite link/ })).toHaveCount(0)
      await viewerShare.getByRole('button', { name: 'Close' }).click()

      // 3. Editor joins via editor link -> can edit, cannot manage invites or delete trip.
      await editor.page.goto(editorJoinPath)
      await expect(editor.page).toHaveURL(new RegExp(`/trips/(${trip.slug ?? trip.id}|${trip.id})`))
      await editor.page.goto(`/trips/${trip.id}/day/${trip.days[0].id}`)
      const editorPlan = await openDayOneStop(editor.page, 'Senso-ji')
      await expect(editorPlan.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Senso-ji')
      const editorShare = await openShare(editor.page)
      await expect(editorShare.getByText('You')).toBeVisible()
      await expect(editorShare.getByRole('button', { name: /Copy invite link/ })).toHaveCount(0)
      await editorShare.getByRole('button', { name: 'Close' }).click()

      // Server blocks editor from creating invites or deleting the trip.
      const editorInvite = await request.post(`/api/trips/${trip.id}/invites`, {
        headers: authFor('dev-e2e-editor-1'),
        data: { role: 'editor' },
      })
      expect(editorInvite.status()).toBe(403)
      const editorDelete = await request.delete(`/api/trips/${trip.id}`, { headers: authFor('dev-e2e-editor-1') })
      expect(editorDelete.status()).toBe(403)

      // 4. Owner opens Share dialog, sees both Hana and Mina, downgrades Mina to viewer.
      const shareManage = await openShare(ownerPage)
      await expect(shareManage.getByText('Hana')).toBeVisible()
      await expect(shareManage.getByText('Mina')).toBeVisible()
      await shareManage.getByLabel('Role for Mina').click()
      await ownerPage.getByRole('option', { name: 'Can view' }).click()
      await expect(shareManage.getByLabel('Role for Mina')).toContainText('Can view')

      // Old editor link was rotated by the downgrade and no longer restores editor access.
      const oldEditorToken = editorJoinPath.split('/').pop()!
      const replayOldEditor = await request.post(`/api/trips/join/${oldEditorToken}`, {
        headers: authFor('dev-e2e-editor-1'),
        data: { name: 'Mina' },
      })
      expect(replayOldEditor.status()).toBe(404)

      // Mina's next edit attempt receives 403 and gracefully downgrades to view-only without retrying.
      const minaTitle = editorPlan.getByRole('textbox', { name: 'Name', exact: true })
      await minaTitle.fill('Mina edit after downgrade')
      await expect(editor.page.getByText(/view only/i)).toBeVisible()
      await expect(editorPlan.getByRole('textbox', { name: 'Name', exact: true })).toHaveCount(0)
      expect((await readTrip(request, trip.id)).days[0].items[0].title).toBe('Senso-ji')

      // 5. Owner removes Hana -> Hana's open tab loses access on visibility refresh and old viewer link is dead.
      await shareManage.getByRole('button', { name: 'Remove Hana' }).click()
      await expect(shareManage.getByText('Hana')).toHaveCount(0)
      await shareManage.getByRole('button', { name: 'Close' }).click()

      // Trigger visibilitychange on Hana's open tab (as if she returned to the tab).
      await viewer.page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await expect(viewer.page.getByRole('heading', { name: /Here be dragons/i })).toBeVisible()

      // Old viewer link was rotated by removal and now shows expired state.
      await viewer.page.goto(viewerJoinPath)
      await expect(viewer.page.getByText(/no longer active|expired|couldn’t open/i)).toBeVisible()
    } finally {
      await viewer.context.close()
      await editor.context.close()
      await deleteTrip(request, trip.id)
    }
  })

  test('collaborator leaves a shared trip cleanly without leaving unsaved-edits banner or lingering in owner list', async ({
    browser,
    page: ownerPage,
    request,
  }) => {
    const trip = await seedTrip(request, { name: uniqueName('leave flow') })
    const token = await createInviteApi(request, trip.id, 'editor')
    await joinInviteApi(request, token, 'dev-e2e-leaver-1', 'Kenji')

    const leaver = await openAs(browser, 'dev-e2e-leaver-1', 'Kenji')
    try {
      await leaver.page.goto(`/trips/${trip.id}`)
      await expect(leaver.page.getByRole('button', { name: 'Share', exact: true })).toBeVisible()

      const dialog = await openShare(leaver.page)
      await dialog.getByRole('button', { name: 'Leave this trip' }).click()

      // Lands cleanly on /trips with no unsaved-edits banner and trip removed from their list.
      await expect(leaver.page).toHaveURL(/\/trips\/?$/)
      await expect(leaver.page.getByText(/unsaved/i)).toHaveCount(0)
      await expect(leaver.page.getByText(trip.name)).toHaveCount(0)

      // Owner's Share dialog no longer shows Kenji.
      await ownerPage.goto(`/trips/${trip.id}`)
      const ownerShare = await openShare(ownerPage)
      await expect(ownerShare.getByText('Kenji')).toHaveCount(0)
      await ownerShare.getByRole('button', { name: 'Close' }).click()
    } finally {
      await leaver.context.close()
      await deleteTrip(request, trip.id)
    }
  })

  test('second-writer visibility refresh and field-level same-stop merge keep both writers’ edits', async ({
    browser,
    page: ownerPage,
    request,
  }) => {
    const seeded = await seedTrip(request, { name: uniqueName('collab merge') })
    const stop = place('Tsukiji Outer Market', 35.6655, 139.7707, { time: '08:30', notes: 'Start early' })
    const trip = await patchTrip(request, seeded.id, {
      days: [{ ...seeded.days[0], items: [stop] }, ...seeded.days.slice(1)],
    })
    const token = await createInviteApi(request, trip.id, 'editor')
    await joinInviteApi(request, token, 'dev-e2e-cowriter-1', 'Sora')

    const cowriter = await openAs(browser, 'dev-e2e-cowriter-1', 'Sora')
    try {
      const dayUrl = `/trips/${trip.id}/day/${trip.days[0].id}`
      await ownerPage.goto(dayUrl)
      await cowriter.page.goto(dayUrl)
      const ownerPlan = await openDayOneStop(ownerPage, 'Tsukiji Outer Market')
      const soraPlan = await openDayOneStop(cowriter.page, 'Tsukiji Outer Market')
      await expect(ownerPlan.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Tsukiji Outer Market')
      await expect(soraPlan.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Tsukiji Outer Market')

      // 1. Sora renames the stop title and saves to the server.
      await soraPlan.getByRole('textbox', { name: 'Name', exact: true }).fill('Tsukiji Morning Seafood')
      await expect.poll(async () => (await readTrip(request, trip.id)).days[0].items[0].title).toBe('Tsukiji Morning Seafood')

      // 2. Owner (still holding the older base) edits the SAME stop's notes -> field-level merge keeps BOTH!
      await ownerPlan.getByRole('textbox', { name: 'Notes', exact: true }).fill('Bring cash for tamagoyaki')

      await expect
        .poll(async () => {
          const item = (await readTrip(request, trip.id)).days[0].items[0]
          return { title: item.title, notes: item.notes }
        })
        .toEqual({ title: 'Tsukiji Morning Seafood', notes: 'Bring cash for tamagoyaki' })

      // Owner sees Sora's title and their own notes with no conflict prompt.
      await expect(ownerPlan.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Tsukiji Morning Seafood')
      await expect(ownerPlan.getByRole('textbox', { name: 'Notes', exact: true })).toHaveValue('Bring cash for tamagoyaki')
      await expect(ownerPage.getByRole('button', { name: 'Keep mine' })).toHaveCount(0)

      // 3. Sora adds a brand-new stop via API; owner's tab picks it up on visibilitychange without reload.
      const latest = await readTrip(request, trip.id)
      const secondStop = place('Hamarikyu Gardens', 35.6599, 139.7637, { time: '11:00' })
      const addRes = await request.patch(`/api/trips/${trip.id}`, {
        headers: authFor('dev-e2e-cowriter-1'),
        data: {
          baseUpdatedAt: latest.updatedAt,
          days: [{ ...latest.days[0], items: [...latest.days[0].items, secondStop] }, ...latest.days.slice(1)],
        },
      })
      expect(addRes.ok()).toBe(true)

      await ownerPage.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await expect(ownerPlan.getByText('Hamarikyu Gardens', { exact: true })).toBeVisible()
    } finally {
      await cowriter.context.close()
      await deleteTrip(request, trip.id)
    }
  })
})
