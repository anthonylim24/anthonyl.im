# Lim (engineering reference)

Read before changing `frontend/src/chat/`, `server/src/lim/` or `POST /api/invoke`. Design context (personality, look, behaviours): [`PRODUCT.md`](../PRODUCT.md).

Code: `frontend/src/App.tsx` (page shell) and `frontend/src/chat/`.

## Lim's world (items and places)

- Add catalog entries in `spec.ts` and mirror the id in `server/src/lim/world.ts` (`server/src/lim/world.test.ts` checks parity). A new catalog toy needs a model in `art/toys.py` and a render, or `chat/__tests__/ToyCard.test.tsx` fails.
- `localIntent` in `spec.ts`, the one shortcut in front of the model, must stay strict: `chat/__tests__/world.test.ts` holds some 220 strings it may never act on.
- **The eval.** Last full runs of `bun scripts/eval-lim-world.ts`: Neon 127/127 (November 2026; median reply about 5 s); Hydrogen 127/127 (November 2026, with the sports rule, part paint and place scenery in the prompt). Re-run both before relying on a prompt change. Run `--route-only` after editing `INTENT_QUESTION`; last route-only runs: 121–122/124, median ~85 ms, no misses in the held-out sets; the misses send toy orders to Hydrogen ("Lim deserves a medal"), which handles them.
- **Never trust a spec.** Everything from the model or from localStorage passes `cleanItem` / `cleanPlace` / `cleanTweak` / `cleanOps`. Nothing from the model is used before it is cleaned. A cleaned spec is clean: cleaning it again changes nothing, so a saved world looks the same on every visit (`chat/__tests__/worldSave.test.ts`).
- **Quirks.** Tests: `chat/__tests__/quirks.test.ts` (every quirk belongs to a catalog toy, and the rocket, magnet, music box, ice cream, spinning top and glow behave).
- **Warm-up.** `rehearse` in `limScene.ts` runs real frames before the entrance because cold, Lim's first step cost about 30 ms at 4× and its type feedback for the toolkit's `Jelly` was thrown away when the scene first wrote fractional sizes, which a spare body could not reproduce. Measured with `frontend/scripts/lim-perf.mjs` (a fresh browser and no shader cache each run, 4× CPU throttle, High, twelve toys spawned 0.7 s apart), before and after the shared materials and warm-up: main thread blocked 2,560 to 2,690 ms before, 0 after; frames over 50 ms about 45 before, 5 to 8 after; p99 frame 217 to 250 ms before, 50 to 67 after. Boot (the 4 s from the entrance) went from 1 or 2 long tasks and a 49 ms simulate step to none and 2.5 ms. At 1× every phase holds 16.7 ms frames and a toy's first draw costs at most 5 ms.
- **Landscapes.** Check a change with `cd frontend && node scripts/capture-lim.mjs <out-dir>` (court, toy box, every place; needs Vite on :5173).

## Scene and runtime notes

- Measured GPU time per frame for each graphics rung (M1 Max, 1477×1575): toon 2.8, `lit` 3.8, `ao` 7.1, `ssr` 8.6, `gi` 9.7 ms.
- The lit look's TRAA follows Lim's motion, not the floor seen through the jelly, which shimmers a little at the base while Lim moves fast.
