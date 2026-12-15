# Trips hill climb

## Atlas UI · Phase 1

- UI iteration counter — 4. Consecutive failed iterations — 0.
- Latest surface rubric — navigation 87/100 (23/20/18/12/14), creation 97/100 (hierarchy 25/25, craft 24/25, information 19/20, ergonomics 15/15, health 14/15). Library scored 95/100 (23/24/20/14/14).
- Legacy surfaces remaining — day editor and itinerary, map tools, overlays, sharing, print and recap. Orbit keeps its own direction.

### UI iteration log

- 001 · Library and shell. The original globe hid phone search and desktop dates. With the same three trips, one complete postcard fits at 390 × 844 and three dates fit at 1280 × 800. Proportional dates cost hierarchy in review, so the final pass uses tabular Fragment Mono. Long names still take extra rows. Browser lint covers Atlas chrome and content, excluding third-party controls and map internals.
- 70 (18/22/12/8/10) → 95 (+25). Blind judge in hierarchy, craft, information and ergonomics order — main 7/9/6/5, prototype 9/8/9/8, postcards 9/10/10/10. Engineering credit reflects the new four-state Playwright gate and focus checks.
- Principles applied — Redesign from First Principles put navigation beside the globe. Subtract Before You Add removed raised card shells. Build the Lever turned clipping, contrast, token, focus and loading checks into browser assertions.
- Verify at root with `bun run typecheck:server` and `IG_WORKER_ENABLED=false bun test --parallel --bail server/src`. In frontend run `bun run typecheck`, `bun run lint`, `bun run build`, `bun run test:run` and `E2E_BASE_URL=http://127.0.0.1:5173 bun run e2e e2e/trips/atlas-ui.spec.ts --workers=2` against the local test stack.

- 002 · Creation. The original phone form split duration choices across rows and pushed the draft switch offscreen. At 390 × 844 the default form fits through Create trip. With reduced motion, Chromium measured equal space above and below the draft choice at both sizes. A saved five-day Lisbon and Paris trip reopened from the library.
- Creation 76 (20/20/14/10/12) → 95 (+19). Second blind judge — original 8/8/7/7, first draft 10/8/9/10, revised 10/9/9/10. The review preceded the spacing adjustment. The day count repeats the five-day preset to keep the date summary consistent across custom and preset ranges. Browser lint samples app surfaces and checks marker geometry separately from map imagery.
- Principles applied — Redesign from First Principles put the globe beside the question. Subtract Before You Add removed the raised AI panel and thumbnail labels. Build the Lever added a two-city browser check for clipped or obscured pins.
- Repeat the server and frontend gates above with `bun run test:run --maxWorkers=5`. In frontend against the local memory stack run `PORT=3000 E2E_BASE_URL=http://127.0.0.1:5173 bun run e2e e2e/trips/atlas-ui.spec.ts e2e/trips/index-create.spec.ts --workers=2 --max-failures=2`.

- 003 · Creation refinement. The previous sticky actions obscured Pace. Actions now follow the brief, with progress kept visible during submission. Matching numbers link stops to pins across both widths. Free text stays unmarked. The date heading gives the year when needed.
- Creation 95 → 97 (+2). Craft gains one point for consistent stop symbols and single-choice underlines. Information gains one for dropping duplicate counts and thumbnail labels. The small map still needs room for credits, long names wrap and browser checks sample a limited set of routes. The next target is the editor.
- Blind review across 18 captures preferred the numbered draft (10/9/9/9). A fresh comparison after adding desktop numbering and the year favored the revision (9/10/10/9) over the merged form (8/8/7/7). The judge flagged the solid Pace selection. The final version uses an underline for Pace and tint for multiple interests.
- Principles applied — Gestalt proximity keeps labels close to answers. Similarity links mapped stops across the postcard. Subtract Before You Add removed the eyebrow, decorative icons and repeated count. Build the Lever added browser checks for matching numbers, expanded credits, focus recovery and unobstructed Pace choices.
- Repeat the root and frontend gates in 001 with `bun run test:run --maxWorkers=5`. In frontend run `PORT=3000 E2E_BASE_URL=http://127.0.0.1:5173 bun run e2e e2e/trips --workers=2 --retries=2` against the memory stack (121 passed immediately, four on retry). The skipped Wallet case requires the isolated stack. Run `bun run e2e e2e/trips/orbit.spec.ts:259 e2e/trips/orbit.spec.ts:350 --workers=1 --retries=2` there.

- Final serial check including the four retries passed all 28 on the first attempt. Run `PORT=3000 E2E_BASE_URL=http://127.0.0.1:5173 bun run e2e e2e/trips/atlas-ui.spec.ts e2e/trips/index-create.spec.ts e2e/trips/itinerary.spec.ts:78 e2e/trips/save.spec.ts e2e/trips/share-export.spec.ts:534 e2e/trips/orbit.spec.ts:9 --workers=1`.

- Review added two checks for Paris, Versailles and Lisbon. All 30 passed serially. Rechecking the final badge positions catches collisions after neighboring rows move, as on Cascais, Lisbon, Nazaré and Mafra. The fallback route connects those final centers. All seven Atlas browser tests and 4,288 frontend tests passed after that fix.

- 004 · Subtraction pass. Gestalt proximity groups the dates and actions. Signal orange distinguishes a selected section from a day in ink. Five dates and six sections now fit at 390 px, with the live plan within 2 px of its previous position. The empty desktop draft rose about 195 px.
- Navigation 72 (18/20/12/11/11) → 87 (+15). The blind judge preferred the first cut 8/9/8/8 to 7/8/6/6. After removing repeated empty dates and totals, reducing tomorrow’s title and fitting five dates on the phone day page, a fresh judge preferred 9/8/9/8 to 7/8/6/7. Craft and ergonomics still lose points for an overlapping hotel marker and the double Itinerary label. Those are next.
- Build the Lever added a 320 px tab fit and keyboard check. Repeat the root and frontend gates in 001 with five Vitest workers. Against the isolated memory stack run `PORT=3312 E2E_BASE_URL=http://127.0.0.1:5312 bun run e2e e2e/trips/mobile-large.spec.ts e2e/trips/atlas-ui.spec.ts e2e/trips/itinerary.spec.ts --workers=2 --retries=1` (38 passed before refinement). Final targeted rerun with mobile-large and itinerary.spec.ts:460 passed all seven.

### UI dead ends

- The split view buried saved trips and departure rows miniaturized maps. Low-contrast arterials erased Kyoto’s grid. Transitioning shadows made focus disappear under reduced motion. Use fixed outlines and keep the production palette.
- Symmetric padding alone could fit both cities but left Lisbon behind attribution. Use the top-down camera fit with absolute padding and reserve 48 px below the route.
- Expanded credits needed 68 px. Zeroing their margin still let the opening transition cross Lisbon for one frame. Switching the layout atomically cleared both pins in 192 light and dark frame samples. On desktop, zooming in between distant cities can move both offscreen. Fit all stops brings them back.

## Prior product hill climb

- Current active tier — 1, shared timing and Lisbon sunset
- Iteration counter — 1
- Rubric score breakdown — 73/100 (timing 18/25, Lisbon 23/25, craft 13/20, milestones 5/15, health 14/15)
- Consecutive failed iterations — 0

## Iteration log

Scores are product judgments in the order above. Initialized at 0/100 before assessing main.

- 001 · Tier 1 · 31 (7/2/10/0/12) → 73 (+42). Atlas and Orbit share one sunset proposal. At 16:05 in Lisbon, +15 changes the daylight margin from 21 to 6 min. Next, give the early-arrival preference a user-defined deadline and apply cushions to other intents.
- Passed `bun run typecheck:server`, `IG_WORKER_ENABLED=false bun test --parallel --bail server/src` (1,550), then in frontend `bun run typecheck`, `bun run lint`, `bun run build`, `bun run test:run --maxWorkers=5` (4,286 including the save protocol).
- Frontend `bun run e2e e2e/trips --workers=3 --retries=3` passed 120/121 including Lisbon at 390 and 1280 px. The remaining test also failed on main. Reused the compact seasonal weather row to remove a 40 px jump and passed `bun run e2e e2e/trips/mobile-large.spec.ts:102 --workers=1`.

## Dead ends & blockers

- Stop the interactive Vite server before Playwright starts its isolated stack. Vite locks the checkout.
