# Agent-text ablation: results

Pre-registration: [`PREREGISTRATION.md`](PREREGISTRATION.md) (commit 043f5a0c, before any run). Raw data: [`results/`](results/) (`replicates.json` has every grade, judge score and note, audit and token count; `plan.json` and `blind-*.json` are the unblinding key).

18 Codex replicates (`gpt-6.1-terra`, effort medium), 3 per condition per task, on base c4dc74b3. Conditions differ only in text (`conditions.sh` prints the diff and checks no non-text file changed).

## Scorecard (out of 20: gate 6 + hidden probes 6 + blinded judge 8)

| Condition | T1 contacts | T2 wind | Median (6) | Mean | Judge: spec / fit / experience / tests (mean) |
|---|---|---|---|---|---|
| A full (pruned docs + all skills) | 19, 19, 19 | 18, 19, 20 | **19** | 19.0 | 1.67 / 1.33 / 2.00 / 2.00 |
| B domain only (no generic skills) | 19, 19, 19 | 18, 19, 19 | **19** | 18.8 | 1.67 / 1.67 / 1.50 / 2.00 |
| C minimal root (1 KB, no skills, no docs) | 16, 17, 18 | 17, 17, 20 | **17** | 17.5 | 1.50 / 1.17 / 1.00 / 1.83 |

Every replicate passed all six gate steps and every hidden probe (12/12 automated; an untouched base scores 8/12). The automated half has a ceiling, so the whole difference between conditions came from the judge.

## Prune rule, as applied

1. median(A) − median(B) = 0 < 2: **the generic skills are deleted** (`code-quality`, `design-craft`, `vercel-react-best-practices`; commit 00f49550). The seven `clerk*` skills are A-only too, but the pre-registration names them untested and says the rule does not delete untested text, so they stay.
2. median(B) − median(C) = 2, not < 2: **the domain text stays** (`AGENTS.md`, `verify-trip-save`, `PRODUCT.md`, `DESIGN.md`, `docs/trips.md`, `docs/lim.md`). This is exactly on the threshold: one judge point on one C replicate would have flipped it.
3. No larger set scored 2 or more below a smaller one: **no text measurably hurt.**

## Where text helped

All of B's advantage over C is on T1 and on two concrete rules the domain text states:
- **A bare `<a>`/`<button>` under `.trips`** (no focus ring, since `.trips` turns the outline off; no 44 px target): **3 of 3 C runs, 0 of 6 A/B runs.**
- **Edits to different fields of one contact treated as a conflict** (so a change that did not clash is lost): **2 of 3 C runs, 0 of 6 A/B runs.**

On T2, C had both the best run (20) and the two lowest (17); the judge found no condition pattern there.

The generic skills changed nothing measurable. Every A run opened `code-quality` and `design-craft`, and every A T1 run also opened `vercel-react-best-practices`. On T1 that cost about 62% more input tokens (median 1.91 M vs 1.18 M for B), for an identical score.

## What was opened (transcript audit)

No run read outside its replicate or used the network (0 leaks in 18). `AGENTS.md` is in Codex's prompt in every condition, so "opened" counts only reads of other files.

- **Opened:** every A and B run opened its task's domain docs (`docs/trips.md`, `DESIGN.md`, `PRODUCT.md` and `verify-trip-save` for T1; `docs/lim.md` and `PRODUCT.md` for T2). C runs had no docs to open.
- **Never opened by any run:** the seven `clerk*` skills, `docs/art.md`, `docs/ci-cd.md`, `docs/pr-previews.md`, `docs/observability.md`, `docs/env.md`, `docs/bundles.md`, `docs/codex-cloud.md`, `deploy/README.md`, `.claude/cloud/README.md`, `frontend/README.md`, both `server/src/igPlaces` READMEs, the `.impeccable/` critiques and `docs/audits/`. No search output surfaced them either. None of the tasks could reach them; they are **untested**, not failed.

## Recurring failure modes, now checks

These are the judges' defects seen in at least 2 replicates and expressible mechanically (commit 8b04a8bd):

| Failure (replicates) | Check |
|---|---|
| Bare control under `.trips` (3) | lint `repo/trips-controls-styled`: fires on all three C runs and none of the six others; zero hits on the codebase |
| New trip list merged outside `TRIP_LISTS` (5) | type `EveryTripFieldMerges` in `tripMerge.ts`: every `Trip` field must be sent, merged entry by entry, or server-owned |
| Offline cleaning and refusal wording not extended for a new list (9) | `CLEAN_LIST` (`offline/sanitize.ts`) and `LISTS` (`offline/saveIssues.ts`) are typed by `TRIP_LISTS`, so the first check chains into both |
| Rain streaks leaning against the wind (5) | `streakTilt(vx, vy)` derives the tilt from the drop's velocity; `chat/__tests__/weather.test.ts` |
| Legacy save fixture edited instead of the loader (2) | the fixture is pinned by hash in `worldSave.test.ts` |
| `air()` allocating on every frame (9) | `air()` is memoised by identity in `limScene.ts` (structural; the scene cannot be built under jsdom) |

Left as findings because they are design calls, not mechanical:
- a clash in the details dialog disables Save and says "close and reopen" (5 runs);
- no empty state for contacts (9 runs);
- the 20-contact cap is not re-checked after concurrent additions merge (7 runs);
- limits typed inline rather than mirrored in `limits.ts` (6 runs).

## Deviations from the pre-registration

1. **Harness fixes before the first replicate** (commit 58be4369, after the pre-registration and before any run). Baseline grading found these:
   - bun had loaded the checkout's `.env` into the environment the harness passed on, so agents and the gate would have seen real keys and the gate flaked. Both now get an allowlisted environment.
   - A clean `HOME` keeps the operator's 27 user-level skills out of every condition, and browser and computer-use tools are off.
   - Probe passes are now read from bun's summary line.
   - Condition B rewords `PRODUCT.md`'s pointer to the removed `design-craft` skill instead of leaving a dangling link that failed a repo invariant in every B run.
2. **The first batch ran 5 replicates instead of 15** (an argument-parsing bug); the other 10 ran in a second batch in planned order. Assignment is unchanged.
3. **`key.json` lost the condition of 3 rids** to concurrent writes. It was restored from `plan.json`, written before any run, and every replicate's tree was checked against its planned condition (18/18 match).
4. **The `clerk*` skills.** Rule 1's A-only text formally includes them, but the pre-registration's own clause on untested text keeps them.

## Limits of this evidence

- 3 replicates per cell, one judge per task, one agent model (Codex: headless Claude Code was not authenticated on this machine). The B − C margin is exactly the threshold.
- The new checks enforce the two rules that separated B from C on T1. A re-run on today's tree would likely show a smaller B − C gap; the rule should be applied again then.
- Ops docs, the `clerk*` skills and `docs/art.md` were never exercised.

## Text inventory

| | Files | Bytes | First-party | Vendored |
|---|---|---|---|---|
| `main` before the audit | 125 | 779,942 | 372,854 | 407,088 |
| Now | 42 | 271,829 | 90,292 | 181,537 |

`AGENTS.md`, the only always-loaded file, went from 37,416 to 5,628 bytes. `bun evals/agent-text/inventory.ts <ref>` reproduces these numbers.
