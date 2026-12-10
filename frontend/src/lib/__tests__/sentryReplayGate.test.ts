import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const recorder = vi.hoisted(() => ({ name: "Replay", stop: vi.fn(() => Promise.resolve()), startBuffering: vi.fn() }))
const addIntegration = vi.hoisted(() => vi.fn())
const replay = vi.hoisted(() => vi.fn(() => recorder))
vi.mock("@sentry/react", () => ({ getClient: () => ({ addIntegration }) }))
vi.mock("../sentryReplay", () => ({ replay }))

import { isPrivatePath } from "../sentryRoutes"
import { resetRouteCommit, routeCommitted } from "../routeCommit"
import { onNavigation, onRouteCommit, resetReplayGate, startReplayWhenIdle, syncReplay } from "../sentryReplayGate"

const TOKEN = "s3cr3t-invite-token"
const at = (path: string) => window.history.replaceState({}, "", path)
/** Let the mocked chunk arrive. */
const loaded = () => vi.waitFor(() => expect(replay).toHaveBeenCalled())

beforeEach(() => {
  resetReplayGate()
  resetRouteCommit()
  for (const mock of [recorder.stop, recorder.startBuffering, addIntegration, replay]) mock.mockClear()
  at("/")
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("isPrivatePath", () => {
  it.each([
    [`/trips/join/${TOKEN}`, true],
    ["/trips/join", true],
    [`/trips/abc/invites/${TOKEN}`, true],
    ["/sign-in", true],
    ["/sign-in/factor-one", true],
    ["/sign-up/verify", true],
    ["/trips", false],
    ["/trips/abc", false],
    ["/trips/abc/day/2", false],
    ["/", false],
    ["/breathwork/session", false],
  ])("%s: %s", (path, expected) => {
    expect(isPrivatePath(path, "/")).toBe(expected)
  })

  // React Router matches without regard to case and on decoded segments,
  // and the server answers any path with the app.
  it.each([
    `/Trips/join/${TOKEN}`,
    `/TRIPS/JOIN/${TOKEN}`,
    `/trips/%6aoin/${TOKEN}`,
    `/%74rips/%4AOIN/${TOKEN}`,
    `/trips/abc/Invites/${TOKEN}`,
    `/trips/abc/%69nvites/${TOKEN}`,
    "/Sign-In",
    "/sign%2Din/factor-one",
    "/SIGN-UP/verify",
  ])("%s is private however it is written", (path) => {
    expect(isPrivatePath(path, "/")).toBe(true)
  })

  it("leaves a segment that is not valid encoding as it is", () => {
    expect(isPrivatePath(`/trips/join/%E0%A4%A`, "/")).toBe(true)
    expect(isPrivatePath("/trips/%E0%A4%A", "/")).toBe(false)
    // Decoded once, as the router does: this is not the invite page.
    expect(isPrivatePath(`/trips/%256aoin/${TOKEN}`, "/")).toBe(false)
  })

  it("reads a PR preview's path under its base", () => {
    expect(isPrivatePath(`/preview/pr/12/trips/join/${TOKEN}`, "/preview/pr/12/")).toBe(true)
    expect(isPrivatePath("/preview/pr/12/trips", "/preview/pr/12/")).toBe(false)
    expect(isPrivatePath(`/Preview/PR/12/Trips/%6aoin/${TOKEN}`, "/preview/pr/12/")).toBe(true)
  })
})

describe("the replay gate", () => {
  it("fetches nothing while the rate is 0, or for someone saving data", async () => {
    syncReplay("/", 0)
    onNavigation("/lab", 0)
    startReplayWhenIdle(0)
    vi.stubGlobal("navigator", { connection: { saveData: true } })
    syncReplay("/", 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(replay).not.toHaveBeenCalled()
  })

  it("starts recording on an ordinary page, once", async () => {
    syncReplay("/", 1)
    syncReplay("/lab", 1)
    await loaded()
    await vi.waitFor(() => expect(addIntegration).toHaveBeenCalledWith(recorder))
    syncReplay("/breathwork", 1)
    expect(addIntegration).toHaveBeenCalledTimes(1)
    expect(recorder.startBuffering).not.toHaveBeenCalled()
  })

  it("does not start on a page that was opened at an invite link or a sign-in step", async () => {
    for (const path of [`/trips/join/${TOKEN}`, "/sign-in", `/trips/abc/invites/${TOKEN}`]) {
      at(path)
      syncReplay(path, 1)
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(replay).not.toHaveBeenCalled()
    expect(addIntegration).not.toHaveBeenCalled()
  })

  it("does not start when the chunk arrives after the visitor reached a private page", async () => {
    syncReplay("/", 1)
    at(`/trips/join/${TOKEN}`)
    await loaded()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(addIntegration).not.toHaveBeenCalled()
  })

  it("stops before a navigation reaches a private page, and starts again once the next route is on screen", async () => {
    syncReplay("/", 1)
    await vi.waitFor(() => expect(addIntegration).toHaveBeenCalled())

    // The address bar still shows the old page when the navigation is announced.
    onNavigation(`/trips/join/${TOKEN}`, 1)
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    at(`/trips/join/${TOKEN}`)
    routeCommitted(`/trips/join/${TOKEN}`)
    onRouteCommit(`/trips/join/${TOKEN}`, 1)
    expect(recorder.startBuffering).not.toHaveBeenCalled()

    // Leaving for a route whose chunk is cold: the address bar has moved,
    // the invite page is still what the DOM holds, and time alone starts nothing.
    vi.useFakeTimers()
    onNavigation("/trips/abc", 1)
    at("/trips/abc")
    vi.advanceTimersByTime(60_000)
    syncReplay("/trips/abc", 1)
    expect(recorder.startBuffering).not.toHaveBeenCalled()

    routeCommitted("/trips/abc")
    onRouteCommit("/trips/abc", 1)
    expect(recorder.startBuffering).toHaveBeenCalledTimes(1)
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(addIntegration).toHaveBeenCalledTimes(1)
  })

  it("stops for an invite link written in another case or percent-encoded", async () => {
    syncReplay("/", 1)
    await vi.waitFor(() => expect(addIntegration).toHaveBeenCalled())
    onNavigation(`/Trips/%6aoin/${TOKEN}`, 1)
    expect(recorder.stop).toHaveBeenCalledTimes(1)
  })

  it("starts for the first time once the private page the visit began on has been replaced", async () => {
    at("/sign-in")
    routeCommitted("/sign-in")
    syncReplay("/sign-in", 1)
    onNavigation("/trips", 1)
    at("/trips")
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(replay).not.toHaveBeenCalled()

    routeCommitted("/trips")
    onRouteCommit("/trips", 1)
    await vi.waitFor(() => expect(addIntegration).toHaveBeenCalledWith(recorder))
    expect(recorder.stop).not.toHaveBeenCalled()
  })

  it("does not start when the chunk arrives while a private page is still on screen", async () => {
    at("/sign-in")
    routeCommitted("/sign-in")
    // A stray call for the next page, before its route has committed.
    at("/trips")
    syncReplay("/trips", 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(replay).not.toHaveBeenCalled()
    expect(addIntegration).not.toHaveBeenCalled()
  })

  it("does not start for a commit that a navigation to a private page has already overtaken", async () => {
    at("/sign-in")
    routeCommitted("/sign-in")
    onNavigation("/trips", 1)
    onNavigation(`/trips/join/${TOKEN}`, 1)
    at(`/trips/join/${TOKEN}`)
    routeCommitted("/trips")
    onRouteCommit("/trips", 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(addIntegration).not.toHaveBeenCalled()
  })
})
