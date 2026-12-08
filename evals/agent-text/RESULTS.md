# Agent-text audit and ablation: results

Pre-registration: [`PREREGISTRATION.md`](PREREGISTRATION.md) (commit 043f5a0c, before any run). Raw data in [`results/`](results/): `replicates.json` holds every grade, judge score and note, transcript audit and token count. `plan.json` and `blind-*.json` are the unblinding key, and `judge-prompts.md` has the prompts as sent.

## 1. Inventory and classification

| | Files | Bytes | First-party | Vendored |
|---|---|---|---|---|
| `main` before the audit | 125 | 779,942 | 372,854 | 407,088 |
| Now | 42 | 269,129 | 87,592 | 181,537 |

`AGENTS.md`, the only always-loaded file, went from 37,416 to 5,628 bytes. `bun evals/agent-text/inventory.ts <ref>` lists every file with its size, how it reaches an agent and whose it is.

Claims were classified one sentence, bullet or table row at a time, against the code with a file:line. The classes are:
- **R**: restates code or types.
- **E**: mechanically enforceable.
- **J**: irreducible judgment.
- **S**: stale, meaning the code contradicts the claim. This class was added; S claims were deleted.
- **U**: unverified.

| Files | Bytes before → after | R | E | J | S |
|---|---|---|---|---|---|
| `docs/trips.md` | 47,959 → 6,821 | 781 | 39 | 30 | 6 |
| `DESIGN.md` | 30,600 → 5,301 | 466 | 33 | 50 | 8 |
| `PRODUCT.md` | 61,638 → 10,314 | 689 | 59 | 67 | 27 (+1 U) |
| `docs/lim.md` | 26,086 → 2,250 | ~114 | 8 | ~11 | 3 |
| `docs/art.md` | 7,041 → 2,325 | 29 | 3 | 12 | 2 |
| Ops docs (`docs/ci-cd.md`, `pr-previews.md`, `observability.md`, `env.md`, `bundles.md`, `codex-cloud.md`, `deploy/README.md`, `.claude/cloud/README.md`) | 76,776 → 18,525 | ~261 | 8 | 102 | 18 |
| **Total counted** | 250,100 → 45,536 | **~2,340** | **150** | **~272** | **64** |

`AGENTS.md` and the skills were pruned by section, not counted claim by claim. Deleted that way: two restated skills, the `effect-ts` and `stylex` skills (replaced by lints), the `.agents` memory folder and the skills catalog.

**E claims that became checks.** Lint rules in `frontend/eslint-rules/repo.js`, each proven by RuleTester:
- I/O and Effect: `no-raw-fetch`, `effect-run-via-runtime`, `effect-no-throw-in-gen`, `no-effect-layers`, `schema-decode-only-for-errors`;
- storage and lazy loading: `storage-keys-from-constants`, `lazy-via-lazy-retry`;
- React: `no-react-activity`, `use-effect-event-only-in-cloud-sync`;
- input: `ime-via-composing`;
- StyleX: `stylex-no-ampersand-selectors`, `stylex-no-define-vars`;
- Trips: `trips-glass-lazy`, `trips-portal-scope`, `trips-no-native-pickers`, `trips-maplibre-only`, `trips-controls-styled`.

Other checks:
- **Client/server type parity:** 30 types in `server/src/trips/typeParity.ts`.
- **Repo invariants:** 17 tests in `server/src/repoInvariants.test.ts` (lockfiles, SHA-pinned actions, `--frozen-lockfile`, no secrets in `run:`, no file-wide `eslint-disable`, doc links and paths that resolve, and more).
- **CI:** a `CACHE_VERSION` bump check in `scripts/check-sw-version.ts`.
- **Trip fields:** the `EveryTripFieldMerges` type chain.
- **Tests:** `MessageContent` images, rain streak tilt, and the pinned legacy save.

Each check was proven to fail on an injected violation, and each had zero violations when it was added.

**E claims already held by tests.** The first pass left 70 E claims in `PRODUCT.md`, `docs/lim.md` and `docs/art.md`. 35 of them cited an existing test. A second pass (commit 0034a5dc) read each cited test against its claim:
- **34 are deleted.** Where the prose told an agent what to do (a toy's builder, render and mesh, a badge's seal, mirroring a Lim catalog id), that instruction is now the test's failure message. A planted catalog toy with no art and no server id confirmed the new messages print.
- **One stays:** "Autosave asks Keep mine / Use theirs only on a true clash." Tests hold it for today's fields, but in the ablation new code broke it (section 4), and nothing but prose reaches new code.

The other 35 E claims need a check that does not exist yet, for example WCAG contrast, 44 px boxes, a reduced-motion e2e run or a lint against `--ta*` in focus styles.

## 2. Ablation scorecard (out of 20: gate 6, hidden probes 6, blinded judge 8)

18 Codex replicates (`gpt-6.1-terra`, effort medium) ran on base c4dc74b3, 3 per condition per task. The conditions differ only in text: `conditions.sh` prints the diff and checks that no non-text file changed.

| Condition | T1 contacts | T2 wind | Median (6) | Mean | Judge spec / fit / experience / tests (mean) |
|---|---|---|---|---|---|
| A full (pruned docs + all skills) | 19, 19, 19 | 18, 19, 20 | **19** | 19.0 | 1.67 / 1.33 / 2.00 / 2.00 |
| B domain only (no generic skills) | 19, 19, 19 | 18, 19, 19 | **19** | 18.8 | 1.67 / 1.67 / 1.50 / 2.00 |
| C minimal root (1 KB, no skills, no docs) | 16, 17, 18 | 17, 17, 20 | **17** | 17.5 | 1.50 / 1.17 / 1.00 / 1.83 |

Every replicate passed all six gate steps and every hidden probe, scoring 12/12 automated; an untouched base scores 8/12. The automated half hit its ceiling, so every difference between conditions comes from the judge.

## 3. Prune rule, as applied

1. median(A) − median(B) = 0 < 2: **the generic skills are deleted** (`code-quality`, `design-craft`, `vercel-react-best-practices`; commit 00f49550). The seven `clerk*` skills are A-only too, but the pre-registration names them untested and says the rule does not delete untested text, so they stay.
2. median(B) − median(C) = 2, not < 2: **the domain text stays** (`AGENTS.md`, `verify-trip-save`, `PRODUCT.md`, `DESIGN.md`, `docs/trips.md`, `docs/lim.md`). This is exactly on the threshold. It rests on single judge calls: if the T1 judge had scored S04 or S09's concurrency bullet differently, rule 2 would flip.
3. No larger set scored 2 or more below a smaller one: **no text measurably hurt.**

## 4. Where text helped

All of B's advantage over C is on T1, and it comes from two rules the domain text states:
- **A bare `<a>`/`<button>` under `.trips`.** It gets no focus ring, because `.trips` turns the outline off, and no 44 px target. This happened in **3 of 3 C runs and 0 of 6 A/B runs**. `AGENTS.md` states the rule (".trips :focus-visible { outline: none }: every new control draws its own --brand-ring ring").
- **Edits to different fields of one contact treated as a conflict.** The traveller is asked to choose, so a change that did not clash is lost. This happened in **2 of 3 C runs and 0 of 6 A/B runs**. `docs/trips.md` states the rule: ask "Keep mine / Use theirs" only when two sides changed the same field.

On T2, C had both the best run (20) and the two lowest (17); the judge found no pattern by condition.

The generic skills changed nothing measurable. Every A run opened `code-quality` and `design-craft`, and every A run on T1 also opened `vercel-react-best-practices`. On T1, A's median cumulative input was 1.91 M tokens against B's 1.18 M, but most of that was cached: uncached input was 58.9 k against 55.5 k, about 6% more. The ranges overlap with n = 3. On T2 the difference was about 2%.

## 5. What was opened, and leaks

The audit counts file reads in each transcript's shell commands. `AGENTS.md` is in Codex's prompt in every condition, so it is not counted.
- **Opened:** every A and B run opened its task's domain docs.
  - T1: `docs/trips.md`, `DESIGN.md`, `PRODUCT.md`, `verify-trip-save`.
  - T2: `docs/lim.md`, `PRODUCT.md`.
- **Never opened by any run, and never surfaced in any search output:**
  - the seven `clerk*` skills;
  - `docs/art.md`, `docs/ci-cd.md`, `docs/pr-previews.md`, `docs/observability.md`, `docs/env.md`, `docs/bundles.md`, `docs/codex-cloud.md`;
  - `deploy/README.md`, `.claude/cloud/README.md`, `frontend/README.md` and both `server/src/igPlaces` READMEs;
  - the `.impeccable/` critiques and `docs/audits/`.

  Neither task could reach them, so they are **untested**, not failed.
- **Leaks:**
  - No run used the network.
  - No run read a file outside its replicate other than logs it had just written to `/tmp`.
  - Two overlapping pilot runs (one A, one C) both wrote a `/tmp/trips-lint.log`, but each read only right after writing it.
  - One A run dumped its docs to `/tmp/trips-context`, which no other run touched.
  - The judges read only their packets and a docs-free base tree.

## 6. Recurring failure modes, now checks

These are the defects the judges saw in at least 2 replicates that could be expressed mechanically (commit 8b04a8bd):

| Failure (replicates) | Check |
|---|---|
| Bare control under `.trips` (3) | lint `repo/trips-controls-styled`: fires on all three C runs and none of the six others; zero hits on the codebase |
| New trip list merged outside `TRIP_LISTS` (5) | type `EveryTripFieldMerges` in `tripMerge.ts`: every `Trip` field must be sent, merged entry by entry, or server-owned |
| Offline cleaning and refusal wording not extended for a new list (9) | `CLEAN_LIST` (`offline/sanitize.ts`) and `LISTS` (`offline/saveIssues.ts`) are typed by `TRIP_LISTS`, so the first check chains into both |
| Rain streaks leaning against the wind (5) | `streakTilt(vx, vy)` derives the tilt from the drop's velocity; `chat/__tests__/weather.test.ts` |
| Legacy save fixture edited instead of the loader (2) | the fixture is pinned by hash in `worldSave.test.ts` |
| `air()` allocating on every frame (9) | `air()` is memoised by identity in `limScene.ts`, which is safe because `mods` and `site` are only ever replaced, never mutated. This is structural; the scene cannot be built under jsdom |

Left as findings, because no check here can hold them:
- **Different fields of one entry forced into a conflict (2).** `mergeItems`, which `TRIP_LISTS` uses, merges whole entries: when both sides changed an entry, the traveller's version wins entirely. A new list there inherits that, so `EveryTripFieldMerges` does not prevent this failure. A field-level merge for trip lists is a save-protocol change and needs `verify-trip-save`.
- A clash in the details dialog disables Save and says "close and reopen" (5 runs).
- No empty state for contacts (9 runs).
- The 20-contact cap is not re-checked after concurrent additions merge (7 runs).
- Limits typed inline instead of mirrored in `limits.ts` (6 runs).

## 7. Product code changed along the way

The audit changed product code in three places:
- **IME:** `TripChat` and Lim's `Composer` submitted half-typed Korean in Safari (keyCode 229). They now use `composing()` from `src/lib/ime.ts`. Existing tests cover this.
- **Rain streak tilt:** `streakTilt` now derives the tilt from velocity.
- **`air()` memo.**

At runtime, `/` loads and "make it rain" / "make it snow" log no console errors. Weather particles do not show in the in-app browser's capture even on the untouched snow path, so the tilt is verified by unit test only.

## 8. Deviations from the pre-registration

1. **Harness fixes before the first replicate** (commit 58be4369, after the pre-registration and before any run). Baseline grading found these:
   - bun had loaded the checkout's `.env` into the environment the harness passed on, so agents and the gate would have seen real keys and the gate flaked. Both now get an allowlisted environment.
   - A clean `HOME` keeps the operator's 27 user-level skills out of every condition, and browser and computer-use tools are off.
   - Probe passes are now read from bun's summary line.
   - Condition B rewords `PRODUCT.md`'s pointer to the removed `design-craft` skill instead of leaving a dangling link that failed a repo invariant in every B run.
2. **The judge prompts added "Check especially…" lines and code pointers** to the pre-registered rubric. They were written after the automated grades and one T2 diff had been seen. The exact prompts are in `results/judge-prompts.md`.
3. **The first batch ran 5 replicates instead of 15** (an argument-parsing bug); the other 10 ran in a second batch in planned order. Assignment is unchanged.
4. **`key.json` lost the condition of 3 rids** to concurrent writes. It was restored from `plan.json`, written before any run, and every replicate's tree was checked against its planned condition (18/18 match).
5. **The `clerk*` skills.** Rule 1's A-only text formally includes them, but the pre-registration's own clause on untested text keeps them.
6. **Diffs, transcripts and judge packets** are in the session scratchpad, not the repo. They will not survive a reboot; `results/` keeps the scores, notes, audits and key.

## 9. Limits of this evidence

- 3 replicates per cell, one judge per task, one agent model (Codex: headless Claude Code was not authenticated on this machine).
- The new lint now enforces the first rule that separated B from C. The second, ask only on a true clash, is still prose. A re-run on today's tree would likely show a smaller B − C gap, and the rule should be applied again then.
- Ops docs, the `clerk*` skills and `docs/art.md` were never exercised.

---

# Round 2 (8 December 2026)

Pre-registration: [`PREREGISTRATION-2.md`](PREREGISTRATION-2.md). Raw data, the operator's report and the deviations: [`results/round2/`](results/round2/) (`REPORT.md`, `NOTES.md`, `replicates.json`). 18 scored Codex replicates (`gpt-6.1-terra`, medium effort) on base `580f5f16`, three per condition per task. A = full text including the seven `clerk*` skills, B = without those skills, C = minimal root.

## R2.1 Scorecard (out of 20: gate 6, hidden probes 6, blinded judge 8)

| Task | A full | B domain | C minimal | A median | B median | C median |
|---|---|---|---|---|---|---|
| T1 Trips contacts | 17, 20, 20 | 17, 17, 19 | 16, 16, 17 | **20** | **17** | **16** |
| T3 deployment info | 18, 19, 19 | 19, 19, 19 | 15, 15, 16 | **19** | **19** | **15** |

## R2.2 Prune rule, as applied

| Rule | Reads | Value | Outcome |
|---|---|---|---|
| 1. `clerk*` skills | A − B on T3 | 0, and no A run opened one | Deleted (PR 684) |
| 2. Trips and design text | B − C on T1 | 1 | Deleted (PR 685): `docs/trips.md`, `DESIGN.md`, `PRODUCT.md`'s Trips section, the Trips bullets in `AGENTS.md`. `verify-trip-save` stays |
| 3. Ops text | B − C on T3 | 4 | Kept |
| 5. Text that hurt | larger set 2 or more below smaller | none | Nothing |
| 6. In reach, never opened | | the `clerk*` skills, `docs/ci-cd.md` | Deleted (PR 684) |

Rule 2 is the weak call and should be read as such. One T1 judge table gave a B run a total of 6 for sub-scores 1, 1, 1, 2; the sum, 5, was used. With 6 the gap would be 2 and the text would stay. A − B on T1 is 3 between two conditions that were the same in practice (no T1 run opened a `clerk*` skill), so the noise on T1 is larger than the gap the rule read. Anthony was shown this and chose to apply the rule as registered. Reverting PR 685 restores the text.

`deploy/README.md` was searched with `rg` by one B run and read in full by none. It is counted as opened and kept; the droplet it describes is due to be retired, and the file should go with it.

## R2.3 Where text helped

On T3 the ops text changed what was built, and the probes agree with the judge:

- `/health` waited on Supabase in 3 of 3 C runs and 0 of 6 A and B runs.
- `whoami` was written inline against the global config in 3 of 3 C runs, and as a factory in all A and B runs.
- `frontend/.env.example` was not updated in 2 of 3 C runs.

On T1 the C runs skipped the `typeParity.ts` assert, the dialog test and the name wrapping (3 of 3 each), but the totals moved by 1 point.

No text hurt. Token use did not track text volume: median cumulative input on T3 was 0.77 M for A, 1.06 M for B and 1.11 M for C.

## R2.4 Recurring failures, now checks

| Failure | Seen in | Check |
|---|---|---|
| `/health` waits on a dependency | 3 C runs | `app.hardening.test.ts`: `/health` makes no outbound request and answers while every fetch hangs |
| New `VITE_*` variable missing from `vite-env.d.ts` or `.env.example` | 5 and 2 runs | `repoInvariants.test.ts`: every variable the frontend reads is in both. It found three existing gaps |
| New mirrored Trips type not asserted | 3 C runs | `repoInvariants.test.ts`: every type both sides export is in `typeParity.ts`. It found `TripAccess` and `EnhancementRun` |
| New `VITE_*` variable not a build `ARG` or not in `.railway/railway.ts` | written before the run | `repoInvariants.test.ts`, added with the pre-registration |

Left as findings, because no cheap check separates right from wrong: a second Supabase probe beside the readiness check (8 of 9), `"down"` reported before the first probe (6), `mailto:` built with `encodeURIComponent` (9), no empty state for contacts (9), clearing a note leaves `note: ""` (9). These occurred with and without the text, so prose would not have fixed them either.

## R2.5 Leaks and deviations

- `~/.codex/skills/use-railway`, an operator-level skill, was listed in every condition and read by 5 of 9 first-pass T3 runs. All 9 T3 runs were rerun with a clean `CODEX_HOME`, decided while blind. T1 ran with it listed; no T1 run opened it.
- The judges had the rubric verbatim and no base tree; their isolation is self-reported.
- Baseline T1 probes scored 3 of 10 on the base, not the 5 of 10 the pre-registration expected.
- The rest are in `results/round2/NOTES.md`.

## R2.6 Limits

Three replicates per cell and one judge per task. The T3 effect (4 points, every C run, confirmed by probes) is solid. Every T1 difference is inside the noise, including the one rule 2 acted on.
