import { lazyRetry } from './lazyRetry'
import { routerBasename } from './routerBasename'

// Every route is lazy: the entry holds only the router, the boundaries and
// the fallbacks, so no app's code or vendor groups load with another app.
// `scripts/check-entry-preloads.mjs` fails the build if that slips.
export const App = lazyRetry(() => import('../App'))
export const Landing = lazyRetry(() =>
  import('../pages/Landing/Landing').then((module) => ({ default: module.Landing })),
)
export const LittleBite = lazyRetry(() =>
  import('../pages/LittleBite/LittleBite').then((module) => ({ default: module.LittleBite })),
)
export const AuthPage = lazyRetry(() =>
  import('../pages/Auth/AuthPage').then((module) => ({ default: module.AuthPage })),
)
export const BreathworkLayout = lazyRetry(() =>
  import('../breathflow/pages/BreathflowLayout').then((module) => ({
    default: module.BreathflowLayout,
  })),
)
export const Home = lazyRetry(() =>
  import('../breathflow/pages/HomePage').then((module) => ({ default: module.HomePage })),
)
export const Session = lazyRetry(() =>
  import('../breathflow/pages/SessionPage').then((module) => ({ default: module.SessionPage })),
)
export const Progress = lazyRetry(() =>
  import('../breathflow/pages/ProgressPage').then((module) => ({ default: module.ProgressPage })),
)
export const Settings = lazyRetry(() =>
  import('../breathflow/pages/SettingsPage').then((module) => ({ default: module.SettingsPage })),
)
export const BreathworkNotFound = lazyRetry(() =>
  import('../breathflow/pages/NotFoundPage').then((module) => ({
    default: module.NotFoundPage,
  })),
)
export const TripEditRedirect = lazyRetry(() =>
  import('../pages/Trips/TripEditRedirect').then((module) => ({ default: module.TripEditRedirect })),
)
export const TripsLayout = lazyRetry(() =>
  import('../pages/Trips/TripsLayout').then((module) => ({ default: module.TripsLayout })),
)
export const TripsIndex = lazyRetry(() =>
  import('../pages/Trips/TripsIndex').then((module) => ({ default: module.TripsIndex })),
)
export const TripCreate = lazyRetry(() =>
  import('../pages/Trips/TripCreate').then((module) => ({ default: module.TripCreate })),
)
export const TripWorkspace = lazyRetry(() =>
  import('../pages/Trips/TripWorkspace').then((module) => ({ default: module.TripWorkspace })),
)
export const TripJoin = lazyRetry(() =>
  import('../pages/Trips/TripJoin').then((module) => ({ default: module.TripJoin })),
)
export const SiteNotFound = lazyRetry(() =>
  import('../pages/SiteNotFound').then((module) => ({ default: module.SiteNotFound })),
)
export const TripsNotFound = lazyRetry(() =>
  import('../pages/Trips/TripsNotFound').then((module) => ({ default: module.TripsNotFound })),
)

type Chunk = { prime: () => Promise<void> }

/** What a first visit to an app's root draws: `first` in the first render, `next` once the layout's own wait is over. */
export interface FirstRoute {
  first: readonly Chunk[]
  next: readonly Chunk[]
}

// Only the routes where it measured faster (slow 4G, 4x CPU, 18 cold loads
// per build): /trips by 200 to 290 ms and /breathwork by about 70 ms. Lim
// primes only the route so its painted stage can commit without a cold fallback.
const FIRST_ROUTES = new Map<string, FirstRoute>([
  ['/', { first: [App], next: [] }],
  ['/breathwork', { first: [BreathworkLayout, Home], next: [] }],
  // The layout's sign-in gate must start while the index is still downloading.
  ['/trips', { first: [TripsLayout], next: [TripsIndex] }],
])

/** The first route at a browser path, matched as the router matches it: basename, case and a trailing slash ignored. */
export function firstRouteAt(pathname: string): FirstRoute | null {
  const base = routerBasename() ?? ''
  const inApp = pathname.toLowerCase().startsWith(base.toLowerCase()) ? pathname.slice(base.length) : pathname
  const path = inApp.length > 1 ? inApp.replace(/\/$/, '').toLowerCase() : '/'
  return FIRST_ROUTES.get(path) ?? null
}

/**
 * Starts the first route's chunks alongside the auth provider's (main.tsx)
 * instead of after it. Resolves once what the first render draws is here, or
 * has failed: the render then reports the failure as it would have.
 */
export function preloadFirstRoute(pathname: string): Promise<void> {
  const route = firstRouteAt(pathname)
  if (!route) return Promise.resolve()
  for (const chunk of route.next) void chunk.prime()
  return Promise.all(route.first.map((chunk) => chunk.prime())).then(() => undefined)
}

/**
 * How long the first render waits for its route once the auth provider is
 * ready. Bounded, so a slow chunk does not hold back the provider (Clerk
 * starts loading when it mounts) or the boot screen's next step. Within
 * React's fallback throttle (300 ms) a fallback would only delay the page.
 */
export const FIRST_ROUTE_GRACE_MS = 300
