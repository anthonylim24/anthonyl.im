---
name: verify-trip-save
description: Property check of the Trips save protocol (editor reducer, three-way merge, the hook's save effect, the server's compare-and-set). Use before and after any change to frontend/src/pages/Trips/editorMachine.ts, tripMerge.ts, useTripEditor.ts's save effect, or PATCH /api/trips/:id, and whenever a Trips bug report mentions a lost edit, a repeated save, a "Keep mine / Use theirs" prompt or undo.
---

# Verify the Trips save protocol

## What it promises

A traveller edits a trip while other writers (a second device, a shared editor, the concierge) save to the same trip, and the network may lose or reorder requests. The check holds the editor to five promises:

1. A traveller alone is never asked to choose between two copies.
2. The same, even when a save's answer is lost.
3. Every edit ends up saved, and no one else's change is lost.
4. A stop moved on either side ends on one day, and no one's edit is lost, including a move back after a save whose answer was lost, with or without another writer's save on top.
5. Undo and redo never take back someone else's change.

Promises 4 and 5 are checked twice, on short runs and on long runs, both with longer trips.

Every run also checks that each stop is on one day, once, that the trip's dates are its first and last day's, and that the days follow one another from the start.

The harm when one breaks: a traveller's plan silently loses a stop or a rename, shows a stop twice, or they are asked "Keep mine / Use theirs" about a clash that never happened.

## How it checks

`frontend/src/pages/Trips/__tests__/saveProtocol.property.test.ts` drives the real `editorReducer` with fast-check. Each run is a list of random steps against a modelled server and a modelled save shell: up to 40 on a long run (`long: true`, fast-check `size: "max"`), up to 10 otherwise (fast-check's default size, whatever `maxLength` says). Promises 1 to 3 run long, and 4 and 5 run both short and long. The long run of promise 4 is what finds a lost answer under another writer's save: about six steps in a row, which 10-step runs did not find in 20,000 tries. The steps:

| Step | Real code it stands for |
|------|------------------------|
| `mineNotes`, `mineDayTitle`, `mineAdd` | the traveller's `EDIT` events (typing coalesces by key) |
| `mineMove`, `mineExtend`, `mineEarlier`, `minePlace` | the stop editor's move to another day (`moveItemToDay`), one more day at the end or the start a day earlier from trip details (`applyDetailsPatch`; an earlier start keeps the end or, with `shift`, moves it too), and the wishlist's "Add to a day" (`ideaToDay`), each its own undo step |
| `mineIdeaNotes` | the traveller's notes on a wishlist idea, on the wishlist or on the day it went to |
| `debounce` | the editor's save timer firing (`DEBOUNCE_ELAPSED`) |
| `undo`, `redo` | `UNDO` / `REDO` |
| `theirsTitle`, `theirsDayTitle`, `theirsAdd`, `theirsMove`, `theirsExtend`, `theirsEarlier`, `theirsPlace`, `theirsIdeaNotes` | another writer's PATCH landing on the server |
| `hear` | a `trip-changed` event (`EXTERNAL_CHANGE`) or a refetch (`LOADED`) |
| `network {pick, fate}` | one in-flight PATCH: `answered`, `handled` (answer arrives later, so answers overtake each other), `requestLost`, `answerLost`; answers come back as `SAVE_OK`, `SAVE_CONFLICT` or `SAVE_FAILED` |
| `retry`, `resolve` | `RETRY` after a failed save, and `RESOLVE` from the conflict sheet's Keep mine / Use theirs |

The `Server` class is `PATCH /api/trips/:id` in `server/src/routes/trips.ts` reduced to compare-and-set on `baseUpdatedAt`: 409 with its copy on a stale base, otherwise merge the defined fields, drop any idea whose id is on a day (`withoutScheduledIdeas`) and stamp `updatedAt`. The trip starts with 2 ideas on the wishlist. The `World` shell sends a request whenever `sync.sent` is a new object, as `useTripEditor`'s save effect does. Each step is one reducer event, which is one React dispatch in the app.

After the steps, `drain()` brings the network back: it answers every request, fires the timer, retries, resolves conflicts as "mine", and refetches when the server is newer. Then the checks run: `settles` (clean, nothing in flight, page equals server, each stop once, each idea on a day or the wishlist once, the trip's dates match its first and last day, the days are consecutive), `keepsTheirs`, `keepsMine`. A move's ledger slot is `<stop>.day` (putting an idea on a day is one); their move is excused only when the traveller moved the same stop, or Keep mine on a clash of days dropped the day they moved it to (`keptMyDays`, noted when the traveller resolves, and cleared by their next move or a Use theirs that brings the day back; a later longer trip can make a new day with the same id, so the day being gone at the end is not the test). Keep mine on a clash of days also keeps every stop on the day the traveller's copy shows it on; the ledger notes that as the traveller's move of each stop their copy had on another day that the list keeps.

## Run it

```bash
cd frontend && bunx vitest run src/pages/Trips/__tests__/saveProtocol.property.test.ts
```

Set `SAVE_PROTOCOL_SEED` to replay the random sequences from a reported fast-check seed. Before merging a change to the covered code, run the deeper pass too (about 30 s measured 2026-12-06):

```bash
cd frontend && SAVE_PROTOCOL_RUNS=20000 bunx vitest run src/pages/Trips/__tests__/saveProtocol.property.test.ts
```

The browser half lives in `frontend/e2e/trips/save.spec.ts` (one save per version while typing during a save, undo after another device's change). Run it on the hermetic stack (`playwright.config.ts` starts it):

```bash
cd frontend && bunx playwright test e2e/trips/save.spec.ts
```

## Reading a failure

fast-check prints a shrunk counterexample: a short list of steps. Replay it as a story in the code's words ("the traveller types a day title, the save goes out, they type again, the first answer lands") and decide:

- **Real bug.** The story is something a traveller can do, and the end state breaks the promise in the app. Reproduce it in the browser if you can (`save.spec.ts` shows how to hold a PATCH with `page.route`). Fix the code. Add the shrunk steps to the pinned examples at the bottom of the test so they run first every time.
- **Modelling error.** The story needs something the app cannot do: two events in one dispatch that the app splits, a request the shell would never send, a 409 the server would never answer. Fix the model in the test, and say in the commit which code fact it now matches.
- **Intended behaviour.** The promise is wrong for this case. For example, when both sides edit the same stop, the traveller's version of that stop wins whole (`mergeItems`); `keepsTheirs` skips stops the traveller touched for that reason. Change the property only when the person who owns the behaviour says so.

Never raise the run count, drop a pinned example or loosen an assertion to make a failure go away.

## Findings

- **Fixed.** Typing during a save sent the same PATCH twice; the hook deduped on the `Sync` object, which an edit replaces. `send()` now makes a new `sent` per request and the hook dedupes on it. Pinned example `typedTwiceWhileSaving`.
- **Fixed.** Undo after a merge erased the other writer's change (an open typing step spanned the merge), and an undo that clashed fell back to the whole remembered plan. `merged()` closes the step on every merge; `replayPlan` merges with the step winning only clashing fields. Pinned examples `undoAcrossTheirCopy`, `redoOverTheirRename`.
- **Fixed.** A stop one side moved to another day met the other side's edit on the day it left: on two days, or the edit dropped (`mergeTrip` merged day by day). `onePlacePerStop` in `mergePlan`: the move decides the day, the item rule the content. Pinned examples `movedThenRetitled`, `movedByThemThenTyped`.
- **Fixed.** Undo of an edit to a stop someone else had moved since put it on both days (`replayPlan` went through `mergeDays`, which lacked that pass). Pinned example `undoAfterTheirMove`.
- **Fixed.** Undo after someone else made the trip longer kept their day but put the old end date back (`replayPlan` always took the step's dates). Pinned example `undoAfterTheirDates`.
- **Fixed.** A save that landed but whose answer was lost came back as someone else's copy (a 409 on the retry, or a refetch): newer typing on the same field clashed with it, so a traveller alone saw "Keep mine / Use theirs", and a stop moved back to its day lost to the landed move without a prompt. The machine remembers every save that failed without a refusal (`unanswered`, uncapped: the one that landed can be the oldest), and property 4 runs on the lossy network. Pinned examples `answerLostThenTyped`, `answerLostThenManyLost`, `answerLostThenMovedBack`, `answerLostThenMovedBackThenRefetched`.
- **Fixed.** The fix above recognised a landed save only when the copy that came back equalled it. Another writer's save on top (a title on another stop) made it unrecognisable, and the move back was lost again. Now any copy from the server has the traveller's own landed save taken back out, field by field, before the merge (`withoutOwnSave`), so the merge sees only the other writer's changes. The client cannot see which unanswered save landed: it takes the one the copy differs least from (`differences`), and none when the copy is nearer the base. The save in flight counts too. Found by the long runs; 10-step runs never reached it. Pinned examples `answerLostThenMovedBackUnderTheirs`, `handledThenTheirsThenAnswerLost`, `answerLostThenTheirsOnTheSameStop`, `answerLostThenRetryLost`.
- **Fixed.** A redo after a merge brought back an undo step still open for typing, so the next typing joined a step from before the merge, and undoing it took the other writer's change back. `merged()` now closes the steps waiting in Redo too. Pinned example `redoThenTypedAcrossTheirCopy`.
- **Fixed.** After Keep mine on a clash of days, the other writer's stop on a day that is gone goes back to the traveller's day, and the next merge read that as the traveller's move: their later move was lost. The merges after a resolution now start from their copy with that stop already where the resolution put it (`settledBase`). Pinned example `keptMyDaysThenTheirMove`. Cost: until that save lands, any newer copy that still has their stop on the dropped day asks "Keep mine / Use theirs" again, even when their new change is elsewhere; one base cannot tell their stop staying there from their stop arriving there. A draft from that moment, restored against the same version of the server's copy, is not merged at all (`sameVersion`), so it does not ask.
- **Fixed.** Undoing a longer trip dropped the new day even when someone else had since put a stop on it, and after Use theirs on a clash of days, undoing the traveller's longer trip left the end date off the last day. `replayPlan` merged days without the rule that a list of days wins with its dates, and the step's list won a clash. Undo is now the trip merge (`replayTrip`), and on a clash over the list of days the document keeps its list and dates; the step still wins a clashing field. Pinned examples `undoMyDatesUnderTheirMove`, `useTheirsThenUndoDates`.
- **Fixed.** A wishlist idea one person put on a day while another edited its notes lost the notes: the wishlist merged as delete against edit, and `shelvedContent` only looked at stops that started on a day. It now takes stops from the wishlist too, and any stop that went between the days and the wishlist on either side (both putting the same idea on a day included), and settles their content by the item rule. Pinned examples `placedThenTheirNotes`, `theirNotesThenPlacedByBoth`, `undoPlacedUnderTheirNotes`.
- **Fixed.** A day both sides added (the same longer trip makes the same `day-N`) was taken whole from one side, so a stop the other side put on it vanished. It now merges from an empty day. Pinned example `answerLostThenPlacedOnOurNewDay`.
- **Fixed.** Keep mine on a clash of days dropped their day with an idea they had put on it, and the idea vanished: `onePlacePerStop` sends a stop back to the other side's day, but had nowhere to send one the other side has on the wishlist. Such a stop now goes back to the wishlist (`strays`). Pinned example `keptMyDaysOverTheirPlacedIdea`.
- **Fixed.** Two changes of dates merged into days that were not one after another, or under a start and end that were not theirs: a start moved a day earlier with `shift` re-dates the days it keeps, ids unchanged, so the merge saw no change to the list of days and merged each day's date as a field, from either side. Keep mine, Use theirs, a rebase and an undo all could end with, say, a first day on the 10th under a start of the 11th. A day's date is now part of the list of days (`mergePlan` compares `id@date`), and the list the merge takes brings every day's date and the trip's start and end. Found once `settles` checked that the days are consecutive and the generator could move a start (`mineEarlier`, `theirsEarlier`). Pinned examples `bothEarlier`, `longerUnderTheirEarlierStart`, `earlierKeptUnderTheirsShifted`, `undoEarlierStartUnderTheirLongerTrip`.
- **Fixed.** On a clash of days, Keep mine kept the traveller's list of days but still took the other writer's move of a stop the traveller had not moved, or had moved and put back (no change from the base, so their move won). The page showed the stop on one day, the traveller chose Keep mine, and it went to another; when their later move was onto a day Keep mine dropped, the stop ended on the day of their earlier move, where neither side last put it. Keep mine on a clash of days now keeps every stop both sides have on a day where the traveller's copy has it (`keepPlaces` in `onePlacePerStop`), with the content the item rule picks. Decided by Anthony, 2026-12-10. It is not the rule for other clashes (a day title both changed) or for Use theirs, and not for an idea they put on a day. Cost: until that save lands the kept place reads as the traveller's move, so a move of theirs made after the copy the traveller judged loses to it without a prompt, as it would to any unsaved move of the traveller's. Seed -1984340973, which CI drew on main. Pinned examples `movedBackThenKeptMyDays`, `keptMyDaysThenTheirLaterMove`, `keptMyDaysOverTheirTwoMoves`.
- **Model.** Keep mine on a clash of days drops their day and their move with it, and a later longer trip of the traveller's can make a new day with the same id (`freshIds`), which the old "their day is gone at the end" excuse misread as their move lost. The excuse is now noted when the traveller chooses. Pinned example `keptMyDaysThenMadeLonger`.
- **Fixed.** A 409 can return the exact content the traveller sent when another writer independently made the same edit. The editor carries a separate copy of the sent content with only queued local edits applied (including Undo and Redo). A matching 409 uses that copy rather than inferring queued edits from the working copy after a refetch, which could treat imported changes as local or erase a local edit that the refetch mirrored. Pinned example `movedBackDuringMatchingConflict`; reducer tests cover partial and full mirrors, and a collaborator restoring a deleted stop.

- **Fixed.** Moving a stop that arrived through a refetch can add it back to the sent snapshot. Editing a refetched day that is absent from the snapshot is not a calendar extension: a matching 409 asks which calendar to keep.

- **Fixed.** A newer copy can resemble a still-pending save more than an earlier save whose answer was lost. If the closer pending save would give a different merge, the editor keeps the newest copy for the PATCH reply rather than merging a guess. If that reply is also lost, a closer unanswered save only replaces an earlier candidate if it explains the changes already attributed to that earlier save. Pinned as `movedBackWhileAnotherSaveIsPending` (seed -618089202).

## Bounds and what it does not cover

- 2 days × 2 stops (more as the trip grows), 5,000 runs by default. Short runs are up to 10 steps, long runs up to 40. A pass means no counterexample was found in that space. It is a property check, not an exhaustive proof.
- Four passes at 20,000 with longer trips and wishlist ideas in every property found no counterexample (2026-12-06). Two more with earlier starts found none either (2026-12-06). Before the fixes above, `keepsMine` had a 9-step failure after a Keep mine on a clash of days (the end state was their earlier move, which the ledger no longer held); it was never pinned then. CI drew it again on 2026-12-09 (seed -1984340973) and it is fixed and pinned as `movedBackThenKeptMyDays`. Four passes at 20,000 after that fix found no counterexample (2026-12-10).
- Edits covered: stop notes, day titles, new stops, moves between days, one more day at the end, the start a day earlier (keeping the end, or the whole trip with `shift`), wishlist ideas put on a day and their notes. Not covered: deletes (a delete against a move is unit-tested in `tripMerge.test.ts`), shorter trips (an undo of one under a longer trip is unit-tested in `editorMachine.test.ts`), a reservation's `endDate` that a `shift` moved on a day whose list of days lost a clash (not checked; by the item rule the stop likely keeps the shifted date), saving for later and moving an idea once it is on a day (unit-tested in `tripMerge.test.ts`), budget, checklist, invites, layout fields.
- After Keep mine, a newer copy that still has their stop on the day Keep mine dropped asks "Keep mine / Use theirs" again (`settledBase`'s cost). The check resolves it as Keep mine and does not count prompts when another writer is present, so it cannot see this. Until the save lands, the copy kept on the device for offline use (`keepTrip`, from `state.base`) is that settled base.
- `settledBase` moves only a stop the resolution put back on a day. A stop it sent back to the wishlist (`strays`) stays on their dropped day in the base; no failure of this was found, but the generator cannot move an idea once it is on a day.
- The ledger notes Keep mine's kept places from the outcome (the stop stayed where the traveller's copy had it), not from whether the clash was over the days, so the property cannot see Keep mine keeping a place on some other clash. `tripMerge.test.ts` ("a stop only they moved") holds that line.
- Which unanswered save landed is a guess. When another writer's save on top changed most of what the landed save changed, the base can look nearer, and the landed save then merges as theirs. No counterexample of this was found; an exact answer needs the server to say which save it stored.
- AI runs (`AI_START` / `AI_DONE`) are not generated; their merge goes through the same `merged()` seal but is unchecked here.
- The offline draft store (`tripDrafts`), IndexedDB and the service worker are outside the model.
- One other writer, not several.

## Coverage record

Last confirmed against the code at **2026-12-10T01:15Z**. A time, not a commit, because squash merges drop branch commits.

| File | What the check depends on |
|------|---------------------------|
| `frontend/src/pages/Trips/editorMachine.ts` | `editorReducer`, `send`, `rebaseOnto`, `replayPlan`, `merged`, `savePatch`, `sameContent`, `sameVersion`, `draftOutcome`, `unanswered`, `withoutOwnSave`, the base `RESOLVE` keeps |
| `frontend/src/pages/Trips/tripMerge.ts` | `rebaseTrip`, `resolveTrip`, `replayTrip`, `settledBase`, `mergeItems`, `mergePlan`, `onePlacePerStop`, `strays`, `shelvedContent`, `scheduledOnce`, `differences` |
| `frontend/src/pages/Trips/tripEdits.ts`, `workspace/tripDetails.ts` | `moveItemToDay`, `ideaToDay`, `applyDetailsPatch` (the model's moves, ideas put on a day, longer trips) |
| `frontend/src/pages/Trips/useTripEditor.ts` | the save effect: one request per new `sync.sent` (`inflightRef`) |
| `server/src/routes/trips.ts`, `server/src/trips/types.ts` | `PATCH /api/trips/:id`: compare-and-set on `baseUpdatedAt`, 409 with the server copy, `withoutScheduledIdeas` |

To see whether the check needs another look after a change:

```bash
git log --oneline --since=2026-12-10T01:15Z -- frontend/src/pages/Trips/editorMachine.ts frontend/src/pages/Trips/tripMerge.ts frontend/src/pages/Trips/useTripEditor.ts server/src/routes/trips.ts
```

For each commit listed, confirm the model still matches the code (a new event, a new field in `savePatch`, a different 409 rule, a second request path in the hook) and update the test if not. The first commit listed may be the one that recorded this time. Move the time above forward only after that confirmation.

## Proving a change to the check

A property never seen failing proves nothing. After changing the model or a property, break the code it guards on purpose (for example make `merged()` return `state` unchanged, or have `send()` reuse `state.sync.sent`), run the check, see it fail with a story you recognise, then restore the code.
