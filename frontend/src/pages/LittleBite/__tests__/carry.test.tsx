import { act, renderHook } from '@testing-library/react'
import type { PointerEvent } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { paintedAt, placeFor } from '../chapters'
import { useShow } from '../useShow'

/* Food carried to the painted Nib, for a visitor whose browser cannot run the live one. */

/** Like the browser's own, its sides are getters, so a copy made by spreading it is empty. */
class Box {
  readonly #at: readonly [number, number, number, number]
  constructor(...at: [number, number, number, number]) {
    this.#at = at
  }
  get left() { return this.#at[0] }
  get top() { return this.#at[1] }
  get width() { return this.#at[2] }
  get height() { return this.#at[3] }
}
const boxed = <T extends HTMLElement>(el: T, ...at: [number, number, number, number]) => {
  el.getBoundingClientRect = () => new Box(...at) as unknown as DOMRect
  return el
}

const VIEW = { width: 1440, height: 900, canvas: 900, wide: true }
const PANEL = [60, 80, 600, 700] as const

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(seen: () => void) { seen() }
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
})
afterEach(() => vi.unstubAllGlobals())

describe('carrying food to the painted Nib', () => {
  const drop = (x: number, y: number) => {
    const page = document.createElement('div')
    Object.defineProperty(page, 'clientWidth', { value: VIEW.width })
    page.innerHTML = '<section data-chapter="hero"><div data-panel></div></section><i data-screen></i>'
    const section = boxed(page.querySelector('section')!, 0, 0, VIEW.width, VIEW.height)
    boxed(section.querySelector('div')!, ...PANEL)
    const painted = boxed(document.createElement('canvas'), 0, 0, VIEW.width, VIEW.height)
    for (const el of [page.querySelector('i')!, painted]) Object.defineProperty(el, 'offsetHeight', { value: VIEW.height })
    const { result } = renderHook(() => {
      const it = useShow(false)
      it.root.current = page
      it.canvas.current = painted
      return it
    })

    const food = document.createElement('button')
    food.setPointerCapture = () => {}
    const at = (name: string, clientX: number, clientY: number) => Object.assign(new Event(name), { pointerId: 1, clientX, clientY })
    act(() => {
      result.current.show.carry('strawberry', { button: 0, pointerId: 1, clientX: 700, clientY: 850, currentTarget: food } as unknown as PointerEvent<HTMLElement>)
      food.dispatchEvent(at('pointermove', x, y))
      food.dispatchEvent(at('pointerup', x, y))
    })
    return result.current.show.fed
  }
  const [left, top, width, height] = PANEL
  const nib = paintedAt(VIEW, placeFor({ id: 'hero', panel: { left, top, width, height } }, VIEW))

  it('feeds it where it is let go on Nib', () => {
    expect(drop(nib.x, nib.y)).toEqual(['strawberry'])
  })
  it('leaves it uneaten in the open sky', () => {
    expect(drop(nib.x, 20)).toEqual([])
  })
})
