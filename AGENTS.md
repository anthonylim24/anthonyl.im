# anthonyl.im

One Vite SPA (React 19, React Router 7, StyleX) and one Hono/Bun server, hosting five apps: Lim, a chatbot with a 3D jelly companion (`/`), the lab landing page (`/lab`), BreathFlow (`/breathwork`), a map-first trip planner (`/trips`, Clerk-gated) and a static home page (`/home`). Routes: `frontend/src/AppRoutes.tsx`; API: `server/src/mountApi.ts`.

Mechanical rules live in checks, not here: `frontend/eslint-rules/repo.js` (I/O, Effect, lazy loading, portals, StyleX), `server/src/repoInvariants.test.ts`, `server/src/trips/typeParity.ts`, `frontend/scripts/check-*.mjs`, `scripts/check-sw-version.ts`. A failing check's message says what to do; fix the code, never the rule. Lint stays at zero errors; a genuinely wrong spot gets one `// eslint-disable-next-line <rule> -- <reason>`.

## Read before touching

| Area | Read |
|------|------|
| Any UI | [`PRODUCT.md`](PRODUCT.md), the app's section. Trips also [`DESIGN.md`](DESIGN.md) |
| Trips | [`docs/trips.md`](docs/trips.md); the save path also the `verify-trip-save` skill |
| Lim, `/api/invoke` | [`docs/lim.md`](docs/lim.md) |
| Env vars | [`docs/env.md`](docs/env.md) |
| Chunks, `vite.config.ts` | [`docs/bundles.md`](docs/bundles.md) |
| Pre-rendered art, Blender | [`docs/art.md`](docs/art.md) |
| Health, telemetry, logs | [`docs/observability.md`](docs/observability.md) |
| Workflows, deploy, branch protection | [`docs/ci-cd.md`](docs/ci-cd.md), [`deploy/README.md`](deploy/README.md) |
| The container image, Railway (`Dockerfile`, `.railway/`) | [`docs/railway.md`](docs/railway.md) |
| PR previews, screenshot login | [`docs/pr-previews.md`](docs/pr-previews.md) |

When behaviour changes, update the one doc that owns the fact; do not copy it here.

## Commands

```bash
bash .codex/setup.sh                 # installs root AND frontend/ (run before any build in a fresh sandbox)
bun --watch server/app.ts            # API on :3000
cd frontend && bun run dev           # Vite; proxies /api to :3000 (API_PROXY_TARGET overrides)
```

Gate before asking for review (CI's `pr-gate` runs all of it):

```bash
bun run typecheck:server && IG_WORKER_ENABLED=false bun test --parallel --bail server/src
cd frontend && bun run typecheck && bun run lint && bun run build && bun run test:run
```

## Judgment the checks cannot make

**Each app is its own world** (material, type pair, one accent, motion character; `PRODUCT.md`). Never restyle one app as another. Accessibility: WCAG AA, 44 × 44 px targets, a visible focus ring on every control, every animation honours `prefers-reduced-motion`, live regions on dynamic surfaces, layouts survive long Korean strings.

**3D is progressive.** Every WebGPU/WebGL scene is a lazy chunk with a painted or SVG fallback, runs only while visible and freezes under reduced motion. The photoreal view unmounts when closed and disposes with `forceContextLoss()`.

**Trips.**
- A destination is a trip document: no destination-specific routes or logic; extend `server/src/trips/` and `frontend/src/pages/Trips/`.
- AI-added places carry a structured `TripLocation`, never prose only.
- `--brand*` paints chrome (focus rings, AI actions, switches, links); `--ta*` is trip identity only (pins, route, covers).
- `.trips :focus-visible { outline: none }`: every new control draws its own `--brand-ring` ring (`a.focusable`; the `a.*` primitives in `atlas.stylex.ts` already do).
- Editable titles take `'trips-title-input'` / `'trips-day-title-input'`, or phones pin them to 16 px.

**Styling.** Compose `{...sx(styles.x, 'semantic-class')}` when a rule lives in `index.css`. Unlayered CSS beats layered StyleX for the same property: promote the rule to a class instead of fighting it. Preflight sets `border: 0 solid`, so a `borderColor` needs a `borderWidth` somewhere in the composed styles. Visually hidden labels use `layout.srOnly`.

**Frontend I/O.** API helpers take a token reader from `useLatestCallback(getToken)` and reload on `useAuthReady()`. Overlapping loads keep only the latest answer (sequence guard). List and document commits go through `useTransition`; streamed tokens never do. BreathFlow's Zustand stores and `useCloudSync` stay on Promise/Supabase, not Effect.

**Lim never trusts a spec.** Everything from the model or `localStorage` passes `cleanItem` / `cleanPlace` / `cleanTweak` / `cleanOps`. After editing `worldPrompt()` or changing Lim's model, run `bun scripts/eval-lim-world.ts` (real API, not CI).

**BreathFlow.** The cat tracks the engine phase exactly (`scene/breathDrive.ts`); session state is `useSessionEngine`, not Zustand.

**Service worker.** Updates never interrupt someone: a flow that must not reload mid-way holds it with `useReloadBlock(key, busy)`. Optional overlays sit in an `OverlayBoundary`; routes in `Guarded`.

**Server.** `/health` answers from memory and stays dependency-free. Routers are factories taking their dependencies, so tests inject a memory store and a fake model. Report browser failures with `reportClientEvent`.

**Secrets.** `IG_DEV_BEARER` / `VITE_DEV_BEARER` are a local-only Clerk bypass; never set them in production or PR previews. A Railway environment not named `production` is a preview: it never runs the background jobs and ignores a production `CLERK_SECRET_KEY`. Never weaken branch protection silently.

## Pull requests

UI changes carry screenshots in a `## Screenshots` section. Prefer the PR's Railway preview: `bun scripts/wait-for-preview.ts --pr <n> --sha <sha>` waits for it and prints its address. For `/trips` run `bun scripts/clerk-agent-login.ts --pr <n> --path /trips` with the **development** Clerk instance's `CLERK_SECRET_KEY`, and never paste a ticket URL. Local fallback for Trips: matching `VITE_DEV_BEARER` + `IG_DEV_BEARER`, then `cd frontend && node scripts/capture-trips.mjs <out-dir>`. Upload images with `gh api` so they render in the PR. Details: [`docs/pr-previews.md`](docs/pr-previews.md).
