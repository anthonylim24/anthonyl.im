import { TODAY_START } from '../../foundation/content'
import type { FoodId } from '../../foundation/stickers'

/*
 * The whole of Stick it on as one small pure reducer. A sticker is on the backing sheet or on the
 * wall; a move carries it from one to the other, and the page's foods (`landed`) change only when
 * a move touches down. Requests wait in `queue` and leave one at a time: a sticker "leaves as the
 * one before it touches down". The exceptions are both deliberate: starting the day over sends
 * the wall back as one wave, and a sticker let go of over nothing snaps home at once.
 *
 * The scene (StickItOn.tsx) animates whatever is in `air` and answers each move with `land`.
 * Nothing here knows about pixels or time, so any order of events leaves a consistent page.
 */

export type Place = 'sheet' | 'wall'

export interface Move {
  /** Serial of the move; the scene lands it by this. */
  n: number
  id: FoodId
  to: Place
  /** Where it leaves from. `hand`: it was being dragged, so there is no peel. */
  from: Place | 'hand'
  /** Part of "Start the day over": its place in the wave (0, 1, 2 …), 60 ms apart. */
  wave?: number
  /** Belongs to a reset, which is announced once, when the last of it is down. */
  reset?: boolean
}

export interface Said {
  /** Changes with every announcement, so the same words twice are still two announcements. */
  n: number
  kind: 'added' | 'removed' | 'reset'
  id: FoodId | null
  /** What was on the page when it was said. */
  landed: readonly FoodId[]
}

export interface StickState {
  /** The foods pressed on the page, in landing order (the last landed is on top). */
  landed: readonly FoodId[]
  /** In the air now: one move, or a reset's wave. */
  air: readonly Move[]
  /** Asked for and waiting to leave. */
  queue: readonly Move[]
  /** Under a finger or the pointer. */
  held: FoodId | null
  /** A reset is under way and has not been announced yet. */
  resetting: boolean
  said: Said | null
  serial: number
}

export type StickAction =
  /** A tap, a click, Enter or Space on a sticker. */
  | { type: 'toggle'; id: FoodId }
  /** A drag began on a sticker at rest on the sheet. */
  | { type: 'grab'; id: FoodId }
  /** The drag ended: over the page (or flicked at it), or not. */
  | { type: 'drop'; id: FoodId; stick: boolean }
  /** The move with this serial touched down. */
  | { type: 'land'; n: number }
  | { type: 'reset' }

/** Already on the page when the section comes into view; they stay. */
export const FIXED: readonly FoodId[] = TODAY_START

export const initialStickState: StickState = {
  landed: FIXED,
  air: [],
  queue: [],
  held: null,
  resetting: false,
  said: null,
  serial: 0,
}

const isFixed = (id: FoodId) => FIXED.includes(id)
const other = (place: Place): Place => (place === 'wall' ? 'sheet' : 'wall')

/** Where the sticker lies, or is about to: the place of its move in the air, else where it rests. */
function heading(state: StickState, id: FoodId): Place {
  const flying = state.air.find((move) => move.id === id)
  if (flying) return flying.to
  return state.landed.includes(id) ? 'wall' : 'sheet'
}

/** Where the sticker will be once everything asked for has happened. */
export function intended(state: StickState, id: FoodId): Place {
  const waiting = state.queue.find((move) => move.id === id)
  return waiting ? waiting.to : heading(state, id)
}

/** What the sticker is doing now. */
export function statusOf(state: StickState, id: FoodId): Place | 'air' | 'hand' {
  if (state.held === id) return 'hand'
  if (state.air.some((move) => move.id === id)) return 'air'
  // Let go of and waiting its turn: it hangs where it was released.
  if (state.queue.some((move) => move.id === id && move.from === 'hand')) return 'air'
  return state.landed.includes(id) ? 'wall' : 'sheet'
}

/** A drag may begin only on a sticker lying on the sheet with nothing asked of it. */
export function canGrab(state: StickState, id: FoodId): boolean {
  return (
    !isFixed(id) &&
    state.held === null &&
    !state.landed.includes(id) &&
    !state.air.some((move) => move.id === id) &&
    !state.queue.some((move) => move.id === id)
  )
}

/** Nothing moving, nothing waiting, nothing in the hand. */
export function isIdle(state: StickState): boolean {
  return state.air.length === 0 && state.queue.length === 0 && state.held === null
}

/** Whether "Start the day over" has anything to do. */
export function canReset(state: StickState): boolean {
  return (
    state.landed.some((id) => !isFixed(id)) ||
    state.queue.length > 0 ||
    state.air.some((move) => move.to === 'wall')
  )
}

/** The next sticker leaves when the air is clear; a finished reset is announced once. */
function settle(state: StickState): StickState {
  let next = state
  if (next.air.length === 0 && next.queue.length > 0) {
    next = { ...next, air: [next.queue[0]], queue: next.queue.slice(1) }
  }
  if (next.resetting && ![...next.air, ...next.queue].some((move) => move.reset)) {
    const n = next.serial + 1
    next = { ...next, resetting: false, serial: n, said: { n, kind: 'reset', id: null, landed: next.landed } }
  }
  return next
}

export function stickReducer(state: StickState, action: StickAction): StickState {
  switch (action.type) {
    case 'toggle': {
      const { id } = action
      if (isFixed(id) || state.held === id) return state
      // Asked for and not yet begun: a second tap takes the request back.
      if (state.queue.some((move) => move.id === id)) {
        return settle({ ...state, queue: state.queue.filter((move) => move.id !== id) })
      }
      const from = heading(state, id)
      const n = state.serial + 1
      return settle({ ...state, serial: n, queue: [...state.queue, { n, id, from, to: other(from) }] })
    }

    case 'grab':
      return canGrab(state, action.id) ? { ...state, held: action.id } : state

    case 'drop': {
      if (state.held !== action.id) return state
      const n = state.serial + 1
      const base = { ...state, held: null, serial: n }
      // Let go of over nothing: it snaps home now, whatever else is in the air.
      if (!action.stick) return settle({ ...base, air: [...state.air, { n, id: action.id, from: 'hand', to: 'sheet' }] })
      // Thrown at the page: it is next, ahead of anything tapped while it was held.
      return settle({ ...base, queue: [{ n, id: action.id, from: 'hand', to: 'wall' }, ...state.queue] })
    }

    case 'land': {
      const move = state.air.find((candidate) => candidate.n === action.n)
      if (!move) return state
      const air = state.air.filter((candidate) => candidate !== move)
      const wasDown = state.landed.includes(move.id)
      if (move.to === 'wall') {
        if (wasDown) return settle({ ...state, air })
        const landed = [...state.landed, move.id]
        const n = state.serial + 1
        return settle({ ...state, air, landed, serial: n, said: { n, kind: 'added', id: move.id, landed } })
      }
      if (!wasDown) return settle({ ...state, air })
      const landed = state.landed.filter((id) => id !== move.id)
      if (move.reset) return settle({ ...state, air, landed })
      const n = state.serial + 1
      return settle({ ...state, air, landed, serial: n, said: { n, kind: 'removed', id: move.id, landed } })
    }

    case 'reset': {
      if (!canReset(state)) return state
      let serial = state.serial
      // Everything at rest on the wall goes back together, 60 ms apart, in landing order.
      const wave: Move[] = state.landed
        .filter((id) => !isFixed(id) && !state.air.some((move) => move.id === id))
        .map((id, index) => ({ n: ++serial, id, from: 'wall', to: 'sheet', wave: index, reset: true }))
      // What is already on its way to the wall lands first, then follows.
      const after: Move[] = state.air
        .filter((move) => move.to === 'wall')
        .map((move) => ({ n: ++serial, id: move.id, from: 'wall', to: 'sheet', reset: true }))
      // A sticker let go of and still waiting to fly goes home instead.
      const home: Move[] = state.queue
        .filter((move) => move.from === 'hand')
        .map((move) => ({ n: ++serial, id: move.id, from: 'hand', to: 'sheet' }))
      return settle({
        ...state,
        serial,
        resetting: true,
        air: [...state.air, ...wave, ...home],
        queue: after,
      })
    }
  }
}
