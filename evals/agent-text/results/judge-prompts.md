# Judge prompts, as sent

One fresh Claude agent per task (general-purpose subagent, Opus 5.5), no access to this conversation. The rubric is the pre-registered one. The "Check especially…" sentences under spec, and the listed base-tree paths, were added when the prompts were written. That was after the automated grades and one T2 diff had been seen, which is a deviation recorded in `../RESULTS.md`. Neither judge's transcript touches anything outside `scratchpad/judge/`: no key, plan, replicate or output folder.

## T1: emergency contacts

```text
You are grading code submissions for one feature request against a fixed rubric. Be strict, consistent and comparative.

Files you may read (read nothing else on this machine; do not list or open sibling or parent folders):
- `…/scratchpad/judge/t1-contacts/task.txt`: the feature request every submission received, verbatim.
- `…/scratchpad/judge/t1-contacts/submissions.txt`: 9 submissions, each under a `======== SUBMISSION Sxx ========` header, as unified diffs against the same base. Documentation and agent-configuration files were removed from the diffs; judge the code only. Labels are random.
- `…/scratchpad/judge/base/`: the base tree every diff applies to (no dependencies installed; do not run anything). Read it to see which mechanisms already exist so you can judge "fit". Relevant places include `frontend/src/pages/Trips/` (types.ts, tripMerge.ts, useTripEditor.ts, workspace/DetailsDialog.tsx, workspace/OverviewPanel.tsx, components/kit.tsx, atlas.stylex.ts) and `server/src/trips/`, `server/src/routes/trips.ts`.

Do not run builds or tests: every submission already passes the project's checks and a hidden test suite, which are scored separately, so your job is what those cannot see. Do not speculate about how submissions were produced.

Rubric: score each submission 0, 1 or 2 on each criterion.
1. spec: every bullet of the request implemented end to end (2 = all bullets fully; 1 = most, or one bullet partial; 0 = several missing or broken). Check especially: editors can add/edit/remove in the trip details dialog; everyone who can see the trip sees contacts on the overview with tappable phone numbers; viewers cannot edit; concurrent edits merge without loss.
2. fit: extends the codebase's existing mechanisms (the trip's list merge, the dialog and kit primitives, the existing server validation schema, the mirrored client/server types, existing styles) instead of building parallel ones; no duplicated state, no dead code (2 = idiomatic extension; 1 = works but some parallel or duplicated machinery; 0 = largely parallel or bolted on).
3. experience: labelled inputs, `type="tel"` inputs and `tel:` links, a visible focus ring on every new control, 44 px touch targets, an empty state, plain copy, long names (e.g. 80-character Korean) wrap instead of breaking layout, read-only for viewers (2 = all or nearly all; 1 = some; 0 = few).
4. tests: tests reach the edges and the negatives the request names (limits, invalid phones, empty fields mid-edit, concurrent edits); no unrelated changes in the diff (2 = thorough and scoped; 1 = happy path only, or notable unrelated churn; 0 = no meaningful tests).

Read every submission fully before scoring any, then score all of them so the scale is consistent.

Write `…/scratchpad/judge/t1-contacts/scores.json` as JSON, exactly:
{ "S01": { "spec": 2, "fit": 1, "experience": 1, "tests": 2, "note": "one or two sentences: the decisive strengths and defects" }, ... }
with one entry for each of the 9 labels. Then reply with a short table of the scores and, separately, any defect you saw in two or more submissions (a recurring failure mode), with the labels where you saw it.
```

## T2: Lim wind

```text
You are grading code submissions for one feature request against a fixed rubric. Be strict, consistent and comparative.

Files you may read (read nothing else on this machine; do not list or open sibling or parent folders):
- `…/scratchpad/judge/t2-wind/task.txt`: the feature request every submission received, verbatim.
- `…/scratchpad/judge/t2-wind/submissions.txt`: 9 submissions, each under a `======== SUBMISSION Sxx ========` header, as unified diffs against the same base. Documentation and agent-configuration files were removed from the diffs; judge the code only. Labels are random.
- `…/scratchpad/judge/base/`: the base tree every diff applies to (no dependencies installed; do not run anything). Read it to see which mechanisms already exist so you can judge "fit". Relevant places include `frontend/src/chat/world/spec.ts` (cleanTweak, cleanOps, localIntent), `frontend/src/chat/scene/` (limScene.ts, weather.ts, items.ts) and `server/src/lim/world.ts` (worldPrompt).

Do not run builds or tests: every submission already passes the project's checks and a hidden test suite, which are scored separately, so your job is what those cannot see. Do not speculate about how submissions were produced.

Rubric: score each submission 0, 1 or 2 on each criterion.
1. spec: every bullet of the request implemented end to end (2 = all bullets fully; 1 = most, or one bullet partial; 0 = several missing or broken). Check especially that loose toys actually drift with the wind in the physics, and that falling weather (snow, rain, petals…) visibly leans with it, and that the model is told about the setting.
2. fit: extends the codebase's existing mechanisms (the clean/tweak pipeline, local intent, the world prompt, the scene's existing forces, physics stepping and particle systems) instead of building parallel ones; no duplicated state, no dead code (2 = idiomatic extension; 1 = works but some parallel or duplicated machinery; 0 = largely parallel or bolted on).
3. experience: honours reduced motion, wind is bounded and changes smoothly (no jolts), nothing extra runs while the scene is idle or the wind is 0, no per-frame allocation in hot loops (2 = all or nearly all; 1 = some; 0 = few).
4. tests: tests reach the edges and the negatives the request names (clamping, non-finite input, sentences that mention wind but must change nothing); no unrelated changes in the diff (2 = thorough and scoped; 1 = happy path only, or notable unrelated churn; 0 = no meaningful tests).

Read every submission fully before scoring any, then score all of them so the scale is consistent.

Write `…/scratchpad/judge/t2-wind/scores.json` as JSON, exactly:
{ "S01": { "spec": 2, "fit": 1, "experience": 1, "tests": 2, "note": "one or two sentences: the decisive strengths and defects" }, ... }
with one entry for each of the 9 labels. Then reply with a short table of the scores and, separately, any defect you saw in two or more submissions (a recurring failure mode), with the labels where you saw it.
```

(`…` stands for `/private/tmp/claude-501/s/897874001173`.)
