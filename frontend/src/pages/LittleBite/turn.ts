import { scrollOf, turned, type Chapter, type Screen, type Spot } from './chapters'

export interface Layout {
  chapters: Chapter[]
  screen: Screen
}

/** A page that has not moved for this long, in milliseconds, is at rest. */
const STILL = 150
/** A browser can lay the page out again, or move it, for this long after a turn. */
const HOLD = 600

/**
 * Keeps the visitor's place when the phone is turned. Every chapter is as tall as so many screens, so the same scroll is
 * elsewhere in the story once the screen's height is another. It moves the page as the new layout lands. Only a page at rest
 * is then held there: one already scrolling is left to go on, and a touch, a wheel or a key takes over at once.
 */
export class PlaceKeeper {
  private spot: Spot | null = null
  private turn: { to: Layout; at: number; moving: boolean } | null = null
  private moved = -Infinity
  private timer = 0

  /** Where the visitor is, each time the page follows them. */
  seen(spot: Spot | null) {
    if (!this.turn || this.turn.moving) this.spot = spot
  }

  /** The page was laid out again. */
  laid(was: Layout | null, to: Layout) {
    if (was && this.spot && turned(was.screen, to.screen)) {
      this.turn = { to, at: 0, moving: this.turn?.moving ?? performance.now() - this.moved < STILL }
      clearTimeout(this.timer)
      this.timer = window.setTimeout(() => this.yield(), HOLD)
    } else if (this.turn) this.turn.to = to
    this.land()
  }

  /** The page moved. */
  scrolled() {
    if (!this.turn) this.moved = performance.now()
    else if (!this.turn.moving && Math.abs(window.scrollY - this.turn.at) > 2) this.land()
  }

  /** The page is the visitor's again. */
  yield() {
    clearTimeout(this.timer)
    this.turn = null
  }

  private land() {
    const { turn, spot } = this
    const top = turn && spot && scrollOf(spot, turn.to.chapters, turn.to.screen.height)
    if (!turn || top === null) return
    window.scrollTo({ top, behavior: 'instant' })
    turn.at = window.scrollY
  }
}
