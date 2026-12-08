# Observability and self-healing

Request ids, the access log, `/health`, `/health/ready`, `/health/metrics` and the error beacon: `server/src/observability.ts` (routes in `server/app.ts`, browser side in `frontend/src/lib/telemetry.ts`). Security headers: `server/src/securityHeaders.ts`. Rate limits: `server/src/middleware/rateLimit.ts`. Clerk proxy: `server/src/clerkProxy.ts`. Stalled sign-in: `frontend/src/lib/authStall.ts`.

Keep `/health` dependency-free: deploys, the uptime workflow and the in-process watchdog (`server/src/watchdog.ts`) poll it. Nothing automated reads `/health/metrics`.

Cloudflare emails the account when its edge cannot reach the origin (notification policy "anthonyl.im origin unreachable", type Passive Origin Monitoring, account-wide because that type takes no zone filter). Cloudflare Health Checks would probe `/health` but are not on the Free plan. Smart Tiered Cache is on for the zone. Both are dashboard settings, not in this repo. Railway restarts a server that exits; deploy checks and rollback: [`railway.md`](railway.md#deploys).

Some home networks (Xfinity Advanced Security) block `anthonyl.im` hostnames over TCP while HTTP/3 still gets through, so a visitor sees the shell load and sign-in fail. The stalled sign-in screen exists for that case, and blames a request with no answer on the network rather than the site because Cloudflare answers for this site even when the origin is down. It cannot be fixed from the server.
