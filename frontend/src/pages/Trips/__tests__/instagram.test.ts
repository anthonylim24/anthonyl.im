import { describe, expect, it } from "vitest"
import {
  bestDayFor,
  coverFromLinks,
  dayWithPlace,
  describeProblem,
  extractInstagramUrls,
  isInstagramUrl,
  jobProgress,
  placeCategory,
  placesElsewhere,
  postLabel,
  postLink,
  shortcodeOf,
  stopFromPlace,
  tripGround,
} from "../instagram/instagram"
import { normalizeJobs, normalizeSaved, type IgJob, type IgPlace } from "../instagram/instagramApi"
import { makeItem, makeTrip } from "./tripFixtures"

const place = (overrides: Partial<IgPlace> = {}): IgPlace => ({
  id: 1,
  post_id: 9,
  name: "Pastéis de Belém",
  name_romanized: null,
  city: "Lisbon",
  category: "cafe",
  confidence_band: "high",
  supporting_quote: "the original custard tarts",
  address: "R. de Belém 84-92",
  lat: 38.6975,
  lng: -9.2032,
  ...overrides,
})

const job = (overrides: Partial<IgJob> = {}): IgJob => ({
  id: 7,
  url: "https://www.instagram.com/reel/abc/",
  status: "running",
  step: "bundling",
  step_started_at: null,
  attempts: 1,
  last_error: null,
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
  post_id: null,
  skip_video: true,
  places: [],
  post_preview: null,
  ...overrides,
})

describe("extractInstagramUrls", () => {
  it("finds post links in pasted text, once each, without trailing punctuation", () => {
    const text =
      "look at this https://www.instagram.com/reel/abc/?igsh=xyz, and https://instagram.com/p/def/. also https://www.instagram.com/reel/abc/?utm_source=x and https://example.com/p/1"
    expect(extractInstagramUrls(text)).toEqual(["https://www.instagram.com/reel/abc/?igsh=xyz", "https://instagram.com/p/def/"])
  })

  it("ignores look-alike hosts", () => {
    expect(isInstagramUrl("https://instagram.com.evil.example/p/1")).toBe(false)
    expect(isInstagramUrl("https://m.instagram.com/p/1")).toBe(true)
    expect(extractInstagramUrls("not a link")).toEqual([])
  })
})

describe("jobProgress", () => {
  it("names each step in plain words and moves forward", () => {
    const steps = (["queued", "fetching", "bundling", "extracting", "geocoding", "saving"] as const).map((step) =>
      jobProgress(job({ step, status: step === "queued" ? "pending" : "running" })),
    )
    expect(steps.map((s) => s.phase)).toEqual(Array(6).fill("working"))
    expect(steps.map((s) => s.fraction)).toEqual([...steps.map((s) => s.fraction)].sort((a, b) => a - b))
    expect(steps[2]!.label).toBe("Reading the caption")
    expect(jobProgress(job({ step: "bundling", skip_video: false })).label).toBe("Watching the video")
  })

  it("separates found, empty and failed", () => {
    expect(jobProgress(job({ status: "done", step: "done", places: [place()] }))).toMatchObject({ phase: "done", label: "1 place" })
    expect(jobProgress(job({ status: "done", step: "done" })).phase).toBe("empty")
    const dead = jobProgress(job({ status: "dead", step: "fetching", last_error: "bright data returned empty array" }))
    expect(dead.phase).toBe("failed")
    expect(dead.problem).toContain("private or deleted")
  })

  it("keeps working through a retry backoff", () => {
    expect(jobProgress(job({ status: "pending", step: "fetching", attempts: 1, last_error: "timeout" }))).toMatchObject({
      phase: "working",
      label: "Instagram didn’t answer. Trying again",
    })
  })

  it("stops at once when the server's access to Instagram is rejected", () => {
    const stuck = jobProgress(job({ status: "pending", step: "fetching", attempts: 2, last_error: "bright-data 401: Token expired" }))
    expect(stuck).toMatchObject({ phase: "failed", label: "Import is offline" })
    expect(stuck.problem).toContain("offline right now")
  })

  it("explains a used-up free allowance and a server with no fetcher", () => {
    expect(describeProblem("apify monthly credit used up (402)")).toContain("resets next month")
    expect(describeProblem("no Instagram fetcher is configured (set APIFY_TOKEN)")).toContain("offline right now")
    expect(describeProblem("apify: post not found (Post does not exist)")).toContain("private or deleted")
  })

  it("never shows a raw server error", () => {
    expect(describeProblem("TypeError: fetch failed at wire.ts:44")).toBe("This post couldn’t be read.")
  })
})

describe("placing a place on the trip", () => {
  const trip = makeTrip({
    days: [
      { id: "day-1", date: "2026-07-10", items: [makeItem({ id: "a", title: "Castelo", location: { name: "Castelo de São Jorge", lat: 38.7139, lng: -9.1335, source: "user" } })] },
      { id: "day-2", date: "2026-07-11", items: [makeItem({ id: "b", title: "Tower", location: { name: "Torre de Belém", lat: 38.6916, lng: -9.216, source: "user" } })] },
    ],
  })

  it("picks the day whose stops are nearest", () => {
    expect(bestDayFor(trip, place())?.id).toBe("day-2")
    expect(bestDayFor(trip, place({ lat: 38.7118, lng: -9.1301 }))?.id).toBe("day-1")
  })

  it("falls back to the emptiest day when nothing is nearby or the place has no pin", () => {
    const fresh = makeTrip()
    expect(bestDayFor(fresh, place())?.id).toBe("day-1")
    expect(bestDayFor(trip, place({ lat: 37.55, lng: 127.05 }))?.id).toBe("day-1")
    expect(bestDayFor(trip, place({ lat: null, lng: null }))?.id).toBe("day-1")
  })

  it("knows when a place is already on the trip, by name or by spot", () => {
    expect(dayWithPlace(trip, place({ name: "torre de belém ", lat: null, lng: null }))).toBe(2)
    expect(dayWithPlace(trip, place({ name: "Belém Tower", lat: 38.69161, lng: -9.21601 }))).toBe(2)
    expect(dayWithPlace(trip, place())).toBeNull()
  })

  it("turns a place into a stop that keeps its post link and pin", () => {
    const stop = stopFromPlace(place({ name: "성수 카페", name_romanized: "Seongsu Cafe", category: "activity", google_place_id: "gp1" }), "https://www.instagram.com/p/x/")
    expect(stop.title).toBe("성수 카페 (Seongsu Cafe)")
    expect(stop.links).toEqual(["https://www.instagram.com/p/x/"])
    expect(stop.location).toMatchObject({ name: "성수 카페", lat: 38.6975, lng: -9.2032, category: "experience", placeId: "gp1", confidence: "high" })
    expect(dayWithPlace({ days: [{ id: "d", date: "2026-07-10", items: [stop] }] }, place({ name: "성수 카페", name_romanized: "Seongsu Cafe", lat: null, lng: null }))).toBe(1)
  })

  it("marks an uncertain pin and drops unknown categories", () => {
    const stop = stopFromPlace(place({ geocode_disagree: true, category: "other" }))
    expect(stop.location?.confidence).toBe("low")
    expect(stop.location?.category).toBeUndefined()
    expect(placeCategory("bar")).toBe("bar")
  })
})

describe("postLabel", () => {
  it("uses the author when known, otherwise the kind of post", () => {
    expect(postLabel(job({ post_preview: { caption: null, owner_username: "lisboa" } }))).toBe("@lisboa")
    expect(postLabel(job())).toBe("Instagram Reel")
    expect(postLabel(job({ post_preview: { caption: null, owner_username: "3249247288" } }))).toBe("Instagram Reel")
    expect(postLabel(job({ url: "https://www.instagram.com/p/x/" }))).toBe("Instagram post")
  })
})

describe("API boundary", () => {
  it("turns a jobs response that is not a list into no jobs", () => {
    expect(normalizeJobs({ error: "nope" })).toEqual([])
    expect(normalizeJobs(null)).toEqual([])
  })

  it("gives every job a places list and keeps its other fields", () => {
    const jobs = normalizeJobs([{ id: 1, status: "done", step: "done", extra: true }, null, { id: 2, places: [{ id: 5 }] }])
    expect(jobs).toHaveLength(2)
    expect(jobs[0]).toMatchObject({ id: 1, places: [], extra: true })
    expect(jobs[1]!.places).toEqual([{ id: 5 }])
    expect(jobProgress(jobs[0]!)).toMatchObject({ phase: "empty" })
  })

  it("makes a saved page safe to list", () => {
    expect(normalizeSaved(null)).toEqual({ places: [], total: 0, hasMore: false })
    expect(normalizeSaved({ places: "x", total: 3 })).toEqual({ places: [], total: 3, hasMore: false })
    expect(normalizeSaved({ places: [{ id: 1 }], hasMore: true })).toEqual({ places: [{ id: 1 }], total: 1, hasMore: true })
  })
})

describe("where a trip is", () => {
  const honolulu = { lat: 21.31, lng: -157.86 }
  const spot = (id: number, post_id: number, lat: number | null, lng: number | null) => ({ id, post_id, lat, lng })

  it("is its pinned stops, its wishlist and its centre", () => {
    const trip = makeTrip({ center: honolulu })
    trip.days[0]!.items = [makeItem({ location: { name: "Waikiki", lat: 21.28, lng: -157.83, source: "user" } }), makeItem({ title: "No pin" })]
    trip.ideas = [makeItem({ location: { name: "Hanauma Bay", lat: 21.27, lng: -157.69, source: "user" } })]
    expect(tripGround(trip)).toHaveLength(3)
    expect(tripGround(makeTrip())).toEqual([])
  })

  it("puts Korea elsewhere on a Hawaii trip, keeps the next island, and says nothing for a trip with no place yet", () => {
    const places = [spot(1, 1, 37.56, 126.97), spot(2, 2, 20.89, -156.47), spot(3, 3, 21.3, -157.85)]
    expect([...placesElsewhere([honolulu], places)]).toEqual([1])
    expect(placesElsewhere([], places).size).toBe(0)
  })

  it("measures from the nearest part of the trip, so two cities both count", () => {
    const seoul = { lat: 37.56, lng: 126.97 }
    const busan = { lat: 35.18, lng: 129.07 }
    expect(placesElsewhere([seoul, busan], [spot(1, 1, 35.16, 129.16), spot(2, 1, 37.5, 127.03)]).size).toBe(0)
    expect([...placesElsewhere([seoul], [spot(1, 1, 35.16, 129.16)])]).toEqual([1])
  })

  it("sends a place with no pin where the rest of its post goes", () => {
    const away = [spot(1, 5, 37.56, 126.97), spot(2, 5, null, null)]
    expect([...placesElsewhere([honolulu], away)].sort()).toEqual([1, 2])
    const mixed = [spot(1, 5, 37.56, 126.97), spot(2, 5, 21.3, -157.85), spot(3, 5, null, null), spot(4, 6, null, null)]
    expect([...placesElsewhere([honolulu], mixed)]).toEqual([1])
  })
})

describe("a post's link and cover", () => {
  it("reads the shortcode from a post link, never from a share link", () => {
    expect(shortcodeOf("https://www.instagram.com/reel/Cabc123/?igsh=x")).toBe("Cabc123")
    expect(shortcodeOf("https://www.instagram.com/someone/p/DEFG456")).toBe("DEFG456")
    expect(shortcodeOf("https://www.instagram.com/share/reel/BAbcdEFgh")).toBe("")
    expect(shortcodeOf("https://example.com/p/Cabc123/")).toBe("")
  })

  it("gives a stop the post's real address when it was pasted as a share link", () => {
    const base = { url: "https://www.instagram.com/share/reel/BAbcdEFgh", post_preview: { caption: null, shortcode: "Cabc123" } }
    expect(postLink(base)).toBe("https://www.instagram.com/reel/Cabc123/")
    expect(postLink({ url: "https://www.instagram.com/p/Cabc123/?x=1", post_preview: { caption: null, shortcode: "Cabc123" } })).toBe("https://www.instagram.com/p/Cabc123/?x=1")
    expect(postLink({ url: base.url, post_preview: null })).toBe(base.url)
    expect(postLink({ url: base.url, post_preview: { caption: null, shortcode: "../etc" } })).toBe(base.url)
  })

  it("finds the kept cover behind a stop's Instagram link", () => {
    expect(coverFromLinks(["https://tabelog.com/x", "https://www.instagram.com/p/Cabc123/"])).toBe("/api/ig-media/Cabc123/0.jpg")
    expect(coverFromLinks(["https://www.instagram.com/share/reel/BAbcdEFgh"])).toBeNull()
    expect(coverFromLinks(undefined)).toBeNull()
  })

  it("keeps only pictures this site serves", () => {
    const [read] = normalizeJobs([
      { id: 1, places: [], post_preview: { caption: null, media: [{ type: "video", url: "/api/ig-media/Cabc123/0.jpg" }, { type: "image", url: "https://evil.example/x.jpg" }, { url: "javascript:alert(1)" }, null] } },
    ])
    expect(read!.post_preview!.media).toEqual([{ type: "video", url: "/api/ig-media/Cabc123/0.jpg" }])
    const saved = normalizeSaved({ places: [{ id: 2, post: { id: 1, media: "nope" } }] })
    expect(saved.places[0]!.post!.media).toEqual([])
  })
})
