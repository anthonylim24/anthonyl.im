import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { HttpStatusError } from "@/effect/errors"
import { isReloadBlocked } from "@/lib/serviceWorker"
import { Gallery, Room } from "../orbit/Dream"
import { makeItem, makeTrip } from "./tripFixtures"

const { joinRoom, searchPlaces } = vi.hoisted(() => ({ joinRoom: vi.fn(), searchPlaces: vi.fn() }))
vi.mock("../tripsApi", () => ({ joinRoom }))
vi.mock("../geocode", () => ({ searchPlaces }))
vi.mock("../stopPhoto", () => ({ useStopPhoto: () => ({status: "none"}) }))
vi.mock("@/lib/safeAuth", () => ({ useAuthReady: () => true, useViewer: () => ({id: "u1"}) }))

const empty = { mine: [], matches: [], online: 1, watching: [] }
const props = {
  trip: makeTrip({ ideas: [makeItem({id: "a", title: "Gallery"}), makeItem({id: "b", title: "Museum"})] }),
  base: "/trips/lisbon", editable: false, online: true, token: async () => "token",
  edit: vi.fn(), forecast: new Map(), share: vi.fn(), importBookings: vi.fn(), instagram: vi.fn(), recap: vi.fn(), studio: vi.fn(),
}

describe("Dream", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetAllMocks()
  })
  afterEach(() => { vi.useRealTimers() })
  const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }

  it("retries a single idempotent choice and retains another device’s vote", async () => {
    joinRoom.mockResolvedValueOnce(empty).mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue({ ...empty, mine: ["a", "b"] })
    render(<Room {...props}/>)
    await tick(250)
    fireEvent.click(screen.getByRole("button", { name: "Vote for Gallery" }))
    await tick(0)
    expect(screen.getByText(/Retrying/)).toBeVisible()
    expect(isReloadBlocked()).toBe(true)
    await tick(2500)
    expect(isReloadBlocked()).toBe(false)
    expect(joinRoom.mock.calls.slice(1).map(call => call[3])).toEqual([{id:"a",heart:true}, {id:"a",heart:true}])
    expect(screen.getByRole("button", { name: "Vote for Museum" })).toHaveAttribute("aria-pressed", "true")
    expect(props.edit).not.toHaveBeenCalled()
  })

  it("drops group data and stops polling if access is revoked", async () => {
    joinRoom.mockResolvedValueOnce(empty).mockRejectedValue(new HttpStatusError({status:404, message:"missing"}))
    render(<Room {...props}/>)
    await tick(250)
    await tick(8000)
    expect(screen.queryByText("Museum")).toBeNull()
    expect(screen.getByText(/still have access/)).toBeVisible()
    await tick(60000)
    expect(joinRoom).toHaveBeenCalledTimes(2)
  })

  it("keeps searches against saved places local", async () => {
    render(<MemoryRouter><Gallery {...props}/></MemoryRouter>)
    fireEvent.click(screen.getByRole("button", {name:/Saved only/}))
    fireEvent.change(screen.getByRole("searchbox"), {target:{value:"museum"}})
    await tick(1000)
    expect(searchPlaces).not.toHaveBeenCalled()
    expect(screen.queryByText("Gallery")).toBeNull()
    expect(screen.getByText("Museum")).toBeVisible()
  })
})
