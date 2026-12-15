import { describe, expect, it } from "vitest"
import {
  atSameSpot,
  boxProjection,
  centroid,
  ideaPins,
  sliceView,
  pinsKey,
  searchCenter,
  dayPins,
  dayRoute,
  distanceMeters,
  formatCoord,
  locatedItems,
  projectToBox,
  routeMeters,
  spanMeters,
  splitDay,
  placeBadges,
  placeHearts,
  spreadPins,
  spreadStops,
  DAY_PIN,
  tripDots,
  tripPins,
} from "../map/geo"
import type { ItineraryItem, TripDay } from "../types"

function item(id: string, title: string, at?: { lat: number; lng: number }, overrides: Partial<ItineraryItem> = {}): ItineraryItem {
  return {
    id,
    kind: "place",
    title,
    status: "none",
    createdBy: "user",
    location: at ? { name: `${title} (place)`, lat: at.lat, lng: at.lng, source: "user" } : undefined,
    ...overrides,
  }
}

function day(id: string, items: ItineraryItem[]): TripDay {
  return { id, date: "2026-07-10", items }
}

const A = { lat: 38.7, lng: -9.14 }
const B = { lat: 38.72, lng: -9.1 }

describe("distanceMeters", () => {
  it("is zero for the same point and symmetric", () => {
    expect(distanceMeters(A, A)).toBe(0)
    expect(distanceMeters(A, B)).toBeCloseTo(distanceMeters(B, A), 6)
  })

  it("measures one degree of latitude as about 111 km", () => {
    const d = distanceMeters({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })
    expect(d).toBeGreaterThan(111_000)
    expect(d).toBeLessThan(111_400)
  })

  it("shrinks a degree of longitude with latitude", () => {
    const equator = distanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })
    const north = distanceMeters({ lat: 60, lng: 0 }, { lat: 60, lng: 1 })
    expect(north / equator).toBeCloseTo(0.5, 2)
  })
})

describe("atSameSpot", () => {
  it("counts same-named places under 300 m apart as one", () => {
    const shop = { lat: 37.5665, lng: 126.978 }
    // 0.0027° of latitude is about 300 m.
    expect(atSameSpot(shop, { lat: 37.5665 + 0.0026, lng: 126.978 })).toBe(true)
    expect(atSameSpot(shop, { lat: 37.5665 + 0.0028, lng: 126.978 })).toBe(false)
  })
})

describe("spanMeters", () => {
  it("is zero for fewer than two points", () => {
    expect(spanMeters([])).toBe(0)
    expect(spanMeters([A])).toBe(0)
  })

  it("is the diagonal of the bounding box", () => {
    const points = [
      { lat: 10, lng: 20 },
      { lat: 11, lng: 20.5 },
      { lat: 10.5, lng: 22 },
    ]
    expect(spanMeters(points)).toBeCloseTo(distanceMeters({ lat: 10, lng: 20 }, { lat: 11, lng: 22 }), 6)
  })
})

describe("centroid", () => {
  it("returns null for no points and the mean otherwise", () => {
    expect(centroid([])).toBeNull()
    expect(centroid([{ lat: 0, lng: 10 }, { lat: 4, lng: 20 }])).toEqual({ lat: 2, lng: 15 })
  })

  it("finds the middle of stops either side of the antimeridian there, not across the world", () => {
    // Fiji: Viti Levu at 178° E, Taveuni across the line at 179.9° W.
    const nadi = { lat: -17.7765, lng: 177.4356 }
    const taveuni = { lat: -16.8186, lng: -179.9469 }
    const mid = centroid([nadi, taveuni])!
    expect(distanceMeters(mid, nadi)).toBeLessThan(200_000)
    expect(distanceMeters(mid, taveuni)).toBeLessThan(200_000)
    expect(mid.lng).toBeCloseTo(178.744, 3)
  })
})

describe("pins and routes", () => {
  const d1 = day("day-1", [
    item("a", "Market", A),
    item("note", "Bring cash", undefined, { kind: "note" }),
    item("unpinned", "Somewhere", undefined, { location: { name: "Somewhere", source: "user" } }),
    item("b", "", B),
  ])
  const d2 = day("day-2", [item("c", "Tower", { lat: 38.69, lng: -9.21 })])

  it("numbers only located items, in itinerary order", () => {
    const pins = dayPins(d1)
    expect(pins.map((p) => [p.id, p.label, p.variant])).toEqual([
      ["a", "1", "stop"],
      ["b", "2", "stop"],
    ])
    expect(pins[0]).toMatchObject({ lat: A.lat, lng: A.lng, title: "Market" })
  })

  it("falls back to the location name for an untitled stop", () => {
    expect(dayPins(day("x", [item("z", "", A, { location: { name: "Pastelaria", lat: 1, lng: 2, source: "ai" } })]))[0]!.title).toBe(
      "Pastelaria",
    )
  })

  it("marks just-added pins as fresh", () => {
    const pins = dayPins(d1, new Set(["b"]))
    expect(pins.map((p) => Boolean(p.fresh))).toEqual([false, true])
  })

  it("puts one pin per day at the center of that day's stops", () => {
    const titled: TripDay = { ...d1, title: "Alfama" }
    const pins = tripPins({ days: [titled, d2] })
    expect(pins.map((p) => [p.id, p.label, p.variant, p.title])).toEqual([
      ["day:day-1", "1", "stop", "Day 1, Alfama: 2 pinned stops"],
      ["day:day-2", "2", "stop", "Day 2: 1 pinned stop"],
    ])
    expect(pins[0]!.id).toBe(`${DAY_PIN}day-1`)
    expect(pins[0]!.lat).toBeCloseTo((A.lat + B.lat) / 2, 9)
    expect(pins[0]!.lng).toBeCloseTo((A.lng + B.lng) / 2, 9)
    expect(pins[1]).toMatchObject({ lat: 38.69, lng: -9.21 })
  })

  it("skips days with nothing pinned but keeps their day number", () => {
    const pins = tripPins({ days: [day("day-1", [item("n", "Note")]), d2] })
    expect(pins.map((p) => [p.id, p.label])).toEqual([["day:day-2", "2"]])
    expect(tripPins({ days: [] })).toEqual([])
  })

  it("lists every located stop on the trip as a dot", () => {
    expect(tripDots({ days: [d1, d2] })).toEqual([A, B, { lat: 38.69, lng: -9.21 }])
    expect(tripDots({ days: [day("empty", [])] })).toEqual([])
  })

  it("builds the day route from located items only", () => {
    expect(dayRoute(d1)).toEqual([A, B])
    expect(dayRoute(day("empty", []))).toEqual([])
  })

  it("sums the legs of a route", () => {
    const C = { lat: 38.75, lng: -9.05 }
    expect(routeMeters([])).toBe(0)
    expect(routeMeters([A])).toBe(0)
    expect(routeMeters([A, B, C])).toBeCloseTo(distanceMeters(A, B) + distanceMeters(B, C), 6)
  })
})

describe("formatCoord", () => {
  it("prints hemisphere letters with two decimals", () => {
    expect(formatCoord({ lat: 37.5665, lng: 126.978 })).toBe("37.57°N 126.98°E")
    expect(formatCoord({ lat: -33.8688, lng: -70.6693 })).toBe("33.87°S 70.67°W")
    expect(formatCoord({ lat: 0, lng: 0 })).toBe("0.00°N 0.00°E")
  })
})

describe("projectToBox", () => {
  it("returns nothing for no points", () => {
    expect(projectToBox([], 400, 300, 56)).toEqual([])
  })

  it("lands a single point in the center", () => {
    expect(projectToBox([A], 400, 300, 56)).toEqual([{ x: 200, y: 150 }])
  })

  it("lands identical points in the center", () => {
    expect(projectToBox([A, A], 400, 300, 56)).toEqual([
      { x: 200, y: 150 },
      { x: 200, y: 150 },
    ])
  })

  it("keeps every point inside the inset box", () => {
    const points = [
      { lat: 37.5, lng: 126.9 },
      { lat: 35.1, lng: 129.0 },
      { lat: 36.3, lng: 127.4 },
      { lat: 33.5, lng: 126.5 },
    ]
    const out = projectToBox(points, 400, 300, 56)
    expect(out).toHaveLength(points.length)
    for (const p of out) {
      expect(p.x).toBeGreaterThanOrEqual(56 - 1e-6)
      expect(p.x).toBeLessThanOrEqual(400 - 56 + 1e-6)
      expect(p.y).toBeGreaterThanOrEqual(56 - 1e-6)
      expect(p.y).toBeLessThanOrEqual(300 - 56 + 1e-6)
    }
  })

  it("puts north at the top and east on the right", () => {
    const [north, south] = projectToBox([{ lat: 10, lng: 0 }, { lat: 0, lng: 0 }], 400, 300, 20)
    expect(north!.y).toBeLessThan(south!.y)
    const [west, east] = projectToBox([{ lat: 0, lng: 0 }, { lat: 0, lng: 10 }], 400, 300, 20)
    expect(west!.x).toBeLessThan(east!.x)
    // A purely horizontal spread fills the usable width.
    expect(west!.x).toBeCloseTo(20, 6)
    expect(east!.x).toBeCloseTo(380, 6)
  })
})

describe("sliceView", () => {
  it("crops the overflow evenly on both sides", () => {
    expect(sliceView(800, 300, 400, 300)).toEqual({ left: 0, top: 75, right: 400, bottom: 225 })
    expect(sliceView(300, 600, 400, 300)).toEqual({ left: 125, top: 0, right: 275, bottom: 300 })
    expect(sliceView(400, 300, 400, 300)).toEqual({ left: 0, top: 0, right: 400, bottom: 300 })
  })

  it("knows nothing before the box is laid out", () => {
    expect(sliceView(0, 0, 400, 300)).toBeNull()
  })
})

describe("boxProjection", () => {
  it("has nothing to fit with no points", () => {
    expect(boxProjection([], 400, 300, 56)).toBeNull()
  })

  it("places other points in the frame its points set, without refitting", () => {
    const frame = [{ lat: 0, lng: 0 }, { lat: 0, lng: 10 }]
    const project = boxProjection(frame, 400, 300, 20)!
    expect(frame.map(project)).toEqual(projectToBox(frame, 400, 300, 20))
    // Halfway between the two is the middle; twice as far east runs off the right edge.
    expect(project({ lat: 0, lng: 5 }).x).toBeCloseTo(200, 6)
    expect(project({ lat: 0, lng: 20 }).x).toBeGreaterThan(400)
  })
})

describe("ideaPins", () => {
  const ideas = [
    item("ramen", "Ramen Jiro", A),
    item("unpinned", "Somewhere nice"),
    item("broken", "Broken point", undefined, { location: { name: "Broken", lat: Number.NaN, lng: 2, source: "user" } }),
    item("named", "", B, { location: { name: "Named place", lat: B.lat, lng: B.lng, source: "user" } }),
  ]

  it("pins every idea with a finite point, in list order, as an idea", () => {
    expect(ideaPins({ ideas })).toEqual([
      { id: "ramen", lat: A.lat, lng: A.lng, title: "Ramen Jiro", variant: "idea", description: expect.any(String) },
      { id: "named", lat: B.lat, lng: B.lng, title: "Named place", variant: "idea", description: expect.any(String) },
    ])
  })

  it("describes each pin as its preview card does: category, town, street", () => {
    const gamcheon = item("g", "Gamcheon Culture Village", A, {
      theme: "neighborhood",
      location: { name: "Gamcheon Culture Village", address: "203 Gamnae 2-ro, Saha-gu, Busan, South Korea", lat: A.lat, lng: A.lng, source: "user" },
    })
    const ichiran = item("i", "ICHIRAN Shibuya", B, {
      theme: "food",
      location: { name: "ICHIRAN Shibuya", address: "Japan, 〒150-0041 Tokyo, Shibuya City, Jinnan, 1-chōme−22−7 岩本ビル B1F", lat: B.lat, lng: B.lng, source: "user" },
    })
    const bare = item("b", "Somewhere", A, { theme: "sights" })
    expect(ideaPins({ ideas: [gamcheon, ichiran, bare] }).map((pin) => pin.description)).toEqual([
      "Neighborhoods, Busan. 203 Gamnae 2-ro, Saha-gu",
      "Food & cafés, Tokyo. 1-chōme−22−7 岩本ビル B1F, Jinnan",
      "Sights & culture",
    ])
  })

  it("keeps the idea's own id, so a pick names the idea", () => {
    expect(ideaPins({ ideas }).map((pin) => pin.id)).toEqual(["ramen", "named"])
  })

  it("never leaves a pin unnamed", () => {
    const blank = item("blank", " ", A, { location: { name: "", lat: A.lat, lng: A.lng, source: "user" } })
    expect(ideaPins({ ideas: [blank] })[0]?.title).toBe("Untitled place")
  })

  it("has none for a trip with no wishlist", () => {
    expect(ideaPins({})).toEqual([])
    expect(ideaPins({ ideas: [] })).toEqual([])
  })

  it("changes its key when an idea is added, moved or renamed, and only then", () => {
    const key = pinsKey(ideaPins({ ideas }))
    expect(pinsKey(ideaPins({ ideas: [...ideas] }))).toBe(key)
    expect(pinsKey(ideaPins({ ideas: [...ideas, item("more", "More", { lat: 1, lng: 1 })] }))).not.toBe(key)
    expect(pinsKey(ideaPins({ ideas: [item("ramen", "Ramen Jiro", B), ...ideas.slice(1)] }))).not.toBe(key)
    expect(pinsKey(ideaPins({ ideas: [item("ramen", "Ichiran", A), ...ideas.slice(1)] }))).not.toBe(key)
    expect(pinsKey(ideaPins({ ideas: [item("ramen", "Ramen Jiro", A, { theme: "nightlife" }), ...ideas.slice(1)] }))).not.toBe(key)
  })
})

describe("places parked under To schedule", () => {
  const at = (id: string, lat: number, lng: number) =>
    ({ id, kind: "place", title: id, status: "none", createdBy: "user", location: { name: id, lat, lng, source: "user" } }) as const
  const day = {
    id: "d",
    date: "2026-12-05",
    items: [
      at("a", 38.715, -9.126),
      at("b", 38.716, -9.131),
      { id: "h", kind: "section", title: "To schedule", status: "none", createdBy: "user" } as const,
      at("far", 38.6975, -9.2032),
    ],
  }

  it("stay off the route and out of the stop numbering", () => {
    expect(locatedItems(day).map((i) => i.id)).toEqual(["a", "b"])
    expect(dayRoute(day)).toHaveLength(2)
    expect(splitDay(day).parked.map((i) => i.id)).toEqual(["far"])
  })

  it("still show on the map, as unnumbered dots", () => {
    const pins = dayPins(day)
    expect(pins.map((p) => [p.id, p.variant, p.label])).toEqual([
      ["a", "stop", "1"],
      ["b", "stop", "2"],
      ["far", "dot", undefined],
    ])
  })

  it("a day without the heading is all plan", () => {
    expect(splitDay({ items: day.items.slice(0, 2) }).parked).toEqual([])
  })
})

describe("splitDay with odd documents", () => {
  it("does not throw on a section that has no title", () => {
    const untitled = { id: "s", kind: "section", status: "none", createdBy: "user" } as unknown as ItineraryItem
    const items = [item("a", "A", { lat: 1, lng: 1 }), untitled, item("b", "B", { lat: 2, lng: 2 })]
    expect(splitDay({ items })).toEqual({ planned: items, parked: [] })
  })
})

describe("spreadPins", () => {
  const pin = (id: string, x: number, y: number, rank: number) => ({ id, x, y, rank })

  it("keeps neighboring rows apart after centering the Lisbon and Mafra badges", () => {
    const cities = [pin("Cascais", 51, 116, 1), pin("Lisbon", 75, 113, 2), pin("Nazaré", 57, 16, 3), pin("Mafra", 60, 90, 4)]
    const placed = placeBadges(cities, 132, 132)
    expect(placed.map(p => p.id)).toEqual(cities.map(p => p.id))
    for (const [i, badge] of placed.entries()) {
      for (const other of placed.slice(i + 1)) {
        expect(Math.max(Math.abs(other.x - badge.x), Math.abs(other.y - badge.y))).toBeGreaterThanOrEqual(22)
      }
    }
  })

  it("fits twenty coincident destinations in the taller preview above its credits", () => {
    const cities = Array.from({ length: 20 }, (_, i) => pin(String(i), 16, 16, i + 1))
    const placed = placeBadges(cities, 132, 100)
    expect(new Set(placed.map(({ x, y }) => `${x},${y}`)).size).toBe(20)
    expect(placed.every(({ x, y }) => x >= 11 && x <= 121 && y >= 11 && y <= 89)).toBe(true)
  })

  it("keeps a raised hotel mark off the number above it and clear of the next column", () => {
    const hotel = { ...pin("hotel", 100, 90, 2), lodging: true }
    const offsets = spreadStops([pin("above", 100, 60, 1), hotel, pin("right", 140, 60, 3)], 390)
    expect(offsets.get("hotel")).toBeLessThanOrEqual(-38)
    expect(offsets.get("above")).toBe(0)
    expect(offsets.get("right")).toBe(0)
  })

  it("moves check-in toward the map interior and leaves space below a hotel alone", () => {
    const hotel = { ...pin("hotel", 305, 90, 2), lodging: true }
    expect(spreadStops([hotel, pin("above", 305, 40, 1)], 320).get("hotel")).toBeLessThan(0)
    expect(spreadStops([hotel, pin("below", 305, 140, 3)], 320).get("hotel")).toBe(0)
  })

  it("preserves the numbered row when a hotel shares a stop's coordinates", () => {
    const hotel = { ...pin("hotel", 100, 90, 2), lodging: true }
    const stops = [pin("first", 100, 90, 1), hotel, pin("third", 100, 90, 3)]
    expect(spreadStops(stops, 320)).toEqual(spreadPins(stops))
  })

  it("moves a check-in away from the map controls when clearing a nearby stop", () => {
    const hotel = { ...pin("hotel", 245, 90, 2), lodging: true }
    const controls = { left: 270, right: 314, top: 12, bottom: 192 }
    expect(spreadStops([hotel, pin("above", 245, 60, 1)], 320, [controls]).get("hotel")).toBe(-38)
  })

  it("keeps a visible check-in on the map when both sides of a row are full", () => {
    const hotel = { ...pin("hotel", 20, 90, 10), lodging: true }
    const row = [20, 56, 92, 128, 164, 200, 236, 272, 305].map((x, i) => pin(String(i), x, 56, i))
    expect(spreadStops([...row, hotel], 320).get("hotel")).toBe(0)
  })

  it("reserves the final positions of wishlist hearts next to a hotel mark and number", () => {
    const occupied = [{ left: 84, right: 116, top: 80, bottom: 144 }]
    const placed = placeHearts([{ x: 100, y: 80 }, { x: 100, y: 110 }], occupied, 320, 320)
    const first = placed[0]!.y
    const second = placed[1]!.y
    expect(Math.abs(first - second)).toBeGreaterThanOrEqual(44)
    for (const y of [first, second]) {
      expect(Math.abs(y - 96)).toBeGreaterThanOrEqual(38)
      expect(Math.abs(y - 128)).toBeGreaterThanOrEqual(38)
    }
  })

  it("uses the next column when the gap above a heart is too small for its touch target", () => {
    const occupied = [16, 48, 120, 192].map(y => ({ left: 84, right: 116, top: y - 16, bottom: y + 16 }))
    const next = placeHearts([{ x: 100, y: 264 }, { x: 100, y: 48 }], occupied, 320, 320)[1]!
    expect(Math.abs(next.x - 100)).toBe(38)
    expect(next.y).toBe(48)
  })

  it("separates the full targets of two unfolded hearts pushed above a place card", () => {
    const occupied = [{ left: 8, right: 382, top: 182, bottom: 522 }]
    const placed = placeHearts([{ x: 159, y: 200 }, { x: 159, y: 270 }], occupied, 390, 530)
    expect(placed.map(point => point?.y)).toEqual([160, 116])
  })

  it("steps sideways when the full column is blocked", () => {
    const occupied = [{ left: 10, right: 90, top: 0, bottom: 320 }]
    expect(placeHearts([{ x: 60, y: 100 }], occupied, 320, 320)).toEqual([{ x: 112, y: 100 }])
  })

  it("keeps the touch target below the day badge and fly button when panned to the top edge", () => {
    const overlays = [
      { top: 12, left: 12, right: 164, bottom: 48 },
      { top: 56, left: 12, right: 120, bottom: 100 },
    ]
    expect(placeHearts([{ x: 70, y: 8 }], overlays, 390, 724)).toEqual([{ x: 70, y: 122 }])
  })

  it("repacks hearts side by side in the strip between the day chip, controls and place card", () => {
    const boxes = [
      { left: 12, right: 204, top: 12, bottom: 48 },
      { left: 326, right: 378, top: 12, bottom: 192 },
      { left: 8, right: 382, top: 85, bottom: 402 },
    ]
    const points = [{ x: 265, y: 130 }, { x: 235, y: 130 }]
    const placed = placeHearts(points, boxes, 390, 410)
    for (const point of placed) {
      const { x, y } = point!
      expect(x).toBeGreaterThanOrEqual(226)
      expect(x).toBeLessThanOrEqual(304)
      expect(y).toBeLessThanOrEqual(63)
    }
    expect(placed[0]!.x - placed[1]!.x).toBeGreaterThanOrEqual(44)

    // Only two targets fit. The third must not share a slot with either.
    const crowded = placeHearts([...points, { x: 270, y: 22 }], boxes, 390, 410)
    expect(crowded).toEqual([...placed, undefined])
    const stop = { left: 254, right: 286, top: 80, bottom: 112 }
    const aboveStop = placeHearts([...points, { x: 270, y: 96 }], [...boxes, stop], 390, 410)
    expect(aboveStop).toEqual([...placed, undefined])
    const reopened = placeHearts([...points, { x: 270, y: 96 }], [stop], 390, 410)
    expect(reopened.every(Boolean)).toBe(true)
  })

  it("leaves pins that do not touch where they are", () => {
    const offsets = spreadPins([pin("a", 0, 0, 1), pin("b", 100, 0, 2), pin("c", 10, 80, 3)])
    expect([...offsets.values()]).toEqual([0, 0, 0])
  })

  it("lines pins on one spot up in their own order, centered on the spot", () => {
    // Days 2, 3 and 4 a few px left of day 1: the row still reads 1 2 3 4.
    const offsets = spreadPins([pin("d1", 203, 50, 1), pin("d2", 200, 50, 2), pin("d3", 201, 51, 3), pin("d4", 202, 49, 4)])
    const at = (id: string, x: number) => x + offsets.get(id)!
    const xs = [at("d1", 203), at("d2", 200), at("d3", 201), at("d4", 202)]
    expect(xs).toEqual([...xs].sort((a, b) => a - b))
    expect(xs[1]! - xs[0]!).toBe(30)
    // Centered: the row spans 90 px around the spot, not 90 px to its right.
    const middle = (xs[0]! + xs[3]!) / 2
    expect(Math.abs(middle - 201.5)).toBeLessThanOrEqual(1)
  })

  it("never stacks two pins of a crowd (floating-point spacing)", () => {
    // Four days centered on the same point in Osaka, as the overview projects them.
    const x = 76.80041582425476
    const offsets = spreadPins([1, 2, 3, 4].map((n) => pin(`d${n}`, x, 446.88632418662615, n)))
    const xs = [1, 2, 3, 4].map((n) => Math.round(x + offsets.get(`d${n}`)!))
    expect(new Set(xs).size).toBe(4)
    expect(xs.slice(1).map((v, i) => v - xs[i]!)).toEqual([30, 30, 30])
  })

  it("keeps separate crowds apart", () => {
    const offsets = spreadPins([pin("a", 0, 0, 1), pin("b", 2, 0, 2), pin("c", 500, 0, 3), pin("d", 501, 0, 4)])
    expect([offsets.get("a"), offsets.get("b")]).toEqual([-14, 14])
    expect(501 + offsets.get("d")! - (500 + offsets.get("c")!)).toBe(30)
  })
})

describe("searchCenter", () => {
  const honolulu = { lat: 21.3069, lng: -157.8583 }
  const oahu = [
    { lat: 21.2766, lng: -157.8278 }, // Waikiki
    { lat: 21.2998, lng: -157.8414 }, // King St
    { lat: 21.6419, lng: -158.0629 }, // Haleiwa
  ]
  const sfo = { lat: 37.6213, lng: -122.379 }

  it("stays on the island when a departure airport is among the stops", () => {
    const plain = centroid([...oahu, sfo])!
    expect(distanceMeters(plain, honolulu)).toBeGreaterThan(500_000)
    const focus = searchCenter([...oahu, sfo], honolulu)!
    expect(distanceMeters(focus, honolulu)).toBeLessThan(30_000)
  })

  it("breaks a tie toward the destination", () => {
    // Flight day: one stop at each end.
    const focus = searchCenter([sfo, { lat: 21.3187, lng: -157.9225 }], honolulu)!
    expect(distanceMeters(focus, honolulu)).toBeLessThan(10_000)
    expect(searchCenter([sfo, honolulu])).toEqual(sfo)
  })

  it("picks the bigger city of a two-city trip", () => {
    const seoul = [{ lat: 37.57, lng: 126.98 }, { lat: 37.55, lng: 126.99 }, { lat: 37.58, lng: 127.0 }]
    const busan = [{ lat: 35.1, lng: 129.04 }]
    expect(distanceMeters(searchCenter([...busan, ...seoul])!, { lat: 37.567, lng: 126.99 })).toBeLessThan(5_000)
  })

  it("falls back to the hint without points", () => {
    expect(searchCenter([], honolulu)).toEqual(honolulu)
    expect(searchCenter([])).toBeNull()
  })

  it("agrees with the original radius search on 600 stops, including repeats and a dateline cluster", () => {
    const reference = (points: readonly typeof A[], hint?: typeof A) => {
      const groups = points.map((p) => ({
        points: points.filter((q) => distanceMeters(p, q) <= 60_000),
        toHint: hint ? distanceMeters(p, hint) : 0,
      }))
      groups.sort((a, b) => b.points.length - a.points.length || a.toHint - b.toHint)
      return centroid(groups[0]!.points)
    }
    const points = Array.from({ length: 600 }, (_, i) => {
      const center = [A, sfo, { lat: -18, lng: i % 2 ? -179.9 : 179.9 }][Math.floor(i / 40) % 3]!
      return i % 4 === 0 ? center : { lat: center.lat + Math.sin(i) * 0.2, lng: center.lng + Math.cos(i) * 0.05 }
    })
    expect(searchCenter(points)).toEqual(reference(points))
    expect(searchCenter(points, sfo)).toEqual(reference(points, sfo))
    const city = Array.from({ length: 600 }, (_, i) => ({ lat: A.lat + Math.sin(i) * 0.03, lng: A.lng + Math.cos(i) * 0.04 }))
    expect(searchCenter(city)).toEqual(reference(city))
  })
})
