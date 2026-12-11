import fc from "fast-check"
import { describe, expect, it } from "vitest"
import { editorReducer, initialEditor, sameContent, savePatch, type Editor, type EditorEvent, type UndoMark } from "../editorMachine"
import { addDays } from "../meta"
import { ideaToDay, moveItemToDay } from "../tripEdits"
import type { ItineraryItem, Trip } from "../types"
import { applyDetailsPatch, type DatePlan } from "../workspace/tripDetails"
import { makeItem, makeTrip } from "./tripFixtures"

// Property check of the save protocol: the real editor reducer against a
// modelled `PATCH /api/trips/:id` (compare-and-set on `baseUpdatedAt`) and
// `useTripEditor`'s save effect. What each step stands for, how to run it and
// how to read a counterexample: .agents/skills/verify-trip-save/SKILL.md.

const RUNS = Number(process.env.SAVE_PROTOCOL_RUNS ?? 5000)
const SEED = process.env.SAVE_PROTOCOL_SEED === undefined ? undefined : Number(process.env.SAVE_PROTOCOL_SEED)
const TIMEOUT_MS = Math.max(30_000, RUNS * 6)
const DAYS = 2
const STOPS = 2
const IDEAS = 2

const stamp = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString()
const stopId = (day: number, stop: number) => `s${day}${stop}`
const dayId = (day: number) => `day-${day}`
const ideaId = (idea: number) => `w${idea}`

function startTrip(): Trip {
  return makeTrip({
    updatedAt: stamp(0),
    days: Array.from({ length: DAYS }, (_, d) => ({
      id: dayId(d),
      date: `2026-07-1${d}`,
      items: Array.from({ length: STOPS }, (_, s) => makeItem({ id: stopId(d, s), title: `Stop ${d}${s}` })),
    })),
    ideas: Array.from({ length: IDEAS }, (_, n) => makeItem({ id: ideaId(n), title: `Idea ${n}` })),
  })
}

/** An edit to a stop, on its day or on the wishlist. */
const editItem = (trip: Trip, id: string, change: Partial<ItineraryItem>): Trip => ({
  ...trip,
  days: trip.days.map((d) => (d.items.some((i) => i.id === id) ? { ...d, items: d.items.map((i) => (i.id === id ? { ...i, ...change } : i)) } : d)),
  ideas: trip.ideas?.some((i) => i.id === id) ? trip.ideas.map((i) => (i.id === id ? { ...i, ...change } : i)) : trip.ideas,
})
const editDay = (trip: Trip, day: number, title: string): Trip => ({
  ...trip,
  days: trip.days.map((d) => (d.id === dayId(day) ? { ...d, title } : d)),
})
const addItem = (trip: Trip, day: number, item: ItineraryItem): Trip => ({
  ...trip,
  days: trip.days.map((d) => (d.id === dayId(day) ? { ...d, items: [...d.items, item] } : d)),
})
const dayOfStop = (trip: Trip, id: string) => trip.days.find((d) => d.items.some((i) => i.id === id))?.id
/** "Move to another day" from the stop editor; null when the stop is gone or already on that day. */
function moveStop(trip: Trip, id: string, to: number): { trip: Trip; day: string } | null {
  const from = dayOfStop(trip, id)
  const target = trip.days[to % trip.days.length]!.id
  if (!from || from === target) return null
  return { trip: { ...trip, days: moveItemToDay(trip.days, from, id, target) }, day: target }
}
/** The wishlist's "Add to a day"; null when the idea is no longer on the wishlist. */
function placeIdea(trip: Trip, id: string, to: number): { trip: Trip; day: string } | null {
  const target = trip.days[to % trip.days.length]!.id
  const next = ideaToDay(trip, id, target)
  return next === trip ? null : { trip: next, day: target }
}
/** Trip details: one more day at the end, every day kept on its date. */
const extend = (trip: Trip): Trip =>
  applyDetailsPatch(trip, { dates: { startDate: trip.startDate, endDate: addDays(trip.endDate, 1), plan: "keep", outside: "ideas" } })
/** Trip details: the start a day earlier, by `plan`; `whole` moves the end with it (shift only, so no day drops). */
const earlier = (trip: Trip, { plan, whole }: Earlier): Trip =>
  applyDetailsPatch(trip, {
    dates: { startDate: addDays(trip.startDate, -1), endDate: whole ? addDays(trip.endDate, -1) : trip.endDate, plan, outside: "ideas" },
  })
const MOVED: UndoMark = { label: "Moved a stop to another day", toast: true }
const EXTENDED: UndoMark = { label: "Changed the trip dates" }
const PLACED: UndoMark = { label: "Added an idea to a day", toast: true }

class Server {
  trip = startTrip()
  private clock = 0
  private next() {
    this.clock += 1
    return stamp(this.clock)
  }
  patch(sent: Trip, against: string): { ok: Trip } | { conflict: Trip } {
    if (this.trip.updatedAt !== against) return { conflict: this.trip }
    const patch: Partial<ReturnType<typeof savePatch>> = savePatch(sent, against)
    delete patch.baseUpdatedAt
    const { description, budget, ...fields } = patch
    const defined = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
    const stored: Trip = {
      ...this.trip,
      ...defined,
      description: description === null ? undefined : (description ?? this.trip.description),
      budget: budget === null ? undefined : (budget ?? this.trip.budget),
      updatedAt: this.next(),
    }
    // withoutScheduledIdeas: an idea whose id is on a day is dropped from the wishlist.
    const onDays = new Set(stored.days.flatMap((d) => d.items.map((i) => i.id)))
    this.trip = { ...stored, ideas: stored.ideas?.filter((i) => !onDays.has(i.id)) }
    return { ok: this.trip }
  }
  write(change: (trip: Trip) => Trip) {
    this.trip = { ...change(this.trip), updatedAt: this.next() }
  }
}

/**
 * What happens to one request: `answered` (the server handles it and the
 * answer arrives), `handled` (the server handles it; the answer is still on
 * its way and arrives at a later step, so answers can overtake each other),
 * `requestLost`, `answerLost`.
 */
type Fate = "answered" | "handled" | "requestLost" | "answerLost"
type Earlier = { plan: DatePlan; whole: false } | { plan: "shift"; whole: true }
type Step =
  | { k: "mineNotes"; day: number; stop: number }
  | { k: "mineDayTitle"; day: number }
  | { k: "mineAdd"; day: number }
  | { k: "debounce" }
  | { k: "undo" }
  | { k: "redo" }
  | { k: "theirsTitle"; day: number; stop: number }
  | { k: "theirsDayTitle"; day: number }
  | { k: "theirsAdd"; day: number }
  | { k: "mineMove"; day: number; stop: number; to: number }
  | { k: "theirsMove"; day: number; stop: number; to: number }
  | { k: "mineExtend" }
  | { k: "theirsExtend" }
  | ({ k: "mineEarlier" } & Earlier)
  | ({ k: "theirsEarlier" } & Earlier)
  | { k: "minePlace"; idea: number; to: number }
  | { k: "theirsPlace"; idea: number; to: number }
  | { k: "mineIdeaNotes"; idea: number }
  | { k: "theirsIdeaNotes"; idea: number }
  | { k: "hear"; how: "trip-changed" | "refetch" }
  | { k: "network"; pick: number; fate: Fate }
  | { k: "retry" }
  | { k: "resolve"; keep: "mine" | "theirs" }

const day = fc.integer({ min: 0, max: DAYS - 1 })
const stop = fc.integer({ min: 0, max: STOPS - 1 })
const idea = fc.integer({ min: 0, max: IDEAS - 1 })
/** A day by its place on the trip as it is when the step runs (the trip may have grown). */
const toDay = fc.nat(3)
const earlierArb = fc.constantFrom<Earlier>({ plan: "shift", whole: false }, { plan: "keep", whole: false }, { plan: "shift", whole: true })
interface Mix {
  undo: boolean
  theirs: boolean
  /** The network may lose a request or its answer (not only answer late or out of order). */
  lossy: boolean
  /** Stops move to another day. */
  moves: boolean
  /** The trip gets longer. */
  dates: boolean
  /** Wishlist ideas go onto days, and their notes change. */
  ideas: boolean
  /** Up to 40 steps. Otherwise fast-check's default size keeps a run to 10. */
  long: boolean
}

const stepsArb = (mix: Mix) => fc.array(stepArb(mix), { maxLength: 40, size: mix.long ? "max" : undefined })
const stepArb = ({ undo, theirs, lossy, moves, dates, ideas }: Mix): fc.Arbitrary<Step> =>
  fc.oneof(
    { weight: 4, arbitrary: fc.record({ k: fc.constant("mineNotes" as const), day, stop }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant("mineDayTitle" as const), day }) },
    { weight: 2, arbitrary: fc.record({ k: fc.constant("mineAdd" as const), day }) },
    { weight: 4, arbitrary: fc.constant({ k: "debounce" as const }) },
    { weight: undo ? 2 : 0, arbitrary: fc.constant({ k: "undo" as const }) },
    { weight: undo ? 1 : 0, arbitrary: fc.constant({ k: "redo" as const }) },
    { weight: theirs ? 2 : 0, arbitrary: fc.record({ k: fc.constant("theirsTitle" as const), day, stop }) },
    { weight: theirs ? 2 : 0, arbitrary: fc.record({ k: fc.constant("theirsDayTitle" as const), day }) },
    { weight: theirs ? 1 : 0, arbitrary: fc.record({ k: fc.constant("theirsAdd" as const), day }) },
    { weight: moves ? 2 : 0, arbitrary: fc.record({ k: fc.constant("mineMove" as const), day, stop, to: toDay }) },
    { weight: moves && theirs ? 2 : 0, arbitrary: fc.record({ k: fc.constant("theirsMove" as const), day, stop, to: toDay }) },
    { weight: dates ? 1 : 0, arbitrary: fc.constant({ k: "mineExtend" as const }) },
    { weight: dates && theirs ? 1 : 0, arbitrary: fc.constant({ k: "theirsExtend" as const }) },
    { weight: dates ? 1 : 0, arbitrary: earlierArb.map((e) => ({ k: "mineEarlier" as const, ...e })) },
    { weight: dates && theirs ? 1 : 0, arbitrary: earlierArb.map((e) => ({ k: "theirsEarlier" as const, ...e })) },
    { weight: ideas ? 1 : 0, arbitrary: fc.record({ k: fc.constant("minePlace" as const), idea, to: toDay }) },
    { weight: ideas && theirs ? 1 : 0, arbitrary: fc.record({ k: fc.constant("theirsPlace" as const), idea, to: toDay }) },
    { weight: ideas ? 2 : 0, arbitrary: fc.record({ k: fc.constant("mineIdeaNotes" as const), idea }) },
    { weight: ideas && theirs ? 2 : 0, arbitrary: fc.record({ k: fc.constant("theirsIdeaNotes" as const), idea }) },
    { weight: 2, arbitrary: fc.record({ k: fc.constant("hear" as const), how: fc.constantFrom("trip-changed" as const, "refetch" as const) }) },
    {
      weight: 6,
      arbitrary: fc.record({
        k: fc.constant("network" as const),
        pick: fc.nat(3),
        fate: lossy
          ? fc.constantFrom<Fate>("answered", "answered", "handled", "requestLost", "answerLost")
          : fc.constantFrom<Fate>("answered", "answered", "handled"),
      }),
    },
    { weight: 2, arbitrary: fc.constant({ k: "retry" as const }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("resolve" as const), keep: fc.constantFrom("mine" as const, "theirs" as const) }) },
  )

/** What each side wrote, to judge the end state against. */
interface Ledger {
  /** Slot → the token the traveller last wrote there. Slots: `<stop>.notes`, `<day>.title`, `<stop>.day` (where it was moved or an idea placed). */
  mine: Map<string, string>
  theirs: Map<string, string>
  /** Stops whose fields the traveller ever changed. */
  mineTouched: Set<string>
  mineAdded: Set<string>
  theirsAdded: Set<string>
  /** The traveller changed the trip's dates at some point. */
  mineDates: boolean
  /** Their moves (`<stop>.day`) onto a day that Keep mine on a clash of days dropped. */
  keptMyDays: Set<string>
  /** Days the other writer added by making the trip longer. */
  theirsDays: Set<string>
  /** The other writer saved something at some point. */
  theirsWrote: boolean
  /** The editor asked "Keep mine / Use theirs" at some point. */
  asked: boolean
  /** The traveller once chose their copy over the traveller's own. */
  choseTheirs: boolean
}

interface InFlight {
  sent: Trip
  against: string
  /** The server's answer, once it has handled the request. */
  result?: { ok: Trip } | { conflict: Trip }
}

class World {
  editor: Editor = initialEditor
  server = new Server()
  inflight: InFlight[] = []
  private lastSent: Trip | null = null
  private tokens = 0
  ledger: Ledger = {
    mine: new Map(),
    theirs: new Map(),
    mineTouched: new Set(),
    mineAdded: new Set(),
    theirsAdded: new Set(),
    mineDates: false,
    keptMyDays: new Set(),
    theirsDays: new Set(),
    theirsWrote: false,
    asked: false,
    choseTheirs: false,
  }

  constructor() {
    this.dispatch({ type: "LOADED", trip: this.server.trip, access: "owner" })
  }

  private token(side: "m" | "t") {
    this.tokens += 1
    return `${side}${this.tokens}`
  }

  get ready() {
    return this.editor.s === "ready" ? this.editor : null
  }

  dispatch(event: EditorEvent) {
    const asked = this.ready?.sync.k === "conflict" ? this.ready : null
    this.editor = editorReducer(this.editor, event)
    if (asked?.sync.k === "conflict" && event.type === "RESOLVE") this.noteDroppedDays(asked.doc, asked.sync.theirs, event.keep)
    const sync = this.ready?.sync
    // useTripEditor's save effect: every request the machine asks for goes out once.
    if (sync?.k === "saving" && sync.sent !== this.lastSent) {
      this.lastSent = sync.sent
      this.inflight.push({ sent: sync.sent, against: sync.against })
    }
    if (sync?.k === "conflict") this.ledger.asked = true
  }

  /**
   * Keep mine on a clash of days keeps the traveller's list: a move of theirs
   * onto a day it dropped is gone with that day. Use theirs that brings the
   * day back owes their move again. A stop their copy has on another day the
   * list keeps stays on the day the traveller's copy showed it on: Keep mine
   * is the traveller's word on where that stop goes, so it is their move,
   * and like any move of theirs it beats a later move of the other writer's.
   */
  private noteDroppedDays(mine: Trip, theirs: Trip, keep: "mine" | "theirs") {
    const doc = this.ready!.doc
    const kept = new Set(doc.days.map((d) => d.id))
    for (const [slot, day] of this.ledger.theirs) {
      const [id, field] = slot.split(".") as [string, string]
      if (field !== "day") continue
      if (keep === "theirs" && kept.has(day)) this.ledger.keptMyDays.delete(slot)
      if (keep === "mine" && !kept.has(day) && dayOfStop(theirs, id) === day) this.ledger.keptMyDays.add(slot)
    }
    if (keep !== "mine") return
    for (const { id } of theirs.days.flatMap((d) => d.items)) {
      const shown = dayOfStop(mine, id)
      const moved = dayOfStop(theirs, id)!
      if (shown !== undefined && shown !== moved && kept.has(moved) && dayOfStop(doc, id) === shown) this.ledger.mine.set(`${id}.day`, shown)
    }
  }

  private edit(fn: (doc: Trip) => Trip, onApplied: () => void, undo?: UndoMark) {
    const before = this.editor
    this.dispatch({ type: "EDIT", fn, undo })
    if (this.editor !== before) onApplied()
  }

  step(step: Step) {
    const l = this.ledger
    switch (step.k) {
      case "mineNotes": {
        const id = stopId(step.day, step.stop)
        const notes = this.token("m")
        return this.edit(
          (doc) => editItem(doc, id, { notes }),
          () => {
            l.mine.set(`${id}.notes`, notes)
            l.mineTouched.add(id)
          },
        )
      }
      case "mineDayTitle": {
        const title = this.token("m")
        return this.edit(
          (doc) => editDay(doc, step.day, title),
          () => l.mine.set(`${dayId(step.day)}.title`, title),
        )
      }
      case "mineAdd": {
        const id = this.token("m")
        return this.edit(
          (doc) => addItem(doc, step.day, makeItem({ id, title: id })),
          () => l.mineAdded.add(id),
        )
      }
      case "mineMove": {
        const id = stopId(step.day, step.stop)
        const doc = this.ready?.doc
        const moved = doc ? moveStop(doc, id, step.to) : null
        if (!moved) return
        return this.edit(
          (d) => moveStop(d, id, step.to)?.trip ?? d,
          () => l.mine.set(`${id}.day`, moved.day),
          MOVED,
        )
      }
      case "mineExtend":
        return this.edit(extend, () => (l.mineDates = true), EXTENDED)
      case "mineEarlier":
        return this.edit((doc) => earlier(doc, step), () => (l.mineDates = true), EXTENDED)
      case "minePlace": {
        const id = ideaId(step.idea)
        const doc = this.ready?.doc
        const placed = doc ? placeIdea(doc, id, step.to) : null
        if (!placed) return
        return this.edit(
          (d) => placeIdea(d, id, step.to)?.trip ?? d,
          () => l.mine.set(`${id}.day`, placed.day),
          PLACED,
        )
      }
      case "mineIdeaNotes": {
        const id = ideaId(step.idea)
        const notes = this.token("m")
        return this.edit(
          (doc) => editItem(doc, id, { notes }),
          () => {
            l.mine.set(`${id}.notes`, notes)
            l.mineTouched.add(id)
          },
        )
      }
      case "debounce":
        return this.dispatch({ type: "DEBOUNCE_ELAPSED" })
      case "undo":
        return this.dispatch({ type: "UNDO" })
      case "redo":
        return this.dispatch({ type: "REDO" })
      case "theirsTitle": {
        const id = stopId(step.day, step.stop)
        const title = this.token("t")
        this.server.write((t) => editItem(t, id, { title }))
        l.theirs.set(`${id}.title`, title)
        l.theirsWrote = true
        return
      }
      case "theirsDayTitle": {
        const title = this.token("t")
        this.server.write((t) => editDay(t, step.day, title))
        l.theirs.set(`${dayId(step.day)}.title`, title)
        l.theirsWrote = true
        return
      }
      case "theirsAdd": {
        const id = this.token("t")
        this.server.write((t) => addItem(t, step.day, makeItem({ id, title: id })))
        l.theirsAdded.add(id)
        l.theirsWrote = true
        return
      }
      case "theirsMove": {
        const id = stopId(step.day, step.stop)
        const moved = moveStop(this.server.trip, id, step.to)
        if (!moved) return
        this.server.write(() => moved.trip)
        l.theirs.set(`${id}.day`, moved.day)
        l.keptMyDays.delete(`${id}.day`)
        l.theirsWrote = true
        return
      }
      case "theirsPlace": {
        const id = ideaId(step.idea)
        const placed = placeIdea(this.server.trip, id, step.to)
        if (!placed) return
        this.server.write(() => placed.trip)
        l.theirs.set(`${id}.day`, placed.day)
        l.keptMyDays.delete(`${id}.day`)
        l.theirsWrote = true
        return
      }
      case "theirsIdeaNotes": {
        const id = ideaId(step.idea)
        const notes = this.token("t")
        this.server.write((t) => editItem(t, id, { notes }))
        l.theirs.set(`${id}.notes`, notes)
        l.theirsWrote = true
        return
      }
      case "theirsExtend":
      case "theirsEarlier": {
        const before = new Set(this.server.trip.days.map((d) => d.id))
        this.server.write((t) => (step.k === "theirsExtend" ? extend(t) : earlier(t, step)))
        for (const d of this.server.trip.days) if (!before.has(d.id)) l.theirsDays.add(d.id)
        l.theirsWrote = true
        return
      }
      case "hear":
        return this.dispatch(
          step.how === "trip-changed"
            ? { type: "EXTERNAL_CHANGE", trip: this.server.trip }
            : { type: "LOADED", trip: this.server.trip, access: "owner" },
        )
      case "network": {
        if (this.inflight.length === 0) return
        const at = step.pick % this.inflight.length
        const req = this.inflight[at]!
        if (step.fate === "handled" && !req.result) {
          req.result = this.server.patch(req.sent, req.against)
          return
        }
        this.inflight.splice(at, 1)
        return this.answer(req, step.fate)
      }
      case "retry":
        return this.dispatch({ type: "RETRY" })
      case "resolve":
        if (this.ready?.sync.k !== "conflict") return
        if (step.keep === "theirs") l.choseTheirs = true
        return this.dispatch({ type: "RESOLVE", keep: step.keep })
    }
  }

  private answer(req: InFlight, fate: Fate) {
    if (fate === "requestLost" && !req.result) {
      return this.dispatch({ type: "SAVE_FAILED", sent: req.sent, message: "offline", failure: "network" })
    }
    const result = req.result ?? this.server.patch(req.sent, req.against)
    if (fate === "answerLost" || fate === "requestLost") {
      return this.dispatch({ type: "SAVE_FAILED", sent: req.sent, message: "offline", failure: "network" })
    }
    return this.dispatch(
      "ok" in result ? { type: "SAVE_OK", sent: req.sent, saved: result.ok } : { type: "SAVE_CONFLICT", sent: req.sent, theirs: result.conflict },
    )
  }

  /**
   * The connection is good from here on: answer, save, retry, and refetch on
   * the next tab return, until nothing is left. A conflict is settled with the
   * traveller's copy.
   */
  drain() {
    for (let i = 0; i < 200; i++) {
      const ready = this.ready
      if (!ready) return
      if (this.inflight.length > 0) this.answer(this.inflight.shift()!, "answered")
      else if (ready.sync.k === "dirty") this.dispatch({ type: "DEBOUNCE_ELAPSED" })
      else if (ready.sync.k === "saveError") this.dispatch({ type: "RETRY" })
      else if (ready.sync.k === "conflict") this.dispatch({ type: "RESOLVE", keep: "mine" })
      else if (this.server.trip.updatedAt > ready.base.updatedAt) this.dispatch({ type: "LOADED", trip: this.server.trip, access: "owner" })
      else return
    }
  }
}

const notesOf = (trip: Trip, id: string) => [...trip.days.flatMap((d) => d.items), ...(trip.ideas ?? [])].find((i) => i.id === id)?.notes
const titleOf = (trip: Trip, id: string) => trip.days.flatMap((d) => d.items).find((i) => i.id === id)?.title
const dayTitleOf = (trip: Trip, id: string) => trip.days.find((d) => d.id === id)?.title
const countOf = (trip: Trip, id: string) => trip.days.flatMap((d) => d.items).filter((i) => i.id === id).length
const BASE_STOPS = Array.from({ length: DAYS }, (_, d) => Array.from({ length: STOPS }, (_, s) => stopId(d, s))).flat()
const BASE_IDEAS = Array.from({ length: IDEAS }, (_, n) => ideaId(n))
const wishlistCountOf = (trip: Trip, id: string) => (trip.ideas ?? []).filter((i) => i.id === id).length

function play(steps: Step[]): World {
  const world = new World()
  for (const step of steps) world.step(step)
  world.drain()
  return world
}

function settles(world: World) {
  const ready = world.ready
  expect(ready, "the editor is open").not.toBeNull()
  expect(ready!.sync.k, "once the network is good, every edit ends saved").toBe("clean")
  expect(world.inflight, "no save left unanswered").toEqual([])
  expect(sameContent(ready!.doc, world.server.trip), "the page shows what the server stores").toBe(true)
  const { days, startDate, endDate } = world.server.trip
  expect([startDate, endDate], "the trip's dates are its first and last day's").toEqual([days[0]?.date, days[days.length - 1]?.date])
  expect(days.map((d) => d.date), "the days follow one another from the start").toEqual(days.map((_, i) => addDays(startDate, i)))
  const ids = days.flatMap((d) => d.items.map((i) => i.id))
  expect(ids.length, "each stop is on one day, once").toBe(new Set(ids).size)
  // Nothing in the model deletes a stop the trip started with.
  for (const id of BASE_STOPS) expect(countOf(world.server.trip, id), `stop ${id} is on the trip`).toBe(1)
  for (const id of BASE_IDEAS) {
    expect(countOf(world.server.trip, id) + wishlistCountOf(world.server.trip, id), `idea ${id} is on a day or the wishlist, once`).toBe(1)
  }
}

/** A change the other writer saved, to any field the traveller never wrote, is never overwritten. */
function keepsTheirs(world: World) {
  const { ledger, server } = world
  for (const [slot, token] of ledger.theirs) {
    const [id, field] = slot.split(".") as [string, string]
    if (field === "title" && id.startsWith("s")) {
      // Disjoint fields on the same stop merge field-by-field: their title survives our notes edit.
      expect(titleOf(server.trip, id), `their title on ${id}`).toBe(token)
    } else if (field === "notes") {
      // Same field on the same stop: the traveller's notes win.
      if (ledger.mine.has(slot)) continue
      expect(notesOf(server.trip, id), `their notes on ${id}`).toBe(token)
    } else if (field === "day") {
      // The move decides the day, unless the traveller moved the stop too, or
      // Keep mine on a clash of days dropped their day.
      if (ledger.mine.has(slot) || ledger.keptMyDays.has(slot)) continue
      expect(dayOfStop(server.trip, id), `their move of ${id}`).toBe(token)
    } else {
      if (ledger.mine.has(slot)) continue
      expect(dayTitleOf(server.trip, id), `their title on ${id}`).toBe(token)
    }
  }
  for (const id of ledger.theirsAdded) expect(countOf(server.trip, id), `their stop ${id}, once`).toBe(1)
  // A trip they made longer stays longer, unless the traveller changed the dates too.
  if (!ledger.mineDates) for (const id of ledger.theirsDays) expect(server.trip.days.some((d) => d.id === id), `their day ${id}`).toBe(true)
}

/** Every edit the traveller made is on the server, unless the other writer wrote the same slot. */
function keepsMine(world: World) {
  const { ledger, server } = world
  for (const [slot, token] of ledger.mine) {
    const [id, field] = slot.split(".") as [string, string]
    const stored = field === "notes" ? notesOf(server.trip, id) : field === "day" ? dayOfStop(server.trip, id) : dayTitleOf(server.trip, id)
    const theirs = ledger.theirs.get(slot)
    if (theirs === undefined) expect(stored, `my ${field} on ${id}`).toBe(token)
    else expect([token, theirs], `${field} on ${id} is one side's latest`).toContain(stored)
  }
  for (const id of ledger.mineAdded) expect(countOf(server.trip, id), `my stop ${id}, once`).toBe(1)
}

// Shrunk counterexamples the property found once; each runs first, every time.
const typedTwiceWhileSaving: Step[] = [
  { k: "mineDayTitle", day: 0 },
  { k: "debounce" },
  { k: "mineDayTitle", day: 0 },
  { k: "network", pick: 1, fate: "handled" },
]
const answerLostThenTyped: Step[] = [
  { k: "mineDayTitle", day: 0 },
  { k: "debounce" },
  { k: "network", pick: 0, fate: "answerLost" },
  { k: "mineDayTitle", day: 0 },
]
const movedThenRetitled: Step[] = [
  { k: "mineMove", day: 0, stop: 1, to: 1 },
  { k: "theirsTitle", day: 0, stop: 1 },
]
const movedByThemThenTyped: Step[] = [
  { k: "theirsMove", day: 0, stop: 0, to: 1 },
  { k: "mineNotes", day: 0, stop: 0 },
]
const answerLostThenMovedBack: Step[] = [
  { k: "mineMove", day: 0, stop: 0, to: 1 },
  { k: "debounce" },
  { k: "network", pick: 0, fate: "answerLost" },
  { k: "mineMove", day: 0, stop: 0, to: 0 },
]
/** The save that landed is the oldest of many with no answer. */
const answerLostThenManyLost: Step[] = [
  ...answerLostThenTyped.slice(0, 3),
  ...Array.from({ length: 10 }, (): Step[] => [
    { k: "mineDayTitle", day: 0 },
    { k: "debounce" },
    { k: "network", pick: 0, fate: "requestLost" },
  ]).flat(),
]
const answerLostThenMovedBackThenRefetched: Step[] = [...answerLostThenMovedBack, { k: "hear", how: "refetch" }]
/** Another writer saves on top of the landed save before the traveller hears of it. */
const answerLostThenMovedBackUnderTheirs: Step[] = [
  ...answerLostThenMovedBack,
  { k: "theirsTitle", day: 1, stop: 1 },
  { k: "hear", how: "refetch" },
]
const movedBackWhileAnotherSaveIsPending: Step[] = [
  { k: "mineMove", day: 0, stop: 1, to: 3 },
  { k: "theirsDayTitle", day: 0 },
  { k: "debounce" },
  { k: "network", pick: 0, fate: "answered" },
  { k: "network", pick: 0, fate: "handled" },
  { k: "theirsExtend" },
  { k: "mineMove", day: 0, stop: 1, to: 0 },
  { k: "network", pick: 0, fate: "answerLost" },
  { k: "mineExtend" },
  { k: "debounce" },
  { k: "hear", how: "trip-changed" },
]
/** The same through a 409: the save landed, another writer saved, and its answer never came. */
const handledThenTheirsThenAnswerLost: Step[] = [
  { k: "mineMove", day: 1, stop: 1, to: 0 },
  { k: "debounce" },
  { k: "network", pick: 0, fate: "handled" },
  { k: "theirsDayTitle", day: 0 },
  { k: "network", pick: 0, fate: "requestLost" },
  { k: "mineMove", day: 1, stop: 1, to: 3 },
]
/** The landed save and their later save both changed the same stop. */
const answerLostThenTheirsOnTheSameStop: Step[] = [
  { k: "mineMove", day: 0, stop: 0, to: 3 },
  { k: "debounce" },
  { k: "theirsTitle", day: 0, stop: 0 },
  { k: "mineNotes", day: 0, stop: 0 },
  { k: "network", pick: 0, fate: "answered" },
  { k: "network", pick: 0, fate: "answerLost" },
  { k: "theirsTitle", day: 0, stop: 0 },
  { k: "mineMove", day: 0, stop: 0, to: 0 },
]
/** The save that landed and a later one that did not share a move onto a new day. */
const answerLostThenRetryLost: Step[] = [
  { k: "mineExtend" },
  { k: "mineMove", day: 0, stop: 0, to: 2 },
  { k: "debounce" },
  { k: "mineExtend" },
  { k: "network", pick: 0, fate: "answerLost" },
  { k: "retry" },
  { k: "network", pick: 0, fate: "requestLost" },
]
const redoThenTypedAcrossTheirCopy: Step[] = [
  { k: "theirsTitle", day: 0, stop: 0 },
  { k: "mineDayTitle", day: 0 },
  { k: "undo" },
  { k: "debounce" },
  { k: "network", pick: 0, fate: "answered" },
  { k: "redo" },
  { k: "mineDayTitle", day: 0 },
  { k: "undo" },
]
const keptMyDaysThenTheirMove: Step[] = [
  { k: "theirsExtend" },
  { k: "theirsExtend" },
  { k: "mineExtend" },
  { k: "theirsMove", day: 0, stop: 0, to: 3 },
  { k: "hear", how: "trip-changed" },
  { k: "theirsMove", day: 0, stop: 0, to: 1 },
]
/** Keep mine drops their day with their move; a longer trip later makes a new day with the same id. */
const keptMyDaysThenMadeLonger: Step[] = [
  { k: "theirsExtend" },
  { k: "theirsExtend" },
  { k: "theirsMove", day: 0, stop: 0, to: 3 },
  { k: "mineExtend" },
  { k: "hear", how: "trip-changed" },
  { k: "resolve", keep: "mine" },
  { k: "mineExtend" },
]
/**
 * A clash of days asks; the traveller moves a stop back to its day while the
 * other writer's copy has it where both had moved it, then on a day Keep mine
 * drops. Keep mine keeps the stop on the day the traveller's copy shows.
 * Seed -1984340973.
 */
const movedBackThenKeptMyDays: Step[] = [
  { k: "theirsEarlier", plan: "shift", whole: false },
  { k: "theirsExtend" },
  { k: "mineExtend" },
  { k: "mineMove", day: 1, stop: 1, to: 0 },
  { k: "theirsMove", day: 1, stop: 1, to: 0 },
  { k: "debounce" },
  { k: "network", pick: 0, fate: "answered" },
  { k: "mineMove", day: 1, stop: 1, to: 1 },
  { k: "theirsMove", day: 1, stop: 1, to: 3 },
]
const movedBackDuringMatchingConflict: Step[] = [
  { k: "theirsEarlier", plan: "keep", whole: false },
  { k: "hear", how: "trip-changed" },
  { k: "mineMove", day: 0, stop: 1, to: 0 },
  { k: "debounce" },
  { k: "theirsMove", day: 0, stop: 1, to: 0 },
  { k: "network", pick: 0, fate: "handled" },
  { k: "theirsEarlier", plan: "keep", whole: false },
  { k: "mineEarlier", plan: "shift", whole: true },
  { k: "theirsMove", day: 0, stop: 1, to: 0 },
  { k: "mineMove", day: 0, stop: 1, to: 1 },
]
/** Keep mine keeps a stop on the traveller's day; their later move, made before that save lands, does not take it back. */
const keptMyDaysThenTheirLaterMove: Step[] = [
  { k: "mineDayTitle", day: 0 },
  { k: "debounce" },
  { k: "mineExtend" },
  { k: "theirsEarlier", plan: "keep", whole: false },
  { k: "theirsMove", day: 0, stop: 1, to: 0 },
  { k: "network", pick: 0, fate: "answered" },
  { k: "theirsMove", day: 0, stop: 1, to: 2 },
]
const keptMyDaysOverTheirTwoMoves: Step[] = [
  { k: "theirsExtend" },
  { k: "hear", how: "trip-changed" },
  { k: "mineEarlier", plan: "shift", whole: false },
  { k: "theirsEarlier", plan: "shift", whole: true },
  { k: "theirsMove", day: 1, stop: 1, to: 2 },
  { k: "hear", how: "trip-changed" },
  { k: "theirsMove", day: 1, stop: 1, to: 0 },
]
const undoMyDatesUnderTheirMove: Step[] = [
  { k: "theirsExtend" },
  { k: "theirsMove", day: 0, stop: 0, to: 2 },
  { k: "mineExtend" },
  { k: "hear", how: "trip-changed" },
  { k: "undo" },
  { k: "mineExtend" },
]
const useTheirsThenUndoDates: Step[] = [
  { k: "theirsExtend" },
  { k: "mineExtend" },
  { k: "mineExtend" },
  { k: "mineMove", day: 0, stop: 0, to: 3 },
  { k: "hear", how: "trip-changed" },
  { k: "resolve", keep: "theirs" },
  { k: "undo" },
]
/** The traveller puts a wishlist idea on a day while the other writer edits its notes. */
const placedThenTheirNotes: Step[] = [
  { k: "minePlace", idea: 0, to: 0 },
  { k: "theirsIdeaNotes", idea: 0 },
]
const theirNotesThenPlacedByBoth: Step[] = [
  { k: "theirsPlace", idea: 1, to: 0 },
  { k: "theirsIdeaNotes", idea: 1 },
  { k: "minePlace", idea: 1, to: 0 },
]
/** Both made the trip longer, which makes the same new day; they put an idea on it. */
const answerLostThenPlacedOnOurNewDay: Step[] = [
  { k: "mineExtend" },
  { k: "debounce" },
  { k: "network", pick: 0, fate: "answerLost" },
  { k: "theirsPlace", idea: 0, to: 2 },
]
/** Keep mine drops the day they put an idea on. */
const keptMyDaysOverTheirPlacedIdea: Step[] = [
  { k: "theirsExtend" },
  { k: "theirsExtend" },
  { k: "theirsPlace", idea: 0, to: 3 },
  { k: "mineExtend" },
]
/** Both moved the start a day earlier, one with the end and one without. */
const bothEarlier: Step[] = [
  { k: "mineEarlier", plan: "shift", whole: false },
  { k: "theirsEarlier", plan: "shift", whole: true },
]
/** The traveller made the trip longer; they moved its start a day earlier, re-dating every day. */
const longerUnderTheirEarlierStart: Step[] = [
  { k: "mineExtend" },
  { k: "theirsEarlier", plan: "shift", whole: false },
]
const earlierKeptUnderTheirsShifted: Step[] = [
  { k: "mineEarlier", plan: "keep", whole: false },
  { k: "theirsEarlier", plan: "shift", whole: false },
]
const undoEarlierStartUnderTheirLongerTrip: Step[] = [
  { k: "mineEarlier", plan: "shift", whole: false },
  { k: "debounce" },
  { k: "network", pick: 0, fate: "answered" },
  { k: "theirsExtend" },
  { k: "hear", how: "trip-changed" },
  { k: "undo" },
]
const undoPlacedUnderTheirNotes: Step[] = [...placedThenTheirNotes, { k: "hear", how: "trip-changed" }, { k: "undo" }]
const undoAcrossTheirCopy: Step[] = [
  { k: "theirsTitle", day: 0, stop: 1 },
  { k: "mineNotes", day: 0, stop: 0 },
  { k: "hear", how: "trip-changed" },
  { k: "mineDayTitle", day: 0 },
  { k: "undo" },
]
const redoOverTheirRename: Step[] = [
  { k: "theirsDayTitle", day: 0 },
  { k: "theirsTitle", day: 0, stop: 0 },
  { k: "mineDayTitle", day: 0 },
  { k: "undo" },
  { k: "hear", how: "trip-changed" },
  { k: "redo" },
]
const undoAfterTheirMove: Step[] = [
  { k: "mineNotes", day: 0, stop: 0 },
  { k: "debounce" },
  { k: "network", pick: 0, fate: "answered" },
  { k: "theirsMove", day: 0, stop: 0, to: 1 },
  { k: "hear", how: "trip-changed" },
  { k: "undo" },
]
const undoAfterTheirDates: Step[] = [
  { k: "mineNotes", day: 0, stop: 0 },
  { k: "debounce" },
  { k: "network", pick: 0, fate: "answered" },
  { k: "theirsExtend" },
  { k: "hear", how: "trip-changed" },
  { k: "undo" },
]

describe("save protocol (property)", () => {
  const params = (...examples: Step[][]) => ({ seed: SEED, numRuns: RUNS, examples: examples.map((steps): [Step[]] => [steps]) })

  function aloneNeverAsked(steps: Step[]) {
    const world = play(steps)
    expect(world.ledger.asked, "no Keep mine / Use theirs prompt").toBe(false)
    settles(world)
  }
  function keepsEveryone(steps: Step[]) {
    const world = play(steps)
    settles(world)
    keepsTheirs(world)
    if (!world.ledger.choseTheirs) keepsMine(world)
  }
  function undoKeepsTheirs(steps: Step[]) {
    const world = play(steps)
    settles(world)
    keepsTheirs(world)
  }

  it("a traveller alone is never asked to choose between two copies", () => {
    fc.assert(
      fc.property(stepsArb({ undo: true, theirs: false, lossy: false, moves: true, dates: true, ideas: true, long: true }), aloneNeverAsked),
      params(typedTwiceWhileSaving),
    )
  }, TIMEOUT_MS)

  it("a traveller alone is never asked to choose, even when a save's answer is lost", () => {
    fc.assert(
      fc.property(stepsArb({ undo: true, theirs: false, lossy: true, moves: true, dates: true, ideas: true, long: true }), aloneNeverAsked),
      params(answerLostThenTyped, answerLostThenManyLost, answerLostThenRetryLost),
    )
  }, TIMEOUT_MS)

  it("every edit saves and no one else's change is lost", () => {
    fc.assert(
      fc.property(stepsArb({ undo: false, theirs: true, lossy: true, moves: false, dates: true, ideas: true, long: true }), keepsEveryone),
      params(
        typedTwiceWhileSaving,
        answerLostThenTyped,
        undoAcrossTheirCopy.filter((s) => s.k !== "undo"),
        placedThenTheirNotes,
        bothEarlier,
        longerUnderTheirEarlierStart,
        earlierKeptUnderTheirsShifted,
      ),
    )
  }, TIMEOUT_MS)

  const movedExamples = [
    movedThenRetitled,
    movedByThemThenTyped,
    answerLostThenMovedBack,
    answerLostThenMovedBackThenRefetched,
    answerLostThenMovedBackUnderTheirs,
    handledThenTheirsThenAnswerLost,
    answerLostThenTheirsOnTheSameStop,
    keptMyDaysThenTheirMove,
    keptMyDaysThenMadeLonger,
    movedBackThenKeptMyDays,
    movedBackDuringMatchingConflict,
    keptMyDaysThenTheirLaterMove,
    keptMyDaysOverTheirTwoMoves,
    placedThenTheirNotes,
    theirNotesThenPlacedByBoth,
    answerLostThenPlacedOnOurNewDay,
    keptMyDaysOverTheirPlacedIdea,
    bothEarlier,
    longerUnderTheirEarlierStart,
    earlierKeptUnderTheirsShifted,
  ]

  it("a stop moved on either side ends on one day, and no one's edit is lost", () => {
    fc.assert(
      fc.property(stepsArb({ undo: false, theirs: true, lossy: true, moves: true, dates: true, ideas: true, long: false }), keepsEveryone),
      params(...movedExamples),
    )
  }, TIMEOUT_MS)

  it("long runs: a moved stop ends on one day and no edit is lost", () => {
    fc.assert(
      fc.property(stepsArb({ undo: false, theirs: true, lossy: true, moves: true, dates: true, ideas: true, long: true }), keepsEveryone),
      params(...movedExamples),
    )
  }, TIMEOUT_MS)

  it("a stop moved back after a save whose answer was lost stays where the traveller put it", () => {
    const world = play(answerLostThenMovedBack)
    settles(world)
    keepsMine(world)
  })

  it("keeps a move back when an unhandled save resembles the server more than a landed one (seed -618089202)", () => {
    keepsEveryone(movedBackWhileAnotherSaveIsPending)
  })

  it("keeps the move back when the later save's 409 is lost too (seed -618089202)", () => {
    keepsEveryone([
      ...movedBackWhileAnotherSaveIsPending.slice(0, -1),
      { k: "network", pick: 0, fate: "answerLost" },
    ])
  })

  it("uses a newer deferred copy when the 409 was already on its way", () => {
    const world = new World()
    for (const step of movedBackWhileAnotherSaveIsPending) world.step(step)
    world.step({ k: "network", pick: 0, fate: "handled" })
    world.step({ k: "theirsTitle", day: 0, stop: 0 })
    world.step({ k: "hear", how: "refetch" })
    world.step({ k: "network", pick: 0, fate: "answered" })
    expect(world.ready?.base).toEqual(world.server.trip)
    world.drain()
    settles(world)
    keepsTheirs(world)
    keepsMine(world)
  })

  it("rebases a deferred copy over a confirmed save without undoing a newer server edit", () => {
    const world = new World()
    const steps: Step[] = [
      { k: "mineMove", day: 0, stop: 1, to: 1 },
      { k: "debounce" },
      { k: "network", pick: 0, fate: "requestLost" },
      { k: "mineExtend" },
      { k: "debounce" },
      { k: "network", pick: 0, fate: "handled" },
      { k: "mineMove", day: 0, stop: 1, to: 0 },
      { k: "theirsDayTitle", day: 0 },
      { k: "hear", how: "trip-changed" },
    ]
    for (const step of steps) world.step(step)
    expect(world.ready?.base.updatedAt).toBe(stamp(0))
    world.step({ k: "network", pick: 0, fate: "answered" })
    expect(world.ready?.base).toEqual(world.server.trip)
    world.drain()
    settles(world)
    keepsTheirs(world)
    keepsMine(world)
  })

  const undoExamples = [
    undoAcrossTheirCopy,
    redoOverTheirRename,
    undoAfterTheirMove,
    undoAfterTheirDates,
    redoThenTypedAcrossTheirCopy,
    undoMyDatesUnderTheirMove,
    useTheirsThenUndoDates,
    undoPlacedUnderTheirNotes,
    undoEarlierStartUnderTheirLongerTrip,
    longerUnderTheirEarlierStart,
    keptMyDaysOverTheirTwoMoves,
  ]

  it("undo and redo never take back someone else's change", () => {
    fc.assert(
      fc.property(stepsArb({ undo: true, theirs: true, lossy: true, moves: true, dates: true, ideas: true, long: false }), undoKeepsTheirs),
      params(...undoExamples),
    )
  }, TIMEOUT_MS)

  it("long runs: undo and redo never take back their change", () => {
    fc.assert(
      fc.property(stepsArb({ undo: true, theirs: true, lossy: true, moves: true, dates: true, ideas: true, long: true }), undoKeepsTheirs),
      params(...undoExamples),
    )
  }, TIMEOUT_MS)
})
