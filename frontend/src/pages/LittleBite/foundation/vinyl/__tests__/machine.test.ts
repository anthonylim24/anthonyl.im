import { describe, expect, it } from 'vitest'
import { COME_OFF, heapReducer, initialHeap, invited, type HeapEvent, type HeapState } from '../machine'

type Id = 'a' | 'b' | 'c'
const PLACES = [
  { id: 'a' as const, x: 0.2, y: 0.5, z: 2 },
  { id: 'b' as const, x: 0.5, y: 0.5, z: 1 },
  { id: 'c' as const, x: 0.8, y: 0.5, z: 3 },
]
const run = (state: HeapState<Id>, ...events: HeapEvent<Id>[]) => events.reduce(heapReducer<Id>, state)
const kinds = (state: HeapState<Id>) => Object.fromEntries(Object.values(state.stickers).map((s) => [s.id, s.phase.kind]))
const grab = (id: Id): HeapEvent<Id> => ({ type: 'grab', id, grab: { x: 10, y: 0 } })
const pull = (id: Id, peeled: number): HeapEvent<Id> => ({ type: 'pull', id, pull: { x: -20, y: 0 }, peeled })
const down = run(initialHeap(PLACES, false), { type: 'arrive', id: 'a' }, { type: 'arrive', id: 'b' }, { type: 'arrive', id: 'c' }, { type: 'settled', id: 'a' }, { type: 'settled', id: 'b' }, { type: 'settled', id: 'c' })

describe('the heap at the start', () => {
  it('prints every place as a ghost on a first visit, stacked by z', () => {
    const heap = initialHeap(PLACES, false)
    expect(kinds(heap)).toEqual({ a: 'ghost', b: 'ghost', c: 'ghost' })
    expect(heap.order).toEqual(['b', 'a', 'c'])
    expect(heap.stickers.a.at).toEqual({ x: 0.2, y: 0.5 })
  })

  it('starts with everything down when the stickers are already on the page', () => {
    expect(kinds(initialHeap(PLACES, true))).toEqual({ a: 'down', b: 'down', c: 'down' })
  })
})

describe('arrival', () => {
  it('is pressed on, then down', () => {
    const pressing = run(initialHeap(PLACES, false), { type: 'arrive', id: 'a' })
    expect(kinds(pressing).a).toBe('pressing')
    expect(kinds(run(pressing, { type: 'settled', id: 'a' })).a).toBe('down')
  })

  it('cannot be taken hold of before it arrives', () => {
    const heap = initialHeap(PLACES, false)
    expect(run(heap, grab('a'))).toBe(heap)
  })
})

describe('peeling', () => {
  it('peels while the pull lifts less than half, and slaps back when let go', () => {
    const peeling = run(down, grab('a'), pull('a', 0.3))
    const phase = peeling.stickers.a.phase
    expect(phase.kind).toBe('peeling')
    if (phase.kind === 'peeling') expect(phase.peeled).toBe(0.3)
    const slapped = run(peeling, { type: 'release', id: 'a' })
    expect(kinds(slapped).a).toBe('pressing')
    expect(slapped.stickers.a.at).toEqual(down.stickers.a.at)
    expect(kinds(run(slapped, { type: 'settled', id: 'a' })).a).toBe('down')
  })

  it('comes off in the hand past half its area, and is on top of the heap', () => {
    const held = run(down, grab('b'), pull('b', 0.2), pull('b', COME_OFF))
    expect(kinds(held).b).toBe('held')
    expect(held.order[held.order.length - 1]).toBe('b')
  })

  it('comes up over the heap the moment it is taken hold of, and stays on top when let go', () => {
    const peeling = run(down, grab('b'), pull('b', 0.2))
    expect(peeling.order).toEqual(['a', 'c', 'b'])
    expect(run(peeling, { type: 'release', id: 'b' }, { type: 'settled', id: 'b' }).order).toEqual(['a', 'c', 'b'])
  })

  it('cannot take a second sticker while one is in the hand', () => {
    const peeling = run(down, grab('b'))
    expect(run(peeling, grab('a'))).toBe(peeling)
  })

  it('does not change the order for a touch that never peels', () => {
    expect(run(down, { type: 'touch', id: 'b' }).order).toEqual(down.order)
  })
})

describe('the invitation', () => {
  const fresh = initialHeap(PLACES, false, 'a')
  const arrive = (state: HeapState<Id>) =>
    run(state, ...(['a', 'b', 'c'] as const).flatMap((id): HeapEvent<Id>[] => [{ type: 'arrive', id }, { type: 'settled', id }]))

  it('waits until the whole heap is down', () => {
    expect(invited(fresh)).toBeNull()
    expect(invited(run(fresh, { type: 'arrive', id: 'a' }, { type: 'settled', id: 'a' }))).toBeNull()
    expect(invited(arrive(fresh))).toBe('a')
  })

  it('rests from the first frame when the stickers are already on the page', () => {
    expect(invited(initialHeap(PLACES, true, 'c'))).toBe('c')
  })

  it('goes at the first touch of any sticker, and does not come back', () => {
    const answered = run(arrive(fresh), { type: 'touch', id: 'b' })
    expect(invited(answered)).toBeNull()
    expect(invited(run(answered, { type: 'release', id: 'b' }, { type: 'settled', id: 'a' }))).toBeNull()
  })

  it('goes when a sticker is taken hold of during the arrival', () => {
    const pressing = run(fresh, { type: 'arrive', id: 'b' }, grab('b'))
    expect(pressing.invite).toBeNull()
  })

  it('names only a sticker that is in the heap', () => {
    expect(initialHeap(PLACES, true, 'z' as Id).invite).toBeNull()
  })
})

describe('carrying and dropping', () => {
  const held = run(down, grab('b'), pull('b', 0.9))

  it('goes where the pointer takes it and is pressed on where it is dropped', () => {
    const dropped = run(held, { type: 'move', id: 'b', at: { x: 0.1, y: 0.9 } }, { type: 'release', id: 'b' })
    expect(kinds(dropped).b).toBe('pressing')
    expect(dropped.stickers.b.at).toEqual({ x: 0.1, y: 0.9 })
    expect(dropped.stickers.b.home).toEqual({ x: 0.5, y: 0.5 })
    expect(dropped.order).toEqual(['a', 'c', 'b'])
    expect(kinds(run(dropped, { type: 'settled', id: 'b' })).b).toBe('down')
  })

  it('ignores a move for a sticker that is not in the hand', () => {
    expect(run(down, { type: 'move', id: 'a', at: { x: 0, y: 0 } })).toBe(down)
  })
})

describe('going home', () => {
  const moved = run(down, grab('a'), pull('a', 0.9), { type: 'move', id: 'a', at: { x: 0.9, y: 0.1 } }, { type: 'release', id: 'a' }, { type: 'settled', id: 'a' })

  it('flies back to its place on a double click, and is pressed on there', () => {
    const homing = run(moved, { type: 'home', id: 'a' })
    expect(kinds(homing).a).toBe('homing')
    expect(homing.stickers.a.at).toEqual({ x: 0.2, y: 0.5 })
    expect(kinds(run(homing, { type: 'settled', id: 'a' })).a).toBe('pressing')
  })

  it('does nothing for a sticker already at home', () => {
    expect(run(down, { type: 'home', id: 'c' })).toBe(down)
  })

  it('cannot be grabbed in flight', () => {
    const homing = run(moved, { type: 'home', id: 'a' })
    expect(run(homing, grab('a'))).toBe(homing)
  })
})

describe('any order of events', () => {
  it('always leaves each sticker in one known phase and the order a permutation', () => {
    let seed = 7
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed / 2 ** 31
    }
    const ids: Id[] = ['a', 'b', 'c']
    let state = initialHeap(PLACES, false)
    for (let i = 0; i < 2000; i++) {
      const id = ids[Math.floor(next() * 3)]
      const pick = Math.floor(next() * 8)
      const events: HeapEvent<Id>[] = [
        { type: 'touch', id },
        { type: 'arrive', id },
        { type: 'settled', id },
        grab(id),
        pull(id, next()),
        { type: 'move', id, at: { x: next(), y: next() } },
        { type: 'release', id },
        { type: 'home', id },
      ]
      state = heapReducer(state, events[pick])
      expect([...state.order].sort()).toEqual(ids)
      for (const sticker of Object.values(state.stickers)) {
        expect(['ghost', 'pressing', 'down', 'peeling', 'held', 'homing']).toContain(sticker.phase.kind)
        // Whatever is in the hand is the top of the heap.
        if (sticker.phase.kind === 'peeling' || sticker.phase.kind === 'held') expect(state.order[ids.length - 1]).toBe(sticker.id)
        if (sticker.phase.kind === 'ghost') expect(sticker.at).toEqual(sticker.home)
      }
    }
  })
})
