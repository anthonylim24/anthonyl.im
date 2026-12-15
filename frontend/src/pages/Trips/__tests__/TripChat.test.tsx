import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { Link, MemoryRouter, useLocation } from "react-router-dom"
import { isReloadBlocked } from "@/lib/serviceWorker"
import { loadConversation } from "../conciergeStore"
import { emitTripChanged } from "../tripsEvents"
import type { Trip } from "../types"

const { mockGetToken } = vi.hoisted(() => ({
  mockGetToken: vi.fn().mockResolvedValue("test-token"),
}))

vi.mock("@/lib/safeAuth", () => ({
  useViewer: () => ({ id: "u1", name: "Ant" }),
  useGetToken: () => mockGetToken,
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

function makeTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: "tokyo",
    ownerId: "u1",
    name: "Tokyo Long Weekend",
    destinations: ["Tokyo"],
    startDate: "2026-07-10",
    endDate: "2026-07-12",
    timezone: "Asia/Tokyo",
    status: "draft",
    tags: [],
    collaborators: [],
    days: [{ id: "day-1", date: "2026-07-10", title: "Arrival", items: [] }],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  }
}

function stubMatchMedia(desktop: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: desktop && query.includes("768"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null,
    }),
  })
}

function renderChat(path = "/trips/tokyo") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <TripChat />
    </MemoryRouter>,
  )
}

/** The open panel: a modal dialog on phones and when expanded, a side region when docked on desktop. */
function findPanel() {
  return waitFor(() => {
    const panel =
      screen.queryByRole("dialog", { name: "Trip Concierge" }) ?? screen.queryByRole("complementary", { name: "Trip Concierge" })
    if (!panel) throw new Error("The concierge panel is not open")
    return panel
  })
}

async function openChat() {
  fireEvent.click(await screen.findByRole("button", { name: "Open trip concierge chat" }))
  return findPanel()
}

describe("TripChat expand", () => {
  const originalMatchMedia = window.matchMedia

  beforeEach(() => {
    mockGetTrip.mockResolvedValue({ trip: makeTrip(), access: "owner" })
    mockUpdateTrip.mockResolvedValue(makeTrip())
    mockStreamTripChat.mockResolvedValue({ content: "ok" })
  })

  afterEach(() => {
    document.body.style.overflow = ""
    window.matchMedia = originalMatchMedia
    vi.clearAllMocks()
  })

  it.each(["/trips", "/trips/"])("stays off the trips index: %s", (path) => {
    renderChat(path)
    expect(screen.queryByRole("button", { name: "Open trip concierge chat" })).toBeNull()
  })

  it("expands and shrinks the open panel", async () => {
    stubMatchMedia(false)
    renderChat()
    const dialog = await openChat()
    expect(dialog).toHaveAttribute("data-expanded", "false")
    expect(screen.getByRole("button", { name: "Expand chat" })).toHaveAttribute("aria-pressed", "false")

    fireEvent.click(screen.getByRole("button", { name: "Expand chat" }))
    expect(dialog).toHaveAttribute("data-expanded", "true")
    expect(dialog.className).toContain("trip-chat-panel-expanded")
    expect(dialog.className).not.toMatch(/md:h-\[calc\(100dvh/)
    expect(screen.getByRole("button", { name: "Shrink chat" })).toHaveAttribute("aria-pressed", "true")
    const composer = within(dialog).getByPlaceholderText("Ask about this trip…")
    // Visibility comes from real CSS, which can land a tick after the click under load.
    await waitFor(() => expect(composer).toBeVisible())

    fireEvent.click(screen.getByRole("button", { name: "Shrink chat" }))
    expect(dialog).toHaveAttribute("data-expanded", "false")
    await waitFor(() => expect(within(dialog).getByPlaceholderText("Ask about this trip…")).toBeVisible())
  })

  it("pins an expanded desktop panel with inset styles", async () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        matches: query.includes("768"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
        onchange: null,
      }),
    })

    const initialOverflow = document.body.style.overflow
    renderChat()
    const dialog = await openChat()
    expect(document.body.style.overflow).toBe(initialOverflow)

    fireEvent.click(screen.getByRole("button", { name: "Expand chat" }))
    await waitFor(() => {
      expect(dialog).toHaveAttribute("data-expanded", "true")
    })
    expect(document.body.style.overflow).toBe("hidden")
    expect(dialog.className).toContain("trip-chat-panel-expanded")
    expect(dialog.className).not.toMatch(/h-\[min\(92dvh/)
    expect(within(dialog).getByPlaceholderText("Ask about this trip…")).toBeVisible()

    fireEvent.click(screen.getByRole("button", { name: "Shrink chat" }))
    await waitFor(() => {
      expect(document.body.style.overflow).toBe(initialOverflow)
    })
  })

  it("is a modal dialog on a phone, with Tab kept inside", async () => {
    stubMatchMedia(false)
    renderChat()
    const dialog = await openChat()
    expect(dialog).toHaveAttribute("role", "dialog")
    expect(dialog).toHaveAttribute("aria-modal", "true")
    // Tab from the last control wraps to the first.
    const send = within(dialog).getByRole("button", { name: "Send message" })
    within(dialog).getByRole("textbox", { name: "Message the concierge" }).focus()
    fireEvent.change(document.activeElement!, { target: { value: "hi" } })
    send.focus()
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })
    window.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Expand chat" }))
  })

  it("docks beside the page on desktop without trapping the keyboard", async () => {
    stubMatchMedia(true)
    render(
      <MemoryRouter initialEntries={["/trips/tokyo"]}>
        <button type="button">Page control</button>
        <TripChat />
      </MemoryRouter>,
    )
    const panel = await openChat()
    expect(panel).toHaveAttribute("role", "complementary")
    expect(panel).not.toHaveAttribute("aria-modal")
    expect(document.body.style.overflow).toBe("")

    // Tab is not wrapped back into the panel, and Escape on the page leaves it open.
    const input = within(panel).getByRole("textbox", { name: "Message the concierge" })
    input.focus()
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })
    window.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(false)
    screen.getByRole("button", { name: "Page control" }).focus()
    fireEvent.keyDown(window, { key: "Escape" })
    expect(screen.getByRole("complementary", { name: "Trip Concierge" })).toBeTruthy()

    // Escape inside the panel still closes it.
    input.focus()
    fireEvent.keyDown(window, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Trip Concierge" })).toBeNull())

    // Expanded, it is a modal dialog again.
    await openChat()
    fireEvent.click(screen.getByRole("button", { name: "Expand chat" }))
    expect(await screen.findByRole("dialog", { name: "Trip Concierge" })).toHaveAttribute("aria-modal", "true")
  })

  it("collapses on the first Escape, then closes", async () => {
    stubMatchMedia(false)
    renderChat()
    const dialog = await openChat()
    fireEvent.click(screen.getByRole("button", { name: "Expand chat" }))
    expect(dialog).toHaveAttribute("data-expanded", "true")

    fireEvent.keyDown(window, { key: "Escape" })
    await waitFor(() => {
      expect(dialog).toHaveAttribute("data-expanded", "false")
    })
    expect(screen.getByRole("dialog", { name: "Trip Concierge" })).toBeTruthy()

    fireEvent.keyDown(window, { key: "Escape" })
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Trip Concierge" })).toBeNull()
    })
  })

  it("resets expanded when the panel is closed", async () => {
    renderChat()
    await openChat()
    fireEvent.click(screen.getByRole("button", { name: "Expand chat" }))
    fireEvent.click(screen.getByRole("button", { name: "Close chat" }))

    const dialog = await openChat()
    expect(dialog).toHaveAttribute("data-expanded", "false")
  })

  it("locks page scroll when an open compact chat crosses to mobile", async () => {
    let matches = true
    let onChange: (() => void) | undefined
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        get matches() {
          return query.includes("768") ? matches : !matches
        },
        media: query,
        addEventListener: (_event: string, cb: () => void) => {
          onChange = cb
        },
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
        onchange: null,
      }),
    })

    const initialOverflow = document.body.style.overflow
    renderChat()
    await openChat()
    await waitFor(() => {
      expect(document.body.style.overflow).toBe(initialOverflow)
    })

    matches = false
    onChange?.()
    await waitFor(() => {
      expect(document.body.style.overflow).toBe("hidden")
    })

    fireEvent.click(screen.getByRole("button", { name: "Close chat" }))
    await waitFor(() => {
      expect(document.body.style.overflow).toBe(initialOverflow)
    })
  })
})

type Handlers = {
  onText: (content: string) => void
  onStatus?: (status: { kind: string; label?: string; detail?: string }) => void
  onPlaces?: (places: unknown[]) => void
  onFollowups?: (followups: string[]) => void
}
type Request = { prompt: string; messages: unknown[]; dayId?: string; location?: unknown; signal?: AbortSignal }

const ICHIRAN = {
  ref: "ChIJichiran",
  name: "Ichiran",
  address: "Shibuya",
  lat: 35.66,
  lng: 139.7,
  category: "restaurant",
  dayId: "day-1",
  time: "12:30",
  rating: 4.4,
  hours: "11:00–22:00",
  hoursDay: "Fri",
  open: true,
  walk: { from: "Senso-ji", minutes: 6, meters: 480 },
}

function tripWithStops(): Trip {
  return makeTrip({
    days: [
      {
        id: "day-1",
        date: "2026-07-10",
        title: "Arrival",
        items: [
          { id: "temple", kind: "place", title: "Senso-ji", time: "10:00", status: "none", createdBy: "user" },
          { id: "dinner", kind: "place", title: "Sushi Dai", time: "20:30", status: "none", createdBy: "user" },
        ],
      },
    ],
  })
}

async function ask(text: string) {
  const dialog = await openChat()
  const box = within(dialog).getByRole("textbox", { name: "Message the concierge" })
  fireEvent.change(box, { target: { value: text } })
  fireEvent.keyDown(box, { key: "Enter" })
  return dialog
}

describe("TripChat conversation", () => {
  let stored: Trip

  beforeEach(() => {
    localStorage.clear()
    stored = tripWithStops()
    mockGetTrip.mockImplementation(async () => ({ trip: stored, access: "owner" }))
    mockUpdateTrip.mockImplementation(async (_token: unknown, _id: unknown, patch: { days: Trip["days"] }) => {
      stored = { ...stored, days: patch.days }
      return stored
    })
    mockStreamTripChat.mockImplementation(async (_request: Request, _token: unknown, handlers: Handlers) => {
      handlers.onText("Try **Ichiran**.")
      return { content: "Try **Ichiran**.", places: [ICHIRAN], followups: ["How do we get to Ichiran?"] }
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it("opens on starters drawn from the itinerary and sends the one picked", async () => {
    renderChat("/trips/tokyo/day/day-1")
    const dialog = await openChat()
    const starters = within(dialog).getByRole("list", { name: "Suggested questions" })
    fireEvent.click(within(starters).getByRole("button", { name: "Find lunch near Senso-ji" }))
    await waitFor(() => expect(mockStreamTripChat).toHaveBeenCalled())
    const request = mockStreamTripChat.mock.calls[0]![0] as Request
    expect(request.prompt).toBe("Where should we eat lunch near Senso-ji on Friday?")
    expect(request.dayId).toBe("day-1")
    expect(request.location).toBeUndefined()
  })

  it("shows what the concierge is doing until the words arrive", async () => {
    let finish: (value: { content: string }) => void = () => {}
    mockStreamTripChat.mockImplementation((_request: Request, _token: unknown, handlers: Handlers) => {
      handlers.onStatus?.({ kind: "places", label: "Checking Google Maps", detail: "ramen near Senso-ji" })
      return new Promise((resolve) => {
        finish = resolve
      })
    })
    renderChat()
    const dialog = await ask("ramen?")
    expect(await within(dialog).findByText("Checking Google Maps", { selector: "[data-concierge-status] *" })).toBeTruthy()
    expect(within(dialog).getByText("ramen near Senso-ji")).toBeTruthy()
    // While it works the send button is a stop button.
    expect(within(dialog).getByRole("button", { name: "Stop the reply" })).toBeTruthy()
    finish({ content: "Ichiran." })
    await waitFor(() => expect(dialog.querySelector("[data-concierge-status]")).toBeNull())
    expect(within(dialog).getByRole("button", { name: "Send message" })).toBeTruthy()
  })

  // A day switch is a route change, which lets a waiting app update reload
  // the page: the panel stays open across it, so it holds the reload off.
  it("holds an app update back while a question is typed or its answer is coming", async () => {
    let finish: (value: { content: string }) => void = () => {}
    mockStreamTripChat.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    renderChat("/trips/tokyo/day/day-1")
    const dialog = await openChat()
    const box = within(dialog).getByRole("textbox", { name: "Message the concierge" })
    expect(isReloadBlocked()).toBe(false)
    fireEvent.change(box, { target: { value: "ramen?" } })
    expect(isReloadBlocked()).toBe(true)
    fireEvent.change(box, { target: { value: "  " } })
    expect(isReloadBlocked()).toBe(false)
    fireEvent.change(box, { target: { value: "ramen?" } })
    fireEvent.keyDown(box, { key: "Enter" })
    await waitFor(() => expect(mockStreamTripChat).toHaveBeenCalled())
    expect(isReloadBlocked()).toBe(true)
    finish({ content: "Ichiran." })
    await waitFor(() => expect(isReloadBlocked()).toBe(false))
  })

  it("releases the reload block and announces the answer while chips are still pending", async () => {
    let stream: Handlers | undefined
    let finish: (value: { content: string; error?: string }) => void = () => {}
    mockStreamTripChat.mockImplementation((_request: Request, _token: unknown, handlers: Handlers) => {
      stream = handlers
      return new Promise((resolve) => (finish = resolve))
    })
    renderChat()
    const dialog = await ask("ramen?")
    await waitFor(() => expect(stream).toBeDefined())
    expect(isReloadBlocked()).toBe(true)

    act(() => {
      stream?.onText("Try Ichiran.")
      stream?.onStatus?.({ kind: "done" })
    })

    expect(isReloadBlocked()).toBe(false)
    expect(within(dialog).getByRole("status")).toHaveTextContent("Concierge: Try Ichiran.")
    expect(loadConversation("tokyo")).toContainEqual(expect.objectContaining({ role: "assistant", content: "Try Ichiran." }))
    expect(within(dialog).queryByRole("button", { name: "Stop the reply" })).toBeNull()
    expect(within(dialog).queryByRole("group", { name: "Suggested follow-ups" })).toBeNull()

    act(() => stream?.onFollowups?.(["How do we get there?"]))
    expect(within(dialog).getByRole("button", { name: "How do we get there?" })).toBeVisible()
    await act(async () => finish({ content: "Try Ichiran.", error: "Stream interrupted" }))
    expect(within(dialog).queryByText("Stream interrupted")).toBeNull()
  })

  it("adds a suggested place at its time, in clock order, and can undo it", async () => {
    renderChat("/trips/tokyo/day/day-1")
    const dialog = await ask("ramen?")
    const cards = await within(dialog).findByRole("list", { name: "Suggested places" })
    expect(within(cards).getByText("6 min walk from Senso-ji")).toBeTruthy()
    expect(within(cards).getByText("Open Fri 11:00–22:00")).toBeTruthy()
    fireEvent.click(within(cards).getByRole("button", { name: "Add Ichiran to Fri, Jul 10 · 12:30" }))

    await waitFor(() => expect(mockUpdateTrip).toHaveBeenCalledTimes(1))
    expect(stored.days[0]!.items.map((i) => `${i.time} ${i.title}`)).toEqual(["10:00 Senso-ji", "12:30 Ichiran", "20:30 Sushi Dai"])
    expect(stored.days[0]!.items[1]!.location).toMatchObject({ name: "Ichiran", lat: 35.66, source: "ai" })
    expect(await within(cards).findByText("Added to Fri, Jul 10 · 12:30")).toBeTruthy()

    fireEvent.click(within(cards).getByRole("button", { name: "Undo adding Ichiran" }))
    await waitFor(() => expect(mockUpdateTrip).toHaveBeenCalledTimes(2))
    expect(stored.days[0]!.items.map((i) => i.title)).toEqual(["Senso-ji", "Sushi Dai"])
    expect(await within(cards).findByRole("button", { name: "Add Ichiran to Fri, Jul 10 · 12:30" })).toBeTruthy()
  })

  it("changes nothing until a proposal is applied, then offers Undo", async () => {
    mockStreamTripChat.mockImplementation(async (_request: Request, _token: unknown, handlers: Handlers) => {
      handlers.onText("Apply moves dinner and drops the temple.")
      return {
        content: "Apply moves dinner and drops the temple.",
        proposal: {
          id: "prop-1",
          summary: "Tidy Friday",
          changes: [
            { id: "c1", op: "set_time", dayId: "day-1", itemId: "dinner", title: "Sushi Dai", from: "20:30", time: "19:00" },
            { id: "c2", op: "remove", dayId: "day-1", itemId: "temple", title: "Senso-ji" },
          ],
        },
      }
    })
    renderChat("/trips/tokyo/day/day-1")
    const dialog = await ask("tidy friday")
    const card = await within(dialog).findByRole("region", { name: "Tidy Friday" })
    expect(within(card).getByText("Proposed change · Fri, Jul 10")).toBeTruthy()
    expect(mockUpdateTrip).not.toHaveBeenCalled()

    // Leave the removal out of the batch.
    fireEvent.click(within(card).getByRole("checkbox", { name: "Include: Senso-ji" }))
    fireEvent.click(within(card).getByRole("button", { name: "Apply 1 of 2" }))
    await waitFor(() => expect(mockUpdateTrip).toHaveBeenCalledTimes(1))
    expect(stored.days[0]!.items.map((i) => `${i.time} ${i.title}`)).toEqual(["10:00 Senso-ji", "19:00 Sushi Dai"])
    expect(await within(card).findByText("Applied · Fri, Jul 10")).toBeTruthy()

    fireEvent.click(within(card).getByRole("button", { name: "Undo" }))
    await waitFor(() => expect(mockUpdateTrip).toHaveBeenCalledTimes(2))
    expect(stored.days[0]!.items.map((i) => `${i.time} ${i.title}`)).toEqual(["10:00 Senso-ji", "20:30 Sushi Dai"])
    expect(await within(card).findByRole("button", { name: "Apply again" })).toBeTruthy()
  })

  it("hides Apply from someone who can only view the trip", async () => {
    mockGetTrip.mockImplementation(async () => ({ trip: stored, access: "view" }))
    mockStreamTripChat.mockResolvedValue({
      content: "Here.",
      proposal: { id: "p", summary: "Remove the temple", changes: [{ id: "c1", op: "remove", dayId: "day-1", itemId: "temple", title: "Senso-ji" }] },
    })
    renderChat()
    const dialog = await ask("remove the temple")
    const card = await within(dialog).findByRole("region", { name: "Remove the temple" })
    expect(within(card).queryByRole("button", { name: "Remove it" })).toBeNull()
    expect(within(card).getByText(/Ask an editor/)).toBeTruthy()
  })

  it("sends the cards of earlier replies back with a follow-up", async () => {
    renderChat()
    const dialog = await ask("ramen?")
    fireEvent.click(await within(dialog).findByRole("button", { name: "How do we get to Ichiran?" }))
    await waitFor(() => expect(mockStreamTripChat).toHaveBeenCalledTimes(2))
    const request = mockStreamTripChat.mock.calls[1]![0] as Request
    expect(request.prompt).toBe("How do we get to Ichiran?")
    expect(request.messages).toEqual([
      { role: "user", content: "ramen?" },
      {
        role: "assistant",
        content: "Try **Ichiran**.",
        places: [{ ref: "ChIJichiran", name: "Ichiran", address: "Shibuya", lat: 35.66, lng: 139.7, category: "restaurant", dayId: "day-1", time: "12:30" }],
      },
    ])
  })

  it("offers Try again after a failure and asks the same question", async () => {
    mockStreamTripChat.mockRejectedValueOnce(new Error("The concierge didn’t answer in time. Try again."))
    renderChat()
    const dialog = await ask("ramen?")
    const alert = await within(dialog).findByRole("alert")
    expect(alert.textContent).toContain("didn’t answer in time")
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(mockStreamTripChat).toHaveBeenCalledTimes(2))
    expect((mockStreamTripChat.mock.calls[1]![0] as Request).prompt).toBe("ramen?")
    expect((mockStreamTripChat.mock.calls[1]![0] as Request).messages).toEqual([])
    expect(await within(dialog).findByText("Ichiran", { selector: "strong" })).toBeTruthy()
    expect(within(dialog).queryByRole("alert")).toBeNull()
    expect(within(dialog).getAllByText("ramen?")).toHaveLength(1)
  })

  it("keeps the words that arrived when the reply is cut off", async () => {
    mockStreamTripChat.mockImplementation(async (_request: Request, _token: unknown, handlers: Handlers) => {
      handlers.onText("Half an ans")
      return { content: "Half an ans", error: "The concierge lost its connection. Try again." }
    })
    renderChat()
    const dialog = await ask("ramen?")
    expect(await within(dialog).findByText("Half an ans")).toBeTruthy()
    expect((await within(dialog).findByRole("alert")).textContent).toContain("lost its connection")
  })

  it("stops a reply on request and says so", async () => {
    mockStreamTripChat.mockImplementation(
      (request: Request, _token: unknown, handlers: Handlers) =>
        new Promise((_resolve, reject) => {
          handlers.onText("Start of")
          request.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })))
        }),
    )
    renderChat()
    const dialog = await ask("ramen?")
    fireEvent.click(await within(dialog).findByRole("button", { name: "Stop the reply" }))
    expect(await within(dialog).findByText("Stopped.", { selector: "[data-concierge-reply] p" })).toBeTruthy()
    expect(within(dialog).getByText("Start of")).toBeTruthy()
    expect(within(dialog).getByRole("button", { name: "Send message" })).toBeTruthy()
  })

  it("remembers the conversation for the trip, and New chat clears it", async () => {
    const first = renderChat()
    const dialog = await ask("ramen?")
    await within(dialog).findByRole("list", { name: "Suggested places" })
    await waitFor(() => expect(localStorage.getItem("trips-concierge-v1:tokyo")).toContain("Ichiran"))
    first.unmount()

    renderChat()
    const again = await openChat()
    expect(within(again).getByText("ramen?")).toBeTruthy()
    expect(within(again).getByRole("list", { name: "Suggested places" })).toBeTruthy()

    fireEvent.click(within(again).getByRole("button", { name: "New chat" }))
    expect(within(again).queryByText("ramen?")).toBeNull()
    expect(within(again).getByRole("list", { name: "Suggested questions" })).toBeTruthy()
    expect(localStorage.getItem("trips-concierge-v1:tokyo")).toBeNull()
  })

  it("asks for a position only when the traveler turns it on, for one message", async () => {
    const getCurrentPosition = vi.fn((ok: (pos: { coords: { latitude: number; longitude: number } }) => void) =>
      ok({ coords: { latitude: 35.71, longitude: 139.79 } }),
    )
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition } })
    renderChat()
    const dialog = await openChat()
    const toggle = within(dialog).getByRole("button", { name: "Share my location with the next message" })
    expect(toggle.getAttribute("aria-pressed")).toBe("false")
    fireEvent.click(toggle)
    expect(within(dialog).getByText(/goes with the next message only/)).toBeTruthy()
    const box = within(dialog).getByRole("textbox", { name: "Message the concierge" })
    fireEvent.change(box, { target: { value: "coffee near me" } })
    fireEvent.keyDown(box, { key: "Enter" })
    await waitFor(() => expect(mockStreamTripChat).toHaveBeenCalledTimes(1))
    expect((mockStreamTripChat.mock.calls[0]![0] as Request).location).toEqual({ lat: 35.71, lng: 139.79 })
    expect(await within(dialog).findByText("Sent with your location")).toBeTruthy()

    fireEvent.change(box, { target: { value: "and tea?" } })
    fireEvent.keyDown(box, { key: "Enter" })
    await waitFor(() => expect(mockStreamTripChat).toHaveBeenCalledTimes(2))
    expect((mockStreamTripChat.mock.calls[1]![0] as Request).location).toBeUndefined()
    expect(getCurrentPosition).toHaveBeenCalledTimes(1)
  })

  const AFURI = { ...ICHIRAN, ref: "ChIJafuri", name: "Afuri", time: "13:30" }

  it("holds every other add while one write is in flight, and keeps both places", async () => {
    mockStreamTripChat.mockResolvedValue({ content: "Two ideas.", places: [ICHIRAN, AFURI] })
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    mockUpdateTrip.mockImplementationOnce(async (_token: unknown, _id: unknown, patch: { days: Trip["days"] }) => {
      await gate
      stored = { ...stored, days: patch.days }
      return stored
    })
    renderChat("/trips/tokyo/day/day-1")
    const dialog = await ask("ramen?")
    const cards = await within(dialog).findByRole("list", { name: "Suggested places" })
    fireEvent.click(within(cards).getByRole("button", { name: "Add Ichiran to Fri, Jul 10 · 12:30" }))
    await waitFor(() => expect(mockUpdateTrip).toHaveBeenCalledTimes(1))

    const second = within(cards).getByRole("button", { name: "Add Afuri to Fri, Jul 10 · 13:30" })
    expect(second).toBeDisabled()
    release()
    await waitFor(() => expect(second).toBeEnabled())
    fireEvent.click(second)
    await waitFor(() => expect(mockUpdateTrip).toHaveBeenCalledTimes(2))
    expect(stored.days[0]!.items.map((i) => i.title)).toEqual(["Senso-ji", "Ichiran", "Afuri", "Sushi Dai"])
    expect(await within(cards).findByText("Added to Fri, Jul 10 · 13:30")).toBeTruthy()
    expect(within(cards).getByText("Added to Fri, Jul 10 · 12:30")).toBeTruthy()
  })

  it("reports a failed add without offering to regenerate the reply, and can be dismissed", async () => {
    mockUpdateTrip.mockRejectedValueOnce(new Error("HTTP 409"))
    renderChat("/trips/tokyo/day/day-1")
    const dialog = await ask("ramen?")
    const cards = await within(dialog).findByRole("list", { name: "Suggested places" })
    fireEvent.click(within(cards).getByRole("button", { name: "Add Ichiran to Fri, Jul 10 · 12:30" }))

    const alert = await within(dialog).findByRole("alert")
    expect(alert.textContent).toContain("HTTP 409")
    expect(within(alert).queryByRole("button", { name: "Try again" })).toBeNull()
    // The reply is intact and the failure is not saved with it.
    expect(within(dialog).getByRole("list", { name: "Suggested places" })).toBeTruthy()
    expect(localStorage.getItem("trips-concierge-v1:tokyo")).not.toContain("HTTP 409")

    fireEvent.click(within(alert).getByRole("button", { name: "Dismiss" }))
    expect(within(dialog).queryByRole("alert")).toBeNull()
    expect(mockStreamTripChat).toHaveBeenCalledTimes(1)
  })

  it("clears a failed action's message when the next one works", async () => {
    mockUpdateTrip.mockRejectedValueOnce(new Error("HTTP 409"))
    renderChat("/trips/tokyo/day/day-1")
    const dialog = await ask("ramen?")
    const cards = await within(dialog).findByRole("list", { name: "Suggested places" })
    const add = within(cards).getByRole("button", { name: "Add Ichiran to Fri, Jul 10 · 12:30" })
    fireEvent.click(add)
    await within(dialog).findByRole("alert")
    fireEvent.click(add)
    expect(await within(cards).findByText("Added to Fri, Jul 10 · 12:30")).toBeTruthy()
    expect(within(dialog).queryByRole("alert")).toBeNull()
  })

  it("stops while the location prompt is still unanswered", async () => {
    // A permission prompt left open never calls back.
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: vi.fn() } })
    renderChat()
    const dialog = await openChat()
    fireEvent.click(within(dialog).getByRole("button", { name: "Share my location with the next message" }))
    const box = within(dialog).getByRole("textbox", { name: "Message the concierge" })
    fireEvent.change(box, { target: { value: "coffee near me" } })
    fireEvent.keyDown(box, { key: "Enter" })

    fireEvent.click(await within(dialog).findByRole("button", { name: "Stop the reply" }))
    expect(await within(dialog).findByText("Stopped.", { selector: "[data-concierge-reply] p" })).toBeTruthy()
    expect(within(dialog).getByRole("button", { name: "Send message" })).toBeTruthy()
    expect(mockStreamTripChat).not.toHaveBeenCalled()
  })

  it("does not call a finished reply stopped when the panel closes during the follow-ups", async () => {
    mockStreamTripChat.mockImplementation(
      (request: Request, _token: unknown, handlers: Handlers) =>
        new Promise((_resolve, reject) => {
          handlers.onText("All of it.")
          handlers.onStatus?.({ kind: "done" })
          request.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })))
        }),
    )
    renderChat()
    const dialog = await ask("ramen?")
    expect(await within(dialog).findByText("All of it.")).toBeTruthy()
    fireEvent.click(within(dialog).getByRole("button", { name: "Close chat" }))

    await waitFor(() => expect(localStorage.getItem("trips-concierge-v1:tokyo")).toContain("All of it."))
    expect(localStorage.getItem("trips-concierge-v1:tokyo")).not.toContain("stopped")
    const again = await openChat()
    expect(within(again).getByText("All of it.")).toBeTruthy()
    expect(within(again).queryByText("Stopped.")).toBeNull()
  })

  it("shows a retried earlier reply working, not the newest one", async () => {
    mockStreamTripChat.mockRejectedValueOnce(new Error("The concierge did not respond in time."))
    renderChat()
    const dialog = await ask("first?")
    await within(dialog).findByRole("alert")
    const box = within(dialog).getByRole("textbox", { name: "Message the concierge" })
    fireEvent.change(box, { target: { value: "second?" } })
    fireEvent.keyDown(box, { key: "Enter" })
    await within(dialog).findByRole("list", { name: "Suggested places" })

    mockStreamTripChat.mockImplementation((_request: Request, _token: unknown, handlers: Handlers) => {
      handlers.onStatus?.({ kind: "places", label: "Checking Google Maps" })
      return new Promise(() => {})
    })
    fireEvent.click(within(within(dialog).getByRole("alert")).getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(dialog.querySelector("[data-concierge-status]")).not.toBeNull())
    const replies = dialog.querySelectorAll("[data-concierge-reply]")
    expect(replies).toHaveLength(2)
    expect(replies[0]!.querySelector("[data-concierge-status]")).not.toBeNull()
    expect(replies[1]!.querySelector("[data-concierge-status]")).toBeNull()
  })

  it("never sends one trip's question under the trip it just left", async () => {
    const kyoto = makeTrip({ id: "kyoto", name: "Kyoto Autumn", destinations: ["Kyoto"] })
    let loadKyoto: (value: { trip: Trip; access: "owner" }) => void = () => {}
    mockGetTrip.mockImplementation((_token: unknown, id: string) =>
      id === "kyoto" ? new Promise((resolve) => (loadKyoto = resolve)) : Promise.resolve({ trip: stored, access: "owner" }),
    )
    render(
      <MemoryRouter initialEntries={["/trips/tokyo"]}>
        <Link to="/trips/kyoto">Open the copy</Link>
        <TripChat />
      </MemoryRouter>,
    )
    const dialog = await openChat()
    await within(dialog).findByText("Tokyo", { selector: "em" })
    fireEvent.click(screen.getByRole("link", { name: "Open the copy" }))
    // Tokyo's document is not shown as Kyoto's while Kyoto loads.
    expect(within(dialog).queryByText("Tokyo", { selector: "em" })).toBeNull()

    const box = within(dialog).getByRole("textbox", { name: "Message the concierge" })
    fireEvent.change(box, { target: { value: "temples?" } })
    fireEvent.keyDown(box, { key: "Enter" })
    await waitFor(() => expect(mockGetTrip.mock.calls.filter((call) => call[1] === "kyoto").length).toBeGreaterThan(1))
    expect(mockStreamTripChat).not.toHaveBeenCalled()

    loadKyoto({ trip: kyoto, access: "owner" })
    await waitFor(() => expect(mockStreamTripChat).toHaveBeenCalledTimes(1))
    const request = mockStreamTripChat.mock.calls[0]![0] as { tripId: string }
    expect(request.tripId).toBe("kyoto")
  })
})

function LocationProbe() {
  const { pathname, hash } = useLocation()
  return <p data-testid="location">{`${pathname}${hash}`}</p>
}

describe("TripChat itinerary links", () => {
  let stored: Trip

  beforeEach(() => {
    localStorage.clear()
    stored = tripWithStops()
    mockGetTrip.mockImplementation(async () => ({ trip: stored, access: "owner" }))
    mockUpdateTrip.mockImplementation(async (_token: unknown, _id: unknown, patch: { days: Trip["days"] }) => {
      stored = { ...stored, days: patch.days }
      return stored
    })
    mockStreamTripChat.mockImplementation(async (_request: Request, _token: unknown, handlers: Handlers) => {
      handlers.onText("Try **Ichiran**.")
      return { content: "Try **Ichiran**.", places: [ICHIRAN] }
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  function renderWithLocation(path = "/trips/tokyo/day/day-1") {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <LocationProbe />
        <TripChat />
      </MemoryRouter>,
    )
  }

  it("points at a place that is already planned, and never offers to undo it", async () => {
    stored.days[0]!.items.push({ id: "mine", kind: "place", title: "Ichiran", time: "13:00", status: "none", createdBy: "user" })
    renderWithLocation()
    const dialog = await ask("ramen?")
    const cards = await within(dialog).findByRole("list", { name: "Suggested places" })
    fireEvent.click(within(cards).getByRole("button", { name: "Add Ichiran to Fri, Jul 10 · 12:30" }))

    expect(await within(cards).findByText("Already on Fri, Jul 10 · 13:00")).toBeTruthy()
    expect(mockUpdateTrip).not.toHaveBeenCalled()
    expect(within(cards).queryByRole("button", { name: "Undo adding Ichiran" })).toBeNull()

    fireEvent.click(within(cards).getByRole("button", { name: "Show Ichiran in the itinerary" }))
    expect(screen.getByTestId("location")).toHaveTextContent("/trips/tokyo/day/day-1#item-mine")
    expect(stored.days[0]!.items.map((i) => i.id)).toContain("mine")
  })

  it("Show on an added place opens its day at the new stop", async () => {
    renderWithLocation("/trips/tokyo")
    const dialog = await ask("ramen?")
    const cards = await within(dialog).findByRole("list", { name: "Suggested places" })
    fireEvent.click(within(cards).getByRole("button", { name: "Add Ichiran to Fri, Jul 10 · 12:30" }))
    await within(cards).findByText("Added to Fri, Jul 10 · 12:30")
    const added = stored.days[0]!.items.find((i) => i.title === "Ichiran")!

    fireEvent.click(within(cards).getByRole("button", { name: "Show Ichiran in the itinerary" }))
    expect(screen.getByTestId("location")).toHaveTextContent(`/trips/tokyo/day/day-1#item-${added.id}`)
  })

  it("reads an old saved record without a status as one this card added", () => {
    localStorage.setItem(
      "trips-concierge-v1:tokyo",
      JSON.stringify([{ id: "a1", role: "assistant", content: "x", added: { k: { dayId: "day-1", itemId: "i1" } } }]),
    )
    expect(loadConversation("tokyo")[0]!.added).toEqual({ k: { status: "added", dayId: "day-1", itemId: "i1" } })
  })

  it("checks a saved reply's cards, change card and links again before showing them", () => {
    localStorage.setItem(
      "trips-concierge-v1:tokyo",
      JSON.stringify([
        {
          id: "a1",
          role: "assistant",
          content: "Older reply.",
          places: [{ name: "Ichiran", mapsUrl: "javascript:alert(1)" }, { nope: true }],
          sources: [{ kind: "web", title: "x", uri: "javascript:alert(1)" }, { kind: "web", title: "ok", uri: "https://example.com/a" }],
          proposal: { id: "p1", summary: "Broken", changes: "not a list" },
          proposalState: "exploded",
          followups: "Ask again",
          appliedIds: [1, "c1"],
        },
      ]),
    )
    const [message] = loadConversation("tokyo")
    expect(message!.places).toEqual([{ name: "Ichiran" }])
    expect(message!.sources).toEqual([{ kind: "web", title: "ok", uri: "https://example.com/a" }])
    expect(message!.proposal).toBeUndefined()
    expect(message!.proposalState).toBeUndefined()
    expect(message!.followups).toBeUndefined()
    expect(message!.appliedIds).toEqual(["c1"])
  })

  it("opens on a saved conversation whose change card is malformed", async () => {
    localStorage.setItem(
      "trips-concierge-v1:tokyo",
      JSON.stringify([
        { id: "u1", role: "user", content: "Move dinner?" },
        { id: "a1", role: "assistant", content: "Older reply.", proposal: { id: "p1", summary: "Broken" }, followups: "Ask again" },
      ]),
    )
    renderChat("/trips/tokyo")
    const dialog = await openChat()
    expect(await within(dialog).findByText("Older reply.")).toBeInTheDocument()
  })
})

describe("TripChat proposal undo", () => {
  let stored: Trip

  beforeEach(() => {
    localStorage.clear()
    stored = tripWithStops()
    mockGetTrip.mockImplementation(async () => ({ trip: stored, access: "owner" }))
    mockUpdateTrip.mockImplementation(async (_token: unknown, _id: unknown, patch: { days: Trip["days"] }) => {
      stored = { ...stored, days: patch.days }
      return stored
    })
    mockStreamTripChat.mockImplementation(async (_request: Request, _token: unknown, handlers: Handlers) => {
      handlers.onText("Dinner earlier.")
      return {
        content: "Dinner earlier.",
        proposal: {
          id: "prop-1",
          summary: "Earlier dinner",
          changes: [{ id: "c1", op: "set_time", dayId: "day-1", itemId: "dinner", title: "Sushi Dai", from: "20:30", time: "19:00" }],
        },
      }
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  async function applyIt() {
    renderChat("/trips/tokyo/day/day-1")
    const dialog = await ask("earlier dinner")
    const card = await within(dialog).findByRole("region", { name: "Earlier dinner" })
    fireEvent.click(within(card).getByRole("button", { name: "Apply" }))
    await within(card).findByText("Applied · Fri, Jul 10")
    return { dialog, card }
  }

  const withStop = (trip: Trip, item: Trip["days"][number]["items"][number]): Trip => ({
    ...trip,
    days: trip.days.map((d) => ({ ...d, items: [...d.items, item] })),
  })

  it("turns Undo off once the day is edited after the apply", async () => {
    const { card } = await applyIt()
    expect(within(card).getByRole("button", { name: "Undo" })).toBeEnabled()

    // Twenty minutes of editing later: a new stop on that day.
    stored = withStop(stored, { id: "late", kind: "place", title: "Golden Gai", time: "22:00", status: "none", createdBy: "user" })
    const edited = stored
    act(() => emitTripChanged(edited))

    const undo = within(card).getByRole("button", { name: "Undo" })
    await waitFor(() => expect(undo).toBeDisabled())
    expect(undo).toHaveAccessibleDescription(/Edited since, so Undo is off/)
    fireEvent.click(undo)
    expect(mockUpdateTrip).toHaveBeenCalledTimes(1)
    expect(stored.days[0]!.items.map((i) => i.id)).toContain("late")
  })

  it("refuses an Undo when the saved day has changed elsewhere, and keeps the edit", async () => {
    const { dialog, card } = await applyIt()
    // Another tab added a stop; this panel has not heard about it.
    stored = withStop(stored, { id: "other-tab", kind: "note", title: "Buy tickets", status: "none", createdBy: "user" })
    fireEvent.click(within(card).getByRole("button", { name: "Undo" }))
    expect(await within(dialog).findByText(/Undo would lose the newer edits/)).toBeTruthy()
    expect(mockUpdateTrip).toHaveBeenCalledTimes(1)
    expect(stored.days[0]!.items.map((i) => i.id)).toContain("other-tab")
  })
})

describe("TripChat loading", () => {
  beforeEach(() => {
    localStorage.clear()
    mockStreamTripChat.mockResolvedValue({ content: "ok" })
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("reads the trip only when the panel first opens", async () => {
    mockGetTrip.mockResolvedValue({ trip: makeTrip(), access: "owner" })
    renderChat()
    const fab = screen.getByRole("button", { name: "Open trip concierge chat" })
    fireEvent.pointerEnter(fab)
    fireEvent.focus(fab)
    await act(async () => {})
    expect(mockGetTrip).not.toHaveBeenCalled()

    await openChat()
    await waitFor(() => expect(mockGetTrip).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole("button", { name: "Close chat" }))
    await openChat()
    expect(mockGetTrip).toHaveBeenCalledTimes(1)
  })

  it("keeps a newer document the page announced over a slower fetch", async () => {
    const older = makeTrip({ destinations: ["Kyoto"], updatedAt: "2026-01-01T00:00:00Z" })
    const newer = makeTrip({ destinations: ["Osaka"], updatedAt: "2026-03-01T00:00:00Z" })
    let resolveFetch: (value: { trip: Trip; access: "owner" }) => void = () => {}
    mockGetTrip.mockImplementation(() => new Promise((resolve) => (resolveFetch = resolve)))
    renderChat()
    const dialog = await openChat()
    act(() => emitTripChanged(newer))
    await act(async () => resolveFetch({ trip: older, access: "owner" }))

    expect(within(dialog).getByText("Osaka", { selector: "em" })).toBeInTheDocument()
    expect(within(dialog).queryByText("Kyoto", { selector: "em" })).toBeNull()
  })
})
