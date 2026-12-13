import type { Context, Hono, Next } from "hono"
import { config } from "./config"
import { createClerkAuth, createPreviewClerkVerifier, verifyClerkOptional } from "./middleware/clerkAuth"
import { createRateLimit, userOrClientKey } from "./middleware/rateLimit"
import invokeRouter from "./routes/invoke"
import { createIgMediaRouter } from "./routes/igMedia"
import { createInstagramPlacesRouter } from "./routes/instagramPlaces"
import { createPlaceSearchRouter } from "./routes/placeSearch"
import { createTripsRouter } from "./routes/trips"
import { createGoogleGeocoder, createPhotonGeocoder, createTripsLlm } from "./trips/ai"
import { createGooglePlaceDetails } from "./trips/placeDetails"
import { createGooglePlaceTypeahead } from "./trips/placeSearch"
import { createTripReviewWorker, type ReviewWorker } from "./trips/reviewWorker"
import { getTripStore } from "./trips/store"
import { createTelemetryRouter } from "./observability"
import {
  deleteJobForUser,
  getQueue,
  igMediaStore,
  listExtractedPlaces,
  listIgPlaceDays,
  listJobsForUser,
  removeExtractedPlace,
  setIgPlaceDays,
} from "./igPlaces/wire"

const sseHeaders = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache",
  "X-Accel-Buffering": "no",
  Connection: "keep-alive",
} as const

async function streamHeaders(c: Context, next: Next) {
  for (const [key, value] of Object.entries(sseHeaders)) c.header(key, value)
  await next()
}

const auth = {
  secretKey: config.clerkSecretKey,
  verifyToken: config.clerkPreviewJwksUrl ? createPreviewClerkVerifier(config.clerkPreviewJwksUrl) : undefined,
  devBearer: config.igDevBearer,
  devUserId: config.igDevUserId,
}

const verifyAuth = (authHeader: string | undefined) => verifyClerkOptional(authHeader, auth)

/**
 * Every `/api/*` route, ending in the JSON 404. Mount a route that must come
 * ahead of that 404 (the agent session) before this. Starting the review
 * sweep and the Instagram worker stays with the caller, which follows
 * `config` (off in tests and in a Railway preview environment).
 */
export function mountApi(app: Hono): { reviewWorker: ReviewWorker | undefined } {
  app.use("/api/invoke/*", streamHeaders)
  app.use("/api/trips/:id/chat", streamHeaders)

  app.use("/api/invoke/*", createRateLimit({ windowMs: 60_000, max: 20, keyPrefix: "invoke" }))
  app.route("/api/invoke", invokeRouter)

  const store = getTripStore()
  // Gemini first, Groq as the last resort: its 8k-TPM tier still 413s on
  // whole-trip itineraries.
  const llm = createTripsLlm({ geminiApiKey: config.geminiApiKey, groqApiKey: config.groqApiKey })
  // No Maps key → keyless Photon (OpenStreetMap) so AI places still get coordinates.
  const geocode = config.googleMapsApiKey ? createGoogleGeocoder(config.googleMapsApiKey) : createPhotonGeocoder()
  const reviewWorker = llm ? createTripReviewWorker({ store, llm, geocode }) : undefined
  app.route(
    "/api/trips",
    createTripsRouter({
      store,
      rateLimit: {
        read: createRateLimit({ windowMs: 60_000, max: 240, keyPrefix: "trips-read", key: userOrClientKey }),
        write: createRateLimit({ windowMs: 60_000, max: 60, keyPrefix: "trips", key: userOrClientKey }),
      },
      verifyAuth,
      llm,
      geocode,
      reviewWorker,
    }),
  )

  // Type-ahead has its own bucket, so a search per pause in typing never
  // starves trip saves. Details answer with up to six photos, so a tighter one.
  app.route(
    "/api/places",
    createPlaceSearchRouter({
      search: config.googleMapsApiKey ? createGooglePlaceTypeahead(config.googleMapsApiKey) : null,
      rateLimit: createRateLimit({ windowMs: 60_000, max: 120, keyPrefix: "places", key: userOrClientKey }),
      details: config.googleMapsApiKey ? createGooglePlaceDetails(config.googleMapsApiKey) : null,
      detailsRateLimit: createRateLimit({ windowMs: 10 * 60_000, max: 60, keyPrefix: "place-details", key: userOrClientKey }),
      verifyAuth,
    }),
  )

  // Pictures kept from imported posts: public, like any image on the site.
  const igMedia = igMediaStore()
  if (igMedia) {
    app.use("/api/ig-media/*", createRateLimit({ windowMs: 60_000, max: 300, keyPrefix: "ig-media" }))
    app.route("/api/ig-media", createIgMediaRouter({ read: igMedia.read }))
  }

  // Public-key previews have no import queue or provider credentials.
  if (auth.secretKey || auth.devBearer) {
    app.use("/api/instagram/*", createClerkAuth(auth))
    app.route(
      "/api/instagram",
      createInstagramPlacesRouter({
        enqueue: (userId, url, opts) => getQueue().enqueue(userId, url, opts),
        listJobs: listJobsForUser,
        retryJob: (jobId, userId) => getQueue().retryJob(jobId, userId),
        reextractJob: (jobId, userId) => getQueue().reextractJob(jobId, userId),
        deleteJob: deleteJobForUser,
        listExtractedPlaces,
        listIgPlaceDays,
        setIgPlaceDays,
        removeExtractedPlace,
        enqueueRateLimit: createRateLimit({ windowMs: 60_000, max: 10, keyPrefix: "ig-enqueue", key: userOrClientKey }),
      }),
    )
  } else {
    // JSON, so the polling client sees why instead of the SPA shell.
    console.warn("[ig-places] CLERK_SECRET_KEY and IG_DEV_BEARER both missing; route will 503 with a JSON error")
    for (const path of ["/api/instagram", "/api/instagram/*"]) {
      app.all(path, (c) =>
        c.json(
          {
            error: "ig_places_not_configured",
            message: "Server is missing CLERK_SECRET_KEY (or IG_DEV_BEARER for dev). Set it and restart.",
          },
          503,
        ),
      )
    }
  }

  // Browser error beacon: a line in the server log per client-side failure.
  app.use("/api/telemetry", createRateLimit({ windowMs: 60_000, max: 30, keyPrefix: "telemetry" }))
  app.route("/api/telemetry", createTelemetryRouter())

  // An API path nobody serves is a JSON 404, never the SPA shell with a 200.
  app.all("/api/*", (c) => c.json({ error: "not_found" }, 404))

  return { reviewWorker }
}
