import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Component, createElement, Suspense, type ReactElement, type ReactNode } from "react"
import { act, render, screen } from "@testing-library/react"
import { IMPORT_DEADLINE_MS, importWithRetry, isChunkLoadError, lazyRetry, reloadForNewBuild } from "../lazyRetry"

const stale = () => new TypeError("Failed to fetch dynamically imported module: https://x/assets/photoreal-abc.js")

describe("isChunkLoadError", () => {
  it.each([
    "Failed to fetch dynamically imported module: https://x/assets/a.js",
    "Importing a module script failed.",
    "error loading dynamically imported module",
    "Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of \"text/html\".",
    "Unable to preload CSS for /assets/a.css",
  ])("recognises %s", (message) => {
    expect(isChunkLoadError(new Error(message))).toBe(true)
  })

  it("leaves ordinary errors alone", () => {
    expect(isChunkLoadError(new Error("Cannot read properties of undefined (reading 'lat')"))).toBe(false)
    expect(isChunkLoadError(null)).toBe(false)
  })
})

describe("importWithRetry", () => {
  it("tries a failed chunk once more", async () => {
    const load = vi.fn().mockRejectedValueOnce(stale()).mockResolvedValue({ default: "ok" })
    await expect(importWithRetry(load, 0)).resolves.toEqual({ default: "ok" })
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("gives up after the second failure", async () => {
    const load = vi.fn().mockRejectedValue(stale())
    await expect(importWithRetry(load, 0)).rejects.toThrow(/dynamically imported/)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("fails a stalled import at the deadline, as a chunk error, without asking again", async () => {
    vi.useFakeTimers()
    try {
      const load = vi.fn(() => new Promise<never>(() => {}))
      const result = importWithRetry(load, 0, 5_000)
      const caught = result.catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(5_000)
      const error = await caught
      expect(isChunkLoadError(error)).toBe(true)
      expect(String(error)).toMatch(/timed out after 5 s/)
      expect(load).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not retry a module that loaded and then threw", async () => {
    const load = vi.fn().mockRejectedValue(new Error("boom in module body"))
    await expect(importWithRetry(load, 0)).rejects.toThrow("boom")
    expect(load).toHaveBeenCalledTimes(1)
  })
})

describe("reloadForNewBuild", () => {
  const reload = vi.fn()
  beforeEach(() => {
    sessionStorage.clear()
    reload.mockClear()
    vi.stubGlobal("location", { ...window.location, reload })
  })
  afterEach(() => vi.unstubAllGlobals())

  it("reloads once, then refuses for a minute", () => {
    expect(reloadForNewBuild(1_000_000)).toBe(true)
    expect(reloadForNewBuild(1_030_000)).toBe(false)
    expect(reloadForNewBuild(1_061_000)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })
})

describe("lazyRetry preload", () => {
  type Module = { default: () => ReactElement }

  it("starts the import once, and the render reuses it", async () => {
    const load = vi.fn((): Promise<Module> => Promise.resolve({ default: () => createElement("p", null, "Trips index") }))
    const Page = lazyRetry(load)
    Page.preload()
    Page.preload()
    expect(load).toHaveBeenCalledTimes(1)
    render(createElement(Suspense, { fallback: null }, createElement(Page)))
    expect(await screen.findByText("Trips index")).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("forgets a failed preload, so the render tries again", async () => {
    const load = vi
      .fn<() => Promise<Module>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue({ default: () => createElement("p", null, "Loaded") })
    const Page = lazyRetry(load)
    Page.preload()
    await new Promise((resolve) => setTimeout(resolve, 0))
    render(createElement(Suspense, { fallback: null }, createElement(Page)))
    expect(await screen.findByText("Loaded")).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(2)
  })
})

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    return this.state.error ? createElement("p", null, `Failed: ${this.state.error.message}`) : this.props.children
  }
}

describe("lazyRetry prime", () => {
  type Module = { default: () => ReactElement }
  const page = (): Promise<Module> => Promise.resolve({ default: () => createElement("p", null, "Lim") })
  const guarded = (Page: ReturnType<typeof lazyRetry>) =>
    createElement(Boundary, null, createElement(Suspense, { fallback: createElement("p", null, "Loading") }, createElement(Page)))

  it("draws a primed component in the first commit, where a preloaded one shows its fallback first", async () => {
    const Primed = lazyRetry(page)
    const Preloaded = lazyRetry(page)
    await Primed.prime()
    Preloaded.preload()
    await new Promise((resolve) => setTimeout(resolve, 0))

    const primed = render(guarded(Primed))
    expect(primed.container).toHaveTextContent("Lim")
    primed.unmount()

    const preloaded = render(guarded(Preloaded))
    expect(preloaded.container).toHaveTextContent("Loading")
    expect(await screen.findByText("Lim")).toBeInTheDocument()
  })

  it("fails a render behind a stalled prime at the prime's own deadline", async () => {
    vi.useFakeTimers()
    try {
      const load = vi.fn(() => new Promise<Module>(() => {}))
      const Page = lazyRetry(load)
      void Page.prime()
      await act(() => vi.advanceTimersByTimeAsync(300))
      render(guarded(Page))
      expect(screen.getByText("Loading")).toBeInTheDocument()

      await act(() => vi.advanceTimersByTimeAsync(IMPORT_DEADLINE_MS - 301))
      expect(screen.getByText("Loading")).toBeInTheDocument()
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(screen.getByText(/Failed: Loading chunk timed out/)).toBeInTheDocument()
      expect(load).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("fails a render that starts after a stalled prime's deadline at once, without asking again", async () => {
    vi.useFakeTimers()
    try {
      const load = vi.fn(() => new Promise<Module>(() => {}))
      const Page = lazyRetry(load)
      void Page.prime()
      await act(() => vi.advanceTimersByTimeAsync(IMPORT_DEADLINE_MS + 1))

      render(guarded(Page))
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(screen.getByText(/Failed: Loading chunk timed out/)).toBeInTheDocument()
      expect(load).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("draws a timed-out prime's module if that request lands before the render", async () => {
    vi.useFakeTimers()
    try {
      let land: (module: Module) => void = () => {}
      const request = new Promise<Module>((resolve) => (land = resolve))
      const load = vi.fn(() => request)
      const Page = lazyRetry(load)
      void Page.prime()
      await act(() => vi.advanceTimersByTimeAsync(IMPORT_DEADLINE_MS + 1))
      await act(async () => land({ default: () => createElement("p", null, "Lim") }))

      render(guarded(Page))
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(screen.getByText("Lim")).toBeInTheDocument()
      expect(load).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
