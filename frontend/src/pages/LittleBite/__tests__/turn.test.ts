import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scrollOf, spotAt, turned, whereabouts, type Chapter } from '../chapters'
import { PlaceKeeper, type Layout } from '../turn'

const panel = { left: 0, top: 0, width: 100, height: 100 }
const page = (width: number, height: number): Layout => {
  let top = 0
  const chapters = ([['hero', 1], ['photo', 2.1], ['week', 4.2], ['grow', 2.1], ['closing', 1.65]] as const).map(([id, screens]): Chapter => {
    const c = { id, top, height: height * screens, panel }
    top += c.height
    return c
  })
  return { chapters, screen: { width, height, canvas: height } }
}
const upright = page(390, 844)
const sideways = page(844, 390)
const end = ({ chapters, screen }: Layout) => chapters[chapters.length - 1].top + chapters[chapters.length - 1].height - screen.height

describe('a spot in the story', () => {
  it('is the same chapter and place on either shape of screen, and back', () => {
    for (const [a, b] of [[upright, sideways], [sideways, upright]]) {
      for (let y = 0; y <= end(a); y += 37) {
        const spot = spotAt(a.chapters, y, a.screen.height)!
        const there = scrollOf(spot, b.chapters, b.screen.height)!
        const [was, now] = [whereabouts(a.chapters, y, a.screen.height)!, whereabouts(b.chapters, there, b.screen.height)!]
        expect(now.id).toBe(was.id)
        expect(now.progress).toBeCloseTo(was.progress, 5)
        expect(there).toBeLessThanOrEqual(end(b) + 0.01)
        expect(scrollOf(spotAt(b.chapters, there, b.screen.height)!, a.chapters, a.screen.height)).toBeCloseTo(y, 3)
      }
    }
  })

  it('knows a turn from an address bar and from a wider window', () => {
    expect(turned(upright.screen, sideways.screen)).toBe(true)
    expect(turned(upright.screen, { ...upright.screen, height: 760 })).toBe(false)
    expect(turned({ width: 500, height: 520, canvas: 520 }, { width: 500, height: 480, canvas: 480 })).toBe(false)
    expect(turned(page(1440, 900).screen, page(1100, 900).screen)).toBe(false)
  })
})

describe('PlaceKeeper', () => {
  let y = 0
  const to = vi.fn(({ top }: { top: number }) => { y = Math.round(top) })
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    vi.advanceTimersByTime(1000)
    to.mockClear()
    vi.stubGlobal('scrollTo', to)
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  const at = (l: Layout) => whereabouts(l.chapters, y, l.screen.height)
  const reading = () => {
    const keeper = new PlaceKeeper()
    y = upright.chapters[3].top + 400
    keeper.seen(spotAt(upright.chapters, y, 844))
    return keeper
  }

  it('puts the visitor back at once when the page is at rest', () => {
    const keeper = reading()
    const was = at(upright)!
    keeper.laid(upright, sideways)
    expect(at(sideways)).toMatchObject({ id: 'grow' })
    expect(at(sideways)!.progress).toBeCloseTo(was.progress, 1)
  })

  it('holds the place through a browser that moves the page after the turn, then lets go', () => {
    const keeper = reading()
    keeper.laid(upright, sideways)
    const there = y
    y = 40
    keeper.scrolled()
    expect(y).toBe(there)
    vi.advanceTimersByTime(700)
    y = 40
    keeper.scrolled()
    expect(y).toBe(40)
  })

  it('moves a page that is still scrolling once, with the turn, and then leaves it alone', () => {
    const keeper = reading()
    keeper.scrolled()
    vi.advanceTimersByTime(30)
    keeper.laid(upright, sideways)
    expect(to).toHaveBeenCalledTimes(1)
    expect(at(sideways)?.id).toBe('grow')
    for (let i = 0; i < 20; i++) {
      y += 25
      keeper.scrolled()
      keeper.seen(spotAt(sideways.chapters, y, 390))
      vi.advanceTimersByTime(40)
    }
    expect(to).toHaveBeenCalledTimes(1)
  })

  it('gives way to a touch', () => {
    const keeper = reading()
    keeper.laid(upright, sideways)
    keeper.yield()
    y = 40
    keeper.scrolled()
    expect(y).toBe(40)
  })

  it('does nothing when only the height changes', () => {
    const keeper = reading()
    keeper.laid(upright, { ...upright, screen: { ...upright.screen, height: 760 } })
    expect(to).not.toHaveBeenCalled()
  })
})
