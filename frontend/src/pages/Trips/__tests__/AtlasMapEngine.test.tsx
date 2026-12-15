import { afterAll, beforeAll, expect, it, vi } from "vitest"
import { act, render, waitFor } from "@testing-library/react"
import type { AtlasMapHandle, AtlasMapOptions } from "../map/engine"
import type { AtlasPin } from "../map/geo"
import { stubMatchMedia } from "./tripFixtures"

const { engine } = vi.hoisted(() => ({
  engine: { options: null as AtlasMapOptions | null, handle: null as Record<string, ReturnType<typeof vi.fn>> | null },
}))
vi.mock("../map/engine", () => ({
  createAtlasMap: (_host: HTMLElement, options: AtlasMapOptions): AtlasMapHandle => {
    engine.options = options
    const calls: Record<string, ReturnType<typeof vi.fn>> = { destroy: vi.fn(), setPins: vi.fn() }
    engine.handle = calls
    return new Proxy(calls, { get: (target, key: string) => (target[key] ??= vi.fn()) }) as unknown as AtlasMapHandle
  },
}))

import { AtlasMap } from "../map/AtlasMap"

const observers: { disconnect: ReturnType<typeof vi.fn> }[] = []
class Observer {
  disconnect = vi.fn()
  constructor() {
    observers.push(this)
  }
  observe() {}
  unobserve() {}
}

beforeAll(() => {
  stubMatchMedia(false)
  vi.stubGlobal("WebGL2RenderingContext", class {})
  vi.stubGlobal("ResizeObserver", Observer)
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) => (kind === "webgl2" ? { getExtension: () => null } : null)) as never)
})
afterAll(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const pins = (title: string): AtlasPin[] => [{ id: "s1", lat: 38.7, lng: -9.14, title, label: "1", variant: "stop" }]

it("lets go of the map when its GL context dies, and draws the chart instead", async () => {
  const view = render(<AtlasMap pins={pins("Time Out Market")} frameKey="k" label="Map of day 1" />)
  await waitFor(() => expect(engine.options).not.toBeNull())
  const handle = engine.handle!
  act(() => engine.options!.onError!())
  expect(handle.destroy).toHaveBeenCalledTimes(1)
  expect(observers[observers.length - 1]!.disconnect).toHaveBeenCalled()
  expect(view.container.querySelector("svg[aria-hidden] polyline, svg[aria-hidden] circle")).not.toBeNull()
  const setPins = handle.setPins!.mock.calls.length
  view.rerender(<AtlasMap pins={pins("Fado")} frameKey="k" label="Map of day 1" />)
  expect(handle.setPins!.mock.calls.length).toBe(setPins)
  view.unmount()
  expect(handle.destroy).toHaveBeenCalledTimes(1)
})

it("measures workspace overlays alongside the map controls when the map is ready", async () => {
  engine.options = null
  const view = render(
    <AtlasMap pins={pins("Market")} frameKey="k" label="Map of day 1">
      <p data-map-overlay>Day 1</p>
      <button data-map-overlay>Fly in 3D</button>
    </AtlasMap>,
  )
  await waitFor(() => expect(engine.options).not.toBeNull())
  act(() => engine.options!.onReady!())
  const overlays = Array.from(engine.options!.overlays!())
  expect(overlays).toContain(view.getByText("Day 1"))
  expect(overlays).toContain(view.getByText("Fly in 3D"))
  expect(overlays.some((el) => el.contains(view.getByRole("button", { name: "Zoom in" })))).toBe(true)
  view.unmount()
})
