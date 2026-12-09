import { TODAY_START } from '../../foundation/content'
import type { FoodId } from '../../foundation/stickers'

/*
 * The whole of Stick it on as one small pure reducer. A sticker is on the backing sheet or on the
 * page; a move carries it from one to the other (or to another point of the page), and the page
 * (`landed`) changes only when a move touches down. Every move leaves at once, however many are in
 * the air already: a tap, a sticker let go of from the hand, and "Start the day over", which sends
 * everything home as one wave. A sticker in the air or in the hand is spoken for: a tap on it does
 * nothing, so a double tap is one tap.
 *
 * What changed is said in one word once the page has been still a moment (`quiet`): a burst of
 * seven taps is one sentence, with or without motion. The scene (StickItOn.tsx) animates whatever
 * is in `air`, answers each move with `land`, and says when the page is quiet. Nothing here knows
 * about pixels or time, so any order of events leaves a consistent page.
 */

export type Place = 'sheet' | 'wall'

/** A point on the page, as fractions of the wall box (as a composed spot is). */
export interface Point {
  x: number
  y: number
}

/** Where a sticker on the page lies: its composed spot, or the point it was pressed on at. */
export type Where = 'spot' | Point

/** A food on the page. */
export interface Stuck {
  id: FoodId
  at: Where
  /** When it was last pressed on; the later lies on top. */
  pressed: number
}

interface MoveBase {
  /** Serial of the move; the scene lands it by this. */
  n: number
  id: FoodId
  /** Where it leaves from. `hand`: it was being dragged, so there is no peel. */
  from: Place | 'hand'
  /** Part of "Start the day over": its place in the wave (0, 1, 2 …), 60 ms apart. */
  wave?: number
  /** The day was started over while it flew: once down, it goes home. */
  thenHome?: true
}

export type Move = MoveBase & ({ to: 'wall'; at: Where } | { to: 'sheet' })

/** One word for the live region: what changed since the last word, once the page was quiet. */
export interface Said {
  /** Changes with every word, so the same words twice are still two announcements. */
  n: number
  /** "Start the day over" was pressed since the last word; `added` then counts from the day's start. */
  reset: boolean
  /** Put on and taken off since then, in landing order. */
  added: readonly FoodId[]
  removed: readonly FoodId[]
  /** What was on the page when it was said, in landing order. */
  landed: readonly FoodId[]
}

export interface StickState {
  /** The foods on the page, in landing order. */
  landed: readonly Stuck[]
  /** In the air now, in the order they left: at most one move per sticker. */
  air: readonly Move[]
  /** Under a finger or the pointer. A sticker picked off the page is still on it until let go. */
  held: FoodId | null
  /** "Start the day over" was pressed and not yet said. */
  resetting: boolean
  said: Said | null
  serial: number
}

/**
 * Where the hand let go of a sticker: over the page at a point (already clamped by the scene),
 * thrown at the page (its composed spot), over the sheet, or over neither.
 */
export type Release = Where | 'sheet' | null

export type StickAction =
  /** A tap, a click, Enter or Space on a sticker. */
  | { type: 'toggle'; id: FoodId }
  /** A drag began on a sticker at rest, on the sheet or on the page. */
  | { type: 'grab'; id: FoodId }
  /** The drag ended. */
  | { type: 'drop'; id: FoodId; on: Release }
  /** An arrow key moved a sticker at rest on the page to `at` (already clamped by the scene). */
  | { type: 'nudge'; id: FoodId; at: Point }
  /** The move with this serial touched down. */
  | { type: 'land'; n: number }
  | { type: 'reset' }
  /** Nothing has moved for a moment: time to say what changed. */
  | { type: 'quiet' }

/** Already on the page when the section comes into view: they can be moved, never taken off. */
export const FIXED: readonly FoodId[] = TODAY_START

export const initialStickState: StickState = {
  landed: FIXED.map((id) => ({ id, at: 'spot', pressed: 0 })),
  air: [],
  held: null,
  resetting: false,
  said: null,
  serial: 0,
}

export const isFixed = (id: FoodId) => FIXED.includes(id)

/** The foods on the page, in landing order. */
export function foodsOf(landed: readonly Stuck[]): FoodId[] {
  return landed.map((stuck) => stuck.id)
}

/** Where a food lies on the page, or null when it is not on it. */
export function whereOf(state: StickState, id: FoodId): Where | null {
  return state.landed.find((stuck) => stuck.id === id)?.at ?? null
}

/** The foods on the page from the bottom up: the last pressed on lies on top. */
export function stackOf(state: StickState): FoodId[] {
  return foodsOf([...state.landed].sort((a, b) => a.pressed - b.pressed))
}

const isDown = (state: StickState, id: FoodId) => state.landed.some((stuck) => stuck.id === id)
const flightOf = (state: StickState, id: FoodId) => state.air.find((move) => move.id === id)
/** A food from the sheet goes home to it; one of the two, to its spot on the page. */
const homeOf = (id: FoodId): Place => (isFixed(id) ? 'wall' : 'sheet')

/** Where the sticker will lie once the air is clear. */
export function heading(state: StickState, id: FoodId): Place {
  const move = flightOf(state, id)
  if (move) return move.thenHome ? homeOf(id) : move.to
  return isDown(state, id) ? 'wall' : 'sheet'
}

/** What the sticker is doing now. */
export function statusOf(state: StickState, id: FoodId): Place | 'air' | 'hand' {
  if (state.held === id) return 'hand'
  if (flightOf(state, id)) return 'air'
  return isDown(state, id) ? 'wall' : 'sheet'
}

/** A drag may begin on any sticker at rest, while the hand is empty. */
export function canGrab(state: StickState, id: FoodId): boolean {
  return state.held === null && !flightOf(state, id)
}

/** Nothing moving and nothing in the hand. */
export function isIdle(state: StickState): boolean {
  return state.air.length === 0 && state.held === null
}

/** Away from home: a food that came from the sheet, or one of the two off its composed spot. */
const away = (id: FoodId, at: Where) => !isFixed(id) || at !== 'spot'
/** At rest on the page away from home (what is in the hand is the hand's). */
const restsAway = (state: StickState, stuck: Stuck) =>
  stuck.id !== state.held && !flightOf(state, stuck.id) && away(stuck.id, stuck.at)
/** On its way to a place on the page away from home, and not yet bound home. */
const fliesAway = (move: Move) => move.to === 'wall' && !move.thenHome && away(move.id, move.at)

/** Whether "Start the day over" has anything to do. */
export function canReset(state: StickState): boolean {
  return state.landed.some((stuck) => restsAway(state, stuck)) || state.air.some(fliesAway)
}

/** The way home from the page. */
function homeFrom(n: number, id: FoodId): Move {
  return isFixed(id) ? { n, id, from: 'wall', to: 'wall', at: 'spot' } : { n, id, from: 'wall', to: 'sheet' }
}

/** With the air clear, say in one word what changed since the last. */
function say(state: StickState): StickState {
  if (state.air.length > 0) return state
  const now = foodsOf(state.landed)
  const before = state.resetting ? FIXED : (state.said?.landed ?? FIXED)
  const added = now.filter((id) => !before.includes(id))
  const removed = before.filter((id) => !now.includes(id))
  if (!state.resetting && added.length === 0 && removed.length === 0) return state
  const n = state.serial + 1
  return { ...state, resetting: false, serial: n, said: { n, reset: state.resetting, added, removed, landed: now } }
}

/** Where a released sticker goes, from where it was picked up and where it was let go. */
function release(state: StickState, n: number, id: FoodId, on: Release): Move {
  const was = whereOf(state, id)
  if (on !== null && on !== 'sheet') return { n, id, from: 'hand', to: 'wall', at: on }
  // Off the page: over the sheet a food from the sheet goes back to it; the two stay on the page.
  if (on === 'sheet' && !isFixed(id)) return { n, id, from: 'hand', to: 'sheet' }
  // Over neither: back where it came from.
  return was === null ? { n, id, from: 'hand', to: 'sheet' } : { n, id, from: 'hand', to: 'wall', at: was }
}

export function stickReducer(state: StickState, action: StickAction): StickState {
  switch (action.type) {
    case 'toggle': {
      const { id } = action
      if (isFixed(id) || state.held === id || flightOf(state, id)) return state
      const n = state.serial + 1
      // A tap puts a sticker at its composed spot, or takes it off the page.
      const move: Move = isDown(state, id) ? { n, id, from: 'wall', to: 'sheet' } : { n, id, from: 'sheet', to: 'wall', at: 'spot' }
      return { ...state, serial: n, air: [...state.air, move] }
    }

    case 'grab':
      return canGrab(state, action.id) ? { ...state, held: action.id } : state

    case 'drop': {
      if (state.held !== action.id) return state
      const n = state.serial + 1
      return { ...state, held: null, serial: n, air: [...state.air, release(state, n, action.id, action.on)] }
    }

    case 'nudge': {
      const { id, at } = action
      if (state.held === id || flightOf(state, id) || !isDown(state, id)) return state
      return { ...state, landed: state.landed.map((stuck) => (stuck.id === id ? { ...stuck, at } : stuck)) }
    }

    case 'land': {
      const move = state.air.find((candidate) => candidate.n === action.n)
      if (!move) return state
      const air = state.air.filter((candidate) => candidate !== move)
      if (move.to === 'sheet') return { ...state, air, landed: state.landed.filter((stuck) => stuck.id !== move.id) }
      // Pressed on at its new place, on top of everything; the day keeps its order.
      const n = state.serial + 1
      const stuck: Stuck = { id: move.id, at: move.at, pressed: n }
      const landed = isDown(state, move.id)
        ? state.landed.map((other) => (other.id === move.id ? stuck : other))
        : [...state.landed, stuck]
      if (!move.thenHome) return { ...state, air, landed, serial: n }
      return { ...state, air: [...air, homeFrom(n + 1, move.id)], landed, serial: n + 1 }
    }

    case 'reset': {
      if (!canReset(state)) return state
      let serial = state.serial
      // Everything at rest away from home goes back together, 60 ms apart, in landing order.
      const wave: Move[] = state.landed
        .filter((stuck) => restsAway(state, stuck))
        .map((stuck, index) => ({ ...homeFrom(++serial, stuck.id), wave: index }))
      // What is on its way to the page lands, then goes home.
      const air = state.air.map((move): Move => (fliesAway(move) ? { ...move, thenHome: true } : move))
      return { ...state, serial, resetting: true, air: [...air, ...wave] }
    }

    case 'quiet':
      return say(state)
  }
}
