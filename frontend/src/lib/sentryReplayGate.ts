import { getClient } from "@sentry/react"
import { importWithRetry } from "./lazyRetry"
import { committedPath } from "./routeCommit"
import { isPrivatePath } from "./sentryRoutes"

// When Session Replay records (docs/observability.md#sentry). It keeps the
// last minute in memory and sends it only when an error is reported. A
// recording carries the page's address as it is, so nothing is recorded on a
// page whose address is a key: an invite link or a sign-in step. The address
// bar moves before the next route is on screen, so a page counts as left only
// once the router has committed the next one (`routeCommit.ts`). Its chunk
// (`sentryReplay.ts`) is fetched when the browser is idle, and not at all
// for someone saving data.

type Recorder = ReturnType<typeof import("./sentryReplay").replay>

let recorder: Recorder | null = null
/** Whether the client has the recorder: adding it starts it. */
let added = false
let recording = false
let loading = false
/** Where an announced navigation is going, until a route commits. */
let heading: string | null = null

/**
 * Whether the first snapshot would be of an ordinary page: the route on
 * screen, the address bar and the navigation under way are all public.
 */
const mayRecord = () =>
  ![committedPath(), window.location.pathname, heading].some((path) => path !== null && isPrivatePath(path))

/** Whether this visitor asked their browser to save data. */
const savesData = () => (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true

function stop(): void {
  if (!recording) return
  recording = false
  // In memory only so far: stopping drops it. After an error it is being
  // sent, and stopping sends what was recorded before this page.
  void recorder?.stop().catch(() => {})
}

function start(): void {
  if (recording) return
  if (recorder) {
    recording = true
    if (added) recorder.startBuffering()
    else getClient()?.addIntegration(recorder)
    added = true
    return
  }
  if (loading) return
  loading = true
  void importWithRetry(() => import("./sentryReplay"))
    .then(({ replay }) => {
      recorder = replay()
      // The page may have changed while the chunk was on its way.
      if (mayRecord()) start()
    })
    // Without it errors are still reported; they just have no replay.
    .catch(() => {})
    .finally(() => {
      loading = false
    })
}

/** Record on this page, or stop: call with the path of the route on screen. */
export function syncReplay(pathname: string, rate: number): void {
  if (rate <= 0 || savesData()) return
  if (isPrivatePath(pathname)) stop()
  else if (mayRecord()) start()
}

/**
 * A navigation is starting and the address bar has not changed yet. Going to
 * a private page stops the recording now, before the address is in it.
 * Nothing starts here: the page being left is still on screen.
 */
export function onNavigation(pathname: string, rate: number): void {
  if (rate <= 0) return
  heading = pathname
  if (isPrivatePath(pathname)) stop()
}

/** The router has put the route at `pathname` on screen: the last page is gone from the DOM. */
export function onRouteCommit(pathname: string, rate: number): void {
  if (rate <= 0) return
  // A later navigation has moved the address bar by now if it was announced.
  heading = null
  syncReplay(pathname, rate)
}

/** Start once the browser has nothing better to do. */
export function startReplayWhenIdle(rate: number): void {
  if (rate <= 0) return
  const begin = () => syncReplay(committedPath(), rate)
  if (typeof requestIdleCallback === "function") requestIdleCallback(begin, { timeout: 10_000 })
  else setTimeout(begin, 3_000)
}

/** For tests: forget the recorder. */
export function resetReplayGate(): void {
  recorder = null
  added = false
  recording = false
  loading = false
  heading = null
}
