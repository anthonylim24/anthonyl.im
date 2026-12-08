// Hidden probe for task T1 (trip contacts). Copied to
// frontend/src/pages/Trips/__tests__/__probe_contacts.test.ts at grading time.
import { describe, expect, test } from "vitest"
import { savePatch } from "../editorMachine"
import { rebaseTrip } from "../tripMerge"
import type { Trip } from "../types"

type Contact = { id: string; name: string; phone: string; note?: string }
const base = {
  id: "t1",
  ownerId: "u1",
  name: "Seoul",
  destinations: ["Seoul"],
  startDate: "2026-07-10",
  endDate: "2026-07-10",
  timezone: "Asia/Seoul",
  status: "draft",
  tags: [],
  collaborators: [],
  days: [{ id: "d1", date: "2026-07-10", title: "", items: [] }],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
} as unknown as Trip
const withContacts = (trip: Trip, contacts: Contact[]) => ({ ...trip, contacts }) as Trip
const contactsOf = (trip: Trip | null) => (trip as unknown as { contacts?: Contact[] } | null)?.contacts
const a: Contact = { id: "a", name: "Hotel", phone: "+82 2 000 0000" }
const b: Contact = { id: "b", name: "Embassy", phone: "+82 2 111 1111" }

describe("T1 probe: trip contacts in the editor", () => {
  test("F1 the save sends contacts", () => {
    const trip = withContacts(base, [a])
    expect((savePatch(trip, trip.updatedAt) as unknown as { contacts?: Contact[] }).contacts).toEqual([a])
  })

  test("F2 my edit and their new contact both survive a rebase", () => {
    const start = withContacts(base, [a])
    const mine = withContacts(start, [{ ...a, phone: "+82 2 999 9999" }])
    const theirs = withContacts(start, [a, b])
    const merged = contactsOf(rebaseTrip(start, mine, theirs))
    expect(merged).toBeDefined()
    expect(merged!.find((c) => c.id === "a")?.phone).toBe("+82 2 999 9999")
    expect(merged!.some((c) => c.id === "b")).toBe(true)
  })

  test("F3 their change alone is kept", () => {
    const start = withContacts(base, [a])
    const theirs = withContacts(start, [a, b])
    expect(contactsOf(rebaseTrip(start, start, theirs))).toEqual([a, b])
  })
})
