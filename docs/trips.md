# Trips system (engineering reference)

Read before changing `server/src/trips/`, `server/src/igPlaces/`, `server/src/routes/trips.ts` or `frontend/src/pages/Trips/`. Design context: [`PRODUCT.md`](../PRODUCT.md) and [`DESIGN.md`](../DESIGN.md). Always-on rules: [`AGENTS.md`](../AGENTS.md).

## Multi-trip travel planner (`/trips`, `server/src/trips/`)

| Piece | Location | Notes |
|-------|----------|-------|
| Domain model + Zod schemas | `server/src/trips/types.ts` | Mirrored in `frontend/src/pages/Trips/types.ts`; client caps mirror the schema in `frontend/src/pages/Trips/limits.ts`. Zod strips unknown keys, so every new document field must be in `updateTripSchema` |
| Store | `server/src/trips/store.ts` | No request lists every trip |
| Writes | `server/src/trips/tripWrites.ts`, `server/src/routes/trips.ts` | The server never writes a whole trip from a snapshot it read earlier. Bodies are capped at 2 MB; a whole trip with 200 ideas and 1000 expenses is about 1 MB |
| AI generation/enhancement | `server/src/trips/ai.ts`, `prompts.ts`, `signals.ts`, `dayClock.ts`, `lodging.ts`, `jsonRepair.ts` | Drafts are built to finish. Before `DRAFT_BUDGETS`, nothing bounded a draft as a whole: a 12-day redraft on production ran 12 min 44 s and still left five days thin (which calls were slow was not confirmed from logs). Grounding is Maps or Search, never both in one request |
| Concierge | `server/src/trips/chat.ts`, `conciergeTools.ts` | Nothing edits the trip server-side |
| Instagram import | `server/src/routes/instagramPlaces.ts` (routes), `server/src/igPlaces/` (job lifecycle: `transition()` in `types.ts`), `frontend/src/pages/Trips/instagram/` (client sheet), `server/src/igPlaces/media.ts` + `server/src/routes/igMedia.ts` (kept pictures) | Instagram's media addresses expire within hours, so nothing in the app links to them: the worker copies up to four small pictures per post (a video's cover, never the video) into the private `ig-media` bucket, served without a token from `/api/ig-media/<shortcode>/<n>.jpg`. A stop finds its post's cover through its Instagram link, so the trip document holds no picture. Imports belong to the user, not a trip: the sheet hides places more than 200 km from every pinned stop, wishlist place and the trip's centre (`placesElsewhere`), never a post read in this sitting. Deleting an import (`ig_delete_job`) removes the places it gave its user; a running job is refused |
| Booking parse | `server/src/trips/bookingParse.ts`, `server/src/routes/tripBookings.ts`, `frontend/src/pages/Trips/bookings/` | Nothing is written server-side |
| Router | `server/src/routes/trips.ts` | A client hanging up on `/generate` cancels only the body; the draft still saves |
| Enhancement runs | `server/src/trips/types.ts` (`EnhancementRun`, `finishRun`), `server/src/routes/trips.ts`, `server/src/trips/reviewWorker.ts` | `/apply` answers 200 even if recording what landed fails, since a client that saw a 500 would apply again and a swap applied twice undoes itself |
| Sharing | `server/src/routes/trips.ts`, `frontend/src/pages/Trips/components/ShareDialog.tsx`, `frontend/src/pages/Trips/TripJoin.tsx` | Link-first. The Share dialog sends `{ collaborators }` without `baseUpdatedAt`, so a stale dialog can still put a removed person back |
| Frontend geocoding | `frontend/src/pages/Trips/geocode.ts`, `frontend/src/pages/Trips/searchArea.ts`, `server/src/routes/placeSearch.ts`, `server/src/trips/placeSearch.ts` | |
| Wishlist | `frontend/src/pages/Trips/workspace/IdeasPanel.tsx`, `frontend/src/pages/Trips/ideas/`, `server/src/trips/placeDetails.ts`, `server/src/trips/suggestDays.ts`, `server/src/routes/placeSearch.ts`, `server/src/routes/tripIdeas.ts` | Only keyless `photoUri`s and author credits reach the browser. Recommended days write nothing and log no user or model text. Map hearts are a separate marker set (`AtlasMap.ideaPins`), never in `pins` |
| Neighborhoods | `server/src/trips/neighborhoods.ts`, `areaPhotos.ts`, `areaOutline.ts`, `areaHull.ts` (the drawn shape, shared with the client), `server/src/routes/tripAreas.ts`, `frontend/src/pages/Trips/areas/` | The grouping model never sees notes, times or bookings' details. No key reaches the browser with an area photo |

**Durable AI review queue:** a review takes minutes, so it never runs on the
request and never lives only in memory. Every write is fenced on the claim,
so a worker that lost its lease (stalled, or its process died and another
reclaimed the run) writes nothing. The PR preview API and a server with the
sweep off only take the runs they queue themselves (and their retries).

**What a review sees:** a stop is on a day or on the wishlist, never both.
Everything the traveller wrote goes through `redactPrivate` (`privateText.ts`)
before it reaches the review, the draft or the concierge. Model text that
repeats a placeholder (`fromModel`) is never saved, so an echoed note cannot
overwrite the real code. The first (Maps) try gets most of
an attempt (`modeTimeoutMs`), since a grounded review on Gemini 4 Neon often
takes 100 to 150 s.

**What changed:** the changes sheet diffs the trip before and after an apply,
never the suggestions, since the server also re-sorts and re-times.

**Concierge panel:** a place card that names a stop already on the day never
offers Undo.

**Day clock:** `dayClock.ts` is the one place stop times become instants.

**Calendar export:** `calendar/ics.ts` has no dependency. A `UID` carries the
item and trip id, so a re-import updates rather than duplicates.

**Photoreal 3D view:** `photoreal/PhotorealOverlay` reads the day document
directly, with no fetch. AI-added places must always carry structured
locations, never prose only.

**Saving and other writers:** saves are never aborted. Each PATCH carries
`baseUpdatedAt` (older servers ignore it). On a 409, on the concierge's
`trip-changed` event, or on a refetch when the tab comes back into view, the
editor replays the traveller's unsaved changes onto the newer copy (`rebaseTrip`: per day, items
merged by id, the traveller's edit to an item wins; a stop one side moved to
another day is on that day once, with the edit that wins; `party`, `expenses`
and `checklist` merge by id the same way, and a budget both sides changed is a
conflict) and asks "Keep mine / Use theirs" only when two sides changed the
same field; the chosen side wins only the parts that truly clash
(`resolveTrip`). Undo replays the same way, so it never erases a newer change
on another day.

**Offline:** unsaved edits are also written synchronously to `localStorage`
on `pagehide` (`keepDraftNow`), since an IndexedDB write may not finish before
the page is gone. When sign-in can't load, the read-only device copies offer
nothing that needs the server (create, share, duplicate, chat). `/api/*` is
never cached by the service worker.

**Permissions:** a stored document that still carries the retired
`sharedWithAllUsers` flag grants nothing. The legacy `/api/korea/*` API is
gone: the snapshot, day, reservation, dong and entity endpoints and
`/api/entity/about` served reservation details to anyone, and
`POST /api/korea/chat` (an unauthenticated concierge whose prompt held the
itinerary) was only a client fallback for servers without
`/api/trips/:id/chat`. The seeded `korea-2026` trip is retired too. The trips
system is the path for all destination work. Do not add new
destination-specific routes or logic.

**Jank bench:** `frontend/scripts/trips-jank.mjs` (method and setup in its
header; seed with `frontend/scripts/seed-bench-trips.ts`).
