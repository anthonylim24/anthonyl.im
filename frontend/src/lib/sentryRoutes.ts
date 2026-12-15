// What a page is called in Sentry: its route's pattern, never its address.
// A trip's id or an invite token in a path would make one transaction per
// trip and send the token. The patterns follow `AppRoutes.tsx`; a path it
// does not know becomes `/*` (or `/trips/*`), so nothing unlisted gets out.
// The join page is written the way `privacyScrub.ts` leaves an invite link.

export type SentryApp = "chatbot" | "lab" | "littlebite" | "breathwork" | "trips"

const BREATHWORK = new Set(["session", "progress", "settings"])
const TRIP_PAGES = new Set(["edit", "places"])

/** A segment as React Router reads it: decoded once, or as written when it is not valid encoding. */
function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * The path under the build's base (`/preview/pr/12/trips` is `/trips`), in
 * segments the way React Router matches them: percent-decoded and without
 * regard to case, so `/Trips/%6aoin/x` is the invite page here as it is
 * there. Lower-cased throughout: only the fixed words are ever compared or
 * returned.
 */
function underBase(pathname: string, base: string): string[] {
  const root = base.replace(/\/+$/, "").toLowerCase()
  const lower = pathname.toLowerCase()
  const path = root && (lower === root || lower.startsWith(`${root}/`)) ? pathname.slice(root.length) : pathname
  return path
    .split("/")
    .filter(Boolean)
    .map((segment) => decoded(segment).toLowerCase())
}

/** The route pattern a pathname belongs to. */
export function routeName(pathname: string, base: string = import.meta.env.BASE_URL): string {
  const [first, second, third, fourth, ...rest] = underBase(pathname, base)
  if (!first) return "/"
  switch (first) {
    case "lab":
    case "littlebite":
    case "chatbot":
      return second ? "/*" : `/${first}`
    case "sign-in":
    case "sign-up":
      return second ? `/${first}/*` : `/${first}`
    case "breathwork":
      if (!second) return "/breathwork"
      return !third && BREATHWORK.has(second) ? `/breathwork/${second}` : "/breathwork/*"
    case "trips":
      if (!second) return "/trips"
      if (second === "new") return third ? "/trips/*" : "/trips/new"
      if (second === "join") return third && !fourth ? "/trips/join/[token]" : "/trips/*"
      if (!third) return "/trips/:tripId"
      if (third === "day") return fourth && !rest.length ? "/trips/:tripId/day/:dayId" : "/trips/*"
      return !fourth && TRIP_PAGES.has(third) ? `/trips/:tripId/${third}` : "/trips/*"
    default:
      return "/*"
  }
}

/**
 * Whether a page's address is itself a key: an invite link, or a sign-in
 * step (Clerk's tickets and handshakes ride in its query string). Neither
 * Sentry's nor PostHog's Session Replay records there.
 */
export function isPrivatePath(pathname: string, base: string = import.meta.env.BASE_URL): boolean {
  const [first, second, third] = underBase(pathname, base)
  if (first === "sign-in" || first === "sign-up") return true
  return first === "trips" && (second === "join" || third === "invites")
}

/** The app a route belongs to, in the words `RouteErrorBoundary` already tags errors with. */
export function appOf(route: string): SentryApp {
  if (route.startsWith("/trips") || route.startsWith("/sign-")) return "trips"
  if (route.startsWith("/breathwork")) return "breathwork"
  if (route === "/lab") return "lab"
  if (route === "/littlebite") return "littlebite"
  return "chatbot"
}
