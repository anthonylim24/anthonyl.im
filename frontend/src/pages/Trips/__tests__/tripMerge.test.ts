import { describe, expect, it } from "vitest"
import { addDays } from "../meta"
import { ideaToDay, saveForLater } from "../tripEdits"
import { mergeItems, rebaseTrip, replayTrip, resolveTrip, sameJson } from "../tripMerge"
import type { ItineraryItem, Trip, TripDay } from "../types"
import { applyDetailsPatch, type DatePlan } from "../workspace/tripDetails"
import { makeItem, makeTrip } from "./tripFixtures"

const item = (id: string, title = id, extra: Partial<ItineraryItem> = {}) => makeItem({ id, title, ...extra })
const ids = (items: readonly ItineraryItem[]) => items.map((i) => i.id)
const day = (id: string, items: ItineraryItem[], extra: Partial<TripDay> = {}): TripDay => ({ id, date: `2026-07-1${id.slice(-1)}`, items, ...extra })

describe("sameJson", () => {
  it("ignores key order and undefined properties", () => {
    expect(sameJson({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true)
    expect(sameJson({ a: 1, b: undefined }, { a: 1 })).toBe(true)
  })

  it("tells real differences apart", () => {
    expect(sameJson({ a: 1 }, { a: 2 })).toBe(false)
    expect(sameJson([1, 2], [2, 1])).toBe(false)
    expect(sameJson([], {})).toBe(false)
    expect(sameJson(null, {})).toBe(false)
  })
})

describe("mergeItems", () => {
  const a = item("a")
  const b = item("b")
  const c = item("c")
  const base = [a, b, c]

  it("keeps items each side added, in the place each side put them", () => {
    const mine = [a, item("m"), b, c]
    const theirs = [a, b, c, item("t")]
    expect(ids(mergeItems(base, mine, theirs))).toEqual(["a", "m", "b", "c", "t"])
  })

  it("lets the traveller's edit to an item win, and takes theirs where the traveller left it alone", () => {
    const mine = [item("a", "A mine"), b, c]
    const theirs = [item("a", "A theirs"), item("b", "B theirs"), c]
    expect(mergeItems(base, mine, theirs).map((i) => i.title)).toEqual(["A mine", "B theirs", "c"])
  })

  it("drops what they deleted unless the traveller edited it", () => {
    expect(ids(mergeItems(base, [a, b, c], [a, c]))).toEqual(["a", "c"])
    expect(mergeItems(base, [a, item("b", "B edited"), c], [a, c]).map((i) => i.title)).toEqual(["a", "B edited", "c"])
  })

  it("keeps the traveller's deletions, even of something they changed", () => {
    expect(ids(mergeItems(base, [a, c], [a, item("b", "B theirs"), c]))).toEqual(["a", "c"])
  })

  it("keeps the traveller's order when they reordered, with their new items slotted in", () => {
    const mine = [c, a, b]
    const theirs = [a, item("t"), b, c]
    expect(ids(mergeItems(base, mine, theirs))).toEqual(["c", "a", "t", "b"])
  })

  it("takes their order when only they reordered", () => {
    expect(ids(mergeItems(base, [a, item("b", "B"), c, item("m")], [c, b, a]))).toEqual(["c", "m", "b", "a"])
  })

  it("puts a new item that leads its list at the front", () => {
    expect(ids(mergeItems(base, [item("m"), a, b, c], base))).toEqual(["m", "a", "b", "c"])
  })
})

describe("merging the days", () => {
  const mergeDays = (base: TripDay[], mine: TripDay[], theirs: TripDay[]) =>
    rebaseTrip(makeTrip({ days: base }), makeTrip({ days: mine }), makeTrip({ days: theirs }))?.days ?? null
  const d1 = day("d1", [item("a")])
  const d2 = day("d2", [item("b")])
  const base = [d1, d2]

  it("takes each side's version of the days only it touched", () => {
    const mine = [day("d1", [item("a", "A mine")]), d2]
    const theirs = [d1, day("d2", [item("b"), item("t")])]
    const merged = mergeDays(base, mine, theirs)!
    expect(merged[0]!.items[0]!.title).toBe("A mine")
    expect(ids(merged[1]!.items)).toEqual(["b", "t"])
  })

  it("merges a day both sides changed, field by field", () => {
    const mine = [day("d1", [item("a"), item("m")], { title: "Arrival" }), d2]
    const theirs = [day("d1", [item("a"), item("t")], { city: "Lisbon" }), d2]
    const merged = mergeDays(base, mine, theirs)!
    expect(merged[0]).toMatchObject({ title: "Arrival", city: "Lisbon" })
    expect(ids(merged[0]!.items)).toEqual(["a", "m", "t"])
  })

  it("is a conflict when both sides renamed the same day differently", () => {
    const mine = [day("d1", [item("a"), item("m")], { title: "Mine" }), d2]
    const theirs = [day("d1", [item("a")], { title: "Theirs" }), d2]
    expect(mergeDays(base, mine, theirs)).toBeNull()
  })

  it("follows a change to the list of days made on one side", () => {
    const d3 = day("d3", [])
    expect(mergeDays(base, [d1, d2, d3], [d1, day("d2", [item("b"), item("t")])])!.map((d) => d.id)).toEqual(["d1", "d2", "d3"])
    expect(mergeDays(base, [day("d1", [item("a", "A")]), d2], [d1])!.map((d) => d.id)).toEqual(["d1"])
  })

  it("is a conflict when a day one side dropped was changed by the other", () => {
    expect(mergeDays(base, [d1], [d1, day("d2", [item("b"), item("t")])])).toBeNull()
    expect(mergeDays(base, [d1, day("d2", [item("b", "B")])], [d1])).toBeNull()
  })

  it("is a conflict when both sides changed the list of days differently", () => {
    expect(mergeDays(base, [d1], [d1, d2, day("d3", [])])).toBeNull()
  })
})

describe("rebaseTrip", () => {
  const base = makeTrip({ updatedAt: "2026-01-01T00:00:00Z" })

  it("carries the traveller's changes onto their newer copy", () => {
    const mine = { ...base, name: "Mine", days: [{ ...base.days[0]!, items: [item("m")] }, base.days[1]!] }
    const theirs = { ...base, updatedAt: "2026-01-02T00:00:00Z", description: "Theirs", days: [base.days[0]!, { ...base.days[1]!, items: [item("t")] }] }
    const out = rebaseTrip(base, mine, theirs)!
    expect(out).toMatchObject({ name: "Mine", description: "Theirs", updatedAt: "2026-01-02T00:00:00Z" })
    expect(out.days.map((d) => ids(d.items))).toEqual([["m"], ["t"]])
  })

  it("keeps server-owned fields from their copy", () => {
    const theirs = { ...base, updatedAt: "2026-01-02T00:00:00Z", collaborators: [{ userId: "u2", role: "editor" as const }] }
    expect(rebaseTrip(base, { ...base, name: "Mine" }, theirs)!.collaborators).toEqual(theirs.collaborators)
  })

  it("is a conflict when both renamed the trip differently", () => {
    expect(rebaseTrip(base, { ...base, name: "Mine" }, { ...base, name: "Theirs" })).toBeNull()
  })
})

describe("rebaseTrip: budget and the trip's lists", () => {
  const base = makeTrip({ updatedAt: "2026-01-01T00:00:00Z" })
  const expense = (id: string, title = id) => ({ id, title, amount: 10, currency: "EUR", category: "food" as const, createdAt: "2026-01-01T00:00:00Z" })
  const task = (id: string, done = false) => ({ id, text: id, done, group: "packing" as const, createdAt: "2026-01-01T00:00:00Z" })

  it("keeps expenses both sides added at the same time", () => {
    const mine = { ...base, expenses: [expense("m")] }
    const theirs = { ...base, updatedAt: "2026-01-02T00:00:00Z", expenses: [expense("t")] }
    expect(rebaseTrip(base, mine, theirs)!.expenses!.map((e) => e.id).sort()).toEqual(["m", "t"])
  })

  it("merges checklist ticks entry by entry, the traveller's edit winning", () => {
    const start = { ...base, checklist: [task("a"), task("b")] }
    const mine = { ...start, checklist: [task("a", true), task("b")] }
    const theirs = { ...start, updatedAt: "2026-01-02T00:00:00Z", checklist: [task("a"), task("b", true), task("c")] }
    const out = rebaseTrip(start, mine, theirs)!
    expect(out.checklist).toEqual([task("a", true), task("b", true), task("c")])
  })

  it("takes their list when the traveller left it alone", () => {
    const theirs = { ...base, updatedAt: "2026-01-02T00:00:00Z", party: [{ id: "p1", name: "Sam" }] }
    expect(rebaseTrip(base, { ...base, name: "Mine" }, theirs)!.party).toEqual([{ id: "p1", name: "Sam" }])
  })

  it("is a conflict when both set a different budget", () => {
    const mine = { ...base, budget: { currency: "EUR", total: 100 } }
    const theirs = { ...base, budget: { currency: "EUR", total: 200 } }
    expect(rebaseTrip(base, mine, theirs)).toBeNull()
  })
})

describe("a wishlist idea someone else scheduled", () => {
  // An AI review the traveller stopped following still finishes on the
  // server: it puts the idea on day 2 (same id) and takes it off the wishlist.
  const idea = item("idea-1", "Pasteis de Belem", { notes: "Eat them warm" })
  const base = makeTrip({ ideas: [idea, item("idea-2")] })
  const scheduled = { ...idea, time: "09:30", status: "needs_review" as const, createdBy: "ai" as const }
  const theirs = {
    ...base,
    updatedAt: "2026-01-02T00:00:00Z",
    ideas: [item("idea-2")],
    days: [base.days[0]!, { ...base.days[1]!, items: [scheduled] }],
  }

  it("stays off the wishlist when the traveller edited it meanwhile, and the edit moves to the stop", () => {
    const mine = { ...base, ideas: [{ ...idea, title: "Pastéis de Belém", notes: "Take a box home" }, item("idea-2")] }
    for (const out of [rebaseTrip(base, mine, theirs)!, resolveTrip(base, mine, theirs, "mine"), resolveTrip(base, mine, theirs, "theirs")]) {
      expect(ids(out.ideas!)).toEqual(["idea-2"])
      const stop = out.days[1]!.items[0]!
      expect(stop.id).toBe("idea-1")
      expect(stop.time).toBe("09:30")
    }
    const out = rebaseTrip(base, mine, theirs)!
    expect(out.days[1]!.items[0]).toMatchObject({ title: "Pastéis de Belém", notes: "Take a box home", time: "09:30", status: "needs_review" })
  })

  it("a field the traveller cleared on the idea is cleared on the stop", () => {
    const mine = { ...base, ideas: [{ ...idea, notes: undefined }, item("idea-2")] }
    const out = rebaseTrip(base, mine, theirs)!
    expect(out.days[1]!.items[0]!.notes).toBeUndefined()
  })

  it("an idea the traveller left alone goes as before", () => {
    const mine = { ...base, name: "Renamed" }
    const out = rebaseTrip(base, mine, theirs)!
    expect(ids(out.ideas!)).toEqual(["idea-2"])
    expect(out.days[1]!.items[0]).toEqual(scheduled)
  })

  it("saving a stop for later that someone else edited keeps it in one place only", () => {
    const stop = item("s1", "Time Out Market")
    const start = makeTrip({ days: [{ ...makeTrip().days[0]!, items: [stop] }, makeTrip().days[1]!] })
    const mine = { ...start, days: [{ ...start.days[0]!, items: [] }, start.days[1]!], ideas: [stop] }
    const edited = { ...start, updatedAt: "2026-01-02T00:00:00Z", days: [{ ...start.days[0]!, items: [{ ...stop, notes: "Go at 11" }] }, start.days[1]!] }
    for (const out of [rebaseTrip(start, mine, edited)!, resolveTrip(start, mine, edited, "theirs")]) {
      const onDays = out.days.flatMap((d) => d.items).filter((i) => i.id === "s1").length
      const onWishlist = (out.ideas ?? []).filter((i) => i.id === "s1").length
      expect(onDays + onWishlist).toBe(1)
    }
  })
})

describe("a stop moved to another day", () => {
  // Day 1 has X then Y; day 2 has Z. One side moves X to day 2 (it lands
  // last there), the other edits it where it was.
  const x = item("x", "Tram 28")
  const start = makeTrip({ days: [day("day-1", [x, item("y")]), day("day-2", [item("z")])] })
  const newer = (trip: Trip): Trip => ({ ...trip, updatedAt: "2026-01-02T00:00:00Z" })
  const moved = (trip: Trip, to = "day-2"): Trip => ({
    ...trip,
    days: trip.days.map((d) => ({ ...d, items: d.id === to ? [...d.items.filter((i) => i.id !== "x"), x] : d.items.filter((i) => i.id !== "x") })),
  })
  const edited = (trip: Trip, change: Partial<ItineraryItem>): Trip => ({
    ...trip,
    days: trip.days.map((d) => ({ ...d, items: d.items.map((i) => (i.id === "x" ? { ...i, ...change } : i)) })),
  })
  const placesOfX = (trip: Trip) => trip.days.flatMap((d) => d.items.filter((i) => i.id === "x").map((i) => ({ day: d.id, notes: i.notes ?? null })))

  it("is on the day they moved it to, once, with the traveller's edit", () => {
    const out = rebaseTrip(start, edited(start, { notes: "Sit on the left" }), newer(moved(start)))!
    expect(placesOfX(out)).toEqual([{ day: "day-2", notes: "Sit on the left" }])
    expect(ids(out.days[1]!.items)).toEqual(["z", "x"])
  })

  it("is on the day the traveller moved it to, once, with their edit", () => {
    const out = rebaseTrip(start, moved(start), newer(edited(start, { notes: "Sit on the left" })))!
    expect(placesOfX(out)).toEqual([{ day: "day-2", notes: "Sit on the left" }])
    expect(ids(out.days[0]!.items)).toEqual(["y"])
  })

  it("follows the move whichever side wins a clash, and the winner's edit", () => {
    const mine = edited(moved(start), { notes: "Mine" })
    const theirs = newer(edited(start, { notes: "Theirs" }))
    expect(placesOfX(resolveTrip(start, mine, theirs, "mine"))).toEqual([{ day: "day-2", notes: "Mine" }])
    expect(placesOfX(resolveTrip(start, mine, theirs, "theirs"))).toEqual([{ day: "day-2", notes: "Theirs" }])
  })

  it("goes where the traveller put it when both moved it, or where they did with Use theirs", () => {
    const three = makeTrip({ days: [...start.days, day("day-3", [])] })
    const mine = moved(three, "day-2")
    const theirs = newer(edited(moved(three, "day-3"), { notes: "Theirs" }))
    expect(placesOfX(rebaseTrip(three, mine, theirs)!)).toEqual([{ day: "day-2", notes: "Theirs" }])
    expect(placesOfX(resolveTrip(three, mine, theirs, "theirs"))).toEqual([{ day: "day-3", notes: "Theirs" }])
  })

  const deleted = (trip: Trip): Trip => ({ ...trip, days: trip.days.map((d) => ({ ...d, items: d.items.filter((i) => i.id !== "x") })) })

  it("stays deleted when the other side only moved it, whichever side deleted it and whichever side wins", () => {
    for (const [mine, theirs] of [
      [moved(start), newer(deleted(start))],
      [deleted(start), newer(moved(start))],
    ] as const) {
      expect(placesOfX(rebaseTrip(start, mine, theirs)!)).toEqual([])
      expect(placesOfX(resolveTrip(start, mine, theirs, "mine"))).toEqual([])
      expect(placesOfX(resolveTrip(start, mine, theirs, "theirs"))).toEqual([])
    }
  })

  it("follows the item rule when the side that moved it also edited it", () => {
    const mineEdited = edited(moved(start), { notes: "Mine" })
    expect(placesOfX(rebaseTrip(start, mineEdited, newer(deleted(start)))!)).toEqual([{ day: "day-2", notes: "Mine" }])
    expect(placesOfX(resolveTrip(start, mineEdited, newer(deleted(start)), "theirs"))).toEqual([])

    const theirsEdited = newer(edited(moved(start), { notes: "Theirs" }))
    expect(placesOfX(rebaseTrip(start, deleted(start), theirsEdited)!)).toEqual([])
    expect(placesOfX(resolveTrip(start, deleted(start), theirsEdited, "theirs"))).toEqual([{ day: "day-2", notes: "Theirs" }])
  })

  it("saved for later on one side and moved on the other counts as two moves: the traveller's, or the chosen side's", () => {
    const shelved = (trip: Trip): Trip => ({ ...deleted(trip), ideas: [x] })
    const mineShelved = rebaseTrip(start, shelved(start), newer(moved(start)))!
    expect([placesOfX(mineShelved), ids(mineShelved.ideas!)]).toEqual([[], ["x"]])
    const theirsShelved = rebaseTrip(start, moved(start), newer(shelved(start)))!
    expect([placesOfX(theirsShelved), ids(theirsShelved.ideas!)]).toEqual([[{ day: "day-2", notes: null }], []])
    const useTheirs = resolveTrip(start, moved(start), newer(shelved(start)), "theirs")
    expect([placesOfX(useTheirs), ids(useTheirs.ideas!)]).toEqual([[], ["x"]])
  })

  describe("saved for later on one side, moved and edited on the other: the edit goes where the stop goes", () => {
    const shelved = (trip: Trip, change: Partial<ItineraryItem> = {}): Trip => ({ ...deleted(trip), ideas: [{ ...x, ...change }] })
    const idea = (trip: Trip) => trip.ideas?.filter((i) => i.id === "x").map((i) => ({ notes: i.notes ?? null, time: i.time ?? null }))

    it("onto the wishlist, without the day's time, when only the side that moved it edited it", () => {
      const out = rebaseTrip(start, shelved(start), newer(edited(moved(start), { notes: "Theirs", time: "10:00" })))!
      expect([placesOfX(out), idea(out)]).toEqual([[], [{ notes: "Theirs", time: null }]])
      const useTheirs = resolveTrip(start, edited(moved(start), { notes: "Mine", time: "10:00" }), newer(shelved(start)), "theirs")
      expect([placesOfX(useTheirs), idea(useTheirs)]).toEqual([[], [{ notes: "Mine", time: null }]])
    })

    it("onto the day when only the side that saved it for later edited it", () => {
      const out = rebaseTrip(start, moved(start), newer(shelved(start, { notes: "Theirs" })))!
      expect([placesOfX(out), idea(out)]).toEqual([[{ day: "day-2", notes: "Theirs" }], []])
      const useTheirs = resolveTrip(start, shelved(start, { notes: "Mine" }), newer(moved(start)), "theirs")
      expect([placesOfX(useTheirs), idea(useTheirs)]).toEqual([[{ day: "day-2", notes: "Mine" }], []])
    })

    it("saving a timed, done stop for later is not an edit to it", () => {
      const done: ItineraryItem = { ...x, time: "09:00", status: "completed" }
      const timed = makeTrip({ days: [day("day-1", [done, item("y")]), day("day-2", [item("z")])] })
      const shelvedFor = (trip: Trip) => saveForLater(trip, "day-1", "x")
      const movedTimed = (trip: Trip): Trip => ({ ...trip, days: [day("day-1", [item("y")]), day("day-2", [item("z"), done])] })
      const movedAndEdited = newer(edited(movedTimed(timed), { notes: "Theirs" }))
      const out = rebaseTrip(timed, shelvedFor(timed), movedAndEdited)!
      expect([placesOfX(out), idea(out)]).toEqual([[], [{ notes: "Theirs", time: null }]])

      const kept = rebaseTrip(timed, edited(movedTimed(timed), { notes: "Mine" }), newer(shelvedFor(timed)))!
      expect(kept.days[1]!.items.find((i) => i.id === "x")).toMatchObject({ notes: "Mine", time: "09:00", status: "completed" })
    })

    it("both edited: the side that wins the clash wins the content too", () => {
      const mine = shelved(start, { notes: "Mine" })
      const theirs = newer(edited(moved(start), { notes: "Theirs" }))
      const kept = rebaseTrip(start, mine, theirs)!
      expect([placesOfX(kept), idea(kept)]).toEqual([[], [{ notes: "Mine", time: null }]])
      const useTheirs = resolveTrip(start, mine, theirs, "theirs")
      expect([placesOfX(useTheirs), idea(useTheirs)]).toEqual([[{ day: "day-2", notes: "Theirs" }], []])
    })
  })
})

describe("a wishlist idea placed on a day on one side and edited on the other", () => {
  const w = item("w", "Pastéis de Belém")
  const start = makeTrip({ days: [day("day-1", [item("y")]), day("day-2", [])], ideas: [w] })
  const newer = (trip: Trip): Trip => ({ ...trip, updatedAt: "2026-01-02T00:00:00Z" })
  const placed = (trip: Trip) => ideaToDay(trip, "w", "day-2")
  const noted = (trip: Trip, notes: string): Trip => ({ ...trip, ideas: trip.ideas!.map((i) => (i.id === "w" ? { ...i, notes } : i)) })
  const where = (trip: Trip) => ({
    days: trip.days.flatMap((d) => d.items.filter((i) => i.id === "w").map((i) => ({ day: d.id, notes: i.notes ?? null }))),
    ideas: (trip.ideas ?? []).filter((i) => i.id === "w").length,
  })
  const onDay2 = (notes: string) => ({ days: [{ day: "day-2", notes }], ideas: 0 })

  it("is on the day with the notes, whichever side placed it and whichever side wins", () => {
    for (const [mine, theirs, notes] of [
      [placed(start), newer(noted(start, "Theirs")), "Theirs"],
      [noted(start, "Mine"), newer(placed(start)), "Mine"],
    ] as const) {
      expect(where(rebaseTrip(start, mine, theirs)!)).toEqual(onDay2(notes))
      expect(where(resolveTrip(start, mine, theirs, "mine"))).toEqual(onDay2(notes))
      expect(where(resolveTrip(start, mine, theirs, "theirs"))).toEqual(onDay2(notes))
    }
  })

  it("both edited: the side that wins the clash wins the notes", () => {
    const mine = placed(noted(start, "Mine"))
    const theirs = newer(noted(start, "Theirs"))
    expect(where(rebaseTrip(start, mine, theirs)!)).toEqual(onDay2("Mine"))
    expect(where(resolveTrip(start, mine, theirs, "theirs"))).toEqual(onDay2("Theirs"))
  })

  it("placed by both, edited by one: the edit stays", () => {
    const theirs = newer(placed(noted(start, "Theirs")))
    expect(where(rebaseTrip(start, placed(start), theirs)!)).toEqual(onDay2("Theirs"))
  })

  it("on a day both sides added, stays with the day", () => {
    const longer = (trip: Trip): Trip => ({ ...trip, days: [...trip.days, day("day-3", [])] })
    const out = rebaseTrip(start, longer(start), newer(ideaToDay(longer(start), "w", "day-3")))!
    expect(where(out)).toEqual({ days: [{ day: "day-3", notes: null }], ideas: 0 })
  })

  it("on a day of theirs that Keep mine drops, goes back to the wishlist with their edit", () => {
    const mine = { ...start, days: [...start.days, day("day-3", [], { title: "Mine" })] }
    const theirs = newer(ideaToDay(noted({ ...start, days: [...start.days, day("day-3", []), day("day-4", [])] }, "Theirs"), "w", "day-4"))
    expect(rebaseTrip(start, mine, theirs)).toBeNull()
    const kept = resolveTrip(start, mine, theirs, "mine")
    expect(where(kept)).toEqual({ days: [], ideas: 1 })
    expect(kept.ideas!.find((i) => i.id === "w")!.notes).toBe("Theirs")
  })
})

describe("mergeItems with a side", () => {
  const a = item("a")
  const b = item("b")
  const base = [a, b]

  it("gives an item both sides edited to that side", () => {
    const mine = [item("a", "A mine"), b]
    const theirs = [item("a", "A theirs"), b]
    expect(mergeItems(base, mine, theirs, "mine")[0]!.title).toBe("A mine")
    expect(mergeItems(base, mine, theirs, "theirs")[0]!.title).toBe("A theirs")
  })

  it("settles a delete against an edit by side", () => {
    // They deleted b, the traveller edited it.
    expect(ids(mergeItems(base, [a, item("b", "B mine")], [a], "mine"))).toEqual(["a", "b"])
    expect(ids(mergeItems(base, [a, item("b", "B mine")], [a], "theirs"))).toEqual(["a"])
    // The traveller deleted b, they edited it.
    expect(ids(mergeItems(base, [a], [a, item("b", "B theirs")], "mine"))).toEqual(["a"])
    expect(mergeItems(base, [a], [a, item("b", "B theirs")], "theirs").map((i) => i.title)).toEqual(["a", "B theirs"])
  })

  it("follows the winning side's order when both reordered", () => {
    const c = item("c")
    const start = [a, b, c]
    expect(ids(mergeItems(start, [c, a, b], [b, a, c], "theirs"))).toEqual(["b", "a", "c"])
    expect(ids(mergeItems(start, [c, a, b], [b, a, c], "mine"))).toEqual(["c", "a", "b"])
  })
})

describe("resolveTrip", () => {
  const T0 = "2026-01-01T00:00:00Z"
  const T1 = "2026-01-02T00:00:00Z"
  const fiveDays = (): Trip =>
    makeTrip({
      updatedAt: T0,
      startDate: "2026-07-11",
      endDate: "2026-07-15",
      days: [1, 2, 3, 4, 5].map((n) => day(`d${n}`, [item(`s${n}`)], { title: `Day ${n}` })),
    })
  const withDay = (trip: Trip, n: number, change: (d: TripDay) => TripDay): Trip => ({
    ...trip,
    days: trip.days.map((d) => (d.id === `d${n}` ? change(d) : d)),
  })

  it("keeps their stop on day 5 when both renamed day 3, whichever side wins the title", () => {
    const base = fiveDays()
    const mine = withDay(base, 3, (d) => ({ ...d, title: "Mine" }))
    const theirs = withDay(withDay({ ...base, updatedAt: T1 }, 3, (d) => ({ ...d, title: "Theirs" })), 5, (d) => ({
      ...d,
      items: [...d.items, item("t5", "Their stop")],
    }))
    expect(rebaseTrip(base, mine, theirs)).toBeNull()

    const kept = resolveTrip(base, mine, theirs, "mine")
    expect(kept.days[2]!.title).toBe("Mine")
    expect(ids(kept.days[4]!.items)).toEqual(["s5", "t5"])
    expect(kept.updatedAt).toBe(T1)

    const theirsWon = resolveTrip(base, mine, theirs, "theirs")
    expect(theirsWon.days[2]!.title).toBe("Theirs")
    expect(ids(theirsWon.days[4]!.items)).toEqual(["s5", "t5"])
  })

  it("keeps the traveller's edits that clash with nothing when they use theirs", () => {
    const base = fiveDays()
    const mine = withDay({ ...base, name: "My name" }, 1, (d) => ({ ...d, items: [...d.items, item("m1", "My stop")] }))
    const theirs = { ...base, updatedAt: T1, name: "Their name" }
    const out = resolveTrip(base, mine, theirs, "theirs")
    expect(out.name).toBe("Their name")
    expect(ids(out.days[0]!.items)).toEqual(["s1", "m1"])
  })

  it("settles each clashing trip field and list entry, merging the rest", () => {
    const expense = (id: string, title = id) => ({ id, title, amount: 10, currency: "EUR", category: "food" as const, createdAt: T0 })
    const base = { ...fiveDays(), expenses: [expense("e1")] }
    const mine = { ...base, name: "Mine", budget: { currency: "EUR", total: 100 }, expenses: [expense("e1", "Lunch")] }
    const theirs = { ...base, updatedAt: T1, name: "Theirs", description: "Theirs", expenses: [expense("e1", "Dinner"), expense("e2")] }
    const mineWins = resolveTrip(base, mine, theirs, "mine")
    expect(mineWins).toMatchObject({ name: "Mine", description: "Theirs", budget: { currency: "EUR", total: 100 } })
    expect(mineWins.expenses!.map((e) => e.title)).toEqual(["Lunch", "e2"])
    const theirsWin = resolveTrip(base, mine, theirs, "theirs")
    expect(theirsWin).toMatchObject({ name: "Theirs", description: "Theirs", budget: { currency: "EUR", total: 100 } })
    expect(theirsWin.expenses!.map((e) => e.title)).toEqual(["Dinner", "e2"])
  })

  it("takes the chosen side's days and dates together when both changed the list of days", () => {
    const base = fiveDays()
    // The traveller cut the trip to four days; they added a sixth.
    const mine = { ...base, endDate: "2026-07-14", days: base.days.slice(0, 4) }
    const theirs = { ...base, updatedAt: T1, endDate: "2026-07-16", days: [...base.days, day("d6", [item("t6")])] }
    expect(rebaseTrip(base, mine, theirs)).toBeNull()

    const kept = resolveTrip(base, mine, theirs, "mine")
    expect(kept.days.map((d) => d.id)).toEqual(["d1", "d2", "d3", "d4"])
    expect(kept.endDate).toBe("2026-07-14")

    const theirsWon = resolveTrip(base, mine, theirs, "theirs")
    expect(theirsWon.days.map((d) => d.id)).toEqual(["d1", "d2", "d3", "d4", "d5", "d6"])
    expect(theirsWon.endDate).toBe("2026-07-16")
  })

  it("settles a day one side dropped while the other changed it", () => {
    const base = fiveDays()
    const mine = withDay(base, 5, (d) => ({ ...d, notes: "Late checkout" }))
    const theirs = { ...base, updatedAt: T1, endDate: "2026-07-14", days: base.days.slice(0, 4) }
    expect(rebaseTrip(base, mine, theirs)).toBeNull()
    const kept = resolveTrip(base, mine, theirs, "mine")
    expect(kept.days.map((d) => d.id)).toEqual(["d1", "d2", "d3", "d4", "d5"])
    expect(kept.days[4]!.notes).toBe("Late checkout")
    expect(kept.endDate).toBe("2026-07-15")
    const theirsWon = resolveTrip(base, mine, theirs, "theirs")
    expect(theirsWon.days).toHaveLength(4)
    expect(theirsWon.endDate).toBe("2026-07-14")
  })

  describe("a stop only they moved", () => {
    const base = fiveDays()
    const whereS2 = (trip: Trip) => trip.days.find((d) => d.items.some((i) => i.id === "s2"))?.id
    const titleS2 = (trip: Trip) => trip.days.flatMap((d) => d.items).find((i) => i.id === "s2")?.title
    /** They moved s2 from day 2 to day 1 and renamed it. */
    const theyMoved = (trip: Trip): Trip =>
      withDay(withDay({ ...trip, updatedAt: T1 }, 2, (d) => ({ ...d, items: [] })), 1, (d) => ({ ...d, items: [...d.items, item("s2", "Theirs")] }))
    const longer = (trip: Trip, id: string): Trip => ({
      ...trip,
      endDate: "2026-07-16",
      days: [...trip.days, day(id, [], { date: "2026-07-16" })],
    })

    it("stays on the traveller's day with Keep mine on a clash of days, and takes their edit", () => {
      const mine = longer(base, "d6")
      const theirs = theyMoved(longer(base, "d7"))
      expect(rebaseTrip(base, mine, theirs)).toBeNull()

      const kept = resolveTrip(base, mine, theirs, "mine")
      expect(kept.days.map((d) => d.id)).toEqual(mine.days.map((d) => d.id))
      expect([whereS2(kept), titleS2(kept)]).toEqual(["d2", "Theirs"])
      expect(kept.days.flatMap((d) => ids(d.items)).filter((id) => id === "s2")).toEqual(["s2"])

      const used = resolveTrip(base, mine, theirs, "theirs")
      expect([whereS2(used), titleS2(used)]).toEqual(["d1", "Theirs"])
    })

    it("goes where they moved it when the clash is not over the days", () => {
      const mine = withDay(base, 3, (d) => ({ ...d, title: "Mine" }))
      const theirs = theyMoved(withDay(base, 3, (d) => ({ ...d, title: "Theirs" })))
      expect(rebaseTrip(base, mine, theirs)).toBeNull()
      expect(whereS2(resolveTrip(base, mine, theirs, "mine"))).toBe("d1")
    })

    it("goes where they moved it when only they changed the trip", () => {
      expect(whereS2(rebaseTrip(base, base, theyMoved(longer(base, "d7")))!)).toBe("d1")
    })
  })

  it("merges every day field, including ones added after this code was written", () => {
    const base = fiveDays()
    const mine = withDay(base, 2, (d) => ({ ...d, emoji: "🌊", title: "Mine" }))
    const theirs = withDay({ ...base, updatedAt: T1 }, 2, (d) => ({ ...d, neighborhoods: ["Alfama"], title: "Theirs" }))
    expect(resolveTrip(base, mine, theirs, "theirs").days[1]).toMatchObject({ emoji: "🌊", neighborhoods: ["Alfama"], title: "Theirs" })
  })
})

describe("the trip's dates after a merge of two date changes", () => {
  const T1 = "2026-01-02T00:00:00Z"
  const base = makeTrip({
    startDate: "2026-07-11",
    endDate: "2026-07-12",
    days: [day("day-1", [item("s1")], { date: "2026-07-11" }), day("day-2", [item("s2")], { date: "2026-07-12" })],
  })
  const redate = (startDate: string, endDate: string, plan: DatePlan) => applyDetailsPatch(base, { dates: { startDate, endDate, plan, outside: "ideas" } })
  const theirs = { ...redate("2026-07-11", "2026-07-14", "keep"), updatedAt: T1 }
  const calendar = (trip: Trip) => ({ from: trip.startDate, to: trip.endDate, days: trip.days.map((d) => `${d.id}@${d.date}`) })
  const consecutive = (trip: Trip) => ({
    from: trip.startDate,
    to: addDays(trip.startDate, trip.days.length - 1),
    days: trip.days.map((d, i) => `${d.id}@${addDays(trip.startDate, i)}`),
  })

  for (const plan of ["shift", "keep"] as const) {
    for (const [change, mine] of [
      ["an earlier start", redate("2026-07-10", "2026-07-12", plan)],
      ["the whole trip a day earlier", redate("2026-07-10", "2026-07-11", plan)],
    ] as const) {
      it(`takes one side's days with their dates when they made it longer and the traveller chose ${change} (${plan})`, () => {
        expect(rebaseTrip(base, mine, theirs)).toBeNull()
        const outcomes: [string, Trip, Trip][] = [
          ["Keep mine", resolveTrip(base, mine, theirs, "mine"), mine],
          ["Use theirs", resolveTrip(base, mine, theirs, "theirs"), theirs],
          ["the change replayed onto theirs", replayTrip(theirs, base, mine), theirs],
          ["undo after Use theirs", replayTrip(resolveTrip(base, mine, theirs, "theirs"), mine, base), theirs],
          ["undo after Keep mine", replayTrip(resolveTrip(base, mine, theirs, "mine"), mine, base), base],
        ]
        for (const [outcome, trip, wins] of outcomes) {
          expect([outcome, calendar(trip)]).toEqual([outcome, consecutive(trip)])
          expect([outcome, calendar(trip)]).toEqual([outcome, calendar(wins)])
        }
      })
    }
  }

  it("carries the whole trip a day earlier onto their newer copy that changed only a stop", () => {
    const mine = redate("2026-07-10", "2026-07-11", "shift")
    const retitled = { ...base, updatedAt: T1, days: [base.days[0]!, day("day-2", [item("s2", "Theirs")], { date: "2026-07-12" })] }
    const out = rebaseTrip(base, mine, retitled)!
    expect(calendar(out)).toEqual(calendar(mine))
    expect(out.days[1]!.items[0]!.title).toBe("Theirs")
  })
})

describe("field-level same-stop merge", () => {
  const T1 = "2026-01-02T00:00:00Z"
  it("keeps both edits when two writers touch different fields of the same stop", () => {
    const base = makeTrip({ days: [day("day-1", [item("a", "Market", { notes: "Old note", time: "09:00" })])] })
    const mine = makeTrip({ days: [day("day-1", [item("a", "Market", { notes: "Bring cash", time: "09:00" })])] })
    const theirs = makeTrip({ updatedAt: T1, days: [day("day-1", [item("a", "Time Out Market", { notes: "Old note", time: "10:30" })])] })
    const merged = rebaseTrip(base, mine, theirs)!
    expect(merged.days[0]!.items[0]).toMatchObject({ id: "a", title: "Time Out Market", notes: "Bring cash", time: "10:30" })
    // Undoing my notes edit reverts only notes and preserves their title and time.
    const undone = replayTrip(merged, mine, base)
    expect(undone.days[0]!.items[0]).toMatchObject({ id: "a", title: "Time Out Market", notes: "Old note", time: "10:30" })
  })

  it("keeps the traveller's value when both writers change the same field differently", () => {
    const base = makeTrip({ days: [day("day-1", [item("a", "Market", { notes: "Old" })])] })
    const mine = makeTrip({ days: [day("day-1", [item("a", "Mine", { notes: "My note" })])] })
    const theirs = makeTrip({ updatedAt: T1, days: [day("day-1", [item("a", "Theirs", { notes: "Old", time: "11:00" })])] })
    const merged = rebaseTrip(base, mine, theirs)!
    expect(merged.days[0]!.items[0]).toMatchObject({ id: "a", title: "Mine", notes: "My note", time: "11:00" })
    const useTheirs = resolveTrip(base, mine, theirs, "theirs")
    expect(useTheirs.days[0]!.items[0]).toMatchObject({ id: "a", title: "Theirs", notes: "My note", time: "11:00" })
  })

  it("never mixes amount and currency across concurrent edits to the same expense", () => {
    const exp = (amount: number, currency: string) => ({
      id: "e1",
      title: "Hotel",
      amount,
      currency,
      category: "lodging" as const,
      paidBy: "owner",
      createdAt: T1,
    })
    const base = makeTrip({ expenses: [exp(100, "USD")] })
    const mine = makeTrip({ expenses: [exp(120, "USD")] })
    const theirs = makeTrip({ updatedAt: T1, expenses: [exp(100, "JPY")] })
    const merged = rebaseTrip(base, mine, theirs)!
    expect(merged.expenses![0]).toMatchObject({ amount: 120, currency: "USD" })
    const useTheirs = resolveTrip(base, mine, theirs, "theirs")
    expect(useTheirs.expenses![0]).toMatchObject({ amount: 100, currency: "JPY" })

    // Disjoint expense fields (title + amount) still merge together
    const mineRenamed = makeTrip({ expenses: [{ ...exp(100, "USD"), title: "Hotel deposit" }] })
    const theirsPriced = makeTrip({ updatedAt: T1, expenses: [exp(120, "USD")] })
    const mergedDisjoint = rebaseTrip(base, mineRenamed, theirsPriced)!
    expect(mergedDisjoint.expenses![0]).toMatchObject({ title: "Hotel deposit", amount: 120, currency: "USD" })
  })

  it("preserves collaborator rename when the traveller adds notes and shelves the stop", () => {
    const base = makeTrip({ days: [day("day-1", [item("s1", "Market", { notes: "Old" })])], ideas: [] })
    const mine = makeTrip({
      days: [day("day-1", [])],
      ideas: [item("s1", "Market", { notes: "Bring cash", fromWishlist: true })],
    })
    const theirs = makeTrip({
      updatedAt: T1,
      days: [day("day-1", [item("s1", "Time Out Market", { notes: "Old" })])],
      ideas: [],
    })
    const merged = rebaseTrip(base, mine, theirs)!
    expect(merged.ideas![0]).toMatchObject({ id: "s1", title: "Time Out Market", notes: "Bring cash" })
  })

  it("keeps stop status and reservation coupled while still merging unrelated fields", () => {
    const base = makeTrip({
      days: [
        day("day-1", [
          item("b1", "Shinkansen", {
            notes: "Old note",
            reservation: { type: "train", status: "pending", confirmation: "AAA" },
          }),
        ]),
      ],
    })
    const mine = makeTrip({
      days: [
        day("day-1", [
          item("b1", "Shinkansen", {
            notes: "Seat 12A",
            reservation: { type: "train", status: "pending", confirmation: "BBB" },
          }),
        ]),
      ],
    })
    const theirs = makeTrip({
      updatedAt: T1,
      days: [
        day("day-1", [
          item("b1", "Nozomi 21", {
            status: "booked",
            notes: "Old note",
            reservation: { type: "train", status: "confirmed", confirmation: "AAA" },
          }),
        ]),
      ],
    })
    const merged = rebaseTrip(base, mine, theirs)!
    expect(merged.days[0]!.items[0]).toMatchObject({
      title: "Nozomi 21",
      notes: "Seat 12A",
      reservation: { type: "train", status: "pending", confirmation: "BBB" },
    })
    expect(merged.days[0]!.items[0]!.status).toBe("none")
    const useTheirs = resolveTrip(base, mine, theirs, "theirs")
    expect(useTheirs.days[0]!.items[0]).toMatchObject({
      title: "Nozomi 21",
      notes: "Seat 12A",
      status: "booked",
      reservation: { type: "train", status: "confirmed", confirmation: "AAA" },
    })
  })

  it("keeps booking status coupled with reservation when a pending booking is shelved while confirmed", () => {
    const base = makeTrip({
      days: [
        day("day-1", [
          item("b1", "Hotel", {
            status: "needs_review",
            reservation: { type: "hotel", status: "pending", confirmation: "HOLD-1" },
          }),
        ]),
      ],
      ideas: [],
    })
    const mine = makeTrip({
      days: [day("day-1", [])],
      ideas: [
        item("b1", "Hotel", {
          status: "needs_review",
          notes: "Check cancellation window",
          reservation: { type: "hotel", status: "pending", confirmation: "HOLD-1" },
        }),
      ],
    })
    const theirs = makeTrip({
      updatedAt: T1,
      days: [
        day("day-1", [
          item("b1", "Hotel", {
            status: "booked",
            reservation: { type: "hotel", status: "confirmed", confirmation: "CONF-9" },
          }),
        ]),
      ],
      ideas: [],
    })

    const merged = rebaseTrip(base, mine, theirs)!
    expect(merged.ideas).toHaveLength(1)
    expect(merged.ideas?.[0]).toMatchObject({
      title: "Hotel",
      notes: "Check cancellation window",
      status: "booked",
      reservation: { type: "hotel", status: "confirmed", confirmation: "CONF-9" },
    })
  })
})
