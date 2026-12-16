# `igPlaces` — Instagram → Korea trip place extractor

## Prerequisites

- `brew install yt-dlp ffmpeg`
- Env vars in `.env`:
  - `BRIGHT_DATA_API_KEY`
  - `GEMINI_API_KEY` (optional — primary for skip-video / caption-only extract; also Whisper 429 fallback, last-resort text extract, and geocode-dispute resolve. Video/OCR path uses Groq + Vision when unset)
  - `GOOGLE_MAPS_API_KEY` (Places New API enabled)
  - `GOOGLE_VISION_API_KEY` (or reuse Maps key if Vision is enabled on the same project)
  - `KAKAO_REST_API_KEY` (optional)
  - `GROQ_API_KEY`
  - `CEREBRAS_API_KEY` (optional) — Cerebras Inference fallback used when Groq returns 429
    on the place extractor. Same `gpt-oss-120b` model, OpenAI-compatible API. Job logs
    show "Groq rate-limited; N/3 call(s) ran on Cerebras instead" when fallback fires.
  - `CLERK_SECRET_KEY`
  - `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`
- `IG_WORKER_ENABLED=true` (default) to run the worker
- `IG_WORKER_ENABLED=false` to skip the worker (useful in tests, CI)

## Architecture

Routes are mounted in `server/src/mountApi.ts`. The keys each stage needs are checked
in `server/src/config.ts`.

Gemini Decision 2 also accelerates two importer steps when `GEMINI_API_KEY` is set:
- **Zero-result backup gate**: when Gemini primary extraction returns 0 places (or after
  comments are fetched), Decision 2 checks whether the bundle names a specific venue or
  street address; at >= 0.90 `no_place` confidence it skips the redundant `gpt-oss-120b ×3`
  backup (and comment re-extraction), failing open on timeout (2 s) or error.
- **Geocode dispute front-runner**: when Google Places and Kakao Local disagree, Decision 2
  resolves clear single-candidate matches (>= 0.90 confidence) before falling back to
  Maps-grounded Gemini for ambiguous or both-wrong cases.

After geocoding and deduplication, Gemini Decision 2 checks places labeled `other` in one
request per post using their names and supporting quotes. A new category
requires a probability of at least 0.8. The importer keeps the original
categories on failure, timeout (two seconds) or missing Gemini key.

Geocoding and venue verification finish before places are saved and the import
is marked done. A separate worker classifies busyness from a durable lease on
each saved row, with a bounded number of attempts. If a finished import is
shared before classification, pending copies are also queued; classified
copies retain the original data. Unfiltered reads include places with unknown
busyness; `GET /extracted?busyness=…` matches only classified rows. The import
sheet doesn't display busyness; its existing completion poll shows the places
as soon as they're saved, and subsequent API reads see the classification.

Apply `20261212_ig_deferred_busyness.sql` before deploying the worker. Existing
rows are not backfilled by the queue. Traces include `instagram geocode` and
`instagram save` under the import, and `instagram busyness` under the separate
`instagram enrichment` trace.

## Kept pictures

`media.ts` copies a post's first pictures into the private `ig-media` storage
bucket (`supabase/migrations/20261208_ig_media_and_delete.sql`) and
`routes/igMedia.ts` serves them. A post read before this existed gets its
pictures the next time it is read again, once its stored addresses are over an
hour old (`createCachedPostLookup` in `wire.ts` then asks for a fresh scrape).

## Manual dry-run

```bash
bun run server/src/igPlaces/cli.ts https://www.instagram.com/p/ABC123
```

Runs the full pipeline against a real URL with real APIs. Prints structured
output. Does NOT touch Supabase.

## Tests

```bash
bun test server/src/igPlaces              # unit tests (all mocked)
bun run test:eval                         # accuracy eval against fixtures (server/src/igPlaces/eval)
```

## Submitting a real URL through the queue

```bash
curl -X POST https://anthonyl.im/api/instagram \
  -H "Authorization: Bearer $CLERK_JWT" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://www.instagram.com/p/ABC123"}'
```

Returns `202` and a job id. Poll `GET /jobs` (the caller's newest jobs) or the
`instagram_jobs` table for state.
`{"urls":[…]}` queues up to 50 posts at once. One user may send 10 requests
and queue 60 posts a minute; past either the answer is `429` with
`Retry-After`, and a paste over the post limit queues none of its posts and
spends none of the minute, so a smaller paste still fits.

## Dev shortcut: static bearer

For local testing without juggling short-lived Clerk JWTs, set:

```
IG_DEV_BEARER=any-long-random-string
IG_DEV_USER_ID=dev-user        # optional, default 'dev-user'
```

Then curl with that static string:

```bash
curl -X POST http://localhost:3000/api/instagram \
  -H "Authorization: Bearer $IG_DEV_BEARER" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://www.instagram.com/p/ABC123"}'
```

**Never set `IG_DEV_BEARER` in production.** When unset (the default in
prod), the endpoint requires a real Clerk JWT.
