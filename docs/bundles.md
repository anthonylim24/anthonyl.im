# Bundle splitting

Source of truth: `frontend/vite.config.ts`.

`vite.config.ts` uses `codeSplitting` (Rolldown; formerly `advancedChunks`) to keep initial load fast:

| Chunk | Contents | Why |
|-------|----------|-----|
| `three-core` | `three.core.js` | Shared by the photoreal 3D view and every WebGPU scene |
| `three` | three.js WebGL build + loaders + OrbitControls | Only loaded by the photoreal 3D view |
| `three-webgpu` | `three/webgpu` + `three/tsl` + TSL addons + `three-blocks` | Lazy WebGPU scenes: landing hero, Lim, BreathFlow bloom |
| `three-hdr` | `HDRLoader` only (`includeDependenciesRecursively: false`) | Lim's studio lighting. Inside `three`, the chat page downloaded the whole WebGL build (≈ 134 kB gzip) for this one loader |
| `tiles3d` | 3d-tiles-renderer | Only loaded by the photoreal 3D view |
| `maplibre` | maplibre-gl + `@maplibre/*` + `@mapbox/*` | Every Trips map. Lazy: loads with the first map (`map/engine.ts`), not with the route. ≈ 1.07 MB / 290 kB gzip |
| `react-vendor` | react + react-dom + scheduler | Stable cache |
| `motion` | motion/framer-motion | Shared; split so no route drags it in through a three.js chunk |
| `effect` | effect + `@effect/*` | Frontend I/O runtime. Lazy: no module in the entry imports it (`lib/telemetry.ts` loads its sender, `lib/telemetrySend.ts`, with the first report) |
| `tslib` | tslib helpers | Shared by `supabase` and `radix` (react-remove-scroll). Ungrouped, Rolldown put them in `supabase`, so a Radix dialog downloaded Supabase too |
| `supabase` | @supabase/* | Auth + sync |
| `router` | react-router | Routing |
| `radix-select` | @radix-ui/react-select and the packages only it uses (Popper, Floating UI) | The Trips kit Select. Only its own matches (`includeDependenciesRecursively: false`), so the landing page's tabs in `radix` never download it. ≈ 16 kB gzip |
| `radix` | @radix-ui/* | UI primitives |
| `state` | zustand | State |
| `icons` | lucide-react | Icons |
| `markdown` | react-markdown + remark | Chatbot + trip concierge |
| `photoreal` | `pages/Trips/photoreal/` except `available.ts` | Photoreal 3D view, opened from a Trips day menu. `tiles3d` loads behind it only when there is a tiles key |

Not named in `codeSplitting`, but kept lazy on purpose: `GlassLayer` (`pages/Trips/glass/`, ≈ 16 kB / 7 kB gzip) holds the Liquid Glass look's refraction engine, light and WebGL2 wallpaper. `TripsLayout` loads it through `lazyRetry` only while the look is on, so the atlas never downloads it; no route entry module may import from `glass/` except `look.ts`, `LookToggle.tsx` and `glass.css`.

Chunk size warning ceiling is 1100 kB (intentional — `maplibre` is the largest chunk at ≈ 1.07 MB; it and `three` are lazily loaded and cached by SW).

## The entry

Every route is a `lazyRetry` import in `lib/routeChunks.ts` (the route tree in `AppRoutes.tsx` renders them), Landing included, so `dist/index.html` preloads only what every app needs: `react-vendor`, `router` and the entry itself. `lib/telemetry.ts` is in the entry, but its Effect sender is an `import()` that downloads with the first report; a sender that fails or stalls to load leaves the report in the unsent queue for a later load. `scripts/check-entry-preloads.mjs` runs after `vite build` and fails the build if the modulepreload list names `effect`, `motion`, `radix`, `supabase`, `maplibre`, `three*`, `tiles3d` or `photoreal`; it also prints the entry's size.

| Entry JS (modulepreloads + `index-*.js`) | Files | Raw | Gzip |
|---|---|---|---|
| Before (Landing static in the route table) | 9 | 1003.5 kB | 309.2 kB |
| Landing lazy, `tslib` group | 5 | 460.6 kB | 146.4 kB |
| Telemetry's sender lazy (`effect` leaves the entry) | 4 | 299.8 kB | 96.2 kB |

Before, `/` preloaded `motion` (59 kB gz), `supabase` (54 kB gz), `radix` (17 kB gz) and `icons` (10.5 kB gz) through the landing page's static import.

### The first route

On `/breathwork` and `/trips` (case and a trailing slash ignored; no other address), `main.tsx` starts the route's chunks alongside the Clerk provider's instead of after it (`FIRST_ROUTES` in `lib/routeChunks.ts`). The first render waits for them, at most `FIRST_ROUTE_GRACE_MS` (300 ms, React's fallback throttle) past the provider, and a component whose module is here then draws without suspending (`prime()` in `lib/lazyRetry.ts`), so React never commits the boot fallback and holds it for 300 ms. `/trips` waits only for `TripsLayout`: its sign-in gate starts while `TripsIndex` downloads. A prime that stalls fails the render at its own 20 s deadline, not a fresh one. Measured with `scripts/boot-perf.mjs` (slow 4G, 4x CPU, 18 cold loads per build): `/trips` reaches its app 200 to 290 ms sooner and `/breathwork` about 70 ms sooner. `/` and `/lab` showed no gain beyond the noise (about 30 ms), so they are not in the table; add a route only with a measurement.

## The entry stylesheet

`index-*.css` holds `index.css` and every StyleX rule (`cssInjectionTarget` in `vite.config.ts`). The StyleX plugin adds its rules after Vite has minified the sheet, so the plugin minifies them itself (`lightningcssOptions: { minify: true }`); `scripts/check-stylex-css.mjs` fails the build if they are missing.

| `index-*.css` | Raw | Gzip |
|---|---|---|
| StyleX rules unminified | 216.7 kB | 46.4 kB |
| StyleX rules minified | 160.7 kB | 43.3 kB |
