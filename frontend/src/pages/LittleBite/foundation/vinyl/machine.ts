import type { Vec } from './geometry'

/*
 * One machine per sticker, and the heap's stacking order, as a pure reducer.
 *
 *   ghost ─arrive─▶ pressing ─settled─▶ down ─grab─▶ peeling ─pull past half─▶ held
 *                     ▲   ▲               ▲  │          │                       │
 *                     │   └───release─────┼──┼──────────┘ (slaps back)          │
 *                     │                   │  └─home─▶ homing ─settled─┐         │
 *                     └───────────────────┼───────────────────────────┘         │
 *                     └───────────────────┴──────────────release (dropped)──────┘
 *
 * The order is decided here and nowhere else: a sticker taken hold of goes to the top of the heap
 * and stays there, so the one being peeled or carried is the top thing on the page and the
 * renderer only draws `order` from bottom to top.
 *
 * One sticker may hold the heap's invitation: once every sticker is down it rests with a corner
 * lifted, until the visitor first touches any sticker.
 *
 * Positions are the sticker's centre in fractions of the heap's box (`heap.ts`), so a resize keeps
 * a moved sticker where it was on the composition. Nothing here knows about pixels, springs or
 * time: the scene animates toward whatever the phase says and answers with `settled`.
 */

/** Pulled past this much of its area, a sticker comes off in the hand. */
export const COME_OFF = 0.5

export type Phase =
  /** Its place is printed; the sticker is not on the page yet. */
  | { kind: 'ghost' }
  /** The press-on beat is playing (arrival, a slap back, a drop). */
  | { kind: 'pressing' }
  | { kind: 'down' }
  /** An edge is coming up under the pointer. `grab` is in the sticker's frame (px). */
  | { kind: 'peeling'; grab: Vec; pull: Vec; peeled: number }
  /** Off the page and in the hand; `grab` (sticker frame, px) stays under the pointer. */
  | { kind: 'held'; grab: Vec }
  /** Lifted and on its way back to its place. */
  | { kind: 'homing' }

export type PhaseKind = Phase['kind']

export interface StickerState<Id extends string = string> {
  id: Id
  phase: Phase
  /** Where it is (or is being put), in box fractions. */
  at: Vec
  /** Its place in the composition. */
  home: Vec
}

export interface HeapState<Id extends string = string> {
  stickers: Readonly<Record<Id, StickerState<Id>>>
  /** Bottom to top. */
  order: readonly Id[]
  /** The sticker that will rest with a corner lifted; null once any sticker has been touched. */
  invite: Id | null
}

export type HeapEvent<Id extends string = string> =
  | { type: 'arrive'; id: Id }
  /** The press-on beat, or the flight home, has come to rest. */
  | { type: 'settled'; id: Id }
  /** A pointer came down on the sticker (before it is known whether it will peel). */
  | { type: 'touch'; id: Id }
  | { type: 'grab'; id: Id; grab: Vec }
  /** The pointer moved while peeling: the pull so far and how much of the area it has lifted. */
  | { type: 'pull'; id: Id; pull: Vec; peeled: number }
  /** The pointer moved while held. */
  | { type: 'move'; id: Id; at: Vec }
  | { type: 'release'; id: Id }
  /** A double click: back to its place. */
  | { type: 'home'; id: Id }

export function initialHeap<Id extends string>(
  places: readonly { id: Id; x: number; y: number; z: number }[],
  arrived: boolean,
  invite: Id | null = null,
): HeapState<Id> {
  const stickers = {} as Record<Id, StickerState<Id>>
  for (const place of places) {
    const home = { x: place.x, y: place.y }
    stickers[place.id] = { id: place.id, phase: arrived ? { kind: 'down' } : { kind: 'ghost' }, at: home, home }
  }
  const order = [...places].sort((a, b) => a.z - b.z).map((place) => place.id)
  return { stickers, order, invite: invite !== null && invite in stickers ? invite : null }
}

const toTop = <Id extends string>(order: readonly Id[], id: Id): readonly Id[] =>
  order[order.length - 1] === id ? order : [...order.filter((other) => other !== id), id]

/** The next phase, or null when the event means nothing in this one. */
function step<Id extends string>(sticker: StickerState<Id>, event: HeapEvent<Id>): Partial<StickerState<Id>> | null {
  const { phase } = sticker
  switch (event.type) {
    case 'arrive':
      return phase.kind === 'ghost' ? { phase: { kind: 'pressing' } } : null
    case 'settled':
      if (phase.kind === 'pressing') return { phase: { kind: 'down' } }
      if (phase.kind === 'homing') return { phase: { kind: 'pressing' } }
      return null
    case 'touch':
      return null
    case 'grab':
      return grabbable(phase)
        ? { phase: { kind: 'peeling', grab: event.grab, pull: { x: 0, y: 0 }, peeled: 0 } }
        : null
    case 'pull':
      if (phase.kind !== 'peeling') return null
      if (event.peeled >= COME_OFF) return { phase: { kind: 'held', grab: phase.grab } }
      return { phase: { ...phase, pull: event.pull, peeled: event.peeled } }
    case 'move':
      return phase.kind === 'held' ? { at: event.at } : null
    case 'release':
      // Let go early it slaps back where it is; dropped, it is pressed on where it was let go.
      return phase.kind === 'peeling' || phase.kind === 'held' ? { phase: { kind: 'pressing' } } : null
    case 'home': {
      const away = sticker.at.x !== sticker.home.x || sticker.at.y !== sticker.home.y
      return away && (phase.kind === 'down' || phase.kind === 'pressing') ? { phase: { kind: 'homing' }, at: sticker.home } : null
    }
  }
}

export function heapReducer<Id extends string>(state: HeapState<Id>, event: HeapEvent<Id>): HeapState<Id> {
  const sticker = state.stickers[event.id]
  if (!sticker) return state
  // One sticker in the hand at a time, and nothing passes over it.
  if ((event.type === 'grab' || event.type === 'home') && state.order.some((id) => inHand(state.stickers[id].phase))) return state
  // The first touch of any sticker answers the invitation.
  const touched = event.type === 'touch' || event.type === 'grab'
  const invite = touched && sticker.phase.kind !== 'ghost' ? null : state.invite
  const change = step(sticker, event)
  if (!change) return invite === state.invite ? state : { ...state, invite }
  const next = { ...sticker, ...change }
  // Taken hold of, it comes up over everything and stays on top; flying home, it passes over the heap.
  const order = event.type === 'grab' || next.phase.kind === 'homing' ? toTop(state.order, event.id) : state.order
  return { stickers: { ...state.stickers, [event.id]: next }, order, invite }
}

const inHand = (phase: Phase) => phase.kind === 'peeling' || phase.kind === 'held'

/** Whether a sticker can be taken hold of now. */
export function grabbable(phase: Phase): boolean {
  return phase.kind === 'down' || phase.kind === 'pressing'
}

/** The sticker resting with a corner lifted now: the invitation, once the whole heap is down. */
export function invited<Id extends string>(state: HeapState<Id>): Id | null {
  if (state.invite === null) return null
  for (const id of state.order) if (state.stickers[id].phase.kind !== 'down') return null
  return state.invite
}
