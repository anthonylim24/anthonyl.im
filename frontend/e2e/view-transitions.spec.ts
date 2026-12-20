import { expect, test, type Page } from '@playwright/test'

test.use({ launchOptions: { args: ['--disable-webgl'] }, video: 'off' })

async function observeTransitions(page: Page) {
  await page.addInitScript(() => {
    const start = document.startViewTransition?.bind(document)
    if (!start) return
    document.startViewTransition = (update) => {
      const root = document.documentElement
      const count = Number(root.dataset.transitionsStarted ?? '0') + 1
      root.dataset.transitionsStarted = String(count)
      const named = () => Array.from(document.querySelectorAll<HTMLElement>('[style*="view-transition-name"]'))
        .map((element) => element.style.viewTransitionName)
      const from = named()
      const transition = start(async () => {
        if (typeof update === 'function') await update()
        root.dataset.transitionPair = JSON.stringify([from, named()])
      })
      void transition.ready.then(() => {
        root.dataset.transitionReady = String(count)
      }, () => {})
      return transition
    }
  })
}

test('Lab and BreathFlow navigate in both directions and share artwork on Back', async ({ page }) => {
  await observeTransitions(page)
  await page.goto('/lab')
  const root = page.locator('html')
  const breathwork = page.getByRole('link', { name: 'Take a breath', exact: true })
  const brand = page.getByRole('link', { name: 'BreathFlow', exact: true })

  await breathwork.scrollIntoViewIfNeeded()
  const labScroll = await page.evaluate(() => window.scrollY)
  expect(labScroll).toBeGreaterThan(0)
  await breathwork.click()
  await expect(brand).toBeVisible()
  await expect(root).toHaveAttribute('data-transitions-started', '1')
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await page.goBack()
  await expect(breathwork).toBeVisible()
  await expect(root).toHaveAttribute('data-transitions-started', '2')
  await expect(root).toHaveAttribute('data-transition-ready', '2')
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(labScroll, -1)

  const pair = JSON.parse((await root.getAttribute('data-transition-pair')) ?? 'null') as string[][]
  expect(pair[0]).toHaveLength(1)
  expect(pair[1]).toEqual(pair[0])
  await expect(page.locator('[style*="view-transition-name"]')).toHaveCount(0)

  await page.goForward()
  await expect(brand).toBeVisible()
  await expect(root).toHaveAttribute('data-transitions-started', '3')
})

test('reduced motion leaves SPA navigation and Back working without snapshots', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await observeTransitions(page)
  await page.goto('/breathwork')
  await page.getByRole('link', { name: 'Progress', exact: true }).filter({ visible: true }).click()
  await expect(page).toHaveURL(/\/breathwork\/progress$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/breathwork$/)
  expect(await page.evaluate(() => typeof document.startViewTransition)).toBe('function')
  await expect(page.locator('html')).not.toHaveAttribute('data-transitions-started', /./)
})

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`static Home and Little Bite opt in to document navigation: ${reducedMotion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion })
    await page.addInitScript(() => {
      window.addEventListener('pagereveal', (event) => {
        document.documentElement.dataset.documentTransition = event.viewTransition ? 'active' : 'inactive'
      })
    })
    // Vite serves the static file path; Hono serves the same document at /home.
    await page.goto('/home.html')
    await page.getByRole('link', { name: /Little Bite/ }).click()
    await expect(page).toHaveURL(/\/littlebite$/)
    await expect(page.locator('html')).toHaveAttribute('data-document-transition', reducedMotion === 'reduce' ? 'inactive' : 'active')
    await page.goBack()
    await expect(page.getByRole('heading', { name: 'Anthony Lim.' })).toBeVisible()
  })
}
