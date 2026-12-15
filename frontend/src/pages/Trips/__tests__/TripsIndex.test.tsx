import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import type { AtlasMapProps } from "../map/AtlasMap"
import type { TripSummary } from "../types"
import { makeSummary, makeTrip, stubMatchMedia } from "./tripFixtures"
import { isReloadBlocked } from "@/lib/serviceWorker"
import { READ_TIMEOUT_MS } from "../offline/network"

const { mockGetToken } = vi.hoisted(() => ({
  mockGetToken: vi.fn().mockResolvedValue("test-token"),
}))

vi.mock("@/lib/safeAuth", () => ({
  useGetToken: () => mockGetToken,
  useAuthReady: () => true,
  useViewer: () => ({ id: "u1", name: "Ant" }),
}))

const mockListTrips = vi.fn()
const mockDeleteTrip = vi.fn()
const mockGetTrip = vi.fn()
const mockDuplicateTrip = vi.fn()

vi.mock("../tripsApi", () => ({
  listTrips: (...args: unknown[]) => mockListTrips(...args),
  deleteTrip: (...args: unknown[]) => mockDeleteTrip(...args),
  getTrip: (...args: unknown[]) => mockGetTrip(...args),
  duplicateTrip: (...args: unknown[]) => mockDuplicateTrip(...args),
  updateTrip: vi.fn(),
  createInvite: vi.fn(),
  revokeInvite: vi.fn(),
  leaveTrip: vi.fn(),
}))

// The real map needs WebGL; the stub lists the pins it was given.
vi.mock("../map/mapSupport", () => ({
  useIsDark: () => false,
  canRenderMap: () => false,
}))
vi.mock("../map/AtlasMap", () => ({
  AtlasMap: ({ pins, label, onSelect }: AtlasMapProps) => (
    <div role="region" aria-label={label}>
      {pins.map((pin) => (
        <button key={pin.id} type="button" onClick={() => onSelect?.(pin.id)}>
          {`Pin: ${pin.title}`}
        </button>
      ))}
    </div>
  ),
}))

import { LookToggle } from "../orbit/LookToggle"
import { TripsIndex } from "../TripsIndex"

// "Today" is Jun 15, 2026 for every test (Date only; timers stay real).
const NOW = new Date("2026-06-15T12:00:00Z")

const live = makeSummary({
  id: "seoul",
  name: "Seoul Now",
  destinations: ["Seoul"],
  startDate: "2026-06-13",
  endDate: "2026-06-20",
  center: { lat: 37.57, lng: 126.98 },
  tags: ["food"],
})
const soon = makeSummary({
  id: "lisbon",
  slug: "lisbon-2026",
  name: "Lisbon Later",
  destinations: ["Lisbon", "Porto"],
  startDate: "2026-06-20",
  endDate: "2026-06-24",
  center: { lat: 38.72, lng: -9.14 },
})
const later = makeSummary({
  id: "kyoto",
  name: "Kyoto Autumn",
  destinations: ["Kyoto"],
  startDate: "2026-11-01",
  endDate: "2026-11-05",
})
const done = makeSummary({
  id: "oslo",
  name: "Oslo Winter",
  destinations: ["Oslo"],
  startDate: "2026-01-05",
  endDate: "2026-01-09",
  center: { lat: 59.91, lng: 10.75 },
})

function Path() {
  const { pathname } = useLocation()
  return <p data-testid="path">{pathname}</p>
}

function renderIndex(path = "/trips") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/trips" element={<><LookToggle /><TripsIndex /></>} />
        <Route path="*" element={<Path />} />
      </Routes>
    </MemoryRouter>,
  )
}

/** The block (heading + cards) for one timing bucket. */
function bucket(label: RegExp) {
  const heading = screen.getByRole("heading", { level: 3, name: label })
  const list = heading.parentElement?.parentElement?.querySelector("ul")
  if (!list) throw new Error(`No list under ${label}`)
  return within(list)
}

/** Each trip card's title, in order (an h4 under a timing heading, an h3 without one). */
const cardTitles = () => screen.queryAllByRole("article").map((card) => within(card).getByRole("heading").textContent)

describe("TripsIndex", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    mockListTrips.mockResolvedValue([done, later, soon, live])
    mockDeleteTrip.mockResolvedValue({ ok: true })
    // Seoul's days; 12:00 UTC on Jun 15 is 21:00 on day 3 there.
    mockGetTrip.mockResolvedValue({
      trip: makeTrip({
        id: "seoul",
        timezone: "Asia/Seoul",
        startDate: "2026-06-13",
        endDate: "2026-06-20",
        days: [
          { id: "d1", date: "2026-06-13", items: [] },
          { id: "d2", date: "2026-06-14", items: [] },
          { id: "d3", date: "2026-06-15", items: [] },
        ],
      }),
      access: "owner",
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it("opts into Orbit locally, keeps unlocated trips reachable and restores the atlas", async () => {
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
    try {
      const page = renderIndex()
      const toggle = () => screen.getByRole("button", { name: "Orbit experimental view" })
      expect(toggle()).toHaveAttribute("aria-pressed", "false")
      fireEvent.click(toggle())
      const view = () => screen.findByRole("link", { name: "View trip" })
      // First entry waits for both the trip list and the lazy Orbit module.
      const briefing = await screen.findByRole("link", { name: "Today’s briefing" }, { timeout: 5000 })
      expect(briefing).toHaveAttribute("href", "/trips/seoul?experience=go")
      fireEvent.click(screen.getByRole("button", { name: "Next trip" }))
      expect(await view()).toHaveAttribute("href", "/trips/lisbon-2026")
      fireEvent.click(screen.getByRole("button", { name: /Kyoto Autumn/, pressed: false }))
      expect(await view()).toHaveAttribute("href", "/trips/kyoto")
      expect(screen.getByText(/No map location/)).toBeInTheDocument()
      page.unmount()
      renderIndex()
      expect(toggle()).toHaveAttribute("aria-pressed", "true")
      await screen.findByRole("link", { name: "Today’s briefing" })
      fireEvent.click(toggle())
      expect(screen.getByRole("heading", { name: /Where to next/ })).toBeInTheDocument()
      expect(localStorage.getItem("trips-orbit")).toBeNull()
    } finally {
      canvas.mockRestore()
      localStorage.removeItem("trips-orbit")
    }
  })

  it("shows a loading state, then cards bucketed by timing", async () => {
    let resolve: (trips: TripSummary[]) => void = () => {}
    mockListTrips.mockReturnValue(new Promise<TripSummary[]>((r) => (resolve = r)))
    renderIndex()

    expect(screen.getByRole("status", { name: "Loading trips" })).toBeInTheDocument()
    expect(cardTitles()).toEqual([])

    resolve([done, later, soon, live])
    // The file's first render: on a busy CI shard it has taken over the default 1 s to commit.
    expect(await screen.findByRole("heading", { level: 3, name: "Happening now · 1" }, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.queryByRole("status", { name: "Loading trips" })).toBeNull()

    expect(bucket(/^Happening now/).getByRole("heading", { level: 4, name: "Seoul Now" })).toBeInTheDocument()
    expect(bucket(/^Happening now/).getByText("Day 3 of 8")).toBeInTheDocument()

    // Upcoming is soonest-first.
    const upcoming = bucket(/^Upcoming · 2/)
    expect(upcoming.getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual(["Lisbon Later", "Kyoto Autumn"])
    expect(upcoming.getByText("In 5 days")).toBeInTheDocument()

    expect(bucket(/^Past · 1/).getByRole("heading", { level: 4, name: "Oslo Winter" })).toBeInTheDocument()
    expect(bucket(/^Past/).getByText("Jan 2026")).toBeInTheDocument()

    // Buckets render in the order now → upcoming → past.
    expect(cardTitles()).toEqual(["Seoul Now", "Lisbon Later", "Kyoto Autumn", "Oslo Winter"])
    expect(screen.getByText("4 trips · 3 ahead")).toBeInTheDocument()
  })

  it("shows three or fewer trips as one list with no timing headings", async () => {
    mockListTrips.mockResolvedValue([done, soon, live])
    renderIndex()

    // No timing heading, so each title is an h3 straight under the h2 (axe heading-order).
    expect(await screen.findByRole("heading", { level: 3, name: "Seoul Now" })).toBeInTheDocument()
    expect(screen.queryAllByRole("heading", { level: 4 })).toEqual([])
    expect(screen.queryByText(/Happening now|Upcoming ·|Past ·/)).toBeNull()
    // Still ordered now → upcoming → past, and each card keeps its timing badge.
    expect(cardTitles()).toEqual(["Seoul Now", "Lisbon Later", "Oslo Winter"])
    const list = screen.getByRole("heading", { name: "Seoul Now" }).closest("ul")!
    expect(within(list).getAllByRole("listitem")).toHaveLength(4) // three trips + the "Plan another trip" cell
    expect(within(list).getByText("Day 3 of 8")).toBeInTheDocument()
    expect(within(list).getByText("Jan 2026")).toBeInTheDocument()
  })

  it("puts a precise countdown on each card, and the same one on the “Next” link", async () => {
    mockListTrips.mockResolvedValue([
      makeSummary({ id: "rome", name: "Rome Soon", startDate: "2026-07-08", endDate: "2026-07-12", center: { lat: 41.9, lng: 12.5 } }),
      makeSummary({ id: "paris", name: "Paris Lately", startDate: "2026-05-28", endDate: "2026-06-01" }),
      done,
    ])
    renderIndex()

    const card = (name: string) => screen.getByRole("heading", { name }).closest("article")!
    await screen.findByRole("heading", { name: "Rome Soon" })
    // Days, not "3 weeks": in the last month people count the days.
    expect(within(card("Rome Soon")).getByText("In 23 days")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Next: Rome Soon/ })).toHaveTextContent("In 23 days")
    expect(within(card("Paris Lately")).getByText("Ended 2 weeks ago")).toBeInTheDocument()
    // Long past: the month, as before.
    expect(within(card("Oslo Winter")).getByText("Jan 2026")).toBeInTheDocument()
  })

  it("counts down in the trip's own time zone", async () => {
    // 12:00 UTC on Jun 15 is already Jun 16 in Auckland, still Jun 15 in Honolulu.
    mockListTrips.mockResolvedValue([
      makeSummary({ id: "akl", name: "Auckland", startDate: "2026-06-16", endDate: "2026-06-20", timezone: "Pacific/Auckland" }),
      makeSummary({ id: "hnl", name: "Honolulu", startDate: "2026-06-16", endDate: "2026-06-20", timezone: "Pacific/Honolulu" }),
    ])
    renderIndex()
    await screen.findByRole("heading", { name: "Auckland" })
    const card = (name: string) => screen.getByRole("heading", { name }).closest("article")!
    expect(within(card("Auckland")).getByText("Day 1 of 5")).toBeInTheDocument()
    expect(within(card("Honolulu")).getByText("Tomorrow")).toBeInTheDocument()
  })

  it("sums up every trip beside the heading", async () => {
    mockListTrips.mockResolvedValue([
      { ...done, placeCount: 12 },
      { ...later, placeCount: 3 },
      { ...soon, placeCount: 20 },
      { ...live, placeCount: 7, destinations: ["Seoul", " lisbon "] },
    ])
    renderIndex()
    await screen.findByRole("heading", { name: "Seoul Now" })

    const figure = (term: string) => screen.getByText(term, { selector: "dt" }).nextElementSibling?.textContent
    expect(figure("Trips")).toBe("4")
    // 5 + 5 + 5 + 8 days by their dates.
    expect(figure("Days")).toBe("23")
    expect(figure("Places")).toBe("42")
    // Oslo, Kyoto, Lisbon, Porto, Seoul: Lisbon counts once whatever its case.
    expect(figure("Destinations")).toBe("5")

    // Lifetime figures: a search does not change them.
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "oslo" } })
    await waitFor(() => expect(cardTitles()).toEqual(["Oslo Winter"]))
    expect(figure("Trips")).toBe("4")
  })

  it("names a single figure in the singular, and shows none without trips", async () => {
    mockListTrips.mockResolvedValue([makeSummary({ id: "one", name: "One Day", startDate: "2026-07-01", endDate: "2026-07-01", placeCount: 1 })])
    const { unmount } = renderIndex()
    await screen.findByRole("heading", { name: "One Day" })
    for (const term of ["Trip", "Day", "Place", "Destination"]) {
      expect(screen.getByText(term, { selector: "dt" }).nextElementSibling).toHaveTextContent("1")
    }
    unmount()

    mockListTrips.mockResolvedValue([])
    renderIndex()
    await screen.findByRole("link", { name: "Plan your first trip" })
    expect(document.querySelectorAll("dt")).toHaveLength(0)
  })

  it("drops the headings when a search narrows four trips to three or fewer", async () => {
    mockListTrips.mockResolvedValue([
      done,
      later,
      soon,
      live,
      makeSummary({ id: "busan", name: "Busan Later", destinations: ["Busan"], startDate: "2026-09-01", endDate: "2026-09-03" }),
    ])
    renderIndex()
    expect(await screen.findByRole("heading", { level: 3, name: "Upcoming · 3" })).toBeInTheDocument()

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "later" } })
    await waitFor(() => expect(cardTitles()).toEqual(["Lisbon Later", "Busan Later"]))
    expect(screen.queryByRole("heading", { name: /^(Happening now|Upcoming|Past) · / })).toBeNull()
    // The cards step up to h3 with the timing headings gone.
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Lisbon Later", "Busan Later"])
  })

  it("offers “Plan another trip” under the list, but not while searching", async () => {
    renderIndex()
    expect(await screen.findByRole("link", { name: /Plan another trip/ })).toHaveAttribute("href", "/trips/new")
    expect(screen.getAllByRole("link", { name: /Plan another trip/ })).toHaveLength(1)

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "seoul" } })
    await waitFor(() => expect(cardTitles()).toEqual(["Seoul Now"]))
    expect(screen.queryByRole("link", { name: /Plan another trip/ })).toBeNull()
  })

  it("draws the cover chart when no map still is available", async () => {
    renderIndex()
    await screen.findByRole("heading", { name: "Seoul Now" })
    // Stills need WebGL; without it no card shows a picture.
    expect(document.querySelectorAll("article img")).toHaveLength(0)
  })

  it("links each card to its trip, preferring the slug", async () => {
    renderIndex()
    expect(await screen.findByRole("link", { name: "Lisbon Later, Jun 20 – 24, 2026" })).toHaveAttribute("href", "/trips/lisbon-2026")
    expect(screen.getByRole("link", { name: "Seoul Now, Jun 13 – 20, 2026" })).toHaveAttribute("href", "/trips/seoul")
    expect(screen.getByRole("link", { name: /Now: Seoul Now/ })).toHaveAttribute("href", "/trips/seoul")
  })

  it("pins only trips that have a center, and a pin opens its trip", async () => {
    renderIndex()
    const globe = await screen.findByRole("region", { name: /Globe with 3 trips pinned/ })
    expect(within(globe).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Pin: Oslo Winter",
      "Pin: Lisbon Later",
      "Pin: Seoul Now",
    ])

    fireEvent.click(within(globe).getByRole("button", { name: "Pin: Lisbon Later" }))
    expect(await screen.findByTestId("path")).toHaveTextContent("/trips/lisbon-2026")
  })

  it("filters by name, place or tag and says when nothing matches", async () => {
    renderIndex()
    const search = await screen.findByRole("searchbox")

    fireEvent.change(search, { target: { value: "porto" } })
    await waitFor(() => expect(cardTitles()).toEqual(["Lisbon Later"]))
    expect(screen.queryByRole("heading", { level: 3, name: /Happening now/ })).toBeNull()
    expect(screen.getByRole("region", { name: /Globe with 1 trip pinned/ })).toBeInTheDocument()

    fireEvent.change(search, { target: { value: "FOOD" } })
    await waitFor(() => expect(cardTitles()).toEqual(["Seoul Now"]))

    fireEvent.change(search, { target: { value: "atlantis" } })
    expect(await screen.findByText("No trips match “atlantis”.")).toBeInTheDocument()
    expect(cardTitles()).toEqual([])

    // One in the field, one under "No trips match".
    const [, underEmpty] = screen.getAllByRole("button", { name: "Clear search" })
    fireEvent.click(underEmpty!)
    await waitFor(() => expect(cardTitles()).toHaveLength(4))
    expect(screen.queryByText(/No trips match/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull()

    fireEvent.change(search, { target: { value: "porto" } })
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }))
    expect(search).toHaveValue("")
    await waitFor(() => expect(cardTitles()).toHaveLength(4))
  })

  it("shows the empty state when there are no trips", async () => {
    mockListTrips.mockResolvedValue([])
    renderIndex()

    expect(await screen.findByRole("link", { name: "Plan your first trip" })).toHaveAttribute("href", "/trips/new")
    expect(screen.getByText("No trips yet")).toBeInTheDocument()
    expect(screen.queryByRole("searchbox")).toBeNull()
    expect(cardTitles()).toEqual([])
  })

  it("shows an error with a retry that re-fetches", async () => {
    mockListTrips.mockRejectedValueOnce(new Error("HTTP 500"))
    renderIndex()

    const alert = await screen.findByRole("alert")
    expect(within(alert).getByRole("heading", { name: "Couldn’t load your trips" })).toBeInTheDocument()
    expect(alert).toHaveTextContent("(HTTP 500)")
    expect(mockListTrips).toHaveBeenCalledTimes(1)

    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("heading", { name: "Seoul Now" })).toBeInTheDocument()
    expect(mockListTrips).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("deletes a trip after confirming, and removes its card", async () => {
    renderIndex()
    // The toast's live region is in place before there is anything to say.
    const toastRegion = screen.getAllByRole("status").find((el) => el.textContent === "")
    expect(toastRegion).toBeDefined()
    fireEvent.click(await screen.findByRole("button", { name: "Options for Oslo Winter" }))
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete trip…" }))

    const dialog = await screen.findByRole("dialog", { name: "Delete “Oslo Winter”?" })
    expect(mockDeleteTrip).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete trip" }))

    await waitFor(() => expect(mockDeleteTrip).toHaveBeenCalledTimes(1))
    expect(mockDeleteTrip.mock.calls[0]![1]).toBe("oslo")
    await waitFor(() => expect(cardTitles()).toEqual(["Seoul Now", "Lisbon Later", "Kyoto Autumn"]))
    expect(screen.queryByRole("heading", { level: 3, name: /^Past/ })).toBeNull()
    await waitFor(() => expect(toastRegion).toHaveTextContent("Deleted “Oslo Winter”."))
    expect(toastRegion).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    // Local removal only; the list is not re-fetched.
    expect(mockListTrips).toHaveBeenCalledTimes(1)
  })

  it("keeps the trip when the confirmation is declined", async () => {
    renderIndex()
    fireEvent.click(await screen.findByRole("button", { name: "Options for Oslo Winter" }))
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete trip…" }))
    const dialog = await screen.findByRole("dialog", { name: "Delete “Oslo Winter”?" })

    fireEvent.click(within(dialog).getByRole("button", { name: "Keep trip" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(mockDeleteTrip).not.toHaveBeenCalled()
    expect(cardTitles()).toContain("Oslo Winter")
  })

  it("keeps the card and explains when the delete fails", async () => {
    mockDeleteTrip.mockRejectedValue(new Error("HTTP 403"))
    renderIndex()
    fireEvent.click(await screen.findByRole("button", { name: "Options for Oslo Winter" }))
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete trip…" }))
    const dialog = await screen.findByRole("dialog", { name: "Delete “Oslo Winter”?" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete trip" }))

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Couldn’t delete this trip. (HTTP 403)")
    // The open dialog hides the page from the accessibility tree, so look by text.
    expect(screen.getByText("Oslo Winter")).toBeInTheDocument()
    expect(screen.queryByText(/^Deleted/)).toBeNull()
  })

  it("hides Delete for trips the viewer doesn't own", async () => {
    mockListTrips.mockResolvedValue([
      makeSummary({ id: "mine", name: "Mine" }),
      makeSummary({ id: "guest", name: "Guest Trip", access: "edit", collaborators: [{ userId: "u1", role: "editor" }] }),
    ])
    renderIndex()

    const labelsFor = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name: `Options for ${name}` }))
      const labels = within(screen.getByRole("menu", { name: `Options for ${name}` }))
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
      fireEvent.click(screen.getByRole("button", { name: `Options for ${name}` }))
      return labels
    }

    await screen.findByRole("heading", { name: "Mine" })
    expect(labelsFor("Mine")).toEqual(["Share…", "Duplicate", "Delete trip…"])
    expect(labelsFor("Guest Trip")).toEqual(["Share…", "Duplicate"])
    expect(screen.queryByRole("menu")).toBeNull()
  })

  it("duplicates a trip and opens the copy", async () => {
    mockGetTrip.mockResolvedValue({ trip: { id: "oslo", name: "Oslo Winter" }, access: "owner" })
    mockDuplicateTrip.mockResolvedValue({ id: "oslo-copy" })
    renderIndex()
    fireEvent.click(await screen.findByRole("button", { name: "Options for Oslo Winter" }))
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }))

    expect(await screen.findByTestId("path")).toHaveTextContent("/trips/oslo-copy")
    expect(mockGetTrip.mock.calls[0]![1]).toBe("oslo")
    expect(mockDuplicateTrip.mock.calls[0]![1]).toEqual({ id: "oslo", name: "Oslo Winter" })
  })

  it("holds app updates while a duplicate is being made", async () => {
    // Create, then copy the plan in: a reload between the two leaves an empty "(copy)" behind.
    let finish: (value: unknown) => void = () => {}
    mockGetTrip.mockResolvedValue({ trip: { id: "oslo", name: "Oslo Winter" }, access: "owner" })
    mockDuplicateTrip.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    renderIndex()
    fireEvent.click(await screen.findByRole("button", { name: "Options for Oslo Winter" }))
    expect(isReloadBlocked()).toBe(false)
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }))

    await waitFor(() => expect(mockDuplicateTrip).toHaveBeenCalledTimes(1))
    expect(isReloadBlocked()).toBe(true)
    await act(async () => finish({ id: "oslo-copy" }))
    expect(await screen.findByTestId("path")).toHaveTextContent("/trips/oslo-copy")
    expect(isReloadBlocked()).toBe(false)
  })

  it("focuses search on “/” and opens the new-trip page on “n”", async () => {
    renderIndex()
    const search = await screen.findByRole("searchbox")
    expect(search).not.toHaveFocus()

    fireEvent.keyDown(document.body, { key: "/" })
    expect(search).toHaveFocus()

    // Typing in the field must not trigger page shortcuts.
    fireEvent.keyDown(search, { key: "n" })
    expect(screen.queryByTestId("path")).toBeNull()

    fireEvent.keyDown(document.body, { key: "n" })
    expect(await screen.findByTestId("path")).toHaveTextContent("/trips/new")
  })

  it("keeps the list on screen when a background refresh fails", async () => {
    mockListTrips.mockResolvedValueOnce([done, later, soon, live]).mockRejectedValueOnce(new Error("HTTP 500"))
    mockGetTrip.mockRejectedValue(new Error("HTTP 500"))
    renderIndex()
    fireEvent.click(await screen.findByRole("button", { name: "Options for Oslo Winter" }))
    fireEvent.click(screen.getByRole("menuitem", { name: "Share…" }))
    const dialog = await screen.findByRole("dialog", { name: "Share this trip" })

    // Closing Share refreshes the list; that refresh fails.
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }))
    await waitFor(() => expect(mockListTrips).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(cardTitles()).toContain("Oslo Winter")
    expect(screen.queryByRole("heading", { name: "Couldn’t load your trips" })).toBeNull()
  })

  it("shows loading again while a retry is on its way", async () => {
    let finish: (trips: TripSummary[]) => void = () => {}
    mockListTrips.mockRejectedValueOnce(new Error("HTTP 500")).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    renderIndex()
    fireEvent.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Try again" }))

    expect(screen.getByRole("status", { name: "Loading trips" })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
    finish([live])
    expect(await screen.findByRole("heading", { name: "Seoul Now" })).toBeInTheDocument()
  })

  it("a duplicate in flight does not lock another trip's delete confirmation", async () => {
    let loadTrip: (value: unknown) => void = () => {}
    mockGetTrip.mockReturnValue(new Promise((resolve) => (loadTrip = resolve)))
    mockDuplicateTrip.mockResolvedValue({ id: "seoul-copy" })
    renderIndex()
    fireEvent.click(await screen.findByRole("button", { name: "Options for Seoul Now" }))
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }))
    await waitFor(() => expect(mockGetTrip).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole("button", { name: "Options for Oslo Winter" }))
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete trip…" }))
    const dialog = await screen.findByRole("dialog", { name: "Delete “Oslo Winter”?" })
    expect(within(dialog).getByRole("button", { name: "Delete trip" })).toBeEnabled()
    expect(within(dialog).getByRole("button", { name: "Keep trip" })).toBeEnabled()

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete trip" }))
    await waitFor(() => expect(mockDeleteTrip).toHaveBeenCalledTimes(1))
    expect(mockDeleteTrip.mock.calls[0]![1]).toBe("oslo")
    loadTrip({ trip: { id: "seoul", name: "Seoul Now" }, access: "owner" })
    expect(await screen.findByTestId("path")).toHaveTextContent("/trips/seoul-copy")
  })

  it("shows no heading for a bucket with no trips, and ends the last one with “Plan another trip”", async () => {
    mockListTrips.mockResolvedValue([
      live,
      soon,
      later,
      makeSummary({ id: "busan", name: "Busan Later", destinations: ["Busan"], startDate: "2026-09-01", endDate: "2026-09-03" }),
    ])
    renderIndex()
    expect(await screen.findByRole("heading", { level: 3, name: "Upcoming · 3" })).toBeInTheDocument()
    expect(screen.queryByRole("heading", { level: 3, name: /^Past/ })).toBeNull()
    expect(bucket(/^Upcoming/).getByRole("link", { name: /Plan another trip/ })).toBeInTheDocument()
  })

  it("drops a bucket a search empties, heading and all", async () => {
    mockListTrips.mockResolvedValue([
      done,
      later,
      { ...live, tags: ["korea"] },
      makeSummary({ id: "busan", name: "Busan Later", destinations: ["Busan"], startDate: "2026-09-01", endDate: "2026-09-03", tags: ["korea"] }),
      makeSummary({ id: "gyeongju", name: "Gyeongju", destinations: ["Gyeongju"], startDate: "2026-10-01", endDate: "2026-10-03", tags: ["korea"] }),
      makeSummary({ id: "incheon", name: "Incheon", destinations: ["Incheon"], startDate: "2026-12-01", endDate: "2026-12-03", tags: ["korea"] }),
    ])
    renderIndex()
    await screen.findByRole("heading", { level: 3, name: "Past · 1" })
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "korea" } })
    await waitFor(() => expect(cardTitles()).toEqual(["Seoul Now", "Busan Later", "Gyeongju", "Incheon"]))
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Happening now · 1", "Upcoming · 3"])
  })

  it("searches without minding accents or how far a Korean word is typed", async () => {
    mockListTrips.mockResolvedValue([
      makeSummary({ id: "sp", name: "São Paulo", destinations: ["São Paulo"], startDate: "2026-07-01", endDate: "2026-07-03" }),
      makeSummary({ id: "seoul-ko", name: "서울 여행", destinations: ["서울"], startDate: "2026-08-01", endDate: "2026-08-03" }),
      makeSummary({ id: "zurich", name: "Zürich", destinations: ["Zürich"], startDate: "2026-09-01", endDate: "2026-09-03" }),
    ])
    renderIndex()
    const search = await screen.findByRole("searchbox")

    fireEvent.change(search, { target: { value: "sao" } })
    await waitFor(() => expect(cardTitles()).toEqual(["São Paulo"]))
    fireEvent.change(search, { target: { value: "ZURICH" } })
    await waitFor(() => expect(cardTitles()).toEqual(["Zürich"]))
    // "서" is still being typed toward "서울"; a bare "ㅅ" is a start too.
    fireEvent.change(search, { target: { value: "서" } })
    await waitFor(() => expect(cardTitles()).toEqual(["서울 여행"]))
    fireEvent.change(search, { target: { value: "ㅅ" } })
    await waitFor(() => expect(cardTitles()).toEqual(["서울 여행"]))
    expect(screen.getAllByRole("status").some((el) => el.textContent === "1 matching trip.")).toBe(true)
  })

  it("keeps an Instagram link shared with no trips, and offers to start one for it", async () => {
    const post = "https://www.instagram.com/p/ABC123/"
    mockListTrips.mockResolvedValue([])
    renderIndex(`/trips?url=${encodeURIComponent(post)}`)

    expect(await screen.findByText("Start a trip to add the places from the Instagram post you shared.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Plan your first trip" })).toHaveAttribute("href", `/trips/new?instagram=${encodeURIComponent(post)}`)
    expect(screen.queryByTestId("path")).toBeNull()
  })

  it("opens today's day from the “Now” link once the trip has been read", async () => {
    renderIndex()
    const now = await screen.findByRole("link", { name: /Now: Seoul Now/ })
    expect(now).toHaveAttribute("href", "/trips/seoul")

    fireEvent.focus(now)
    await waitFor(() => expect(now).toHaveAttribute("href", "/trips/seoul/day/d3"))
    expect(mockGetTrip).toHaveBeenCalledTimes(1)
    expect(mockGetTrip.mock.calls[0]![1]).toBe("seoul")

    // Pointing again reads nothing new.
    fireEvent.pointerEnter(now)
    expect(mockGetTrip).toHaveBeenCalledTimes(1)
  })

  it("reads the trip on a tap with no hover first, then opens today's day", async () => {
    renderIndex()
    fireEvent.click(await screen.findByRole("link", { name: /Now: Seoul Now/ }))
    expect(await screen.findByTestId("path")).toHaveTextContent("/trips/seoul/day/d3")
  })

  it("opens the trip itself when it can't be read", async () => {
    mockGetTrip.mockRejectedValue(new Error("HTTP 500"))
    renderIndex()
    fireEvent.click(await screen.findByRole("link", { name: /Now: Seoul Now/ }))
    expect(await screen.findByTestId("path")).toHaveTextContent("/trips/seoul")
  })

  it("opens the trip itself when a tap's read stalls, at the read deadline", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      // The read stalls, failing only at the deadline it was given.
      mockGetTrip.mockImplementation(
        (_t: unknown, _id: string, options?: { timeoutMs?: number }) =>
          new Promise((_, reject) => {
            if (options?.timeoutMs !== undefined) setTimeout(() => reject(new Error("Couldn’t reach the server.")), options.timeoutMs)
          }),
      )
      renderIndex()
      fireEvent.click(await screen.findByRole("link", { name: /Now: Seoul Now/ }))
      await act(() => vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS))
      expect(await screen.findByTestId("path")).toHaveTextContent("/trips/seoul")
    } finally {
      vi.useRealTimers()
    }
  })

  it("gives up a duplicate whose read stalls at the read deadline, and lets app updates through again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      mockGetTrip.mockImplementation(
        (_t: unknown, _id: string, options?: { timeoutMs?: number }) =>
          new Promise((_, reject) => {
            if (options?.timeoutMs !== undefined) setTimeout(() => reject(new Error("Couldn’t reach the server.")), options.timeoutMs)
          }),
      )
      renderIndex()
      fireEvent.click(await screen.findByRole("button", { name: "Options for Oslo Winter" }))
      fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }))
      expect(isReloadBlocked()).toBe(true)
      await act(() => vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS))
      expect((await screen.findAllByText("Couldn’t duplicate that trip. (Couldn’t reach the server.)")).length).toBeGreaterThan(0)
      expect(mockDuplicateTrip).not.toHaveBeenCalled()
      expect(isReloadBlocked()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it("on a phone, mounts the globe only once it is on screen and the browser is idle", async () => {
    const realMatchMedia = window.matchMedia
    const realObserver = window.IntersectionObserver
    const realIdle = window.requestIdleCallback
    const realCancelIdle = window.cancelIdleCallback
    let seen: IntersectionObserverCallback = () => {}
    let idle: IdleRequestCallback = () => {}
    stubMatchMedia(true)
    Object.defineProperty(window, "IntersectionObserver", {
      configurable: true,
      writable: true,
      value: class {
        constructor(callback: IntersectionObserverCallback) {
          seen = callback
        }
        observe() {}
        disconnect() {}
      },
    })
    Object.defineProperty(window, "requestIdleCallback", {
      configurable: true,
      writable: true,
      value: (callback: IdleRequestCallback) => {
        idle = callback
        return 1
      },
    })
    Object.defineProperty(window, "cancelIdleCallback", { configurable: true, writable: true, value: () => {} })
    try {
      renderIndex()
      await screen.findByRole("heading", { name: "Seoul Now" })
      expect(screen.queryByRole("region", { name: /^Globe/ })).toBeNull()

      act(() => seen([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver))
      expect(screen.queryByRole("region", { name: /^Globe/ })).toBeNull()
      act(() => idle({ didTimeout: false, timeRemaining: () => 10 }))
      expect(screen.getByRole("region", { name: /Globe with 3 trips pinned/ })).toBeInTheDocument()
    } finally {
      Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: realMatchMedia })
      Object.defineProperty(window, "IntersectionObserver", { configurable: true, writable: true, value: realObserver })
      Object.defineProperty(window, "requestIdleCallback", { configurable: true, writable: true, value: realIdle })
      Object.defineProperty(window, "cancelIdleCallback", { configurable: true, writable: true, value: realCancelIdle })
    }
  })

  it("does not navigate to a copy that finishes after the index has gone", async () => {
    let finishCopy: (value: { id: string }) => void = () => {}
    mockGetTrip.mockResolvedValue({ trip: { id: "oslo", name: "Oslo Winter" }, access: "owner" })
    mockDuplicateTrip.mockReturnValue(new Promise((resolve) => (finishCopy = resolve)))
    renderIndex()
    fireEvent.click(await screen.findByRole("button", { name: "Options for Oslo Winter" }))
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }))
    await waitFor(() => expect(mockDuplicateTrip).toHaveBeenCalledTimes(1))

    fireEvent.keyDown(document.body, { key: "n" })
    expect(await screen.findByTestId("path")).toHaveTextContent("/trips/new")
    finishCopy({ id: "oslo-copy" })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.getByTestId("path")).toHaveTextContent("/trips/new")
  })
})
