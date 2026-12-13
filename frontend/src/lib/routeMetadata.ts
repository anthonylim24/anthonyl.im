// The icons index.html links. Trips and Little Bite supply their own PNG and Home Screen icons.
const SHARED_ICONS = {
  pngIcon: '/icons/breathflow-192.png',
  touchIcon: '/apple-touch-icon.png',
} as const

export const DEFAULT_ROUTE_METADATA = {
  title: "Lim — Ask Anthony Lim's AI",
  description: 'Meet Lim, a squishy jelly who answers for Anthony Lim. Ask about his work, projects, and engineering background.',
  favicon: '/favicon-chat.svg',
  ...SHARED_ICONS,
} as const

export const LANDING_ROUTE_METADATA = {
  title: 'anthonyl.im — Applied intelligence lab',
  description: 'Frontier models and the agents that put them to work — they plan before they act, stay inside the bounds you set, and verify every step.',
  favicon: '/favicon-lim.svg',
  ...SHARED_ICONS,
} as const

export const LITTLEBITE_ROUTE_METADATA = {
  title: 'Little Bite: your meals, cut into stickers',
  // Same text as appPreviews.littlebite in server/src/shellMeta.ts.
  description: 'An iPhone food journal you fill with stickers. Photograph a meal and each food is cut out, named and counted. Coming soon.',
  favicon: '/favicon-littlebite.svg',
  pngIcon: '/icons/littlebite-192.png',
  touchIcon: '/apple-touch-icon-littlebite.png',
} as const

export const BREATHFLOW_ROUTE_METADATA = {
  title: 'BreathFlow — Guided breathing with a watercolour cat',
  // Same text as appPreviews.breathwork in server/src/shellMeta.ts (the injected preview tags).
  description: 'Research-backed breathing — box breathing, cyclic sighing, 4-7-8, resonance and more — paced by a hand-painted cat that breathes with you.',
  favicon: '/favicon-breath.svg',
  ...SHARED_ICONS,
} as const

export const TRIPS_ROUTE_METADATA = {
  title: 'Trips — Plan trips on a map',
  // Same text as appPreviews.trips in server/src/shellMeta.ts.
  description: 'Plan trips on a live 3D map: let AI draft the days, pin every stop, and share the plan with whoever is coming.',
  favicon: '/favicon-trips.svg',
  pngIcon: '/icons/trips-192.png',
  touchIcon: '/apple-touch-icon-trips.png',
} as const

/**
 * An address inside the app, as the router compares it: the PR preview base
 * removed, lower case, no trailing slash.
 */
function routerPath(pathname: string) {
  const appPath = pathname.replace(/^\/preview\/pr\/\d+(?=\/|$)/, '') || '/'
  return (appPath.length > 1 ? appPath.replace(/\/$/, '') : appPath).toLowerCase()
}

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`)

/** Tab titles for BreathFlow's inner pages (Home keeps the full title). */
const BREATHFLOW_PAGES: Record<string, string> = {
  '/breathwork/session': 'Breathe',
  '/breathwork/progress': 'Progress',
  '/breathwork/settings': 'Settings',
}

export function breathflowTitle(pathname: string) {
  const page = BREATHFLOW_PAGES[routerPath(pathname)]
  return page ? `${page} · BreathFlow` : BREATHFLOW_ROUTE_METADATA.title
}

/**
 * The app that owns `pathname`. index.html's inline `__routeApp` and the
 * server's `getPreviewMetaForPath` match the same way (tests pin both).
 */
export function getRouteMetadata(pathname: string) {
  const path = routerPath(pathname)
  if (path === '/lab') return LANDING_ROUTE_METADATA
  if (path === '/littlebite') return LITTLEBITE_ROUTE_METADATA
  if (under(path, '/breathwork')) return BREATHFLOW_ROUTE_METADATA
  if (under(path, '/trips')) return TRIPS_ROUTE_METADATA
  return DEFAULT_ROUTE_METADATA
}
