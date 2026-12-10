import { beforeEach, describe, expect, it, vi } from "vitest"

const sdkAddIntegration = vi.hoisted(() => vi.fn())
const sdkOn = vi.hoisted(() => vi.fn())
const sdk = vi.hoisted(() => ({
  init: vi.fn(),
  addEventProcessor: vi.fn(),
  captureException: vi.fn(),
  getClient: vi.fn(() => ({ addIntegration: sdkAddIntegration, on: sdkOn })),
  browserSessionIntegration: vi.fn((options: unknown) => ({ name: "BrowserSession", options })),
  browserTracingIntegration: vi.fn((options: unknown) => ({ name: "BrowserTracing", options })),
  replayIntegration: vi.fn((options: unknown) => ({ name: "Replay", options })),
}))
vi.mock("@sentry/react", () => sdk)

import { describeEvent, initSentry } from "../sentryClient"
import { REPLAY_OPTIONS, scrubRecordingEvent } from "../sentryReplay"
import { appOf, routeName } from "../sentryRoutes"
import { scrubEvent } from "../sentryScrub"

const TOKEN = "s3cr3t-invite-token"
const TRIP = "0b6f0a52-7c0e-4f0e-9a43-1f2e3d4c5b6a"

describe("routeName", () => {
  it.each([
    ["/", "/"],
    ["/lab", "/lab"],
    ["/littlebite/", "/littlebite"],
    ["/breathwork", "/breathwork"],
    ["/breathwork/session", "/breathwork/session"],
    ["/breathwork/anything/else", "/breathwork/*"],
    ["/trips", "/trips"],
    ["/trips/new", "/trips/new"],
    [`/trips/join/${TOKEN}`, "/trips/join/[token]"],
    [`/trips/${TRIP}`, "/trips/:tripId"],
    [`/trips/${TRIP}/day/day-3`, "/trips/:tripId/day/:dayId"],
    [`/trips/${TRIP}/edit`, "/trips/:tripId/edit"],
    [`/trips/${TRIP}/unknown/${TOKEN}`, "/trips/*"],
    ["/sign-in", "/sign-in"],
    ["/sign-in/factor-one", "/sign-in/*"],
    [`/nowhere/${TOKEN}`, "/*"],
  ])("%s is %s", (pathname, route) => {
    expect(routeName(pathname, "/")).toBe(route)
  })

  it("never returns a segment it was not written with", () => {
    for (const path of [`/trips/join/${TOKEN}`, `/trips/${TRIP}/day/${TOKEN}`, `/${TOKEN}`, `/lab/${TOKEN}`, `/trips/new/${TOKEN}`]) {
      expect(routeName(path, "/")).not.toContain(TOKEN)
    }
  })

  it("reads a PR preview's path under its base", () => {
    expect(routeName(`/preview/pr/12/trips/${TRIP}`, "/preview/pr/12/")).toBe("/trips/:tripId")
    expect(routeName("/preview/pr/12/", "/preview/pr/12/")).toBe("/")
  })
})

describe("appOf", () => {
  it("names the app in RouteErrorBoundary's words", () => {
    expect(appOf("/")).toBe("chatbot")
    expect(appOf("/*")).toBe("chatbot")
    expect(appOf("/lab")).toBe("lab")
    expect(appOf("/littlebite")).toBe("littlebite")
    expect(appOf("/breathwork/session")).toBe("breathwork")
    expect(appOf("/trips/:tripId")).toBe("trips")
    expect(appOf("/sign-in/*")).toBe("trips")
  })
})

describe("describeEvent", () => {
  it("names a transaction by its route and tags its app", () => {
    const event = describeEvent({ type: "transaction", transaction: `/trips/join/${TOKEN}` }, "/")
    expect(event.transaction).toBe("/trips/join/[token]")
    expect(event.tags).toEqual({ app: "trips", route: "/trips/join/[token]" })
  })

  it("tags an error with the page it happened on, and keeps a boundary's own tag", () => {
    expect(describeEvent({}, `/trips/${TRIP}`).tags).toEqual({ app: "trips", route: "/trips/:tripId" })
    expect(describeEvent({ tags: { app: "lab" } }, "/breathwork").tags).toEqual({ app: "lab", route: "/breathwork" })
  })

  it("scrubs a replay's addresses, which beforeSend never sees", () => {
    const replay = { type: "replay_event", urls: [`https://anthonyl.im/trips/join/${TOKEN}?from=mail`] }
    const out = describeEvent(replay as never, "/trips") as unknown as typeof replay
    expect(out.urls).toEqual(["https://anthonyl.im/trips/join/[token]?[query]"])
  })
})

describe("scrubbing what tracing and replay add", () => {
  it("scrubs a span", () => {
    const span = {
      name: `https://anthonyl.im/api/trips/join/${TOKEN}?key=AIzaSECRET`,
      attributes: {
        "sentry.op": { value: "resource.fetch", type: "string" },
        "url.full": { value: `https://anthonyl.im/trips/join/${TOKEN}?x=1`, type: "string" },
        "url.path": { value: `/trips/join/${TOKEN}`, type: "string" },
        "url.query": "?key=AIzaSECRET",
      },
    }
    const text = JSON.stringify(scrubEvent(span))
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain("AIzaSECRET")
  })

  it("scrubs a recording's addresses and leaves the masked page alone", () => {
    const meta = scrubRecordingEvent({ type: 4, data: { href: `https://anthonyl.im/trips/join/${TOKEN}?a=b` } })
    expect(meta.data.href).toBe("https://anthonyl.im/trips/join/[token]?[query]")
    const request = scrubRecordingEvent({
      type: 5,
      data: { tag: "performanceSpan", payload: { op: "resource.fetch", description: `/api/places?key=AIzaSECRET` } },
    })
    expect(request.data.payload.description).toBe("/api/places?[query]")
    const snapshot = { type: 2, data: { node: { textContent: "a{background:url(/x.png?v=1)}" } } }
    expect(scrubRecordingEvent(snapshot)).toEqual({ type: 2, data: { node: { textContent: "a{background:url(/x.png?v=1)}" } } })
  })
})

describe("initSentry", () => {
  beforeEach(() => {
    for (const mock of Object.values(sdk)) mock.mockClear()
    sdkAddIntegration.mockClear()
    sdkOn.mockClear()
    vi.stubGlobal("requestIdleCallback", (run: () => void) => setTimeout(run, 0))
    initSentry("https://k@o1.ingest.sentry.io/1")
  })
  const options = () => sdk.init.mock.calls[0][0]
  const integration = (name: string) =>
    (options().integrations([{ name: "Breadcrumbs" }, { name: "GlobalHandlers" }]) as { name: string; options: Record<string, unknown> }[]).find(
      (entry) => entry.name === name,
    )

  it("records no session for its own sake, and masks the one an error keeps", async () => {
    expect(options().replaysSessionSampleRate).toBe(0)
    expect(integration("Replay")).toBeUndefined()
    // Replay arrives later, in its own chunk.
    await vi.waitFor(() => expect(sdkAddIntegration).toHaveBeenCalled(), { timeout: 5_000 })
    expect(sdkAddIntegration.mock.calls[0][0]).toMatchObject({ name: "Replay", options: REPLAY_OPTIONS })
    expect(REPLAY_OPTIONS).toMatchObject({ maskAllText: true, maskAllInputs: true, blockAllMedia: true, networkDetailAllowUrls: [] })
  })

  it("does not fetch Replay for someone saving data", async () => {
    await vi.waitFor(() => expect(sdkAddIntegration).toHaveBeenCalled(), { timeout: 5_000 })
    sdkAddIntegration.mockClear()
    vi.stubGlobal("navigator", { connection: { saveData: true } })
    initSentry("https://k@o1.ingest.sentry.io/1")
    await new Promise((resolve) => setTimeout(resolve, 50))
    vi.unstubAllGlobals()
    expect(sdkAddIntegration).not.toHaveBeenCalled()
  })

  it("traces a share of page loads without touching fetch or any request's headers", () => {
    expect(options().tracesSampleRate).toBeGreaterThan(0)
    expect(options().tracesSampleRate).toBeLessThanOrEqual(0.5)
    expect(options().tracePropagationTargets).toEqual([])
    expect(integration("BrowserTracing")?.options).toMatchObject({ traceFetch: false, traceXHR: false })
  })

  it("names a page load and a navigation by route before the span starts", () => {
    const { beforeStartSpan } = integration("BrowserTracing")?.options as {
      beforeStartSpan: (o: { name: string; op?: string }) => { name: string; attributes?: Record<string, string> }
    }
    window.history.replaceState({}, "", `/trips/${TRIP}`)
    expect(beforeStartSpan({ name: "Pageload", op: "pageload" })).toMatchObject({
      name: "/trips/:tripId",
      attributes: { app: "trips", "sentry.segment.name.source": "route" },
    })
    window.history.replaceState({}, "", "/")
    expect(beforeStartSpan({ name: "Navigation" }).name).toBe("Navigation")

    const [hook, onNavigation] = sdkOn.mock.calls[0]
    expect(hook).toBe("beforeStartNavigationSpan")
    const spanOptions = { name: "Navigation", attributes: { "sentry.origin": "auto.navigation.browser" } }
    onNavigation(spanOptions, { url: `/trips/join/${TOKEN}?from=mail` })
    expect(spanOptions).toEqual({
      name: "/trips/join/[token]",
      attributes: { "sentry.origin": "auto.navigation.browser", "sentry.segment.name.source": "route", app: "trips" },
    })
  })

  it("still records no breadcrumbs, and scrubs every kind of event", () => {
    expect(integration("Breadcrumbs")).toBeUndefined()
    expect(integration("GlobalHandlers")).toBeDefined()
    for (const hook of ["beforeSend", "beforeSendSpan"]) {
      expect(options()[hook]({ description: `/x?token=${TOKEN}` })).toEqual({ description: "/x?[query]" })
    }
    expect(sdk.addEventProcessor).toHaveBeenCalledTimes(1)
  })

  it("has no release in a build that was not given a commit", () => {
    expect(options().release).toBeUndefined()
  })
})
