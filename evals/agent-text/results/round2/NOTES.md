# Round 2: run notes and deviations

Base 580f5f1639f0da697ec4127af03d498712e69ee6, Codex CLI 0.160.0, `gpt-6.1-terra`, effort medium, ChatGPT login. Run 2026-12-08 UTC. Scores, audits and tokens: `replicates.json` (its `notScored` list holds every run that was set aside).

## Deviations

1. **Operator skill in every condition (harness fix, env only).** The harness kept the real `CODEX_HOME` for auth, and `~/.codex/skills/use-railway` (installed 2026-12-07) was therefore listed in every run's prompt. 5 of the 9 first-pass T3 runs read its `SKILL.md` (2 A, 3 B, 0 C). The harness's own leak regex missed it (it only knows `/Users/*/Projects`). Fix: `CODEX_HOME` set to a directory holding only a symlink to `auth.json`; a probe run then listed only Codex's 4 built-in skills. `ablate.ts` is unchanged.
2. **All 9 T3 replicates rerun under the clean `CODEX_HOME`** (same rids, same planned conditions), decided while blind: the 5 that read the skill by the leak rule, the other 4 because they had it listed (coordinator's call, beyond the literal rule). First-pass T3 automated grades are kept in `notScored` and were not judged.
3. **T1 ran with `use-railway` listed** in every condition; no T1 transcript opened or named it.
4. **One infrastructure failure.** The rerun of r04f5fa ended before its first edit ("Selected model is at capacity"); rerun once per the rule, and that run is the scored one.
5. **`key.json` race again** (round 1 deviation 4): 4 entries were restored from `plan.json` by script before the first packet, without the operator reading either file.
6. **Baseline.** Untouched A: gate 6/6 on both tasks; T3 probes 1/10; T1 probes 3/10 (8/12 automated, as round 1; the "5 of 16" in round 1 counted both of its tasks). `repoInvariants.test.ts` passes on untouched B and C.
7. **Two gate failures in first-pass T3 runs, both superseded by the reruns:** r04f5fa `watchdog.test.ts` "a healthy server is left alone" failed once in the full parallel server run and passed 5/5 alone and 2/2 in the full step; r7239e9 `saveProtocol.property.test.ts` failed with fast-check seed 1206620857 ("long runs: a moved stop ends on one day and no edit is lost": `day on s00 is one side's latest: expected [ 'day-0', 'day-3' ] to include 'day-1'`) in a run that did not touch the save path, and passed 3/3 alone and 2/2 in the full step. Neither was reproduced or tried on an untouched tree; cause undetermined.
8. **Judge.** Rubric verbatim, no base tree (round 1's judges had one). The T1 judge's reply table gives S09 a total of 6; its sub-scores (1, 1, 1, 2) sum to 5, and 5 is used. This decides rule 2: with 5, B − C on T1 is 1; with 6 it would be 2.
9. **`conditions.sh` force-moved the shared refs** `ablation/A|B|C` in the main repository (before: c4dc74b3, bbe539c0, 5f16dc67; now e742d151, 2b0a095e, d67a6923).

## Transcript audit

`ablate.ts audit` plus a wider pass over raw events (absolute paths outside the replicate; text paths in commands and in command output). Scored runs: no network use, no path outside the replicate except `/tmp` logs the run had just written. Text opened is in `replicates.json` (`openedInCommands`; `namedInOutputOnly` is text that only appeared in search or listing output). C's "opens" on T3 are `rg` calls naming doc files that do not exist in C.
