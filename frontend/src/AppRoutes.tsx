import { Component, Suspense, useEffect, useRef, type ReactNode } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { RouteErrorBoundary } from './components/RouteErrorBoundary'
import { CLERK_ENABLED } from './lib/clerk'
import { ClerkShell, routeUsesAuth } from './lib/authShell'
import { isChunkLoadError, reloadForNewBuild } from './lib/lazyRetry'
import { routerBasename } from './lib/routerBasename'
import { ViewTransitionRouter } from './lib/ViewTransitionRouter'
import { notifyRouteChange } from './lib/serviceWorker'
import { routeCommitted } from './lib/routeCommit'
import { loadWorldFonts } from './lib/webFonts'
import { reportClientEvent } from './lib/telemetry'
import { BootHold, BootReady, type BootWorld } from './lib/bootScreen'
import {
  App,
  AuthPage,
  BreathworkLayout,
  BreathworkNotFound,
  Home,
  Landing,
  LittleBite,
  Progress,
  Session,
  Settings,
  SiteNotFound,
  TripCreate,
  TripEditRedirect,
  TripJoin,
  TripsIndex,
  TripsLayout,
  TripsNotFound,
  TripWorkspace,
  firstRouteAt,
  preloadFirstRoute,
} from './lib/routeChunks'
import { tripsPageAt } from './pages/Trips/routePages'

// Wraps the element in <boundary><suspense>{element}</suspense></boundary> so
// that BOTH a chunk-load rejection (handled by the boundary) and a slow chunk
// stream (handled by Suspense's fallback) have a visible, recoverable surface.
// Putting Suspense INSIDE the boundary is load-bearing: if Suspense sits above
// the boundary, a rejected dynamic import bubbles past the boundary to the
// outer Suspense — which has no error story — and the user sees a blank page.
export function Guarded({
  app,
  fallback,
  children,
}: {
  app: 'chatbot' | 'lab' | 'littlebite' | 'breathwork' | 'trips'
  fallback: ReactNode
  children: ReactNode
}) {
  // Every route renders its boundary at the same place in the tree, so React
  // would keep one boundary (and its caught error) across navigations.
  // `resetKey` clears the error when the location changes: Back from a crashed
  // route shows the route you went back to.
  const { key } = useLocation()
  return (
    <RouteErrorBoundary app={app} resetKey={key}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </RouteErrorBoundary>
  )
}

const tripsPages = { index: TripsIndex, create: TripCreate, join: TripJoin, trip: TripWorkspace } as const

// The Korea dossier and its seeded trip are gone; an installed copy of the
// old Korea app still starts at /trips/korea-2026. Each entry must outrank
// the trip route of the same shape, and `:tripId/day/:dayId` outranks a bare
// splat, hence the day entry. `/edit` and `/places` reach here through
// TripEditRedirect.
const RETIRED_ADDRESSES = ['/korea/*', '/trips/korea-2026/*', '/trips/korea-2026/day/*'] as const

// TripsLayout renders its page only once the sign-in gate (Clerk, then
// `claimDevice`) has answered. The page's chunk downloads meanwhile, next to
// the layout's, instead of after it. Who sees what is still the gate's call.
function TripsPagePreload() {
  const page = tripsPageAt(useLocation().pathname)
  useEffect(() => {
    if (page) tripsPages[page].preload()
  }, [page])
  return null
}

function authWorldAt(pathname: string): BootWorld {
  const at = pathname.toLowerCase()
  if (at === '/breathwork' || at.startsWith('/breathwork/')) return 'breathwork'
  if (at === '/trips' || at.startsWith('/trips/')) return 'trips'
  return 'auth'
}

/**
 * Clerk's chunk failing (or its provider throwing) leaves the pages without
 * it, as they were before the provider moved here: BreathFlow keeps working
 * without sync, and a page that needs sign-in fails inside its own boundary.
 */
class AuthProviderBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error) {
    console.error('[auth] Failed to load Clerk. Rendering without auth provider.', error)
    reportClientEvent('auth_provider_failed', `${error.name}: ${error.message}`)
    // The chunk did not arrive (a stalled download, an old build): a fresh
    // load usually gets it, and signed-in pages cannot work without it.
    if (isChunkLoadError(error)) reloadForNewBuild()
  }

  render() {
    return this.state.failed ? <Outlet /> : this.props.children
  }
}

function AuthRoutes() {
  const { pathname } = useLocation()
  if (!CLERK_ENABLED) return <Outlet />
  return (
    <AuthProviderBoundary>
      <Suspense fallback={<BootHold world={authWorldAt(pathname)} step="code" />}>
        <ClerkShell>
          <Outlet />
        </ClerkShell>
      </Suspense>
    </AuthProviderBoundary>
  )
}

// index.html adds the first page's fonts; a move to another app adds that app's.
function WorldFonts() {
  const { pathname } = useLocation()
  useEffect(() => loadWorldFonts(pathname), [pathname])
  return null
}

// A route change is a page change already, so a waiting app update reloads
// into the new route then (lib/serviceWorker.ts) instead of interrupting one.
export function RouteChangeSignal() {
  const { pathname } = useLocation()
  const previous = useRef(pathname)
  useEffect(() => {
    // This effect runs in the commit that swapped the routes: the last
    // route's DOM is gone, whatever the address bar said in between.
    routeCommitted(pathname)
    if (pathname === previous.current) return
    previous.current = pathname
    notifyRouteChange()
  }, [pathname])
  return null
}

function preloadArtworkRoute(pathname: string) {
  if (!firstRouteAt(pathname)) return
  return Promise.all([
    preloadFirstRoute(pathname),
    ...(routeUsesAuth(pathname) ? [ClerkShell.prime()] : []),
  ]).then(() => undefined)
}

export function AppRoutes() {
  return (
    <ViewTransitionRouter basename={routerBasename()} preloadArtworkRoute={preloadArtworkRoute}>
      <BootReady />
      <RouteChangeSignal />
      <WorldFonts />
      <Routes>
        <Route
          path="/"
          element={
            <Guarded app="chatbot" fallback={<BootHold world="lim" step="code" />}>
              <App />
            </Guarded>
          }
        />
        <Route
          path="/lab"
          element={
            <Guarded app="lab" fallback={<BootHold world="lab" step="code" />}>
              <Landing />
            </Guarded>
          }
        />
        <Route
          path="/littlebite"
          element={
            <Guarded app="littlebite" fallback={<BootHold world="littlebite" step="code" />}>
              <LittleBite />
            </Guarded>
          }
        />
        <Route path="/chatbot" element={<Navigate to="/" replace />} />

        {RETIRED_ADDRESSES.map((path) => (
          <Route key={path} path={path} element={<Navigate to="/trips" replace />} />
        ))}

        <Route element={<AuthRoutes />}>
          <Route
            path="/breathwork"
            element={
              <Guarded app="breathwork" fallback={<BootHold world="breathwork" step="code" />}>
                <BreathworkLayout />
              </Guarded>
            }
          >
            <Route index element={<Home />} />
            <Route path="session" element={<Session />} />
            <Route path="progress" element={<Progress />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<BreathworkNotFound />} />
          </Route>

          <Route
            path="/trips"
            element={
              <>
                <TripsPagePreload />
                <Guarded app="trips" fallback={<BootHold world="trips" step="code" />}>
                  <TripsLayout />
                </Guarded>
              </>
            }
          >
            <Route index element={<TripsIndex />} />
            <Route path="new" element={<TripCreate />} />
            <Route path="join/:token" element={<TripJoin />} />
            <Route path=":tripId" element={<TripWorkspace />} />
            <Route path=":tripId/day/:dayId" element={<TripWorkspace />} />
            <Route path=":tripId/edit" element={<TripEditRedirect />} />
            <Route path=":tripId/places" element={<TripEditRedirect />} />
            <Route path="*" element={<TripsNotFound />} />
          </Route>

          <Route
            path="/sign-in"
            element={
              <Guarded app="trips" fallback={<BootHold world="auth" step="code" />}>
                <AuthPage mode="sign-in" />
              </Guarded>
            }
          />
          <Route
            path="/sign-up"
            element={
              <Guarded app="trips" fallback={<BootHold world="auth" step="code" />}>
                <AuthPage mode="sign-up" />
              </Guarded>
            }
          />
        </Route>

        <Route
          path="*"
          element={
            <Guarded app="chatbot" fallback={<BootHold world="lim" step="code" />}>
              <SiteNotFound />
            </Guarded>
          }
        />
      </Routes>
    </ViewTransitionRouter>
  )
}
