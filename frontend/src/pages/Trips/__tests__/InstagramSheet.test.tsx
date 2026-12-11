import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { IgJob, IgPlace } from "../instagram/instagramApi"
import { makeTrip } from "./tripFixtures"

const mockSubmit = vi.fn()
const mockJobs = vi.fn()
const mockRetry = vi.fn()
const mockReextract = vi.fn()
const mockSaved = vi.fn()
const mockRemove = vi.fn()
const mockDelete = vi.fn()

vi.mock("../instagram/instagramApi", () => {
  class IgNotConfiguredError extends Error {}
  return {
    IgNotConfiguredError,
    submitPosts: (...args: unknown[]) => mockSubmit(...args),
    listJobs: (...args: unknown[]) => mockJobs(...args),
    retryJob: (...args: unknown[]) => mockRetry(...args),
    reextractJob: (...args: unknown[]) => mockReextract(...args),
    listSaved: (...args: unknown[]) => mockSaved(...args),
    removeSaved: (...args: unknown[]) => mockRemove(...args),
    deleteJob: (...args: unknown[]) => mockDelete(...args),
  }
})

vi.mock("../map/AtlasMap", () => ({
  AtlasMap: ({ pins, label }: { pins: Array<{ id: string }>; label: string }) => <div role="region" aria-label={label} data-pins={pins.length} />,
}))

import { InstagramSheet, REMOVE_UNDO_MS } from "../instagram/InstagramSheet"
import { IgNotConfiguredError } from "../instagram/instagramApi"

const getToken = async () => "t"
const LINK = "https://www.instagram.com/reel/abc/"

const place = (id: number, name: string): IgPlace => ({
  id,
  post_id: 1,
  name,
  name_romanized: null,
  city: "Lisbon",
  category: "cafe",
  confidence_band: "high",
  supporting_quote: "go early",
  address: "Lisbon",
  lat: 38.7 + id / 1000,
  lng: -9.14,
})

const job = (overrides: Partial<IgJob> = {}): IgJob => ({
  id: 7,
  url: LINK,
  status: "running",
  step: "bundling",
  step_started_at: null,
  attempts: 1,
  last_error: null,
  created_at: "",
  updated_at: "",
  post_id: 1,
  skip_video: true,
  places: [],
  post_preview: { caption: "Five places", owner_username: "lisboa" },
  ...overrides,
})

const onAdd = vi.fn()
const onClose = vi.fn()

function renderSheet(props: Partial<Parameters<typeof InstagramSheet>[0]> = {}) {
  return render(<InstagramSheet open trip={makeTrip()} getToken={getToken} onAdd={onAdd} onClose={onClose} {...props} />)
}

describe("InstagramSheet", () => {
  beforeEach(() => {
    mockJobs.mockResolvedValue([])
    mockSaved.mockResolvedValue({ places: [], total: 0, hasMore: false })
    mockSubmit.mockResolvedValue({ jobs: [{ jobId: 7, status: "pending", reused: false }] })
    mockReextract.mockResolvedValue(undefined)
    mockRetry.mockResolvedValue(undefined)
    mockRemove.mockResolvedValue(undefined)
    mockDelete.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  it("explains itself on first run and refuses text that is not a link", async () => {
    renderSheet()
    expect(await screen.findByText(/choose Share, then Copy link/)).toBeInTheDocument()
    fireEvent.change(screen.getByRole("textbox", { name: /Instagram post or Reel link/ }), { target: { value: "pasteis de belem" } })
    expect(screen.getByRole("status")).toHaveTextContent("doesn’t look like an Instagram link")
    expect(screen.getByRole("button", { name: "Find places" })).toBeDisabled()
    expect(mockSubmit).not.toHaveBeenCalled()
  })

  it("starts reading the moment a link is pasted, quick read first", async () => {
    mockJobs.mockResolvedValueOnce([]).mockResolvedValue([job()])
    renderSheet()
    const input = await screen.findByRole("textbox", { name: /Instagram post or Reel link/ })
    fireEvent.paste(input, { clipboardData: { getData: () => `watch this ${LINK}?igsh=1` } })
    await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith(getToken, [`${LINK}?igsh=1`], true))
    expect(await screen.findByRole("progressbar", { name: "Reading the caption" })).toBeInTheDocument()
    expect(screen.getByText("@lisboa")).toBeInTheDocument()
  })

  it("shows all three active imports after Done and a fresh mount without resubmitting them", async () => {
    const links = [LINK, "https://www.instagram.com/reel/def/", "https://www.instagram.com/reel/ghi/"]
    const active = [
      job(),
      job({ id: 8, url: links[1], status: "pending", step: "queued", post_preview: null }),
      job({ id: 9, url: links[2], step: "geocoding", post_preview: null }),
    ]
    mockJobs.mockResolvedValueOnce([]).mockResolvedValue(active)
    mockSubmit.mockResolvedValue({ jobs: active.map(({ id }) => ({ jobId: id, status: "pending", reused: false })) })
    const first = renderSheet({ initialUrls: links })
    expect(await screen.findByRole("progressbar", { name: "Reading the caption" })).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByRole("progressbar")).toHaveLength(3))
    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    expect(onClose).toHaveBeenCalledOnce()
    first.unmount()

    renderSheet()
    expect(await screen.findByRole("progressbar", { name: "Reading the caption" })).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByRole("progressbar")).toHaveLength(3))
    expect(screen.queryByText(/choose Share, then Copy link/)).not.toBeInTheDocument()
    expect(mockSubmit).toHaveBeenCalledOnce()
  })

  it("adds a place to the day in view, and all of a post's places at once", async () => {
    mockJobs.mockResolvedValue([job({ status: "done", step: "done", places: [place(1, "Manteigaria"), place(2, "LX Factory")] })])
    renderSheet({ dayId: "day-2", initialUrls: [LINK] })
    fireEvent.click(await screen.findByRole("button", { name: "Add Manteigaria to day 2" }))
    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(onAdd.mock.calls[0]![0]).toBe("day-2")
    expect(onAdd.mock.calls[0]![1][0]).toMatchObject({ title: "Manteigaria", links: [LINK], location: { name: "Manteigaria", lat: 38.701 } })

    fireEvent.click(screen.getByRole("button", { name: /Add all 2/ }))
    expect(onAdd.mock.calls[1]![1]).toHaveLength(2)
    expect(screen.getByRole("region", { name: /Map of 2 places/ })).toHaveAttribute("data-pins", "2")
  })

  it("shows a place that is already on the trip as added, not addable", async () => {
    const trip = makeTrip({
      days: [
        { id: "day-1", date: "2026-07-10", items: [] },
        { id: "day-2", date: "2026-07-11", items: [{ id: "x", kind: "place", title: "Manteigaria", status: "none", createdBy: "user" }] },
      ],
    })
    mockJobs.mockResolvedValue([job({ status: "done", step: "done", places: [place(1, "Manteigaria")] })])
    renderSheet({ trip, initialUrls: [LINK] })
    expect(await screen.findByText("On day 2")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Add Manteigaria/ })).not.toBeInTheDocument()
  })

  it("reads the video again on request without re-submitting the post", async () => {
    mockJobs.mockResolvedValue([job({ status: "done", step: "done", skip_video: false, empty_outcome: "evidence_unavailable" })])
    let accept!: () => void
    mockReextract.mockReturnValue(new Promise<void>((resolve) => (accept = resolve)))
    renderSheet()
    fireEvent.click(await screen.findByRole("button", { name: "Read it again" }))
    await waitFor(() => expect(mockReextract).toHaveBeenCalledWith(getToken, 7))
    expect(mockSubmit).not.toHaveBeenCalled()
    expect(await screen.findByRole("progressbar", { name: /Watching the video/ })).toBeInTheDocument()

    // The re-read is over before any poll sees it running: the card must not keep watching.
    await act(async () => accept())
    await waitFor(() => expect(screen.queryByRole("progressbar", { name: /Watching the video/ })).not.toBeInTheDocument())
    expect(mockReextract).toHaveBeenCalledTimes(1)
  })

  it("shows returned-to results with distinct outcomes without issuing any imports", async () => {
    mockJobs.mockResolvedValue([
      job({ id: 1, status: "done", step: "done", empty_outcome: "no_named_venue" }),
      job({ id: 2, status: "done", step: "done", empty_outcome: "evidence_unavailable" }),
      job({ id: 3, status: "dead", last_error: "place extraction providers failed" }),
      job({ id: 4, status: "done", step: "done", places: [{ ...place(4, "Cafe Corner"), geocode_disagree: true }] }),
    ])
    renderSheet()
    expect(await screen.findByText("No named venue")).toBeInTheDocument()
    expect(screen.getByText("Evidence unavailable")).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent("An import service couldn’t finish")
    expect(screen.getByText("1 place · Check venue")).toBeInTheDocument()
    expect(screen.getByText("“go early”")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Add Cafe Corner/ })).toBeEnabled()
    expect(mockSubmit).not.toHaveBeenCalled()
    expect(mockReextract).not.toHaveBeenCalled()
  })

  it("refreshes Saved and its count when an import finishes without closing the sheet", async () => {
    const working = job({ skip_video: false })
    mockJobs.mockResolvedValue([working])
    renderSheet()
    fireEvent.click(await screen.findByRole("tab", { name: "Saved" }))
    await waitFor(() => expect(mockSaved).toHaveBeenCalledTimes(1))

    const saved = { ...place(1, "Manteigaria"), created_at: "", post: null }
    const done = job({ status: "done", step: "done", skip_video: false, updated_at: "later", places: [saved] })
    mockJobs.mockResolvedValue([done])
    mockSaved.mockResolvedValue({ places: [saved], total: 1, hasMore: false })
    expect(await screen.findByText("Manteigaria", {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: /Saved/ })).toHaveTextContent("Saved1")
    expect(mockSaved).toHaveBeenCalledTimes(2)
  })

  it("says so plainly when a post cannot be read, and lets you try again", async () => {
    mockJobs.mockResolvedValue([job({ status: "dead", step: "fetching", skip_video: false, last_error: "bright data returned empty array" })])
    renderSheet({ initialUrls: [LINK] })
    expect(await screen.findByRole("alert")).toHaveTextContent("It may be private or deleted")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(mockRetry).toHaveBeenCalledWith(getToken, 7))
  })

  it("keeps every place under Saved, searchable and removable", async () => {
    const saved = { ...place(5, "Time Out Market"), created_at: "", post: { id: 2, url: "https://www.instagram.com/p/z/", shortcode: "z", owner_username: "eat", caption: null } }
    mockSaved.mockResolvedValue({ places: [saved], total: 1, hasMore: false })
    renderSheet()
    fireEvent.click(await screen.findByRole("tab", { name: /Saved/ }))
    expect(await screen.findByText("Time Out Market")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Add Time Out Market to day 1" }))
    expect(onAdd.mock.calls[0]![1][0].links).toEqual(["https://www.instagram.com/p/z/"])
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "market" } })
    await waitFor(() => expect(mockSaved).toHaveBeenLastCalledWith(getToken, { q: "market", offset: 0 }))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove Time Out Market from saved" }))
    })
    // Gone from the list at once, deleted only once the Undo has had its time.
    expect(screen.queryByText("Time Out Market")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Undo removing Time Out Market" })).toHaveFocus()
    expect(mockRemove).not.toHaveBeenCalled()
    await act(async () => {
      vi.advanceTimersByTime(REMOVE_UNDO_MS)
    })
    expect(mockRemove).toHaveBeenCalledWith(getToken, 5)
    expect(screen.queryByRole("button", { name: /Undo removing/ })).toBeNull()
    expect(screen.queryByText("Time Out Market")).not.toBeInTheDocument()
  })

  it("brings a removed Saved place back on Undo, and deletes nothing", async () => {
    const saved = { ...place(5, "Time Out Market"), created_at: "", post: null }
    mockSaved.mockResolvedValue({ places: [saved], total: 1, hasMore: false })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderSheet()
    fireEvent.click(await screen.findByRole("tab", { name: /Saved/ }))
    fireEvent.click(await screen.findByRole("button", { name: "Remove Time Out Market from saved" }))
    expect(screen.queryByText("Time Out Market")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Undo removing Time Out Market" }))
    expect(screen.getByText("Time Out Market")).toBeInTheDocument()
    await act(async () => {
      vi.advanceTimersByTime(REMOVE_UNDO_MS * 2)
    })
    expect(mockRemove).not.toHaveBeenCalled()
  })

  it("sends a pending removal when the sheet closes", async () => {
    const saved = { ...place(5, "Time Out Market"), created_at: "", post: null }
    mockSaved.mockResolvedValue({ places: [saved], total: 1, hasMore: false })
    const view = renderSheet()
    fireEvent.click(await screen.findByRole("tab", { name: /Saved/ }))
    fireEvent.click(await screen.findByRole("button", { name: "Remove Time Out Market from saved" }))
    expect(mockRemove).not.toHaveBeenCalled()
    view.rerender(<InstagramSheet open={false} trip={makeTrip()} getToken={getToken} onAdd={onAdd} onClose={onClose} />)
    expect(mockRemove).toHaveBeenCalledWith(getToken, 5)
  })

  it("deletes a post after the Undo has had its time, with the places it gave", async () => {
    const done = job({ status: "done", step: "done", places: [place(1, "Manteigaria")] })
    mockJobs.mockResolvedValue([done])
    const saved = { ...place(1, "Manteigaria"), created_at: "", post: null }
    mockSaved.mockResolvedValue({ places: [saved], total: 1, hasMore: false })
    renderSheet()
    const del = await screen.findByRole("button", { name: "Delete the post from @lisboa" })
    await waitFor(() => expect(screen.getByRole("tab", { name: /Saved/ })).toHaveTextContent("Saved1"))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await act(async () => {
      fireEvent.click(del)
    })
    expect(screen.queryByText("Manteigaria")).not.toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("Deleted the post from @lisboa and its 1 place.")
    expect(screen.getByRole("button", { name: "Undo deleting the post from @lisboa" })).toHaveFocus()
    expect(mockDelete).not.toHaveBeenCalled()
    await act(async () => {
      vi.advanceTimersByTime(REMOVE_UNDO_MS)
    })
    expect(mockDelete).toHaveBeenCalledWith(getToken, 7)
    expect(screen.queryByText("Manteigaria")).not.toBeInTheDocument()
    // Its place has left Saved too: the tab no longer counts it.
    expect(screen.getByRole("tab", { name: /Saved/ })).toHaveTextContent(/^Saved$/)
  })

  it("brings a deleted post back on Undo, and deletes nothing", async () => {
    mockJobs.mockResolvedValue([job({ status: "done", step: "done", places: [place(1, "Manteigaria")] })])
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderSheet()
    fireEvent.click(await screen.findByRole("button", { name: "Delete the post from @lisboa" }))
    fireEvent.click(screen.getByRole("button", { name: "Undo deleting the post from @lisboa" }))
    expect(screen.getByText("Manteigaria")).toBeInTheDocument()
    await act(async () => {
      vi.advanceTimersByTime(REMOVE_UNDO_MS * 2)
    })
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it("hides posts and saved places that are not where the trip is, from the list and the map, until asked", async () => {
    const lisbon = makeTrip({ center: { lat: 38.72, lng: -9.14 } })
    const seoul: IgPlace = { ...place(40, "Onion Anguk"), post_id: 2, city: "Seoul", lat: 37.58, lng: 126.99 }
    // No pin of its own: it goes with the rest of its post.
    const unpinned: IgPlace = { ...place(41, "Somewhere in Seongsu"), post_id: 2, lat: null, lng: null }
    mockJobs.mockResolvedValue([
      job({ id: 7, status: "done", step: "done", places: [place(1, "Manteigaria")] }),
      job({ id: 8, post_id: 2, status: "done", step: "done", places: [seoul, unpinned], post_preview: { caption: "Seoul cafes", owner_username: "seouleats" } }),
    ])
    mockSaved.mockResolvedValue({
      places: [
        { ...place(1, "Manteigaria"), created_at: "", post: null },
        { ...seoul, created_at: "", post: null },
      ],
      total: 2,
      hasMore: false,
    })
    renderSheet({ trip: lisbon })
    expect(await screen.findByText("Manteigaria")).toBeInTheDocument()
    expect(screen.queryByText("Onion Anguk")).not.toBeInTheDocument()
    expect(screen.queryByText("Somewhere in Seongsu")).not.toBeInTheDocument()
    expect(screen.getByText(/Hiding 2 places that aren’t near this trip/)).toBeInTheDocument()
    expect(screen.getByRole("region", { name: /Map of 1 place/ })).toHaveAttribute("data-pins", "1")

    fireEvent.click(screen.getByRole("button", { name: "Show them" }))
    expect(screen.getByText("Onion Anguk")).toBeInTheDocument()
    expect(screen.getByText("Somewhere in Seongsu")).toBeInTheDocument()
    expect(screen.getByRole("region", { name: /Map of 2 places/ })).toHaveAttribute("data-pins", "2")
    fireEvent.click(screen.getByRole("button", { name: "Hide them" }))
    expect(screen.queryByText("Onion Anguk")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("tab", { name: /Saved/ }))
    expect(await screen.findByText("Manteigaria")).toBeInTheDocument()
    expect(screen.queryByText("Onion Anguk")).not.toBeInTheDocument()
    expect(screen.getByText(/Hiding 1 place that isn’t near this trip/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Show them" }))
    expect(screen.getByText("Onion Anguk")).toBeInTheDocument()
  })

  it("never hides a post read in this sitting, wherever it is", async () => {
    const seoul: IgPlace = { ...place(40, "Onion Anguk"), city: "Seoul", lat: 37.58, lng: 126.99 }
    mockJobs.mockResolvedValue([job({ status: "done", step: "done", places: [seoul] })])
    renderSheet({ trip: makeTrip({ center: { lat: 38.72, lng: -9.14 } }), initialUrls: [LINK] })
    expect(await screen.findByText("Onion Anguk")).toBeInTheDocument()
    expect(screen.queryByText(/near this trip/)).toBeNull()
  })

  it("shows the pictures kept from a post: its cover, and a strip when there are several", async () => {
    const media = [
      { type: "video" as const, url: "/api/ig-media/Cabc1/0.jpg" },
      { type: "image" as const, url: "/api/ig-media/Cabc1/1.jpg" },
    ]
    mockJobs.mockResolvedValue([
      job({ status: "done", step: "done", places: [place(1, "Manteigaria")], post_preview: { caption: "Five places", owner_username: "lisboa", shortcode: "Cabc1", media } }),
    ])
    const view = renderSheet()
    await screen.findByText("Manteigaria")
    const strip = screen.getByRole("list", { name: "2 pictures from the post" })
    expect(strip.querySelectorAll("img")).toHaveLength(2)
    expect(screen.getByRole("link", { name: "Open @lisboa on Instagram: video 1" })).toHaveAttribute("href", LINK)
    // Cover in the head, then the strip.
    expect([...view.baseElement.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([media[0]!.url, media[0]!.url, media[1]!.url])
    // A picture that will not load gives way to the glyph, never a broken image.
    fireEvent.error(view.baseElement.querySelector("img")!)
    expect(view.baseElement.querySelectorAll("img")).toHaveLength(2)
  })

  it("says the posts list failed to load instead of showing the how-to, and retries", async () => {
    mockJobs.mockRejectedValueOnce(new Error("Failed to fetch")).mockResolvedValue([])
    renderSheet()
    expect(await screen.findByText(/Couldn’t load your recent posts/)).toBeInTheDocument()
    expect(screen.queryByText(/choose Share, then Copy link/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText(/choose Share, then Copy link/)).toBeInTheDocument()
  })

  it("says Saved failed to load instead of calling it empty, and retries", async () => {
    mockSaved.mockRejectedValueOnce(new Error("HTTP 502")).mockResolvedValue({ places: [], total: 0, hasMore: false })
    renderSheet()
    fireEvent.click(await screen.findByRole("tab", { name: /Saved/ }))
    expect(await screen.findByText(/Couldn’t load your saved places/)).toBeInTheDocument()
    expect(screen.queryByText(/Nothing saved yet/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText(/Nothing saved yet/)).toBeInTheDocument()
  })

  it("moves between tabs with the arrow keys, one tab stop", async () => {
    renderSheet()
    const posts = await screen.findByRole("tab", { name: "Posts" })
    const savedTab = screen.getByRole("tab", { name: /Saved/ })
    expect(posts).toHaveAttribute("tabindex", "0")
    expect(savedTab).toHaveAttribute("tabindex", "-1")
    posts.focus()
    fireEvent.keyDown(posts, { key: "ArrowRight" })
    expect(savedTab).toHaveAttribute("aria-selected", "true")
    expect(savedTab).toHaveFocus()
    expect(savedTab).toHaveAttribute("tabindex", "0")
    fireEvent.keyDown(savedTab, { key: "ArrowRight" })
    expect(posts).toHaveFocus()
    fireEvent.keyDown(posts, { key: "End" })
    expect(savedTab).toHaveFocus()
    fireEvent.keyDown(savedTab, { key: "Home" })
    expect(posts).toHaveAttribute("aria-selected", "true")
  })

  it("tells the traveller when import is not set up on the server", async () => {
    mockJobs.mockRejectedValue(new IgNotConfiguredError())
    renderSheet()
    expect(await screen.findByText(/isn’t switched on for this server/)).toBeInTheDocument()
    expect(screen.queryByRole("textbox", { name: /Instagram post or Reel link/ })).not.toBeInTheDocument()
  })
})
