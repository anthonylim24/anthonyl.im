import { afterEach, describe, expect, it, vi } from "vitest"
import { acceptFix, project, type Fix } from "./track"
import { watchTrail } from "./capture"

const now = Date.now()
const p: Fix = { at: now, lat: 0, lng: 179.999, accuracy: 10, start: true }
const q: Fix = { ...p, at: now + 20_000, lng: -179.999, start: false }

describe("History traces", () => {
  it("rejects stale, invalid, noisy and improbable fixes without losing a valid movement", () => {
    expect(acceptFix(undefined, p, now)).toEqual(p)
    expect(acceptFix(p, q, q.at)).toEqual(q)
    expect(acceptFix(p, q, q.at + 31_000)).toBeUndefined()
    for (const bad of [{lat: NaN}, {lng: 181}, {accuracy: 61}, {lng: p.lng + .00001}, {at: now + 1000}, {lng: 5}]) {
      expect(acceptFix(p, {...q, ...bad}, q.at)).toBeUndefined()
    }
    expect(acceptFix(p, {...q, at: now + 601_000}, now + 601_000)?.start).toBe(true)
  })

  it("unwraps the date line, projects north upward and never connects a pause", () => {
    const [a,b,c] = project([p,q,{...p, lat:.001, start:true}])
    expect(b!.x).toBeGreaterThan(a!.x)
    expect(c!.y).toBeLessThan(a!.y)
    expect(b!.metres).toBeCloseTo(222.39, 1)
    expect(c!.metres).toBe(b!.metres)
    expect(c!.seconds).toBe(20)
    expect(project([p])[0]).toMatchObject({x:300,y:170})
  })
})

describe("Foreground consent", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
  it("stops the watch on hide, ignores delayed fixes and never resumes on its own", () => {
    const clear = vi.fn(), save = vi.fn()
    let emit!: PositionCallback
    const watch = vi.fn((cb: PositionCallback) => { emit = cb; return 5 })
    vi.stubGlobal("navigator", { geolocation: { watchPosition:watch, clearWatch:clear } })
    const visibility = vi.spyOn(document,"visibilityState","get").mockReturnValue("visible")
    const dispose = watchTrail(save, () => dispose(), vi.fn())
    const fix = { timestamp:Date.now(), coords:{latitude:1, longitude:2, accuracy:7} } as GeolocationPosition
    emit(fix)
    expect(save).toHaveBeenCalledOnce()
    visibility.mockReturnValue("hidden")
    document.dispatchEvent(new Event("visibilitychange"))
    expect(clear).toHaveBeenCalledWith(5)
    expect(() => watchTrail(save,vi.fn(),vi.fn())).toThrow()
    visibility.mockReturnValue("visible")
    document.dispatchEvent(new Event("visibilitychange"))
    vi.spyOn(Date,"now").mockReturnValue(fix.timestamp + 20_000)
    emit({...fix, timestamp:Date.now(), coords:{...fix.coords,latitude:1.001}})
    expect(save).toHaveBeenCalledOnce()
    expect(watch).toHaveBeenCalledOnce()
  })
})
