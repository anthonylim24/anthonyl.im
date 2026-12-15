# Trips hill climb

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
