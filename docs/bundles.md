# Bundle splitting

Source of truth: `frontend/vite.config.ts`, where each `codeSplitting` group carries its reason. `frontend/scripts/check-entry-preloads.mjs` fails the build if the entry preloads a lazy-only group; `frontend/scripts/check-stylex-css.mjs` fails it if StyleX's rules miss the entry stylesheet.

Measured: `three-hdr` keeps the chat page from downloading the whole WebGL build (≈ 134 kB gzip) for one loader; `radix-select` is ≈ 16 kB gzip.

No route entry module may import from `pages/Trips/glass/` (`GlassLayer`, ≈ 16 kB / 7 kB gzip) except `look.ts`, `LookToggle.tsx` and `glass.css`.

## The entry

| Entry JS (modulepreloads + `index-*.js`) | Files | Raw | Gzip |
|---|---|---|---|
| Before (Landing static in the route table) | 9 | 1003.5 kB | 309.2 kB |
| Landing lazy, `tslib` group | 5 | 460.6 kB | 146.4 kB |
| Telemetry's sender lazy (`effect` leaves the entry) | 4 | 299.8 kB | 96.2 kB |

Before, `/` preloaded `motion` (59 kB gz), `supabase` (54 kB gz), `radix` (17 kB gz) and `icons` (10.5 kB gz) through the landing page's static import.

## The entry stylesheet

| `index-*.css` | Raw | Gzip |
|---|---|---|
| StyleX rules unminified | 216.7 kB | 46.4 kB |
| StyleX rules minified | 160.7 kB | 43.3 kB |
