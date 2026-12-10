import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const recorder = vi.hoisted(() => ({ name: "Replay", stop: vi.fn(() => Promise.resolve()), startBuffering: vi.fn() }))
const addIntegration = vi.hoisted(() => vi.fn())
const replay = vi.hoisted(() => vi.fn(() => recorder))
vi.mock("@sentry/react", () => ({ getClient: () => ({ addIntegration }) }))
vi.mock("../sentryReplay", () => ({ replay }))

import { isPrivatePath } from "../sentryRoutes"
import { onNavigation, RESUME_AFTER_MS, resetReplayGate, startReplayWhenIdle, syncReplay } from "../sentryReplayGate"

const TOKEN = "s3cr3t-invite-token"
const at = (path: string) => window.history.replaceState({}, "", path)
/** Let the mocked chunk arrive. */
const loaded = () => vi.waitFor(() => expect(replay).toHaveBeenCalled())

beforeEach(() => {
  resetReplayGate()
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

  it("reads a PR preview's path under its base", () => {
    expect(isPrivatePath(`/preview/pr/12/trips/join/${TOKEN}`, "/preview/pr/12/")).toBe(true)
    expect(isPrivatePath("/preview/pr/12/trips", "/preview/pr/12/")).toBe(false)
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

  it("stops before a navigation reaches a private page, and starts again after leaving it", async () => {
    syncReplay("/", 1)
    await vi.waitFor(() => expect(addIntegration).toHaveBeenCalled())
    vi.useFakeTimers()

    // The address bar still shows the old page when the navigation is announced.
    onNavigation(`/trips/join/${TOKEN}`, 1)
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    at(`/trips/join/${TOKEN}`)
    vi.advanceTimersByTime(RESUME_AFTER_MS)
    expect(recorder.startBuffering).not.toHaveBeenCalled()

    // Leaving: nothing starts while the invite page is still up.
    onNavigation("/trips/abc", 1)
    expect(recorder.startBuffering).not.toHaveBeenCalled()
    at("/trips/abc")
    vi.advanceTimersByTime(RESUME_AFTER_MS)
    expect(recorder.startBuffering).toHaveBeenCalledTimes(1)
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(addIntegration).toHaveBeenCalledTimes(1)
  })

  it("starts for the first time after leaving the private page the visit began on", async () => {
    at("/sign-in")
    syncReplay("/sign-in", 1)
    vi.useFakeTimers()
    onNavigation("/trips", 1)
    at("/trips")
    vi.advanceTimersByTime(RESUME_AFTER_MS)
    vi.useRealTimers()
    await vi.waitFor(() => expect(addIntegration).toHaveBeenCalledWith(recorder))
    expect(recorder.stop).not.toHaveBeenCalled()
  })
})
