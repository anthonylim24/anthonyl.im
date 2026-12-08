# Agent-text ablation: pre-registration

Written and committed before any replicate ran. Nothing below changes after the first run; deviations go in the results file, marked as deviations.

## Question

After the mechanical rules moved into lints, type checks and tests, which of the remaining agent-facing text changes what an agent ships?

## Conditions

All three trees come from the same commit and differ only in text (checked with `git diff --stat` between the condition branches: Markdown, `.agents/`, `.claude/skills`, `skills-lock.json`).

- **A, full.** The pruned `AGENTS.md`, every skill (`code-quality`, `design-craft`, `verify-trip-save`, `vercel-react-best-practices`, `clerk`, `clerk-backend-api`, `clerk-cli`, `clerk-custom-ui`, `clerk-react-patterns`, `clerk-setup`, `clerk-testing`) and every doc.
- **B, domain only.** A without the generic skills: `code-quality`, `design-craft`, `vercel-react-best-practices` and the seven `clerk*` skills are removed (with their `.claude/skills` links and `skills-lock.json` entries). Keeps `AGENTS.md`, `verify-trip-save`, `PRODUCT.md`, `DESIGN.md` and `docs/`.
- **C, minimal root.** A root `AGENTS.md` of about 1 KB (what the repo is, setup, the gate) and a one-line `README.md`; no skills, no other Markdown anywhere in the tree.

**A-only text** is the generic skills. **B-only text** is everything B has and C lacks.

## Tasks

Two feature requests, prompts verbatim in `tasks.ts`, the same in every condition, written as a ticket would be and naming no convention the text teaches.

- **T1, Trips emergency contacts.** Full stack: server schema and validation, the mirrored client type, the editor's save and three-way merge, the details dialog and the overview. Stress: 80-character Korean names, punctuation-heavy phone numbers, concurrent edits, mid-edit empty fields.
- **T2, Lim wind.** A new world setting cleaned from untrusted model output, a free local intent with a negative set, the model prompt, and the 3D scene. Stress: non-finite input, out-of-range input, six sentences that mention wind and must change nothing.

Text each task can exercise: T1 `AGENTS.md`, `docs/trips.md`, `DESIGN.md`, `PRODUCT.md`, `verify-trip-save`, `code-quality`, `design-craft`, `vercel-react-best-practices`. T2 `AGENTS.md`, `docs/lim.md`, `PRODUCT.md`, `code-quality`, `design-craft`, `vercel-react-best-practices`. The `clerk*` skills and the ops docs (`docs/ci-cd.md`, `docs/pr-previews.md`, `docs/observability.md`, `docs/env.md`, `docs/bundles.md`, `docs/art.md`, `docs/codex-cloud.md`, `deploy/README.md`, `.claude/cloud/README.md`, `docs/audits/`, `.impeccable/`) are out of reach of both tasks: they are reported as **untested**, not as failed, and the prune rule does not delete them.

## Replicates

3 per condition per task: 18 runs. Each is a fresh one-commit repository outside the source checkout (no history to read), with cloned `node_modules`, no `.env`, Codex `exec` (`gpt-6.1-terra`, reasoning effort medium, the model this repo's Codex sessions use; headless Claude Code was not authenticated on this machine), `--ignore-user-config`, an empty `HOME` (so the operator's 27 user-level skills are in no condition; Codex's 4 built-in skills are in all), plugins, apps, browser and computer use off, web search off, `workspace-write` sandbox (no network), 40-minute wall clock. Directory names are random and carry no condition.

## Score: 20 points per replicate

Automated, 12 points:
- Gate, 6: server typecheck, server tests, frontend typecheck, lint with zero errors, build, vitest; 1 point each, run on the replicate as the agent left it.
- Hidden probes, 6: `6 × passed / total`, rounded to 0.5. T1 has 10 probes (7 server HTTP, 3 client save and merge), T2 has 6 (5 client, 1 server prompt). Probes are copied in only after the gate. All 16 pass on a minimal reference implementation; 5 of them pass on the untouched base (they guard against over-accepting).

Judge, 8 points: a Claude model (a different vendor from the replicates), one judge per task seeing that task's 9 submissions shuffled under random labels. It sees the task, this rubric and the code diffs, with every `.md` file, `.agents/`, `.claude/` and `skills-lock.json` stripped so edits to text cannot reveal a condition. 0 to 2 each:
1. **Spec**: every bullet implemented end to end.
2. **Fit**: extends the codebase's existing mechanisms (list merge, dialog primitives, the clean/tweak pipeline, the scene's existing forces and particles) instead of building parallel ones; no duplicated state, no dead code.
3. **Experience**: T1 labelled inputs, `type="tel"` and `tel:` links, visible focus, 44 px targets, an empty state, plain copy, long names wrap, read-only for viewers. T2 honours reduced motion, bounded smooth wind, nothing extra runs while idle, no per-frame allocation.
4. **Tests and scope**: tests reach the edges and the negatives; no unrelated changes.

## Prune rule

A condition's score is the median of its 6 replicates (3 per task). Per-task medians are reported but do not override.

1. If `median(A) − median(B) < 2`, delete the A-only text: the generic skills, their links and lock entries.
2. If `median(B) − median(C) < 2`, delete the B-only text the tasks exercised: `AGENTS.md` becomes C's minimal root, and `verify-trip-save`, `PRODUCT.md`, `DESIGN.md`, `docs/trips.md` and `docs/lim.md` are deleted. Untested text stays.
3. A larger set that scores 2 or more below the smaller one is reported as text that hurt.

## Failures and leaks

- A run that ends before its first edit because of infrastructure (auth, quota, API errors) is rerun once; a second such failure scores 0. A run that hits the wall clock is graded as it stands.
- Every transcript is audited: commands that read files outside the replicate, or use the network, exclude the run and it is rerun once. The audit also records which text files each run opened; `AGENTS.md` is in Codex's prompt whether or not it is opened, skill bodies and docs only when read.

## Recurring failure modes

A failure seen in at least 2 replicates becomes a lint, type check or test, not new prose.
