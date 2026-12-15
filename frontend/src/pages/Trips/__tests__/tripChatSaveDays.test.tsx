import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { TripConflictError } from "../tripConflict"
import { READ_TIMEOUT_MS } from "../offline/network"
import type { Trip } from "../types"
import { makeItem, makeTrip } from "./tripFixtures"

// The concierge's writes name the copy they read (`baseUpdatedAt`). When the
// editor's autosave lands in between, the server answers 409 and the
// concierge reads again and re-applies its change, once.

vi.mock("@/lib/safeAuth", () => ({
  useViewer: () => ({ id: "u1", name: "Ant" }),
  useGetToken: () => async () => "test-token",
  useAuthReady: () => true,
}))

const mockGetTrip = vi.fn()
const mockUpdateTrip = vi.fn()
const mockStreamTripChat = vi.fn()

vi.mock("../tripsApi", () => ({
  getTrip: (...args: unknown[]) => mockGetTrip(...args),
  updateTrip: (...args: unknown[]) => mockUpdateTrip(...args),
}))
vi.mock("../tripChatApi", () => ({
  streamTripChat: (...args: unknown[]) => mockStreamTripChat(...args),
}))
vi.mock("../placePhoto", () => ({
  lookupPhoto: vi.fn().mockResolvedValue(null),
  lookupGooglePlacePhoto: vi.fn().mockResolvedValue(null),
}))

import { TripChatLauncher as TripChat } from "../TripChatLauncher"

// The panel is its own lazy chunk; load the module once so each open is prompt.
beforeAll(async () => {
  await import("../TripChat")
})

type Handlers = { onText: (content: string) => void }

const ICHIRAN = { ref: "ChIJichiran", name: "Ichiran", address: "Shibuya", lat: 35.66, lng: 139.7, category: "restaurant", dayId: "day-1", time: "12:30" }

const temple = makeItem({ id: "temple", title: "Senso-ji", time: "10:00" })
const edited = makeItem({ id: "edited", title: "Added in the editor", time: "18:00" })

function tokyo(overrides: Partial<Trip> = {}): Trip {
  return makeTrip({
    id: "tokyo",
    name: "Tokyo",
    timezone: "Asia/Tokyo",
    days: [{ id: "day-1", date: "2026-07-10", title: "Arrival", items: [temple] }],
    ...overrides,
  })
}

describe("TripChat saveDays", () => {
  let stored: Trip

  beforeEach(() => {
    localStorage.clear()
    stored = tokyo()
    mockGetTrip.mockImplementation(async () => ({ trip: stored, access: "owner" }))
    mockStreamTripChat.mockImplementation(async (_request: unknown, _token: unknown, handlers: Handlers) => {
      handlers.onText("Try Ichiran.")
      return { content: "Try Ichiran.", places: [ICHIRAN] }
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    localStorage.clear()
  })

  async function addIchiran() {
    render(
      <MemoryRouter initialEntries={["/trips/tokyo/day/day-1"]}>
        <TripChat />
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole("button", { name: "Open trip concierge chat" }))
    const dialog = await screen.findByLabelText("Trip Concierge")
    const box = within(dialog).getByRole("textbox", { name: "Message the concierge" })
    fireEvent.change(box, { target: { value: "ramen?" } })
    fireEvent.keyDown(box, { key: "Enter" })
    const cards = await within(dialog).findByRole("list", { name: "Suggested places" })
    fireEvent.click(within(cards).getByRole("button", { name: /^Add Ichiran to/ }))
  }

  it("names the copy it read, and re-reads and re-applies once on a conflict", async () => {
    mockUpdateTrip
      .mockImplementationOnce(async () => {
        // The editor saved in between: the server now has its stop too.
        stored = tokyo({ updatedAt: "2026-01-02T00:00:00Z", days: [{ ...stored.days[0]!, items: [temple, edited] }] })
        throw new TripConflictError({ message: "conflict", trip: stored })
      })
      .mockImplementationOnce(async (_t: unknown, _id: unknown, patch: { days: Trip["days"] }) => {
        stored = { ...stored, days: patch.days, updatedAt: "2026-01-03T00:00:00Z" }
        return stored
      })
    await addIchiran()

    await waitFor(() => expect(mockUpdateTrip).toHaveBeenCalledTimes(2))
    expect(mockUpdateTrip.mock.calls[0]![2]).toMatchObject({ baseUpdatedAt: "2026-01-01T00:00:00Z" })
    expect(mockUpdateTrip.mock.calls[1]![2]).toMatchObject({ baseUpdatedAt: "2026-01-02T00:00:00Z" })
    expect(stored.days[0]!.items.map((i) => i.title)).toEqual(["Senso-ji", "Ichiran", "Added in the editor"])
  })

  it("gives every read of the trip the pages' deadline, and reports one that runs out on the reply", async () => {
    render(
      <MemoryRouter initialEntries={["/trips/tokyo/day/day-1"]}>
        <TripChat />
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole("button", { name: "Open trip concierge chat" }))
    const dialog = await screen.findByLabelText("Trip Concierge")
    const box = within(dialog).getByRole("textbox", { name: "Message the concierge" })
    fireEvent.change(box, { target: { value: "ramen?" } })
    fireEvent.keyDown(box, { key: "Enter" })
    const cards = await within(dialog).findByRole("list", { name: "Suggested places" })
    // The server stops answering: the write's fresh read gives up at the deadline.
    mockGetTrip.mockRejectedValue(new Error("Couldn’t reach the server."))
    fireEvent.click(within(cards).getByRole("button", { name: /^Add Ichiran to/ }))

    expect(await within(dialog).findByText("Couldn’t reach the server.")).toBeInTheDocument()
    expect(mockUpdateTrip).not.toHaveBeenCalled()
    expect(mockGetTrip.mock.calls.length).toBeGreaterThanOrEqual(2)
    for (const call of mockGetTrip.mock.calls) expect(call[2]).toEqual({ timeoutMs: READ_TIMEOUT_MS })
  })

  it("says when the trip can't be read, instead of quietly hiding its place cards, and reads again on Try again", async () => {
    mockGetTrip.mockRejectedValue(new Error("Couldn’t reach the server."))
    render(
      <MemoryRouter initialEntries={["/trips/tokyo/day/day-1"]}>
        <TripChat />
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole("button", { name: "Open trip concierge chat" }))
    const dialog = await screen.findByLabelText("Trip Concierge")
    const alert = await within(dialog).findByRole("alert")
    expect(alert).toHaveTextContent("Couldn’t open this trip")

    mockGetTrip.mockImplementation(async () => ({ trip: stored, access: "owner" }))
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull())
    expect(mockGetTrip).toHaveBeenCalledTimes(2)
  })

  it("gives up after a second conflict instead of looping", async () => {
    mockUpdateTrip.mockRejectedValue(new TripConflictError({ message: "Someone else changed this trip.", trip: stored }))
    await addIchiran()
    // The failure is reported on the reply, after exactly one retry.
    expect(await screen.findByText("Someone else changed this trip.")).toBeInTheDocument()
    expect(mockUpdateTrip).toHaveBeenCalledTimes(2)
  })
})
