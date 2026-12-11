import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AppRoutes } from './AppRoutes'
import { ClerkShell, claimClerkLoadFailures, routeUsesAuth } from './lib/authShell'
import { installAnalytics, loadInflectTracking } from './lib/analytics'
import { scheduleIdle } from './lib/idle'
import { FIRST_ROUTE_GRACE_MS, preloadFirstRoute } from './lib/routeChunks'
import { installSentry } from './lib/sentry'
import { registerServiceWorker } from './lib/serviceWorker'
import { installErrorReporting, sendUnsentEvents } from './lib/telemetry'
import './index.css'

registerServiceWorker()
// Before the error reporter: a Clerk script that did not load is its own event.
claimClerkLoadFailures()
if (import.meta.env.PROD) {
  installErrorReporting()
  // Sentry's SDK loads after the page has; nothing loads without a DSN.
  installSentry()
  // PostHog's SDK loads after the page has; nothing loads without a key.
  installAnalytics()
  // Third-party analytics waits for the page; it never delays first paint.
  // So do reports an earlier, blocked load could not send.
  window.addEventListener(
    'load',
    () => {
      scheduleIdle(window, () => {
        sendUnsentEvents()
        loadInflectTracking()
      })
    },
    { once: true },
  )
}

const root = createRoot(document.getElementById('root')!)

const firstRoute = preloadFirstRoute(window.location.pathname)
const grace = () => new Promise<void>((resolve) => setTimeout(resolve, FIRST_ROUTE_GRACE_MS))
// A page that signs in renders under Clerk's provider, whose chunk starts
// beside the route's; the first render waits for it, as it did when the
// provider wrapped every page. Neither wait rejects: a failure shows in the render.
const authProvider = routeUsesAuth(window.location.pathname) ? ClerkShell.prime() : Promise.resolve()
// The built page links the entry stylesheet after the boot screen (vite.config.ts), so the screen
// paints without it; the app itself never renders unstyled.
const entryCss = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href*="/assets/index-"]')
const styled =
  !entryCss || entryCss.sheet || entryCss.dataset.settled !== undefined
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        entryCss.addEventListener('load', () => resolve(), { once: true })
        entryCss.addEventListener('error', () => resolve(), { once: true })
      })

void Promise.all([authProvider, styled])
  .then(() => Promise.race([firstRoute, grace()]))
  .then(() => {
    root.render(
      <StrictMode>
        <AppRoutes />
      </StrictMode>,
    )
  })
