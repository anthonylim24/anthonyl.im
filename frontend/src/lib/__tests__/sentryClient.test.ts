import { beforeEach, describe, expect, it, vi } from "vitest"

const sdkAddIntegration = vi.hoisted(() => vi.fn())
const sdkOn = vi.hoisted(() => vi.fn())
const sdkSend = vi.hoisted(() => vi.fn())
const sdk = vi.hoisted(() => ({
  init: vi.fn(),
  addEventProcessor: vi.fn(),
  captureException: vi.fn(),
  getClient: vi.fn(() => ({ addIntegration: sdkAddIntegration, on: sdkOn })),
  browserSessionIntegration: vi.fn((options: unknown) => ({ name: "BrowserSession", options })),
  browserTracingIntegration: vi.fn((options: unknown) => ({ name: "BrowserTracing", options })),
  replayIntegration: vi.fn((options: unknown) => ({ name: "Replay", options })),
  makeFetchTransport: vi.fn(() => ({ send: sdkSend, flush: vi.fn() })),
}))
vi.mock("@sentry/react", () => sdk)
const gate = vi.hoisted(() => ({ onNavigation: vi.fn(), onRouteCommit: vi.fn(), startReplayWhenIdle: vi.fn() }))
vi.mock("../sentryReplayGate", () => gate)

import { describeEvent, initSentry, maskingTransport, REPLAY_ON_ERROR_SAMPLE_RATE } from "../sentryClient"
import { browserContext } from "../sentryBrowser"
import { routeCommitted } from "../routeCommit"
import { REPLAY_OPTIONS, scrubRecordingEvent } from "../sentryReplay"
import { appOf, routeName } from "../sentryRoutes"
import { scrubEvent } from "../privacyScrub"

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

  it.each([
    [`/Trips/Join/${TOKEN}`, "/trips/join/[token]"],
    [`/trips/%6aoin/${TOKEN}`, "/trips/join/[token]"],
    [`/TRIPS/${TRIP}/Day/day-3`, "/trips/:tripId/day/:dayId"],
    [`/trips/${TRIP}/%65dit`, "/trips/:tripId/edit"],
    ["/Breathwork/SESSION", "/breathwork/session"],
    ["/LAB", "/lab"],
    ["/Sign-In/factor-one", "/sign-in/*"],
    ["/trips/%E0%A4%A", "/trips/:tripId"],
  ])("reads %s as the router does: %s", (pathname, route) => {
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
    expect(routeName(`/Preview/PR/12/Trips/${TRIP}`, "/preview/pr/12/")).toBe("/trips/:tripId")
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

describe("browserContext", () => {
  it.each([
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36", "Chrome", "158", "macOS"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0", "Edge", "158", "Windows"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1", "Safari", "26", "iOS"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/158.0.0.0 Mobile/15E148 Safari/604.1", "Chrome", "158", "iOS"],
    ["Mozilla/5.0 (Linux; Android 16; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/150.0.0.0 Mobile Safari/537.36", "Samsung Internet", "29", "Android"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0", "Firefox", "146", "Linux"],
  ])("%s", (userAgent, name, version, os) => {
    expect(browserContext(userAgent)).toEqual({ browser: { name, version }, os: { name: os } })
  })

  it("says Other for what it does not know", () => {
    expect(browserContext("curl/9")).toEqual({ browser: { name: "Other" }, os: { name: "Other" } })
  })
})

describe("describeEvent", () => {
  it("names a transaction by its route and tags its app", () => {
    const event = describeEvent({ type: "transaction", transaction: `/trips/join/${TOKEN}` }, "/")
    expect(event.transaction).toBe("/trips/join/[token]")
    expect(event.tags).toEqual({ app: "trips", route: "/trips/join/[token]" })
  })

  it("tags an error with the page it happened on, and keeps a boundary's own tag", () => {
    expect(describeEvent({}, "/").contexts).toMatchObject({ browser: { name: expect.any(String) }, os: { name: expect.any(String) } })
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
    // The SDK never hands the hook a snapshot; if it did, the page's styles would pass untouched.
    const snapshot = { type: 2, data: { node: { textContent: "a{background:url(/x.png?v=1)}" } } }
    expect(scrubRecordingEvent(snapshot)).toEqual({ type: 2, data: { node: { textContent: "a{background:url(/x.png?v=1)}" } } })
  })
})

describe("initSentry", () => {
  beforeEach(() => {
    for (const mock of Object.values(sdk)) mock.mockClear()
    sdkAddIntegration.mockClear()
    sdkOn.mockClear()
    gate.onNavigation.mockClear()
    gate.startReplayWhenIdle.mockClear()
    initSentry("https://k@o1.ingest.sentry.io/1")
  })
  const options = () => sdk.init.mock.calls[0][0]
  const integration = (name: string) =>
    (options().integrations([{ name: "Breadcrumbs" }, { name: "GlobalHandlers" }]) as { name: string; options: Record<string, unknown> }[]).find(
      (entry) => entry.name === name,
    )

  it("replays only a session with an error, and hands navigations to the replay gate", () => {
    expect(options().replaysSessionSampleRate).toBe(0)
    expect(options().replaysOnErrorSampleRate).toBe(REPLAY_ON_ERROR_SAMPLE_RATE)
    // Replay is no default integration: the gate adds it, and not on a private page.
    expect(integration("Replay")).toBeUndefined()
    const [, onNavigation] = sdkOn.mock.calls[0]
    onNavigation({ name: "Navigation" }, { url: `/trips/join/${TOKEN}` })
    expect(gate.onNavigation).toHaveBeenCalledWith(`/trips/join/${TOKEN}`, REPLAY_ON_ERROR_SAMPLE_RATE)
    expect(gate.startReplayWhenIdle).toHaveBeenCalledWith(REPLAY_ON_ERROR_SAMPLE_RATE)
  })

  it("would mask every text, input and picture, and leaves the recording as text for the transport to mask its links", () => {
    expect(REPLAY_OPTIONS).toMatchObject({
      maskAllText: true,
      maskAllInputs: true,
      blockAllMedia: true,
      networkDetailAllowUrls: [],
      useCompression: false,
    })
    expect(options().transport).toBe(maskingTransport)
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

  it("tells the replay gate when the router has committed a route", () => {
    gate.onRouteCommit.mockClear()
    routeCommitted("/trips")
    expect(gate.onRouteCommit).toHaveBeenCalledWith("/trips", REPLAY_ON_ERROR_SAMPLE_RATE)
  })

  it("still records no breadcrumbs, and scrubs every kind of event", () => {
    expect(integration("Breadcrumbs")).toBeUndefined()
    expect(integration("GlobalHandlers")).toBeDefined()
    for (const hook of ["beforeSend", "beforeSendSpan"]) {
      expect(options()[hook]({ description: `/x?token=${TOKEN}` })).toEqual({ description: "/x?[query]" })
    }
    expect(options().beforeSendSpan({ attributes: { "user_agent.original": "Mozilla/5.0", "sentry.op": "ui.webvital.lcp" } })).toEqual({
      attributes: { "sentry.op": "ui.webvital.lcp" },
    })
    expect(sdk.addEventProcessor).toHaveBeenCalledTimes(1)
  })

  it("reports the commit index.html names as its release, and none without it", () => {
    expect(options().release).toBeUndefined()
    const meta = Object.assign(document.createElement("meta"), { name: "app-commit", content: " 0c83f43a " })
    document.head.append(meta)
    sdk.init.mockClear()
    initSentry("https://k@o1.ingest.sentry.io/1")
    meta.remove()
    expect(options().release).toBe("0c83f43a")
  })
})
