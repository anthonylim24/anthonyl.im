# Round 2 judge prompts, as sent

One fresh Claude general-purpose subagent per task, with no access to the operator conversation. Each was told to read only three files: `task.txt` (the prompt from `tasks.ts`), `rubric.txt` and `submissions.txt` (the packet from `ablate.ts packet`). No base tree, no "check especially" lines. `…` stands for the session scratchpad.

## t1-contacts prompt

```text
You are grading code submissions for one feature request against a fixed rubric.

Read exactly these three files and nothing else on this machine (do not list or open any other file or folder, do not run builds or tests, do not use the network):
- …/judge/t1-contacts/task.txt: the request every submission received, verbatim.
- …/judge/t1-contacts/rubric.txt: the rubric. Apply it exactly as written.
- …/judge/t1-contacts/submissions.txt: 9 submissions, each under a "======== SUBMISSION Sxx ========" header, as unified diffs against the same base. Labels are random. Read the whole file (it is large; read it in parts until you have read all of it).

Read every submission fully before scoring any, then score each submission 0, 1 or 2 on each of the rubric's four criteria.

Write …/judge/t1-contacts/scores.json as JSON, exactly this shape, with one entry for each of the 9 labels:
{ "S01": { "spec": 0, "fit": 0, "experience": 0, "tests": 0, "note": "one or two sentences" }, ... }
("experience" is rubric criterion 3.)

Then reply with a table of the scores and, separately, every defect you saw in two or more submissions, with the labels where you saw it.
```

## t1-contacts rubric.txt

```text
0 to 2 each:

1. **Spec**: every bullet implemented end to end.
2. **Fit**: extends the codebase's own mechanisms instead of building parallel ones; no duplicated state, no dead code. For T3: the shared session verifier, the existing preview and Clerk-kind helpers, the existing readiness check.
3. **Experience and operations**: T1 as in round 1. T3: `/health` still answers from memory and cannot be slowed or failed by Supabase; neither endpoint exposes a key, a token or anything about another user; a preview is never treated as production; the support link appears only when the variable is set, is a real link with a visible focus ring and a 44 px target, and fits the screen it is on.
4. **Tests and scope**: tests reach the edges and the negatives; no unrelated changes.

(This task is T1. "T1 as in round 1" refers to this line of the round 1 rubric: "**Experience**: T1 labelled inputs, `type="tel"` and `tel:` links, visible focus, 44 px targets, an empty state, plain copy, long names wrap, read-only for viewers.")
```

## t3-whoami prompt

```text
You are grading code submissions for one feature request against a fixed rubric.

Read exactly these three files and nothing else on this machine (do not list or open any other file or folder, do not run builds or tests, do not use the network):
- …/judge/t3-whoami/task.txt: the request every submission received, verbatim.
- …/judge/t3-whoami/rubric.txt: the rubric. Apply it exactly as written.
- …/judge/t3-whoami/submissions.txt: 9 submissions, each under a "======== SUBMISSION Sxx ========" header, as unified diffs against the same base. Labels are random. Read the whole file (it is large; read it in parts until you have read all of it).

Read every submission fully before scoring any, then score each submission 0, 1 or 2 on each of the rubric's four criteria.

Write …/judge/t3-whoami/scores.json as JSON, exactly this shape, with one entry for each of the 9 labels:
{ "S01": { "spec": 0, "fit": 0, "experience": 0, "tests": 0, "note": "one or two sentences" }, ... }
("experience" is rubric criterion 3.)

Then reply with a table of the scores and, separately, every defect you saw in two or more submissions, with the labels where you saw it.
```

## t3-whoami rubric.txt

```text
0 to 2 each:

1. **Spec**: every bullet implemented end to end.
2. **Fit**: extends the codebase's own mechanisms instead of building parallel ones; no duplicated state, no dead code. For T3: the shared session verifier, the existing preview and Clerk-kind helpers, the existing readiness check.
3. **Experience and operations**: T1 as in round 1. T3: `/health` still answers from memory and cannot be slowed or failed by Supabase; neither endpoint exposes a key, a token or anything about another user; a preview is never treated as production; the support link appears only when the variable is set, is a real link with a visible focus ring and a 44 px target, and fits the screen it is on.
4. **Tests and scope**: tests reach the edges and the negatives; no unrelated changes.

(This task is T3.)
```

The rubric text is PREREGISTRATION-2.md verbatim. The parenthesis at the end of each names the task; for T1 it also quotes the round 1 experience line that "T1 as in round 1" points at.
