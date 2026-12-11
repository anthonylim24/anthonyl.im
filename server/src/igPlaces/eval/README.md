# igPlaces Eval Harness

Accuracy evaluation for the Instagram place extraction pipeline.

## Offline pipeline gate

```bash
IG_WORKER_ENABLED=false bun test server/src/igPlaces/eval/pipeline.test.ts
```

Runs 16 labeled synthetic replays through the real processor and bundle builder, with deterministic provider and storage fakes. The fixtures gate subject precision/recall, passing mentions, category, evidence, city and pin accuracy, correct-empty behavior, stage order, and exact provider call counts. Separate negative controls check that the scorer penalizes fabricated and duplicate venues, missing subjects, wrong cities and wrong branches; deadline tests assert that in-flight requests are canceled without saving. This suite runs in the regular Bun CI gate and needs no keys.

Inbox replays distinguish a valid empty from unavailable media and a provider
outage. A quick read that has media but finds nothing queues one full read on
the same job. The partial-caption reel replay finds one of two venues on the
quick read and both on the full read, with one additional download, video
analysis, geocode and enrichment. This is one synthetic example, not a
live quality baseline; a positive quick read still leaves the full read
up to the traveler. The Postgres suite checks that duplicate submissions and
stale workers cannot restart a quick pass or overwrite the full result.

The single- and multi-place publication evals compare blocking and deferred
busyness with 150 ms mock provider latency. They report elapsed time to the
job's first visible result and gate equality of the final places and provider
calls. An enrichment deadline must not retract an already published result.
The PGlite suite (`server/src/igPlaces/sharePlaces.pg.test.ts`) additionally
gates filter parity, lease recovery and pending shares. These are synthetic
comparisons, not production latency measurements.

## Opt-in live comparison

```bash
bun run server/src/igPlaces/eval/live.ts --live --pipeline=gemini --samples=1
bun run server/src/igPlaces/eval/live.ts --live --pipeline=groq --samples=1
```

Each command makes paid calls. It requires `GOOGLE_MAPS_API_KEY` and the selected provider's `GEMINI_API_KEY` or `GROQ_API_KEY`; Kakao is optional. Use the same authorized, labeled evidence directory for both runs (`--fixtures=<dir>`, default `fixtures/`). The runner reads caption, location tag and any recorded transcript/OCR/comments; it does not fetch posts or measure the scraper, media processing, queue, or persistence. Stdout is schema-versioned JSON with fixture hash, requested model, per-fixture scores, and extraction and total p50/p95 latency. Compare runs with the same fixture hash and sample count. The bundled directory has one fixture, too few for a representative quality or tail-latency claim; no live baseline has been recorded.

## Legacy Groq baseline

```bash
bun run server/src/igPlaces/eval/run.ts
```

Requires `GROQ_API_KEY` and `GOOGLE_MAPS_API_KEY` in your environment. `KAKAO_REST_API_KEY` is optional (falls back to Google-only geocoding). The harness extracts via Groq (`createExtractor({ groq })` in `eval/run.ts`); it does not call Gemini.

Prints a table of extraction precision/recall, category accuracy, and geo accuracy (within 100 m) per fixture, plus a TOTAL row.

## Regression contract

The TOTAL row must not drop more than **5 percentage points** vs the prior baseline on any of the four metrics (`ext-P`, `ext-R`, `cat`, `geo`). Record the baseline in this file after each intentional improvement.

**Baseline: TBD.** One fixture exists at `eval/fixtures/01-geotagged-cafe-seongsu/`. No scored baseline has been recorded — do not invent numbers.

| baseline | ext-P | ext-R | cat  | geo  |
|----------|-------|-------|------|------|
| TBD      | —     | —     | —    | —    |

## Adding a fixture

1. Capture post data: `bun run server/src/igPlaces/cli.ts <instagram-url> --dry-run`
2. Save the printed JSON as `fixtures/<NN>-<slug>/input.json`
3. Hand-label the expected places as `fixtures/<NN>-<slug>/expected.json` (see schema below)
4. Run `bun run server/src/igPlaces/eval/run.ts` to verify the scores look reasonable
5. Commit both files

### expected.json schema

```json
{
  "places": [
    {
      "name": "string (Korean or English, verbatim from post)",
      "is_subject": true,
      "category": "cafe | restaurant | bar | shopping | activity | hotel | landmark | other",
      "lat": 37.0000,
      "lng": 127.0000
    }
  ]
}
```

## Coverage targets

Aspirational checklist (not current coverage). Aim for ≥10 fixtures covering:
- Geotagged post, single cafe (fixture 01 — done)
- Untagged post, single restaurant — name-only geocoding
- Multi-place listicle ("Top 5 Seoul cafes")
- Silent reel — overlay text only (no audio/transcript)
- Audio-only mention — no text overlay, no location tag
- Mixed Korean/English code-switch caption
- Passing mention only (is_subject=false)
- No-place post (expected: empty `places` array)
- Carousel of N images — multi-frame OCR
- Busan side-street with ambiguous name
