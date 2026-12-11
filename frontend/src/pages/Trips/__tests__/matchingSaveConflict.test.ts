import { expect, it } from "vitest"
import { editorReducer, initialEditor, type Ready } from "../editorMachine"
import { ideaToDay, moveItemToDay, removeIdea } from "../tripEdits"
import type { Trip } from "../types"
import { makeItem, makeTrip } from "./tripFixtures"

const T1 = "2026-01-01T00:01:00Z"
const T2 = "2026-01-01T00:02:00Z"

function startSave(trip: Trip) {
  const loaded = editorReducer(initialEditor, { type: "LOADED", trip, access: "owner" })
  const dirty = editorReducer(loaded, { type: "EDIT", fn: (doc) => ({ ...doc, name: "Arrival" }) })
  const saving = editorReducer(dirty, { type: "DEBOUNCE_ELAPSED" })
  if (saving.s !== "ready" || saving.sync.k !== "saving") throw new Error("expected an in-flight save")
  return { saving, sent: saving.sync.sent }
}

it("saves a stop moved after a refetch schedules a locally removed idea", () => {
  const museum = makeItem({ id: "museum" })
  const trip = makeTrip({ ideas: [museum] })
  const { saving, sent } = startSave(trip)
  const removed = editorReducer(saving, { type: "EDIT", fn: (doc) => removeIdea(doc, museum.id) })
  const placed = { ...ideaToDay(trip, museum.id, "day-1"), updatedAt: T1 }
  const merged = editorReducer(removed, { type: "LOADED", trip: placed, access: "owner" }) as Ready
  expect(merged.base).toEqual(placed)
  expect(merged.doc.days[0]!.items.map((item) => item.id)).toEqual([museum.id])
  const moved = editorReducer(merged, {
    type: "EDIT", fn: (doc) => ({ ...doc, days: moveItemToDay(doc.days, "day-1", museum.id, "day-2") }),
  })
  const next = editorReducer(moved, { type: "SAVE_CONFLICT", sent, theirs: { ...sent, updatedAt: T2 } }) as Ready
  expect(next.sync).toMatchObject({ k: "saving", against: T2 })
  if (next.sync.k !== "saving") throw new Error("expected a retry")
  expect(next.sync.sent.days.map((day) => day.items.map((item) => item.id))).toEqual([[], [museum.id]])
  expect(next.sync.sent.ideas).toEqual([])
})

it("asks before restoring a collaborator's removed day that the traveller titled", () => {
  const trip = makeTrip()
  const { saving, sent } = startSave(trip)
  const extended = { ...trip, endDate: "2026-07-12", days: [...trip.days, { id: "day-3", date: "2026-07-12", items: [] }], updatedAt: T1 }
  const merged = editorReducer(saving, { type: "LOADED", trip: extended, access: "owner" }) as Ready
  expect(merged.base).toEqual(extended)
  const titled = editorReducer(merged, {
    type: "EDIT", fn: (doc) => ({ ...doc, days: doc.days.map((day) => day.id === "day-3" ? { ...day, title: "Departure" } : day) }),
  })
  const theirs = { ...sent, updatedAt: T2 }
  const next = editorReducer(titled, { type: "SAVE_CONFLICT", sent, theirs }) as Ready
  expect(next.sync.k).toBe("conflict")
  expect(next.doc.days[2]?.title).toBe("Departure")
  expect(editorReducer(next, { type: "DEBOUNCE_ELAPSED" })).toBe(next)
  expect(editorReducer(next, { type: "RESOLVE", keep: "theirs" })).toMatchObject({
    doc: { days: theirs.days, endDate: theirs.endDate },
    sync: { k: "clean" },
  })
  expect(editorReducer(next, { type: "RESOLVE", keep: "mine" })).toMatchObject({
    sync: { k: "saving", against: T2, sent: { days: next.doc.days, endDate: extended.endDate } },
  })
})
