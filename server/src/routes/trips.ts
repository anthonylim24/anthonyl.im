import { validStyle } from "../trips/travelStyle"
import { registerJournalRoutes } from "./tripJournal"
import { z } from "zod"
import { createLandmarkModel, isPhotoPreview, landmarkSuggestion, MAX_LANDMARK_BYTES, type LandmarkModel } from "../trips/photoLandmark"
import { visitRoom } from "../trips/ballots"
import { Hono, type Context, type MiddlewareHandler } from "hono"
import { bodyLimit } from "hono/body-limit"
import { applySuggestions, generateItinerary, type AppliedSuggestions, type Geocoder, type LlmCall, type WeatherFetcher } from "../trips/ai"
import { createGoogleRoutes, type RoutesLookup } from "../trips/conciergeTools"
import { createFlightLookup, type FlightLookup } from "../trips/flights/aviationstack"
import { departureDate, flightNumber, inLiveWindow } from "../trips/flights/contract"
import { checkJourney, routeCheck } from "../trips/routeCheck"
import { streamTripChat } from "../trips/chat"
import { createBookingParserFromKeys, type BookingParser } from "../trips/bookingParse"
import { insertByTime, planStarts, sortByTime } from "../trips/dayClock"
import { config } from "../config"
import { createRateLimit, userOrClientKey } from "../middleware/rateLimit"
import { registerAreaRoutes } from "./tripAreas"
import { registerBookingRoutes } from "./tripBookings"
import { registerIdeaRoutes } from "./tripIdeas"
import { createDaySuggesterFromKeys, type DaySuggester } from "../trips/suggestDays"
import { createNeighborhoodsFromKeys, type NeighborhoodService } from "../trips/neighborhoods"
import { createTripReviewWorker, type ReviewWorker } from "../trips/reviewWorker"
import { isNotProvisionedError, type TripStore } from "../trips/store"
import { mutateTrip, nextUpdatedAt, PERSIST_RETRIES } from "../trips/tripWrites"
import {
  accessFor,
  applySuggestionsSchema,
  canEdit,
  canView,
  createInviteSchema,
  createTripSchema,
  enhanceRequestSchema,
  generateRequestSchema,
  joinTripSchema,
  MAX_COLLABORATORS,
  tripChatRequestSchema,
  newId,
  nowIso,
  emptyDays,
  RESERVED_SLUGS,
  REVIEW_MAX_ATTEMPTS,
  settleStaleRun,
  setRoleSchema,
  defaultTripSlug,
  tripRangeIssues,
  updateTripSchema,
  withoutScheduledIdeas,
  type EnhancementRun,
  type ReviewRequest,
  type RunningEnhancementRun,
  type Trip,
  type TripDay,
  type TripAccess,
  type TripInvite,
} from "../trips/types"

// ── /api/trips router ────────────────────────────────────────────────────
//
// All endpoints require an authenticated user (Clerk). Dependencies (store,
// auth, LLM, geocoder, weather) are injected so the router is fully testable
// without external services.

export interface TripsRouterDeps {
  store: TripStore
  /** Resolves the Authorization header to a userId, or null. */
  verifyAuth: (authHeader: string | undefined) => Promise<string | null>
  llm?: LlmCall | null
  geocode?: Geocoder | null
  fetchWeather?: WeatherFetcher
  /** How long /generate waits before switching to a heartbeat body (tests shorten it). */
  generateGraceMs?: number
  /** Gap between keep-alive bytes on a slow /generate body (tests shorten it). */
  generateHeartbeatMs?: number
  /** Run after the auth gate, so they can key on the signed-in user. Reads
   *  (GET) and writes have separate budgets: the editor polls a review and
   *  the neighborhoods tab every few seconds, and that must never use up the
   *  budget its autosaves need. */
  rateLimit?: { read: MiddlewareHandler; write: MiddlewareHandler }
  /** A draft is minutes of model calls: 6 per 10 min per user by default. */
  generateRateLimit?: MiddlewareHandler
  /** Each concierge message is a tool loop of paid calls: 30 per 10 min per user by default. */
  chatRateLimit?: MiddlewareHandler
  routes?: RoutesLookup | null
  flightLookup?: FlightLookup | null
  /** A review is minutes of grounded model calls, one live per trip but any
   *  number of trips: 20 per 10 min per user by default. */
  enhanceRateLimit?: MiddlewareHandler
  /** Reads bookings out of a pasted confirmation. Undefined: built from the server's Gemini / Groq keys; null: not available (503). */
  parseBookings?: BookingParser | null
  landmarkModel?: LandmarkModel | null
  /** Recommends days for a wishlist idea. Undefined: Gemini 4 Hydrogen from the server's Gemini key, or the distance ranking alone without one. */
  suggestDays?: DaySuggester
  /** The Neighborhoods tab. Undefined: built from the server's Gemini / Groq / Maps keys; null: not available (503). */
  neighborhoods?: NeighborhoodService | null
  /** How long a neighborhoods request waits on the model before answering 202 (tests shorten it). */
  areasWaitMs?: number
  /** How long a neighborhood's outline may take in all (tests shorten it). */
  areaOutlineMs?: number
  /** Runs queued AI reviews; `/enhance` kicks it with each new run. The
   *  server passes the one worker it also sweeps with. Undefined: a worker
   *  over `store` and `llm` that only takes the runs it is kicked with (and
   *  their retries), never sweeping for other due runs. */
  reviewWorker?: ReviewWorker
}

/** About twice the largest real save: a whole trip with 200 ideas, 1000
 *  expenses and long Korean notes is about 1 MB of JSON. */
const MAX_WRITE_BYTES = 2 * 1024 * 1024
const MAX_SUMMARY_POINTS = 48
const DRAFT_FAILED = "The AI couldn’t write a draft just now. Nothing in your itinerary changed, so you can try again."
const round4 = (n: number) => Math.round(n * 1e4) / 1e4

/** Evenly pick at most `max` entries, keeping the first and last. */
function downsample<T>(list: T[], max: number): T[] {
  if (list.length <= max) return list
  const step = (list.length - 1) / (max - 1)
  return Array.from({ length: max }, (_, i) => list[Math.round(i * step)]!)
}

/** Full trip as a response body. Invite tokens are owner-only. */
function present(trip: Trip, access: TripAccess): Trip {
  if (access === "owner" || !trip.invites) return trip
  const { invites: _invites, ...rest } = trip
  return rest
}

/** URL-safe, crypto-random invite token (32 chars). */
function newInviteToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url")
}

/** The editor link with a new token. A collaborator lowered to viewer still
 *  holds the editor link; without this they could leave and join again with
 *  it as an editor. */
function replaceEditorToken(invites: readonly TripInvite[]): TripInvite[] {
  return invites.map((invite) =>
    invite.role === "editor" ? { ...invite, token: newInviteToken(), createdAt: nowIso() } : invite,
  )
}

/** The same links with new tokens. Someone removed from a trip still holds
 *  the link they joined with; without this they could join again at once. */
function replaceTokens(invites: readonly TripInvite[]): TripInvite[] {
  return invites.map((invite) => ({ ...invite, token: newInviteToken(), createdAt: nowIso() }))
}

function summarize(trip: Trip, userId: string) {
  const located = trip.days.flatMap((d) =>
    d.items.flatMap((i) =>
      typeof i.location?.lat === "number" && typeof i.location?.lng === "number"
        ? [{ lat: i.location.lat, lng: i.location.lng }]
        : [],
    ),
  )
  const center =
    trip.center ??
    (located.length > 0
      ? {
          lat: located.reduce((n, p) => n + p.lat, 0) / located.length,
          lng: located.reduce((n, p) => n + p.lng, 0) / located.length,
        }
      : undefined)
  return {
    id: trip.id,
    slug: trip.slug,
    name: trip.name,
    destinations: trip.destinations,
    startDate: trip.startDate,
    endDate: trip.endDate,
    timezone: trip.timezone,
    status: trip.status,
    tags: trip.tags,
    description: trip.description,
    accent: trip.appearance?.accent,
    collaborators: trip.collaborators,
    dayCount: trip.days.length,
    itemCount: trip.days.reduce((n, d) => n + d.items.length, 0),
    center,
    points: downsample(located, MAX_SUMMARY_POINTS).map((p) => [round4(p.lng), round4(p.lat)] as [number, number]),
    // The overview's "Places": every place and booking, pinned or not.
    placeCount: trip.days.reduce((n, d) => n + d.items.filter((i) => i.kind === "place" || i.kind === "reservation").length, 0),
    access: accessFor(trip, userId),
    updatedAt: trip.updatedAt,
  }
}

/** Serializes async work per key inside this process (the server runs as
 *  one process), for read-check-write sequences the store cannot make
 *  atomic on its own. */
function createKeyedLock() {
  const tails = new Map<string, Promise<unknown>>()
  return async function withLock<T>(key: string, work: () => Promise<T>): Promise<T> {
    const run = (tails.get(key) ?? Promise.resolve()).then(work)
    const tail = run.catch(() => {})
    tails.set(key, tail)
    try {
      return await run
    } finally {
      if (tails.get(key) === tail) tails.delete(key)
    }
  }
}

/** `drafted` with each day's journal and zone from the day of the same date in `before`. */
export function keepDayNotes(drafted: TripDay[], before: TripDay[]): TripDay[] {
  const byDate = new Map(before.map((day) => [day.date, day]))
  return drafted.map((day) => {
    const was = byDate.get(day.date)
    if (!was || (was.journal === undefined && was.timezone === undefined)) return day
    return {
      ...day,
      ...(was.journal !== undefined ? { journal: was.journal } : {}),
      ...(was.timezone !== undefined ? { timezone: was.timezone } : {}),
    }
  })
}

/** The trip's days as they are now, each date the draft covers taking the
 *  drafted day under the day's own id. Someone may have moved the trip's
 *  dates while the model worked: a date the draft did not cover keeps its
 *  day and stops, and a date outside the trip is not brought back. */
function draftOntoDates(drafted: TripDay[], now: Pick<Trip, "days" | "startDate" | "endDate">): TripDay[] {
  const byDate = new Map(drafted.map((day) => [day.date, day]))
  const days = now.days.map((day) => {
    const draft = byDate.get(day.date)
    return draft ? { ...draft, id: day.id } : day
  })
  // A stored trip missing a day of its range still gets the draft's.
  const dates = new Set(now.days.map((day) => day.date))
  const ids = new Set(now.days.map((day) => day.id))
  const missing = drafted.filter((day) => !dates.has(day.date) && !ids.has(day.id) && day.date >= now.startDate && day.date <= now.endDate)
  return missing.length === 0 ? days : [...days, ...missing].sort((a, b) => a.date.localeCompare(b.date))
}

/** `drafted` with every stop the traveler added while the draft ran (an id
 *  `planned` did not hold) on the day of its date, in time order. */
function keepAddedStops(drafted: TripDay[], now: TripDay[], planned: ReadonlySet<string>): TripDay[] {
  const added = new Map(now.map((day) => [day.date, day.items.filter((item) => !planned.has(item.id))]))
  return drafted.map((day) => {
    const extra = added.get(day.date) ?? []
    if (extra.length === 0) return day
    return { ...day, items: sortByTime(extra.reduce((list, item) => insertByTime(list, item), day.items)) }
  })
}

export function createTripsRouter(deps: TripsRouterDeps) {
  const trips = new Hono()

  // A database missing the trips schema should fail loud-but-actionable, not
  // as an opaque 500.
  trips.onError((err, c) => {
    if (isNotProvisionedError(err)) {
      return c.json(
        {
          error: "trips_not_provisioned",
          message:
            "The trips tables or the AI review queue are missing. A new database: apply supabase/schema.sql, " +
            "the full schema with every function lock-down. An existing one: apply the supabase/migrations/ " +
            "files it lacks, such as 20261121_trip_review_queue.sql.",
        },
        503,
      )
    }
    console.error("[trips] unhandled error:", err instanceof Error ? err.message : err)
    return c.json({ error: "internal_error" }, 500)
  })

  // Auth gate for every trips endpoint.
  trips.use("*", async (c, next) => {
    const userId = await deps.verifyAuth(c.req.header("Authorization"))
    if (!userId) return c.json({ error: "unauthorized" }, 401)
    c.set("userId" as never, userId as never)
    await next()
  })
  const limits = deps.rateLimit
  if (limits) trips.use("*", (c, next) => (c.req.method === "GET" || c.req.method === "HEAD" ? limits.read : limits.write)(c, next))
  trips.use(
    "*",
    bodyLimit({
      maxSize: MAX_WRITE_BYTES,
      onError: (c) => c.json({ error: "too_large", message: "This trip is too big to save. Remove some stops, ideas or expenses, then try again." }, 413),
    }),
  )

  const userIdOf = (c: Context) => c.get("userId" as never) as string
  const withLock = createKeyedLock()
  const generateLimit =
    deps.generateRateLimit ?? createRateLimit({ windowMs: 10 * 60_000, max: 6, keyPrefix: "trips-generate", key: userOrClientKey })
  const chatLimit = deps.chatRateLimit ?? createRateLimit({ windowMs: 10 * 60_000, max: 30, keyPrefix: "trips-chat", key: userOrClientKey })
  const enhanceLimit =
    deps.enhanceRateLimit ?? createRateLimit({ windowMs: 10 * 60_000, max: 20, keyPrefix: "trips-enhance", key: userOrClientKey })
  /** Trips with a draft being written in this process. Two at once would pay
   *  for both and the later save would overwrite the earlier. */
  const drafting = new Set<string>()
  const mutate = (tripId: string, change: (trip: Trip) => Trip) => mutateTrip(deps.store, tripId, change)
  const reviews =
    deps.reviewWorker ??
    (deps.llm
      ? createTripReviewWorker({ store: deps.store, llm: deps.llm, fetchWeather: deps.fetchWeather, geocode: deps.geocode })
      : null)

  /** Save which suggestions an apply landed. The trip is already written, so
   *  a failure here must not answer 500: the client would apply again, and a
   *  swap or a time edit applied twice undoes itself. The write is an upsert,
   *  safe to repeat, so it gets two more tries; after that it is logged. */
  async function recordApplied(run: EnhancementRun) {
    let lastError: unknown
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await deps.store.saveRun(run)
      } catch (err) {
        lastError = err
      }
    }
    console.error(
      `[trips/apply] run=${run.id} trip=${run.tripId} applied ${run.appliedSuggestionIds.join(",")} but could not record it:`,
      lastError instanceof Error ? lastError.message : lastError,
    )
  }

  /** True when `slug` cannot be a permalink for trip `excludeId`: reserved,
   *  or already some other trip's slug or id. */
  async function slugTaken(slug: string, excludeId?: string): Promise<boolean> {
    if (RESERVED_SLUGS.has(slug)) return true
    const [byId, bySlug] = await Promise.all([deps.store.get(slug), deps.store.getBySlug(slug)])
    return [byId, bySlug].some((t) => t !== null && t.id !== excludeId)
  }

  /** Unique permalink for a new trip: base, base-2, base-3, …
   *  The numbered slugs in use come back in one read, so the hundredth
   *  "Tokyo 2026" costs no more than the second; the pick is still checked
   *  (a trip id can look like a slug). */
  async function uniqueSlug(base: string): Promise<string> {
    const fallback = base || "trip"
    const used = new Set(await deps.store.slugsNumberedFrom(fallback))
    for (let n = 1; n < 100; n++) {
      const candidate = n === 1 ? fallback : `${fallback}-${n}`
      if (used.has(candidate) || RESERVED_SLUGS.has(candidate)) continue
      if (!(await slugTaken(candidate))) return candidate
    }
    return `${fallback}-${newId("x").slice(2)}`
  }

  /** Load trip + enforce access. Returns a Response on failure. A trip the
   *  caller cannot see answers 404, like one that does not exist, so ids
   *  and slugs cannot be probed. */
  async function loadTrip(c: Context, id: string, needEdit = false) {
    const trip = await deps.store.getByIdOrSlug(id)
    if (!trip) return { error: c.json({ error: "trip not found" }, 404) }
    const access = accessFor(trip, userIdOf(c))
    if (!canView(access)) return { error: c.json({ error: "trip not found" }, 404) }
    if (needEdit && !canEdit(access)) return { error: c.json({ error: "forbidden" }, 403) }
    return { trip, access }
  }

  const loadForEdit = (c: Context) => loadTrip(c, c.req.param("id") ?? "", true)

  registerJournalRoutes(trips, {
    store: deps.store.journalPhotos,
    user: userIdOf,
    load: c => loadTrip(c, c.req.param("id") ?? ""),
  })

  registerBookingRoutes(trips, {
    parse:
      deps.parseBookings !== undefined
        ? deps.parseBookings
        : createBookingParserFromKeys({ geminiApiKey: config.geminiApiKey, groqApiKey: config.groqApiKey, geocode: deps.geocode }),
    load: loadForEdit,
  })

  registerIdeaRoutes(trips, {
    suggest: deps.suggestDays ?? createDaySuggesterFromKeys({ geminiApiKey: config.geminiApiKey }),
    load: loadForEdit,
  })

  registerAreaRoutes(trips, {
    areas:
      deps.neighborhoods !== undefined
        ? deps.neighborhoods
        : createNeighborhoodsFromKeys({ geminiApiKey: config.geminiApiKey, groqApiKey: config.groqApiKey, googleMapsApiKey: config.googleMapsApiKey }),
    waitMs: deps.areasWaitMs,
    outlineMs: deps.areaOutlineMs,
    // Viewers see the tab too: the areas say nothing the trip does not.
    load: (c) => loadTrip(c, c.req.param("id") ?? ""),
  })

  trips.get("/me/travel-style", async c => {
    c.header("Cache-Control", "private, no-store")
    if (c.req.header("X-Style-Owner") !== userIdOf(c)) return c.json({ error: "Account changed" }, 403)
    const choices = await deps.store.travelStyle(userIdOf(c))
    return c.json({ choices: validStyle(choices) ? choices : null })
  })

  trips.put("/me/travel-style", async c => {
    c.header("Cache-Control", "private, no-store")
    if (c.req.header("X-Style-Owner") !== userIdOf(c)) return c.json({ error: "Account changed" }, 403)
    const choices: unknown = await c.req.json().catch(() => null)
    if (!validStyle(choices)) return c.json({ error: "Invalid travel style" }, 400)
    return c.json({ choices: await deps.store.travelStyle(userIdOf(c), choices) })
  })

  // ── Sharing: join by invite link ───────────────────────────────────────
  //
  // Registered ahead of every `/:id/...` route so "join" is never read as a
  // trip id.

  trips.post("/join/:token", async (c) => {
    const body = joinTripSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: "invalid request", issues: body.error.issues }, 400)
    const token = c.req.param("token")
    const userId = userIdOf(c)
    const name = body.data.name || undefined
    const holder = await deps.store.findByInviteToken(token)
    if (!holder) return c.json({ error: "invite_not_found" }, 404)

    let full = false
    const joined = await mutate(holder.id, (trip) => {
      full = false
      // Re-check on the fresh copy: the owner may have revoked it meanwhile.
      const invite = trip.invites?.find((i) => i.token === token)
      if (!invite || trip.ownerId === userId) return trip
      const existing = trip.collaborators.find((col) => col.userId === userId)
      if (!existing) {
        // Past the cap the owner could not save the sharing list at all.
        full = trip.collaborators.length >= MAX_COLLABORATORS
        if (full) return trip
        return {
          ...trip,
          collaborators: [...trip.collaborators, { userId, role: invite.role, ...(name ? { name } : {}) }],
        }
      }
      // A link sets the role of someone new only. Someone already on the trip
      // keeps the role the owner gave them, so an old editor link cannot undo
      // a downgrade to viewer.
      if (!name || name === existing.name) return trip
      return { ...trip, collaborators: trip.collaborators.map((col) => (col === existing ? { ...col, name } : col)) }
    })
    if (!joined) return c.json({ error: "invite_not_found" }, 404)
    if (full) return c.json({ error: "trip_full", message: `This trip already has ${MAX_COLLABORATORS} people.` }, 409)
    const access = accessFor(joined, userId)
    if (!canView(access)) return c.json({ error: "invite_not_found" }, 404)
    return c.json({ trip: { id: joined.id, slug: joined.slug, name: joined.name }, access })
  })

  // ── CRUD ───────────────────────────────────────────────────────────────

  trips.get("/", async (c) => {
    const userId = userIdOf(c)
    const mine = await deps.store.listVisible(userId)
    const visible = mine.filter((t) => canView(accessFor(t, userId)))
    visible.sort((a, b) => b.startDate.localeCompare(a.startDate))
    const etag = `W/"list:${visible.map((t) => `${t.id}@${t.updatedAt}`).join(",")}"`
    c.header("ETag", etag)
    c.header("Cache-Control", "private, no-cache")
    if (c.req.header("If-None-Match") === etag) return c.body(null, 304)
    return c.json({ trips: visible.map((t) => summarize(t, userId)) })
  })

  trips.post("/", async (c) => {
    const body = createTripSchema.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: "invalid trip", issues: body.error.issues }, 400)
    if (body.data.endDate < body.data.startDate) {
      return c.json({ error: "endDate must be on or after startDate" }, 400)
    }
    const now = nowIso()
    const id = newId("trip")
    const fields = body.data
    // Under the slug lock, so trips created together cannot pick one slug.
    const trip = await withLock("slug", async () => {
      const made: Trip = {
        id,
        slug: await uniqueSlug(defaultTripSlug({ id, ...fields })),
        ownerId: userIdOf(c),
        ...fields,
        days: emptyDays(fields.startDate, fields.endDate),
        createdAt: now,
        updatedAt: now,
      }
      await deps.store.create(made)
      return made
    })
    return c.json({ trip }, 201)
  })

  const identify = deps.landmarkModel !== undefined ? deps.landmarkModel :
    config.geminiApiKey ? createLandmarkModel(config.geminiApiKey) : null
  const photoLimit = createRateLimit({ windowMs: 10 * 60_000, max: 12, keyPrefix: "trips-photo", key: userOrClientKey })
  trips.post("/:id/photo-landmark", photoLimit, bodyLimit({
    maxSize: MAX_LANDMARK_BYTES,
    onError: c => c.json({ error: "Photo preview too large" }, 413),
  }), async c => {
    const access = await loadForEdit(c)
    if ("error" in access) return access.error
    c.header("Cache-Control", "no-store")
    if (!identify) return c.json({ error: "Photo lookup unavailable" }, 503)
    if (c.req.header("content-type") !== "image/jpeg") return c.json({ error: "JPEG preview required" }, 415)
    const jpeg = new Uint8Array(await c.req.arrayBuffer())
    if (!isPhotoPreview(jpeg)) return c.json({ error: "Invalid photo preview" }, 400)
    try {
      const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(15_000)])
      return c.json({ suggestion: landmarkSuggestion(await identify(jpeg, signal)) })
    } catch {
      // Never log image data or provider diagnostics that could echo it.
      return c.json({ error: "Photo lookup unavailable" }, 503)
    }
  })

  const roomLimit = createRateLimit({ windowMs: 60_000, max: 90, keyPrefix: "trips-room", key: userOrClientKey })
  trips.post("/:id/room", roomLimit, async c => {
    const result = await loadTrip(c, c.req.param("id"))
    if ("error" in result) return result.error
    const parsed = z.object({
      focus: z.string().max(256).optional(),
      picks: z.array(z.string().max(256)).max(100).optional(),
      vote: z.object({ id: z.string().min(1).max(256), heart: z.boolean() }).optional(),
    }).strict().refine(data => !data.picks || !data.vote).safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: "Invalid ballot" }, 400)
    const body = parsed.data
    c.header("Cache-Control", "no-store")
    const state = await visitRoom(deps.store.visitRoom, result.trip, userIdOf(c), body)
    return state ? c.json(state) : c.json({ error: "trip not found" }, 404)
  })

  trips.get("/:id", async (c) => {
    const result = await loadTrip(c, c.req.param("id"))
    if ("error" in result) return result.error
    const etag = `W/"trip:${result.trip.id}:${result.trip.updatedAt}:${result.access}"`
    c.header("ETag", etag)
    c.header("Cache-Control", "private, no-cache")
    if (c.req.header("If-None-Match") === etag) return c.body(null, 304)
    return c.json({ trip: present(result.trip, result.access), access: result.access })
  })

  trips.patch("/:id", async (c) => {
    const result = await loadTrip(c, c.req.param("id"), true)
    if ("error" in result) return result.error
    const body = updateTripSchema.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: "invalid update", issues: body.error.issues }, 400)
    const { baseUpdatedAt, ...patch } = body.data
    const userId = userIdOf(c)
    const newSlug = patch.slug !== undefined && patch.slug !== result.trip.slug ? patch.slug : null

    const save = async (): Promise<Response> => {
      // Custom permalinks must stay unique across all trips (ids included).
      if (newSlug !== null && (await slugTaken(newSlug, result.trip.id))) {
        return c.json({ error: "slug_taken", message: `The permalink “${newSlug}” is already in use.` }, 409)
      }

      // The patch lands on the stored trip, never on a stale copy: fields the
      // body does not name (invites, collaborators, …) keep their stored value.
      // With `baseUpdatedAt`, a save based on an older version is refused with
      // the current trip so the client can rebase; without it (older clients)
      // the patch is merged as before.
      let fresh: Trip | null = result.trip
      for (let attempt = 0; attempt < PERSIST_RETRIES; attempt++) {
        if (attempt > 0) fresh = await deps.store.get(result.trip.id)
        if (!fresh) return c.json({ error: "trip not found" }, 404)
        const access = accessFor(fresh, userId)
        if (!canView(access)) return c.json({ error: "trip not found" }, 404)
        if (!canEdit(access)) return c.json({ error: "forbidden" }, 403)
        if (baseUpdatedAt !== undefined && fresh.updatedAt !== baseUpdatedAt) {
          return c.json({ error: "conflict", trip: present(fresh, access) }, 409)
        }
        const next: Trip = withoutScheduledIdeas({
          ...fresh,
          ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
          description: patch.description === null ? undefined : (patch.description ?? fresh.description),
          budget: patch.budget === null ? undefined : (patch.budget ?? fresh.budget),
          updatedAt: nextUpdatedAt(fresh.updatedAt),
        })
        if (next.endDate < next.startDate) {
          return c.json({ error: "endDate must be on or after startDate" }, 400)
        }
        // Only a save that moves the dates is held to the calendar and the
        // 60-day cap: every autosave resends them, and a trip stored before
        // the cap must stay editable.
        if (next.startDate !== fresh.startDate || next.endDate !== fresh.endDate) {
          const issues = tripRangeIssues(next.startDate, next.endDate)
          if (issues.length > 0) return c.json({ error: "invalid update", issues }, 400)
        }
        if (await deps.store.updateIfUnchanged(next, fresh.updatedAt)) {
          return c.json({ trip: present(next, access) })
        }
      }
      // Another writer won every try. The client rebases onto the trip as it
      // is now, as it does for a stale `baseUpdatedAt`.
      const latest = await deps.store.get(result.trip.id)
      const access = latest ? accessFor(latest, userId) : "none"
      if (!latest || !canView(access)) return c.json({ error: "trip not found" }, 404)
      if (!canEdit(access)) return c.json({ error: "forbidden" }, 403)
      return c.json({ error: "conflict", trip: present(latest, access) }, 409)
    }

    // A new permalink is checked and written under the slug lock, so two
    // trips cannot both take it.
    return newSlug === null ? save() : withLock("slug", save)
  })

  trips.delete("/:id", async (c) => {
    const result = await loadTrip(c, c.req.param("id"))
    if ("error" in result) return result.error
    if (result.access !== "owner") return c.json({ error: "only the owner can delete a trip" }, 403)
    await deps.store.delete(result.trip.id)
    return c.json({ ok: true })
  })

  // ── Sharing: invite links + leaving ────────────────────────────────────

  trips.post("/:id/invites", async (c) => {
    const result = await loadTrip(c, c.req.param("id"))
    if ("error" in result) return result.error
    if (result.access !== "owner") return c.json({ error: "only the owner can manage invites" }, 403)
    const body = createInviteSchema.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: "invalid request", issues: body.error.issues }, 400)
    const role = body.data.role
    const next = await mutate(result.trip.id, (trip) => {
      if (trip.invites?.some((i) => i.role === role)) return trip
      const invite: TripInvite = { token: newInviteToken(), role, createdAt: nowIso() }
      return { ...trip, invites: [...(trip.invites ?? []), invite] }
    })
    const invite = next?.invites?.find((i) => i.role === role)
    if (!invite) return c.json({ error: "trip not found" }, 404)
    return c.json({ invite })
  })

  trips.delete("/:id/invites/:token", async (c) => {
    const result = await loadTrip(c, c.req.param("id"))
    if ("error" in result) return result.error
    if (result.access !== "owner") return c.json({ error: "only the owner can manage invites" }, 403)
    const token = c.req.param("token")
    let found = false
    const next = await mutate(result.trip.id, (trip) => {
      found = trip.invites?.some((i) => i.token === token) ?? false
      return found ? { ...trip, invites: trip.invites!.filter((i) => i.token !== token) } : trip
    })
    if (!next) return c.json({ error: "trip not found" }, 404)
    // A dialog open since a link was replaced holds the old token: turning
    // that off turns off nothing, so it gets the current links back.
    if (!found) return c.json({ error: "invite_changed", trip: present(next, "owner") }, 409)
    return c.json({ ok: true })
  })

  trips.post("/:id/leave", async (c) => {
    const result = await loadTrip(c, c.req.param("id"))
    if ("error" in result) return result.error
    if (result.access === "owner") return c.json({ error: "owner_cannot_leave" }, 400)
    const userId = userIdOf(c)
    await mutate(result.trip.id, (trip) =>
      trip.collaborators.some((col) => col.userId === userId)
        ? { ...trip, collaborators: trip.collaborators.filter((col) => col.userId !== userId) }
        : trip,
    )
    return c.json({ ok: true })
  })

  // ── Sharing: one person at a time ──────────────────────────────────────
  //
  // Each write names one person and lands on the stored list, so a Share
  // dialog opened before someone joined or was removed cannot undo that.

  trips.patch("/:id/collaborators/:userId", async (c) => {
    const result = await loadTrip(c, c.req.param("id"))
    if ("error" in result) return result.error
    if (result.access !== "owner") return c.json({ error: "only the owner can change collaborators" }, 403)
    const body = setRoleSchema.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: "invalid request", issues: body.error.issues }, 400)
    const { role } = body.data
    const userId = c.req.param("userId")
    let onTrip = false
    const next = await mutate(result.trip.id, (trip) => {
      const person = trip.collaborators.find((col) => col.userId === userId)
      onTrip = person !== undefined
      if (!person || person.role === role) return trip
      return {
        ...trip,
        collaborators: trip.collaborators.map((col) => (col === person ? { ...col, role } : col)),
        ...(role === "viewer" && trip.invites ? { invites: replaceEditorToken(trip.invites) } : {}),
      }
    })
    if (!next) return c.json({ error: "trip not found" }, 404)
    if (!onTrip) return c.json({ error: "collaborator_not_found" }, 404)
    return c.json({ trip: present(next, "owner") })
  })

  trips.delete("/:id/collaborators/:userId", async (c) => {
    const result = await loadTrip(c, c.req.param("id"))
    if ("error" in result) return result.error
    if (result.access !== "owner") return c.json({ error: "only the owner can change collaborators" }, 403)
    const userId = c.req.param("userId")
    const next = await mutate(result.trip.id, (trip) =>
      trip.collaborators.some((col) => col.userId === userId)
        ? {
            ...trip,
            collaborators: trip.collaborators.filter((col) => col.userId !== userId),
            ...(trip.invites ? { invites: replaceTokens(trip.invites) } : {}),
          }
        : trip,
    )
    if (!next) return c.json({ error: "trip not found" }, 404)
    return c.json({ trip: present(next, "owner") })
  })

  // ── AI: starter itinerary ──────────────────────────────────────────────

  trips.post("/:id/generate", generateLimit, async (c) => {
    const result = await loadTrip(c, c.req.param("id"), true)
    if ("error" in result) return result.error
    const body = generateRequestSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ error: "invalid request", issues: body.error.issues }, 400)
    if (!deps.llm) return c.json({ error: "ai_not_configured", message: "GEMINI_API_KEY or GROQ_API_KEY missing" }, 503)

    const hasItems = result.trip.days.some((d) => d.items.length > 0)
    if (hasItems && !body.data.replaceExisting) {
      return c.json({ error: "itinerary_not_empty", message: "pass replaceExisting: true to overwrite" }, 409)
    }

    const tripId = result.trip.id
    if (drafting.has(tripId)) {
      return c.json({ error: "generation_running", message: "A draft is already being written for this trip." }, 409)
    }
    drafting.add(tripId)
    const userId = userIdOf(c)
    const llm = deps.llm
    const planned = new Set(result.trip.days.flatMap((day) => day.items.map((item) => item.id)))
    type Outcome = { status: 200 | 404 | 502; body: Record<string, unknown> }
    // The draft outlives a client that hangs up, so the trip is freed when
    // the draft settles, not when the response ends.
    const work: Promise<Outcome> = (async () => {
      try {
        const generated = await generateItinerary({
          trip: result.trip,
          prompt: body.data.prompt,
          preferences: body.data.preferences,
          llm,
          geocode: deps.geocode,
        })
        // Only the draft's own fields land, and on the trip as it is now:
        // sharing changes, a rename or a stop added while the model worked
        // survive. The draft replaces only the stops it was shown, on the
        // dates the trip still has. What the traveler wrote about a day, and the zone they set for it, belong
        // to the date, not the draft: they carry over.
        const next = await mutate(tripId, (fresh) => ({
          ...fresh,
          days: draftOntoDates(keepAddedStops(keepDayNotes(generated.days, fresh.days), fresh.days, planned), fresh),
          // AI-proposed theming fills gaps but never overwrites user choices.
          appearance: { ...generated.appearance, ...fresh.appearance },
        }))
        if (!next) return { status: 404 as const, body: { error: "trip not found" } }
        // The draft numbers its days by its own dates; the traveler reads
        // "Day 3" on the trip as it is now, whose dates may have moved.
        const thinDates = new Set(generated.incompleteDays.map((n) => generated.days[n - 1]?.date))
        return {
          status: 200 as const,
          body: {
            trip: present(next, accessFor(next, userId)),
            summary: generated.summary,
            incompleteDays: next.days.flatMap((day, i) => (thinDates.has(day.date) ? [i + 1] : [])),
          },
        }
      } catch (err) {
        // The provider's own words (URLs, quota and project details) stay in
        // the log; the traveler gets a sentence.
        console.warn(`[trips/generate] trip=${tripId} failed:`, err instanceof Error ? err.message : err)
        return { status: 502 as const, body: { error: "generation_failed", message: DRAFT_FAILED } }
      } finally {
        drafting.delete(tripId)
      }
    })()

    // A grounded draft of a long trip can outlast a reverse proxy's idle
    // timeout (60 s), which surfaced as a bare 504 with the work still
    // running. Quick drafts answer normally; slow ones switch to a body that
    // trickles whitespace (valid before JSON) until the result is ready, so
    // the connection never goes quiet. A failure after that point arrives as
    // `{ error, message }` on a 200, which the client treats as a failure.
    const quick = await Promise.race([
      work,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), deps.generateGraceMs ?? 15_000)),
    ])
    if (quick) return c.json(quick.body, quick.status)

    // The client may leave at any point (closed tab, proxy timeout). Every
    // write checks `closed` first: enqueueing on a canceled stream throws,
    // and from inside a timer that throw is uncaught and ends the process.
    // The draft itself still finishes and is saved.
    const encoder = new TextEncoder()
    let closed = false
    let beat: ReturnType<typeof setInterval> | undefined
    const stop = () => {
      closed = true
      clearInterval(beat)
    }
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const push = (text: string) => {
          if (closed) return
          try {
            controller.enqueue(encoder.encode(text))
          } catch {
            stop()
          }
        }
        beat = setInterval(() => push(" \n"), deps.generateHeartbeatMs ?? 8_000)
        push(" \n")
        void work.then((outcome) => {
          push(JSON.stringify(outcome.body))
          if (closed) return
          stop()
          try {
            controller.close()
          } catch {
            // Already closed by the other side: nothing left to tell it.
          }
        })
      },
      cancel() {
        stop()
      },
    })
    return new Response(stream, {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache", "X-Accel-Buffering": "no" },
    })
  })

  // ── AI: enhancement (reviewable suggestions) ───────────────────────────
  //
  // A review takes minutes (Gemini Maps + tool ladder), far past a reverse
  // proxy's idle timeout, so it is never done on the request. POST queues a
  // run in the store (the durable review queue) and kicks the review worker;
  // the editor polls GET /enhancements/:runId until status leaves "running".
  // The run survives a restart: another worker claims it when the lease
  // lapses, and a failed attempt is retried (`run.queue` says where it is).

  trips.post("/:id/enhance", enhanceLimit, async (c) => {
    const result = await loadTrip(c, c.req.param("id"), true)
    if ("error" in result) return result.error
    const body = enhanceRequestSchema.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: "invalid request", issues: body.error.issues }, 400)
    if (body.data.scope === "day" && !body.data.dayId) {
      return c.json({ error: "dayId required for day scope" }, 400)
    }
    // Queued, it would hold the trip's one review slot only to fail.
    if (body.data.scope === "day" && !result.trip.days.some((d) => d.id === body.data.dayId)) {
      return c.json({ error: "day not found", message: "That day is no longer on the trip, so there is nothing to review." }, 404)
    }
    if (!deps.llm || !reviews) {
      return c.json({ error: "ai_not_configured", message: "GEMINI_API_KEY or GROQ_API_KEY missing" }, 503)
    }

    const { scope, prompt } = body.data
    const dayId = scope === "day" ? body.data.dayId : undefined
    const pending: RunningEnhancementRun = {
      id: newId("run"),
      tripId: result.trip.id,
      scope,
      dayId,
      status: "running",
      suggestions: [],
      appliedSuggestionIds: [],
      createdAt: nowIso(),
    }
    const request: ReviewRequest = { scope, ...(dayId ? { dayId } : {}), ...(prompt ? { prompt } : {}) }
    // One live review per trip, enforced by the store: two would each
    // auto-apply their adds onto the same days. The body carries the run in
    // flight, so a client that polls on `run.status === "running"` simply
    // follows the review already going.
    const queued = await deps.store.enqueueReview(pending, request, REVIEW_MAX_ATTEMPTS)
    if (!queued.inserted) {
      return c.json(
        { error: "enhancement_running", message: "An AI review of this trip is already running.", run: queued.live },
        409,
      )
    }
    reviews.kick(queued.run.id)
    return c.json({ run: queued.run }, 202)
  })

  trips.get("/:id/enhancements", async (c) => {
    const result = await loadTrip(c, c.req.param("id"))
    if ("error" in result) return result.error
    const now = Date.now()
    return c.json({ runs: (await deps.store.listRuns(result.trip.id)).map((run) => settleStaleRun(run, now)) })
  })

  trips.get("/:id/enhancements/:runId", async (c) => {
    const result = await loadTrip(c, c.req.param("id"))
    if ("error" in result) return result.error
    const stored = await deps.store.getRun(result.trip.id, c.req.param("runId"))
    if (!stored) return c.json({ error: "run not found" }, 404)
    const run = settleStaleRun(stored)
    if (run.status === "running") return c.json({ run, applied: run.appliedSuggestionIds })
    // Re-read after the run: the review may have finished between loadTrip
    // and getRun, and the client stops polling on a terminal status.
    const trip = (await deps.store.get(result.trip.id)) ?? result.trip
    return c.json({
      run,
      trip: present(trip, result.access),
      applied: run.appliedSuggestionIds,
      ...(run.status === "error" ? { error: "enhancement_failed" as const, message: run.error } : {}),
    })
  })

  // Answers with the run as it ended: failed (nothing added), complete (it
  // finished first), or still running when this process could not stop it.
  trips.post("/:id/enhancements/:runId/cancel", async (c) => {
    const result = await loadTrip(c, c.req.param("id"), true)
    if ("error" in result) return result.error
    const tripId = result.trip.id
    const stored = await deps.store.getRun(tripId, c.req.param("runId"))
    if (!stored) return c.json({ error: "run not found" }, 404)
    const ended = stored.status === "running" && reviews ? await reviews.cancel(tripId, stored.id) : stored
    // Re-read: a review that finished first wrote its places onto the trip.
    const trip = (await deps.store.get(tripId)) ?? result.trip
    return c.json({ run: settleStaleRun(ended ?? stored), trip: present(trip, result.access) })
  })

  trips.post("/:id/enhancements/:runId/apply", async (c) => {
    const result = await loadTrip(c, c.req.param("id"), true)
    if ("error" in result) return result.error
    const body = applySuggestionsSchema.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: "invalid request", issues: body.error.issues }, 400)
    const tripId = result.trip.id
    const runId = c.req.param("runId")
    const userId = userIdOf(c)

    // Read the run, apply onto the fresh trip, record what landed: all under
    // one lock per run, so two clicks cannot both apply the same suggestion.
    return withLock(`apply:${runId}`, async () => {
      const stored = await deps.store.getRun(tripId, runId)
      if (!stored) return c.json({ error: "run not found" }, 404)
      const run = settleStaleRun(stored)
      if (run.status !== "complete") {
        return c.json({ error: "run_not_complete", message: "This AI review has not finished.", run }, 409)
      }
      let outcome: Omit<AppliedSuggestions, "trip"> = { applied: [], skipped: [], skipReasons: {} }
      const next = await mutate(tripId, (fresh) => {
        const { trip, ...result } = applySuggestions(fresh, run, body.data.suggestionIds)
        outcome = result
        return result.applied.length > 0 ? trip : fresh
      })
      if (!next) return c.json({ error: "trip not found" }, 404)
      const { applied, skipped, skipReasons } = outcome
      if (applied.length > 0) await recordApplied({ ...run, appliedSuggestionIds: [...run.appliedSuggestionIds, ...applied] })
      return c.json({ trip: present(next, accessFor(next, userId)), applied, skipped, skipReasons })
    })
  })


  const flights = deps.flightLookup !== undefined ? deps.flightLookup :
    config.aviationstackApiKey ? createFlightLookup(config.aviationstackApiKey) : null
  const flightLimit = createRateLimit({ windowMs: 10 * 60_000, max: 24, keyPrefix: "trips-flight", key: userOrClientKey })
  trips.post("/:id/flight-status", flightLimit, async c => {
    c.header("Cache-Control","private, no-store")
    const access = await loadTrip(c,c.req.param("id"))
    if ("error" in access) return access.error
    const parsed = z.object({
      dayId:z.string().max(256), itemId:z.string().max(256), date:z.string().length(10), number:z.string().max(7),
    }).strict().safeParse(await c.req.json().catch(()=>null))
    if (!parsed.success) return c.json({error:"Invalid flight"},400)
    const {dayId,itemId,date,number} = parsed.data
    const day = access.trip.days.find(d=>d.id===dayId)
    const item = day?.items.find(i=>i.id===itemId)
    const reservation = item?.reservation
    if (!day || !item || departureDate(day.date,planStarts(day.items)[day.items.indexOf(item)])!==date || item.status==="skipped" || reservation?.type.trim().toLowerCase()!=="flight" ||
        flightNumber(reservation.number)!==number) return c.json({error:"Flight changed. Reload the trip."},409)
    if (!inLiveWindow(date)) return c.json({reason:"outside"})
    if (!flights) return c.json({reason:"disabled"})
    try {
      return c.json(await flights({number,date,from:reservation.from,to:reservation.to}))
    } catch {
      return c.json({error:"Flight status unavailable"},503)
    }
  })

  const routes = deps.routes !== undefined ? deps.routes : config.googleMapsApiKey ? createGoogleRoutes(config.googleMapsApiKey) : null
  const directionsLimit = createRateLimit({ windowMs: 10 * 60_000, max: 30, keyPrefix: "trips-route", key: userOrClientKey })
  trips.post("/:id/route-check", directionsLimit, async c => {
    c.header("Cache-Control", "no-store")
    const access = await loadTrip(c, c.req.param("id"))
    if ("error" in access) return access.error
    const parsed = routeCheck.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: "Invalid directions" }, 400)
    const day = access.trip.days.find(d => d.id === parsed.data.dayId)
    if (!day) return c.json({ error: "Unknown day" }, 400)
    if (!routes) return c.json({ error: "Route lookup unavailable" }, 503)
    try {
      const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(9_000)])
      const route = await checkJourney(parsed.data, routes, day.timezone || access.trip.timezone, signal)
      return c.json({ route })
    } catch {
      return c.json({ error: "Route lookup unavailable" }, 503)
    }
  })

  // ── AI: concierge chat (SSE) ───────────────────────────────────────────

  trips.post("/:id/chat", chatLimit, async (c) => {
    const result = await loadTrip(c, c.req.param("id"))
    if ("error" in result) return result.error
    const body = tripChatRequestSchema.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: "invalid request", issues: body.error.issues }, 400)
    if (body.data.dayId && !result.trip.days.some((d) => d.id === body.data.dayId)) {
      return c.json({ error: "day not found" }, 404)
    }
    return streamTripChat(c, {
      trip: result.trip,
      prompt: body.data.prompt,
      dayId: body.data.dayId,
      messages: body.data.messages ?? [],
      location: body.data.location,
      geocode: deps.geocode,
    })
  })

  return trips
}
