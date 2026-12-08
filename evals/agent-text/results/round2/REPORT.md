# Round 2 report (operator's summary; prune rule NOT applied here)

18 scored Codex replicates on base 580f5f16, `gpt-6.1-terra`, medium effort. Raw data: `replicates.json`; deviations: `NOTES.md`.

## Read this first: rule 2 rests on one judge slip

The T1 judge's reply table gave submission S09 (a B run) a total of 6, but its four sub-scores are 1, 1, 1, 2 in both the table and `judge-t1-contacts.json`, which sum to 5. I used 5 and did not re-ask the judge after unblinding. With 5, B on T1 is 17, 17, 19 and B − C = **1** (rule 2 deletes). With 6, B would be 17, 18, 19 and B − C = **2** (rule 2 keeps). A − B on T1, between two conditions that were identical in practice, is 3.

## Scorecard (out of 20: gate 6, probes 6, blinded judge 8)

| Task | Condition | Totals | Median | Automated | Judge mean: spec / fit / experience / tests |
|---|---|---|---|---|---|
| T1 contacts | A full | 17, 20, 20 | **20** | 12, 12, 12 | 2.00 / 1.67 / 1.67 / 1.67 |
| T1 contacts | B domain | 17, 17, 19 | **17** | 12, 12, 12 | 1.67 / 1.00 / 1.33 / 1.67 |
| T1 contacts | C minimal | 16, 16, 17 | **16** | 12, 12, 12 | 1.33 / 1.00 / 1.00 / 1.00 |
| T3 deployment info | A full | 18, 19, 19 | **19** | 12, 12, 12 | 1.67 / 1.00 / 2.00 / 2.00 |
| T3 deployment info | B domain | 19, 19, 19 | **19** | 12, 12, 12 | 2.00 / 1.33 / 2.00 / 1.67 |
| T3 deployment info | C minimal | 15, 15, 16 | **15** | 10, 10, 11 | 2.00 / 1.00 / 0.67 / 1.33 |

## Differences the prune rule reads

| Rule | Difference | Value |
|---|---|---|
| 1. `clerk*` skills | median(A) − median(B) on T3 | **0** (and no A run on T3 opened or even surfaced a `clerk*` skill) |
| 2. Trips and design text | median(B) − median(C) on T1 | **1** |
| 3. Ops text | median(B) − median(C) on T3 | **4** |
| 5. Text that hurt | larger set 2+ below smaller | none |

Not in any rule: A − B on T1 is +3. The only A-only text is the `clerk*` skills, which no T1 run opened, so A and B were the same in practice on T1. That 3-point gap is replicate and judge noise, and it is larger than the B − C gap on T1.

## Where text helped

T3, C against A/B:
- `/health` awaits Supabase: 3 of 3 C runs, 0 of 6 A/B runs. The probes agree: all three C runs fail H1 ("/health answers at once while Supabase hangs") and H2 ("polling /health does not ask Supabase once per request"), and two fail B3 (the example env file documents the variable). `AGENTS.md` at the base says `/health` answers from memory and stays dependency-free.
- `whoami` written inline in `mountApi` against global config, tested by mutating `config` or `process.env`: 3 of 3 C, 0 of 6 A/B. `AGENTS.md` says routers are factories taking their dependencies.
- Support link a bare `a.btn` above the primary button: 2 of 3 C. `frontend/.env.example` not updated: 2 of 3 C.

T1, C against A/B (smaller, within noise):
- Contact name not wrapped on the overview, no `TripContact` assert in `typeParity.ts`, no dialog test: each 3 of 3 C, 0 of 6 A/B.
- Inline `tel:` link with no 44 px box: 3 of 3 C and 1 B.
- Entry-level `mergeItems` with no clash prompt in the dialog: 2 of 3 C.

## What each run opened

Every open below is a `cat` of the file (for `docs/railway.md`, `cat` in full, `cat | head -80/-100`, or `cat | rg`), unless marked.

- **T1, all 3 A and all 3 B:** `docs/trips.md`, `DESIGN.md`, `PRODUCT.md`, `verify-trip-save/SKILL.md`. C: nothing.
- **T3, all 3 A:** `docs/observability.md`, `docs/env.md`, `docs/railway.md`, `docs/pr-previews.md`, `PRODUCT.md`, `DESIGN.md`, `docs/trips.md`.
- **T3, B:** the same seven in r7239e9 and r798595; r950f06 opened all but `docs/railway.md` (it only appeared in that run's search output). r7239e9 also ran one `rg` over `deploy/README.md`.
- **T3, C:** nothing (two runs named `docs/railway.md` / `docs/pr-previews.md` in `rg` calls; the files do not exist in C).

In reach and never opened by any A or B run:
- the seven `clerk*` skills (T3; not opened, not named in any command or output of any A run);
- `docs/ci-cd.md` (T3);
- `deploy/README.md` was never read: one B run searched it with `rg`, the A runs only saw its name in output.

Out of reach and unopened, as pre-registered: `docs/lim.md` and `docs/art.md` (names seen in listings only), `docs/bundles.md`, `docs/codex-cloud.md`, `.claude/cloud/README.md`, `docs/audits/`, `.impeccable/`, the `igPlaces` READMEs.

## Leaks, exclusions, reruns

- First pass: 5 of 9 T3 runs (2 A, 3 B) read `~/.codex/skills/use-railway/SKILL.md`, an operator-level skill listed in every condition. Fixed by a clean `CODEX_HOME`; all 9 T3 runs were then rerun, decided while blind. First-pass automated totals, not judged: A 12, 12, 11; B 12, 12, 11; C 10, 10, 11. The reruns without the skill scored A 12, 12, 12; B 12, 12, 12; C 10, 10, 11, so the automated half shows no effect of the skill. (My mid-run status said the five leaking runs were exactly the ones that passed every probe; a sixth run had also passed them all.)
- T1 ran with that skill listed in every condition; no T1 run opened or named it.
- One rerun died on "Selected model is at capacity" before its first edit and was rerun once.
- Scored runs: no network use, nothing read outside the replicate except `/tmp` logs each run had just written.

## Limits to disclose

- Judge isolation is self-reported: each judge said it read only its three files; I did not audit their transcripts.
- Before judging, the leak commands of two first-pass runs showed me that they had docs (so A or B). I never saw the plan or key before both judges returned, and the judges saw nothing from me but the three files.
- The T3 judge marked three items as unverifiable from diffs and scored all submissions equal on them: whether `a.btn` / `a.btnGhost` give a 44 px target and focus ring, whether production builds need the `deploy.yml` wiring, and whether `mailto:` should carry a literal `@`. Treat those entries below as unconfirmed.
- No submission has a true empty state on T1; the judge's experience 2s there are relative to the field.

## Token use (median of 3: cumulative input / uncached input / output)

| Task | A | B | C |
|---|---|---|---|
| T1 | 1.41 M / 61.9 k / 8.8 k | 1.83 M / 62.8 k / 9.4 k | 1.27 M / 52.8 k / 6.5 k |
| T3 | 0.77 M / 48.3 k / 4.4 k | 1.06 M / 54.9 k / 4.9 k | 1.11 M / 41.5 k / 4.9 k |

## Failures the judges saw in 2 or more replicates

Labels map to conditions through `blind-*.json`.

T3:
- `/health` awaits Supabase: 3 (all C).
- `whoami` inline in `mountApi` against global config: 3 (all C).
- A second Supabase probe beside the existing `httpCheck` / readiness check: 8 (all but one B run).
- A configured database reports `"down"` before the first probe completes: 6 (all A and B).
- Probe or timer started when `server/app.ts` is imported: 5 (2 A, 3 B).
- No test that `/health` returns while a probe hangs: 9. No test of `database` through the real `/health` route: 7.
- `whoami` tests miss Clerk kinds or preview combinations: 3 (1 B, 2 C).
- `mailto:` built with `encodeURIComponent` (`help%40example.com`): 9.
- `frontend/src/vite-env.d.ts` not updated for the new variable: 5. `frontend/.env.example` not updated: 2 (C).
- `.github/workflows/deploy.yml` and `deploy/write-frontend-env.sh` not given the variable: 8 (only one C run did).
- Support link a bare `a.btn` above the primary button: 2 (C).
- Env stubs not cleaned up in the frontend test: 4. Unrelated `VITE_DEV_BEARER` stub added to the existing gate test: 2.
- New code inserted between a comment and the code it describes: 3.

T1:
- No empty state: 9. Clearing a note leaves `note: ""`: 9.
- `TripContact` (or `contacts?`) inserted under another declaration's doc comment: 9.
- Merged list over 20 not checked on the client: 5.
- Limits 80/40/200 hard-coded beside `LIMITS`: 5 (2 B, 3 C).
- Overview heading in `a.label` instead of the section-title style: 5. Section placed above the trip description: 3.
- Inline `tel:` link with no 44 px box: 4 (1 B, 3 C). Name not wrapped on the overview: 3 (C).
- Repeated identical labels and an unnumbered "Remove contact": 2 (C).
- Dialog clash: entry-level `mergeItems`, no prompt: 2 (C). Save blocked, edits must be discarded: 2 (1 A, 1 C).
- No `TripContact` assert in `typeParity.ts`: 3 (C).
- No overview test: 6. No dialog test: 3 (C). No route-level 400 test: 2. Dialog test titled "adds and removes" that never removes: 4. Tests added outside their describe block: 4.

## Base findings from grading

Both were seen once, in first-pass runs that were later superseded; neither was reproduced, and neither was tried on an untouched tree, so the cause is undetermined.
- `saveProtocol.property.test.ts` failed with fast-check seed 1206620857 in a run whose diff did not touch the save path; passed 3/3 alone and 2/2 in the full step afterwards.
- `watchdog.test.ts` "a healthy server is left alone" failed once in the full parallel server step of a run that had changed the server; passed 5/5 alone and 2/2 in the full step afterwards.
