export const DEFAULT_ROUTE_METADATA = {
  title: "Lim — Ask Anthony Lim's AI",
  description: 'Meet Lim, a squishy jelly who answers for Anthony Lim. Ask about his work, projects, and engineering background.',
  favicon: '/favicon-chat.svg',
} as const

export const LANDING_ROUTE_METADATA = {
  title: 'anthonyl.im — Applied intelligence lab',
  description: 'Frontier models and the agents that put them to work — they plan before they act, stay inside the bounds you set, and verify every step.',
  favicon: '/favicon-lim.svg',
} as const

export const BREATHFLOW_ROUTE_METADATA = {
  title: 'BreathFlow — Guided breathing with a watercolour cat',
  // Same text as appPreviews.breathwork in server/src/shellMeta.ts (the injected preview tags).
  description: 'Research-backed breathing — box breathing, cyclic sighing, 4-7-8, resonance and more — paced by a hand-painted cat that breathes with you.',
  favicon: '/favicon-breath.svg',
} as const

export const TRIPS_ROUTE_METADATA = {
  title: 'Trips — Plan trips on a map',
  // Same text as appPreviews.trips in server/src/shellMeta.ts.
  description: 'Plan trips on a live 3D map: let AI draft the days, pin every stop, and share the plan with whoever is coming.',
  favicon: '/favicon-trips.svg',
} as const

/** Tab titles for BreathFlow's inner pages (Home keeps the full title). */
const BREATHFLOW_PAGES: Record<string, string> = {
  '/breathwork/session': 'Breathe',
  '/breathwork/progress': 'Progress',
  '/breathwork/settings': 'Settings',
}

export function breathflowTitle(pathname: string) {
  const page = BREATHFLOW_PAGES[pathname.replace(/\/+$/, '')]
  return page ? `${page} · BreathFlow` : BREATHFLOW_ROUTE_METADATA.title
}

export function getRouteMetadata(pathname: string) {
  const appPath = pathname.replace(/^\/preview\/pr\/\d+(?=\/|$)/, "") || "/"
  if (appPath === "/lab") return LANDING_ROUTE_METADATA
  if (appPath.startsWith("/trips")) return TRIPS_ROUTE_METADATA
  return appPath.startsWith("/breathwork")
    ? BREATHFLOW_ROUTE_METADATA
    : DEFAULT_ROUTE_METADATA
}
