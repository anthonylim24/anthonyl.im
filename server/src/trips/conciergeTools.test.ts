import { describe, expect, it } from "bun:test"
import {
  categoryFor,
  defaultAnchor,
  hoursOn,
  isOpenAt,
  normaliseTime,
  runFindPlaces,
  runGetDirections,
  runProposeChanges,
  sameVenue,
  summariseTransitSteps,
  toCardPlace,
  walkEstimate,
  zonedToUtc,
  type ConciergeToolContext,
  type RawPlace,
} from "./conciergeTools"
import type { Trip } from "./types"

function makeTrip(): Trip {
  return {
    id: "lisbon",
    ownerId: "u1",
    name: "Lisbon",
    destinations: ["Lisbon"],
    startDate: "2026-11-13",
    endDate: "2026-11-14",
    timezone: "Europe/Lisbon",
    status: "active",
    tags: [],
    collaborators: [],
    days: [
      {
        id: "day-1",
        date: "2026-11-13", // Friday
        city: "Lisbon",
        items: [
          { id: "maat", kind: "place", title: "MAAT", time: "15:00", status: "none", createdBy: "user", location: { name: "MAAT", source: "user", lat: 38.6958, lng: -9.1946 } },
          { id: "ramiro", kind: "reservation", title: "Dinner", time: "20:30", status: "booked", createdBy: "user", location: { name: "Cervejaria Ramiro", source: "user", lat: 38.7203, lng: -9.1356, placeId: "ChIJramiro000" } },
        ],
      },
      { id: "day-2", date: "2026-11-14", city: "Lisbon", items: [] },
    ],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  }
}

const cafe: RawPlace = {
  id: "ChIJcafe0001",
  displayName: { text: "Café Central" },
  shortFormattedAddress: "Rua A 1, Lisboa",
  location: { latitude: 38.6962, longitude: -9.1951 },
  rating: 4.6,
  userRatingCount: 320,
  priceLevel: "PRICE_LEVEL_MODERATE",
  primaryType: "coffee_shop",
  googleMapsUri: "https://maps.google.com/?cid=1&g_mp=tracking",
  regularOpeningHours: {
    periods: [
      { open: { day: 5, hour: 8, minute: 0 }, close: { day: 5, hour: 17, minute: 0 } },
      { open: { day: 6, hour: 22, minute: 0 }, close: { day: 0, hour: 2, minute: 0 } },
    ],
  },
}

function makeCtx(over: Partial<ConciergeToolContext> = {}): ConciergeToolContext {
  return { trip: makeTrip(), clock: "16:00", places: new Map(), found: [], routeLinks: [], ...over }
}

describe("small helpers", () => {
  it("normalises clock times and rejects nonsense", () => {
    expect(normaliseTime("8:05")).toBe("08:05")
    expect(normaliseTime("20h30")).toBe("20:30")
    expect(normaliseTime("25:00")).toBeUndefined()
    expect(normaliseTime("soon")).toBeUndefined()
  })

  it("estimates a walk from the straight line plus a street detour", () => {
    const walk = walkEstimate({ lat: 38.6958, lng: -9.1946 }, { lat: 38.6962, lng: -9.1951 })
    expect(walk.meters).toBeGreaterThan(50)
    expect(walk.meters).toBeLessThan(120)
    expect(walk.minutes).toBe(1)
  })

  it("matches a venue under two spellings but not a different one", () => {
    expect(sameVenue("Restaurant - Cervejaria Ramiro", "Cervejaria Ramiro")).toBe(true)
    expect(sameVenue("Pastéis de Belém", "pasteis de belem")).toBe(true)
    expect(sameVenue("Bloco", "Blocos Bar")).toBe(false)
  })

  it("converts a local wall-clock time to the right instant", () => {
    expect(zonedToUtc("2026-07-10", "09:00", "Asia/Tokyo")?.toISOString()).toBe("2026-07-10T00:00:00.000Z")
    expect(zonedToUtc("2026-11-13", "16:30", "Europe/Lisbon")?.toISOString()).toBe("2026-11-13T16:30:00.000Z")
  })

  it("is right on the day the clocks change, either side of the change", () => {
    // New York springs forward at 02:00 on 2026-03-08 (EST -5 → EDT -4).
    expect(zonedToUtc("2026-03-08", "01:30", "America/New_York")?.toISOString()).toBe("2026-03-08T06:30:00.000Z")
    expect(zonedToUtc("2026-03-08", "03:30", "America/New_York")?.toISOString()).toBe("2026-03-08T07:30:00.000Z")
    expect(zonedToUtc("2026-03-08", "09:00", "America/New_York")?.toISOString()).toBe("2026-03-08T13:00:00.000Z")
    // And falls back at 02:00 on 2026-11-01 (EDT -4 → EST -5).
    expect(zonedToUtc("2026-11-01", "00:30", "America/New_York")?.toISOString()).toBe("2026-11-01T04:30:00.000Z")
    expect(zonedToUtc("2026-11-01", "09:00", "America/New_York")?.toISOString()).toBe("2026-11-01T14:00:00.000Z")
    // Sydney springs forward at 02:00 on 2026-10-04 (+10 → +11).
    expect(zonedToUtc("2026-10-04", "09:00", "Australia/Sydney")?.toISOString()).toBe("2026-10-03T22:00:00.000Z")
  })
})

describe("opening hours", () => {
  it("reads a weekday's hours and handles spans past midnight", () => {
    expect(hoursOn(cafe, 5)).toBe("08:00–17:00")
    expect(hoursOn(cafe, 1)).toBe("Closed")
    expect(hoursOn({}, 1)).toBeUndefined()
    expect(isOpenAt(cafe, 5, "09:30")).toBe(true)
    expect(isOpenAt(cafe, 5, "17:30")).toBe(false)
    // Saturday 22:00 to Sunday 02:00, asked on Sunday at 01:00.
    expect(isOpenAt(cafe, 0, "01:00")).toBe(true)
    expect(isOpenAt({ regularOpeningHours: { periods: [{ open: { day: 0, hour: 0, minute: 0 } }] } }, 3, "04:00")).toBe(true)
    expect(isOpenAt({}, 3, "04:00")).toBeUndefined()
  })

  it("builds the card with the walk, hours and open state for the slot", () => {
    const card = toCardPlace(cafe, { anchor: { name: "MAAT", point: { lat: 38.6958, lng: -9.1946 } }, weekdayIndex: 5, dayId: "day-1", time: "16:30" })
    expect(card).toMatchObject({
      ref: "ChIJcafe0001",
      name: "Café Central",
      category: "cafe",
      price: "€€",
      hours: "08:00–17:00",
      hoursDay: "Fri",
      open: true,
      dayId: "day-1",
      time: "16:30",
      mapsUrl: "https://maps.google.com/?cid=1",
    })
    expect(card?.walk?.from).toBe("MAAT")
    expect(categoryFor({ primaryType: "wine_bar" })).toBe("bar")
    expect(categoryFor({ types: ["art_gallery"] })).toBe("museum")
  })
})

describe("find_places", () => {
  it("searches around the named stop and reports hours, distance and what is already planned", async () => {
    const calls: Array<{ query: string; center?: { lat: number; lng: number } | null }> = []
    const ctx = makeCtx({
      searchPlaces: async (args) => {
        calls.push(args)
        return [cafe, { id: "ChIJramiro000", displayName: { text: "Cervejaria Ramiro" }, location: { latitude: 38.7203, longitude: -9.1356 } }]
      },
    })
    const out = (await runFindPlaces({ query: "coffee", nearItemId: "maat", dayId: "day-1", time: "16:30" }, ctx)) as {
      searchedAround: string
      places: Array<Record<string, string>>
    }
    expect(calls[0]).toMatchObject({ query: "coffee", center: { lat: 38.6958, lng: -9.1946 } })
    expect(out.searchedAround).toBe("MAAT")
    expect(out.places[0]).toMatchObject({ ref: "ChIJcafe0001", hours: "Friday: 08:00–17:00", openAt: "16:30: open" })
    expect(out.places[0]!.distance).toContain("from MAAT")
    expect(out.places[1]!.alreadyOnTrip).toBe("Day 1 at 20:30 (itemId ramiro)")
    expect(ctx.found).toEqual(["ChIJcafe0001", "ChIJramiro000"])
  })

  it("anchors to the shared position, then the stop the plan puts them at", () => {
    const trip = makeTrip()
    const stop = trip.days[0]!.items[0]!
    expect(defaultAnchor(makeCtx({ trip, todayId: "day-1", location: { lat: 1, lng: 2 }, currentStop: stop }))).toEqual({ name: "you", point: { lat: 1, lng: 2 } })
    expect(defaultAnchor(makeCtx({ trip, todayId: "day-1", currentStop: stop }))?.name).toBe("MAAT")
    // Another day: the traveller's position today says nothing about it.
    expect(defaultAnchor(makeCtx({ trip, todayId: "day-1", location: { lat: 1, lng: 2 } }), "day-2")?.name).not.toBe("you")
  })

  it("tells the model when Maps is down instead of throwing", async () => {
    const down = await runFindPlaces({ query: "coffee" }, makeCtx({ searchPlaces: async () => Promise.reject(new Error("503")) }))
    expect(down.error).toContain("did not answer")
    expect((await runFindPlaces({ query: "coffee" }, makeCtx())).error).toContain("unavailable")
  })
})

describe("get_directions", () => {
  it("collapses transit steps into the lines a person follows", () => {
    const steps = summariseTransitSteps(
      [
        { travelMode: "WALK", staticDuration: "200s", distanceMeters: 250 },
        { travelMode: "WALK", staticDuration: "100s", distanceMeters: 120 },
        {
          travelMode: "TRANSIT",
          staticDuration: "840s",
          transitDetails: {
            stopDetails: { departureStop: { name: "Belém" }, arrivalStop: { name: "Cais do Sodré" }, departureTime: "2026-11-13T16:42:00Z" },
            headsign: "Cais do Sodré",
            stopCount: 3,
            transitLine: { nameShort: "15E", vehicle: { name: { text: "Tram" } } },
          },
        },
        { travelMode: "WALK", staticDuration: "30s", distanceMeters: 20 },
      ],
      "Europe/Lisbon",
    )
    expect(steps).toEqual(["Walk 5 min (370 m)", "Tram 15E toward Cais do Sodré: Belém → Cais do Sodré (3 stops, 14 min, departs 16:42)"])
  })

  it("resolves stops by id and returns every mode plus a Maps link", async () => {
    const asked: string[] = []
    const ctx = makeCtx({
      todayId: "day-1",
      routes: async ({ mode, departAt }) => {
        asked.push(`${mode}@${departAt?.toISOString()}`)
        return { mode, minutes: mode === "walk" ? 95 : 21, km: 7.5, ...(mode === "transit" ? { steps: ["Bus 728"] } : {}) }
      },
    })
    const out = await runGetDirections({ from: "maat", to: "ramiro", dayId: "day-1", departTime: "16:30" }, ctx)
    expect(out).toMatchObject({ from: "MAAT", to: "Cervejaria Ramiro", walk: "95 min (7.5 km)", departing: "Friday 16:30" })
    expect(asked).toContain("transit@2026-11-13T16:30:00.000Z")
    expect(ctx.routeLinks?.[0]?.uri).toContain("origin=38.6958,-9.1946")
    // No ride with a departure and a 95-minute walk: the link opens driving.
    expect(ctx.routeLinks?.[0]?.uri).toEndWith("travelmode=driving")
    expect((await runGetDirections({ from: "maat", to: "nowhere at all" }, ctx)).error).toContain("destination")
  })

  it("compares each arrival with the planned start of the stop", async () => {
    const ctx = makeCtx({ routes: async ({ mode }) => ({ mode, minutes: mode === "walk" ? 25 : 12, km: 2 }) })
    const out = await runGetDirections({ from: "maat", to: "ramiro", dayId: "day-1", departTime: "20:10" }, ctx)
    expect(out.arrivalVsPlan).toMatchObject({
      walk: "20:35, 5 min after the 20:30 start: late",
      taxiOrRideHail: "20:22 if the car is there at 20:10: on time only if pickup takes 8 min or less",
    })
    // No departure time and none from the origin's planned end: no guess.
    expect((await runGetDirections({ from: "maat", to: "ramiro", dayId: "day-1" }, ctx)).arrivalVsPlan).toBeUndefined()
  })

  it("reads a small-hours stop after a late dinner as the next morning", async () => {
    const trip = makeTrip()
    const asked: Array<Date | null | undefined> = []
    trip.days[0]!.items = [
      { id: "dinner", kind: "reservation", title: "Late dinner", time: "22:00", endTime: "23:55", status: "none", createdBy: "user", location: { name: "Late dinner", source: "user", lat: 38.71, lng: -9.14 } },
      { id: "show", kind: "place", title: "Fado show", time: "00:30", status: "none", createdBy: "user", location: { name: "Fado show", source: "user", lat: 38.712, lng: -9.13 } },
    ]
    const ctx = makeCtx({ trip, routes: async ({ mode, departAt }) => (asked.push(departAt), { mode, minutes: mode === "walk" ? 20 : 8, km: 1 }) })
    const out = await runGetDirections({ from: "dinner", to: "show", dayId: "day-1" }, ctx)
    expect((out.arrivalVsPlan as Record<string, string>).walk).toBe("00:15, 15 min before the 00:30 start: on time")
    expect(asked[0]?.toISOString()).toBe("2026-11-13T23:55:00.000Z")
    // Asked to leave at 00:20: that is past midnight too, so the walk is late.
    const after = await runGetDirections({ from: "dinner", to: "show", dayId: "day-1", departTime: "00:20" }, ctx)
    expect((after.arrivalVsPlan as Record<string, string>).walk).toBe("00:40, 10 min after the 00:30 start: late")
    expect(asked.at(-1)?.toISOString()).toBe("2026-11-14T00:20:00.000Z")
    expect(after.departing).toBe("Saturday 00:20")
    // "Now" at 05:30 that Friday stays Friday, well before the show.
    const now = await runGetDirections({ from: "dinner", to: "show", dayId: "day-1" }, { ...ctx, todayId: "day-1", clock: "05:30" })
    expect(asked.at(-1)?.toISOString()).toBe("2026-11-13T05:30:00.000Z")
    expect((now.arrivalVsPlan as Record<string, string>).walk).toBe("05:50, 1120 min before the 00:30 start: on time")
  })

  it("leaves a stop that has only an end time at that end", async () => {
    const trip = makeTrip()
    delete trip.days[0]!.items[0]!.time
    trip.days[0]!.items[0]!.endTime = "20:10"
    const ctx = makeCtx({ trip, routes: async ({ mode }) => ({ mode, minutes: mode === "walk" ? 25 : 12, km: 2 }) })
    const out = await runGetDirections({ from: "maat", to: "ramiro", dayId: "day-1" }, ctx)
    expect((out.arrivalVsPlan as Record<string, string>).walk).toBe("20:35, 5 min after the 20:30 start: late")
  })

  it("reads an end-only stop after a late dinner as past midnight, and skips a hotel's checkout", async () => {
    const trip = makeTrip()
    const asked: Array<Date | null | undefined> = []
    trip.days[0]!.items = [
      { id: "hotel", kind: "reservation", title: "Hotel", endTime: "11:00", status: "booked", createdBy: "user", reservation: { type: "hotel" }, location: { name: "Hotel", source: "user", lat: 38.7, lng: -9.14, category: "hotel" } },
      { id: "dinner", kind: "reservation", title: "Late dinner", time: "22:00", status: "none", createdBy: "user", location: { name: "Late dinner", source: "user", lat: 38.71, lng: -9.14 } },
      { id: "bar", kind: "place", title: "Bar", endTime: "00:30", status: "none", createdBy: "user", location: { name: "Bar", source: "user", lat: 38.712, lng: -9.13 } },
    ]
    const ctx = makeCtx({ trip, routes: async ({ mode, departAt }) => (asked.push(departAt), { mode, minutes: 10, km: 1 }) })
    const out = await runGetDirections({ from: "bar", to: "hotel", dayId: "day-1" }, ctx)
    expect(asked[0]?.toISOString()).toBe("2026-11-14T00:30:00.000Z")
    expect(out.departing).toBe("Saturday 00:30")
    asked.length = 0
    const fromHotel = await runGetDirections({ from: "hotel", to: "dinner", dayId: "day-1" }, ctx)
    expect(asked[0]).toBeNull()
    expect(fromHotel.arrivalVsPlan).toBeUndefined()
    // A same-day train that arrives at 05:10 is listed last, but it is still Friday morning.
    trip.days[0]!.items.push({ id: "train", kind: "reservation", title: "Night train", endTime: "05:10", status: "booked", createdBy: "user", reservation: { type: "train" }, location: { name: "Santa Apolónia", source: "user", lat: 38.713, lng: -9.122 } })
    asked.length = 0
    const fromTrain = await runGetDirections({ from: "train", to: "hotel", dayId: "day-1" }, ctx)
    expect(asked[0]?.toISOString()).toBe("2026-11-13T05:10:00.000Z")
    expect(fromTrain.departing).toBe("Friday 05:10")
  })

  it("gives the door-to-door arrival for public transport", async () => {
    const ctx = makeCtx({
      routes: async ({ mode }) =>
        mode === "transit" ? { mode, minutes: 30, km: 3, steps: ["Tram 15E"], departs: "20:05", arrives: "20:22", reaches: "20:34" } : { mode, minutes: mode === "walk" ? 60 : 12, km: 3 },
    })
    const out = await runGetDirections({ from: "maat", to: "ramiro", dayId: "day-1", departTime: "20:00" }, ctx)
    expect(out.publicTransport).toMatchObject({ arrives: "20:34", lastRideArrives: "20:22" })
    expect((out.arrivalVsPlan as Record<string, string>).publicTransport).toBe("20:34, 4 min after the 20:30 start: late")
  })

  it("keeps the planned time of a stop that Maps had to locate", async () => {
    const trip = makeTrip()
    trip.days[0]!.items[1]!.location = { name: "Cervejaria Ramiro", source: "user" }
    const ctx = makeCtx({
      trip,
      geocode: async () => ({ lat: 38.7203, lng: -9.1356 }),
      routes: async ({ mode }) => ({ mode, minutes: mode === "walk" ? 25 : 12, km: 2 }),
    })
    const out = await runGetDirections({ from: "maat", to: "ramiro", dayId: "day-1", departTime: "20:10" }, ctx)
    expect((out.arrivalVsPlan as Record<string, string>).walk).toBe("20:35, 5 min after the 20:30 start: late")
  })

  it("opens the Maps link in the mode the answer leads with", async () => {
    const linkFor = async (walkMin: number, departs?: string) => {
      const ctx = makeCtx({
        routes: async ({ mode }) => ({
          mode,
          minutes: mode === "walk" ? walkMin : 12,
          km: 2,
          ...(mode === "transit" ? { steps: departs ? ["Tram 28E"] : ["Walk 27 min (2 km)"], ...(departs ? { departs, arrives: "18:20" } : {}) } : {}),
        }),
      })
      await runGetDirections({ from: "maat", to: "ramiro", dayId: "day-1", departTime: "18:00" }, ctx)
      return new URL(ctx.routeLinks![0]!.uri).searchParams.get("travelmode")
    }
    expect(await linkFor(6, "18:04")).toBe("walking")
    expect(await linkFor(27)).toBe("walking")
    expect(await linkFor(27, "18:04")).toBe("transit")
    expect(await linkFor(45)).toBe("driving")
  })
})

describe("propose_changes", () => {
  it("resolves a batch against the itinerary and explains what it dropped", async () => {
    const ctx = makeCtx()
    ctx.places.set("ChIJcafe0001", { ref: "ChIJcafe0001", name: "Café Central", lat: 38.6962, lng: -9.1951, dayId: "day-2", time: "09:30" })
    const { proposal, response } = await runProposeChanges(
      {
        summary: "Tidy Friday",
        changes: [
          { op: "set_time", itemId: "ramiro", time: "20:00" },
          { op: "set_time", itemId: "maat", time: "15:00" },
          { op: "move", itemId: "MAAT", toDayId: "day-2", time: "11:00" },
          { op: "remove", itemId: "nope" },
          { op: "add", ref: "ChIJcafe0001", dayId: "day-2" },
          { op: "add", name: "Cervejaria Ramiro", dayId: "day-1" },
          { op: "reorder", dayId: "day-1", order: ["ramiro"] },
          { op: "reorder", dayId: "day-1", order: ["maat", "ramiro"] },
          { op: "teleport", itemId: "maat" },
        ],
      },
      ctx,
    )
    expect(proposal?.summary).toBe("Tidy Friday")
    expect(proposal?.changes.map((c) => c.op)).toEqual(["set_time", "move", "add", "reorder"])
    expect(proposal?.changes[0]).toMatchObject({ itemId: "ramiro", title: "Dinner", from: "20:30", time: "20:00" })
    expect(proposal?.changes[1]).toMatchObject({ itemId: "maat", fromDayId: "day-1", toDayId: "day-2", time: "11:00" })
    // No time on the add: the slot the card suggested for that day is used.
    expect(proposal?.changes[2]).toMatchObject({ op: "add", dayId: "day-2", time: "09:30", place: { name: "Café Central" } })
    expect(proposal?.changes[3]).toMatchObject({ order: ["ramiro", "maat"], titles: ["Dinner", "MAAT"] })
    const rejected = (response.rejected as string[]).join("\n")
    expect(rejected).toContain("MAAT is already at 15:00")
    expect(rejected).toContain("no stop with that itemId")
    expect(rejected).toContain("already on Day 1")
    expect(rejected).toContain("already the order")
    expect(rejected).toContain("unknown op")
    expect(response.shown).toBe(4)
  })

  it("shows no card when nothing survives, and says how to recover", async () => {
    const { proposal, response } = await runProposeChanges({ summary: "x", changes: [{ op: "add", name: "Nowhere Bar", dayId: "day-2" }] }, makeCtx())
    expect(proposal).toBeNull()
    expect(response.shown).toBe(0)
    expect(String(response.note)).toContain("No card was shown")
  })

  it("looks an unknown venue up before adding it, and refuses a different one", async () => {
    const ctx = makeCtx({ searchPlaces: async () => [cafe] })
    const hit = await runProposeChanges({ summary: "Add", changes: [{ op: "add", name: "Cafe Central", dayId: "day-2", time: "9:15" }] }, ctx)
    expect(hit.proposal?.changes[0]).toMatchObject({ op: "add", time: "09:15", place: { placeId: "ChIJcafe0001" } })
    const miss = await runProposeChanges({ summary: "Add", changes: [{ op: "add", name: "Totally Different", dayId: "day-2" }] }, ctx)
    expect(miss.proposal).toBeNull()
  })
})

it("overlaps independent additions, resolves repeated venues once and keeps proposal order", async () => {
  let active = 0, peak = 0, calls = 0
  const ctx = makeCtx({ geocode: async query => {
    calls++
    peak = Math.max(peak, ++active)
    await new Promise(resolve => setTimeout(resolve, query.includes("Rosa") ? 20 : 1))
    active--
    return { lat: 38.7, lng: -9.1 }
  } })
  const changes = ["Rosa Gardens", "Rosa Gardens", "Lemon Theatre", "Silver Bridge", "Night Bakery", "Salt Museum"]
    .map(name => ({ op: "add", dayId: ctx.trip.days[0]!.id, name }))
  const { proposal } = await runProposeChanges({ changes }, ctx)
  expect(peak).toBeGreaterThan(1)
  expect(peak).toBeLessThanOrEqual(4)
  expect(calls).toBe(5)
  expect(proposal?.changes.map(c => c.id)).toEqual(["c1", "c3", "c4", "c5", "c6"])
})
