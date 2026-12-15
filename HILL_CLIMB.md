# Trips hill climb

## Atlas UI · Phase 1

- UI iteration counter — 1. Consecutive failed iterations — 0.
- UI rubric — 95/100 (hierarchy 23/25, craft 24/25, information 20/20, ergonomics 14/15, health 14/15).
- Legacy surfaces remaining — creation next, then editor, itinerary, map tools, overlays, sharing, print and recap. Orbit keeps its own direction.

### UI iteration log

- 001 · Library and shell. The original globe hid phone search and desktop dates. With the same three trips, one complete postcard fits at 390 × 844 and three dates fit at 1280 × 800. Proportional dates cost hierarchy in review, so the final pass uses tabular Fragment Mono. Long names still take extra rows. Browser lint covers Atlas chrome and content, excluding third-party controls and map internals.
- 70 (18/22/12/8/10) → 95 (+25). Blind judge in hierarchy, craft, information and ergonomics order — main 7/9/6/5, prototype 9/8/9/8, postcards 9/10/10/10. Engineering credit reflects the new four-state Playwright gate and focus checks.
- Principles applied — Redesign from First Principles put navigation beside the globe. Subtract Before You Add removed raised card shells. Build the Lever turned clipping, contrast, token, focus and loading checks into browser assertions.
- Verify at root with `bun run typecheck:server` and `IG_WORKER_ENABLED=false bun test --parallel --bail server/src`. In frontend run `bun run typecheck`, `bun run lint`, `bun run build`, `bun run test:run` and `E2E_BASE_URL=http://127.0.0.1:5173 bun run e2e e2e/trips/atlas-ui.spec.ts --workers=2` against the local test stack.

### UI dead ends

- The split view buried saved trips and departure rows miniaturized maps. Low-contrast arterials erased Kyoto’s grid. Transitioning shadows made focus disappear under reduced motion. Use fixed outlines and keep the production palette.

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
