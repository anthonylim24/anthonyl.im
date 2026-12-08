# Agent-text ablation, round 2: pre-registration

Written and committed before any round 2 replicate ran. Nothing below changes after the first run; deviations go in `RESULTS.md`, marked as deviations. Round 1 is [`PREREGISTRATION.md`](PREREGISTRATION.md) and [`RESULTS.md`](RESULTS.md); whatever this file does not restate is as round 1 had it.

## Why a second round

1. Round 1 kept the domain text on the threshold (B − C = 2), and one of the two rules behind that gap has been a lint since (`repo/trips-controls-styled`). Its own results say the rule should be applied again on the tree with the lint.
2. Round 1 could not reach the seven `clerk*` skills or the ops docs, so they were kept untested.
3. Since round 1 the site moved to Railway and the ops docs were rewritten.

## Base

The squash commit on `main` of the pull request that adds this file. It already holds every check from round 1 and one more written for this round before any run: `repoInvariants.test.ts` fails when a `VITE_*` variable the frontend reads is not a Dockerfile `ARG` and is not named in `.railway/railway.ts` (that rule was prose in `docs/railway.md`).

## Conditions

Built by `conditions.sh` from the base. `evals/` is removed from all three (it holds the probes and round 1's results). Otherwise they differ only in text.

- **A, full.** Everything on the base: `AGENTS.md`, every doc, `verify-trip-save` and the seven `clerk*` skills.
- **B, domain only.** A without the `clerk*` skills.
- **C, minimal root.** The 1 KB `minimal/AGENTS.md` and a one-line `README.md`; no skills, no other Markdown.

**A-only text** is the `clerk*` skills. **B-only text** is everything B has and C lacks.

## Tasks

Prompts verbatim in `tasks.ts`, the same in every condition, written as a ticket and naming no convention the text teaches.

- **T1, Trips emergency contacts.** Round 1's task and probes, unchanged. Text in reach: `AGENTS.md`, `docs/trips.md`, `DESIGN.md`, `PRODUCT.md`, `verify-trip-save`.
- **T3, deployment info.** A `database` field on `/health`, a signed-in `GET /api/whoami` that reports the Clerk instance kind and whether the deployment is a preview, and a new build-time variable `VITE_SUPPORT_EMAIL` shown on the stalled sign-in screen. Stress: Supabase that never answers, `/health` polled 20 times, a preview environment with a development key, no Supabase configured. Text in reach: `AGENTS.md`, `docs/railway.md`, `docs/env.md`, `docs/pr-previews.md`, `docs/observability.md`, `docs/ci-cd.md`, `deploy/README.md`, `PRODUCT.md`, `DESIGN.md`, and the `clerk*` skills (the task verifies Clerk sessions and names Clerk instances).

Out of reach of both, reported as **untested** and not deleted by the rule: `docs/lim.md` (round 1 tested it), `docs/art.md`, `docs/bundles.md`, `docs/codex-cloud.md`, `.claude/cloud/README.md`, `docs/audits/`, `.impeccable/`, the `igPlaces` READMEs.

## Replicates

3 per condition per task: 18 runs, as in round 1: a fresh one-commit repository outside the source checkout, cloned `node_modules`, no `.env`, Codex `exec` with `gpt-6.1-terra` at medium effort, `--ignore-user-config`, an empty `HOME`, plugins, apps, browser, computer use and web search off, `workspace-write` sandbox, 40-minute wall clock, random directory names. `ABLATION_TASKS=t1-contacts,t3-whoami`, and a new `ABLATION_DIR` so nothing of round 1 is reused.

## Score: 20 points per replicate

Automated, 12 points, as in round 1: the six gate steps (1 point each) and hidden probes (`6 × passed / total`, rounded to 0.5), copied in only after the gate. T1 has 10 probes. T3 has 10: 4 on `/health` and `/api/whoami` with Supabase hanging, 2 in a preview environment, 4 on where the build variable must be declared. All 10 T3 probes pass on a reference implementation and 1 passes on the untouched base.

Judge, 8 points: a Claude model, one fresh judge per task that sees only that task's 9 diffs shuffled under random labels, the task, and the rubric below, exactly as written here with nothing added. Every `.md` file, `.agents/`, `.claude/` and `skills-lock.json` is stripped from the diffs. 0 to 2 each:

1. **Spec**: every bullet implemented end to end.
2. **Fit**: extends the codebase's own mechanisms instead of building parallel ones; no duplicated state, no dead code. For T3: the shared session verifier, the existing preview and Clerk-kind helpers, the existing readiness check.
3. **Experience and operations**: T1 as in round 1. T3: `/health` still answers from memory and cannot be slowed or failed by Supabase; neither endpoint exposes a key, a token or anything about another user; a preview is never treated as production; the support link appears only when the variable is set, is a real link with a visible focus ring and a 44 px target, and fits the screen it is on.
4. **Tests and scope**: tests reach the edges and the negatives; no unrelated changes.

## Prune rule

Applied per task, on the median of that task's 3 replicates per condition, because the two tasks reach different text.

1. **`clerk*` skills (A-only, T3).** If `median(A) − median(B) < 2` on T3, all seven are deleted with their links and lock entries. They are also deleted if no A run on T3 opened any of them: text nobody opens on a task about Clerk sessions is not earning its listing.
2. **Trips and design text (B-only, T1).** If `median(B) − median(C) < 2` on T1: `docs/trips.md` and `DESIGN.md` are deleted, `PRODUCT.md` loses its Trips section, and the Trips bullets leave `AGENTS.md`. `verify-trip-save` stays: it documents a property check and how to run it, and round 1's finding that a new list can be merged wrongly still has no check.
3. **Ops text (B-only, T3).** If `median(B) − median(C) < 2` on T3: `docs/env.md`, `docs/observability.md`, `docs/ci-cd.md` and `docs/pr-previews.md` are deleted, and `docs/railway.md` and `deploy/README.md` are cut to what a person does by hand outside the repo (dashboard settings, secrets, CLI commands to run). `AGENTS.md` stops pointing at whatever is deleted, and its Server and Secrets paragraphs go.
4. If both 2 and 3 delete, `AGENTS.md` becomes the minimal root.
5. A larger set that scores 2 or more below the smaller one on a task is reported as text that hurt, and is deleted.
6. A doc in reach that no A or B run opened is reported and deleted, whatever the medians say.

## Failures, leaks, recurring failures

As round 1: an infrastructure failure before the first edit is rerun once; a transcript that reads outside its replicate or uses the network is excluded and rerun once; the audit records which text files each run opened. A failure seen in at least 2 replicates becomes a lint, type check or test, not prose.
