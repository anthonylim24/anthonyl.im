# Bundle splitting

Lab and BreathFlow check for a WebGPU adapter or accelerated WebGL2 before fetching the live scene. Lim fetches its scene while that check runs (in any browser with WebGPU or WebGL2), and its stage makes its device from the adapter the check found (`takeAdapter`). BreathFlow home shows its controls with the painted wash while the scene starts; the practice screen still hands off when its scene is ready, unavailable or taking too long.

On a cold visit to `/`, the entry primes Lim's route within the first-render grace period. This primes the painted stage and chat, not the live scene.

Source of truth: `frontend/vite.config.ts`, where each `codeSplitting` group carries its reason. `frontend/scripts/check-entry-preloads.mjs` fails the build if the entry preloads a lazy-only group; `frontend/scripts/check-stylex-css.mjs` fails it if StyleX's rules miss the entry stylesheet.

Measured: `three-hdr` keeps the chat page from downloading the whole WebGL build (≈ 134 kB gzip) for one loader; `radix-select` is ≈ 16 kB gzip.

The build also emits gzip and Zstandard variants of Lim's hashed `studio.hdr`. It is 192 × 96 (74 kB, 44 kB zst), box-filtered down from the 512 × 256 original (386 kB, 249 kB zst): stills at 2× density (`lim-gfx.mjs --still --dpr 2`, day and night with toys) match the original's pixel for pixel but for one pixel that differs between two renders of the same build too. At 128 × 64 (21 kB zst) the mirror highlight on a glossy toy softened (0.04 to 0.06% of pixels over 8 levels). The original bytes stay available at the same URL. The server negotiates with `Accept-Encoding` and serves every successful variant with `Vary: Accept-Encoding` and the usual one-year immutable cache policy.

Lim's ball pit simulation (`Swarm`, `PitHost`) is not in the scene chunk: `limPit.ts` (4.8 kB gzip) comes with the first pour and starts `swarmWorker.ts` (5.0 kB gzip); the scene keeps only the meshes and `pitLayout.ts`, so its idle shader warm-up fetches neither. Scene chunk (`limScene-*.js`, gzip -9): 46.5 → 42.4 kB.

lucide-react has no group on purpose. As one `icons` chunk (45 kB, 15 kB gzip) every route downloaded every app's icons; ungrouped, each icon sits with the routes that draw it. Route JS beyond the entry (static imports of the route chunk, gzip -9), before → after: `/lab` 118.0 → 106.8 kB, `/` 107.8 → 98.4 kB, BreathFlow home 110.1 → 97.5 kB, Trips layout 207.2 → 199.7 kB, Trips index 205.0 → 201.0 kB. The cost: about 28 more small files and 0.5 kB gzip more entry (its preload map).

## The entry

| Entry JS (modulepreloads + `index-*.js`) | Files | Raw | Gzip |
|---|---|---|---|
| Before (Landing static in the route table) | 9 | 1003.5 kB | 309.2 kB |
| Landing lazy, `tslib` group | 5 | 460.6 kB | 146.4 kB |
| Telemetry's sender lazy (`effect` leaves the entry) | 4 | 299.8 kB | 96.2 kB |
| Clerk's provider only under the sign-in pages (`lib/authShell.ts`; `lazyRetry` and Vite's preload helper become shared files) | 6 | 304.0 kB | 98.2 kB |
| Sentry's starter (`lib/sentry.ts`); the SDK is the lazy `sentry` chunk, 30.9 kB gzip, fetched after `load` and only with a DSN | 6 | 305.3 kB | 98.8 kB |
| Sentry traces page loads and replays a session with an error: `sentry` is 57.5 kB gzip, and Session Replay is its own `sentry-replay` chunk, 40.6 kB gzip, fetched when the browser is idle. Neither is in the entry; the figures include PostHog's starter (`lib/analytics.ts`), which arrived at the same time | 6 | 306.4 kB | 99.3 kB |

Before, `/` preloaded `motion` (59 kB gz), `supabase` (54 kB gz), `radix` (17 kB gz) and `icons` (10.5 kB gz) through the landing page's static import.

## Clerk

`@clerk/clerk-react` (the `dist` chunk, 30.6 kB gzip) and the `clerk.browser.js` it loads through the proxy come only with the pages that sign in: BreathFlow, Trips, `/sign-in`, `/sign-up` (`AuthRoutes` in `AppRoutes.tsx`). Measured on a production build with a Clerk key, Playwright loading each route cold with the proxy refusing the script, JS requested (gzip -9 of the files): `/` 556.1 → 526.2 kB and `/lab` 565.0 → 480.5 kB, neither asking for `clerk.browser.js` any more (six tries each before). `/lab`'s extra 53.5 kB was `effect`, pulled in to report Clerk's failure. BreathFlow and Trips pay 1.9 kB more (the provider's own chunk and the two shared files above).

## The entry stylesheet

| `index-*.css` | Raw | Gzip |
|---|---|---|
| StyleX rules unminified | 216.7 kB | 46.4 kB |
| StyleX rules minified | 160.7 kB | 43.3 kB |

The built `index.html` links `index-*.css` at the end of `<body>`, after the boot script (`entry-css-after-boot` in `vite.config.ts`), and `main.tsx` renders only once it has loaded. In `<head>` it held back the boot screen until all 51 kB gzip had arrived. Lim's page under CDP Fast 3G and a 4× CPU throttle (1280×800, `vite preview`): first contentful paint 5.9 s → 1.2 s, now the boot screen's drawing of Lim on its jelly bar.
