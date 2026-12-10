// The route that is on screen. The address bar moves before React commits the
// next route (a cold lazy chunk can take seconds), so anything that reads the
// DOM by route (Session Replay) asks here, not `window.location`.

type Listener = (pathname: string) => void

let committed: string | null = null
const listeners = new Set<Listener>()

/** The router calls this from an effect: the route at `pathname` has replaced the last one. */
export function routeCommitted(pathname: string): void {
  committed = pathname
  for (const listener of listeners) listener(pathname)
}

/** Hear every later commit. Returns the way to stop. */
export function onRouteCommitted(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The path of the route on screen; before the router has mounted, the address bar's. */
export const committedPath = (): string => committed ?? window.location.pathname

/** For tests: forget the route and who was listening. */
export function resetRouteCommit(): void {
  committed = null
  listeners.clear()
}
