# anthonyl.im

A Vite + React 19 SPA (`frontend/`) and a Hono/Bun server (`server/`), hosting five apps: Lim, a chatbot (`/`), a lab landing page (`/lab`), BreathFlow (`/breathwork`), a trip planner (`/trips`) and a static home page (`/home`).

Setup: `bash .codex/setup.sh`. Before you finish, run the gate:

```bash
bun run typecheck:server && IG_WORKER_ENABLED=false bun test --parallel --bail server/src
cd frontend && bun run typecheck && bun run lint && bun run build && bun run test:run
```
