import { Hono } from "hono"
import { cors } from "hono/cors"
import { logger } from "hono/logger"
import { prettyJSON } from "hono/pretty-json"

import { config } from "./config"
import { mountApi } from "./mountApi"
import { onError } from "./observability"

/**
 * API-only Hono app for remote PR previews. The `/api/*` routes are
 * production's (`mountApi`), but no agent session, no static SPA, no
 * preview-file router (avoids recursion), no review sweep and no IG worker
 * boot. Binds to loopback; production proxies `/preview/pr/:n/api/*` here.
 */
export function createPreviewApiApp(): Hono {
  const app = new Hono()

  app.use(
    "*",
    logger(),
    prettyJSON(),
    cors({
      origin: config.corsOrigin,
      credentials: true,
      exposeHeaders: ["Content-Type", "X-Preview-API"],
      allowMethods: ["POST", "GET", "PUT", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization"],
      maxAge: 86400,
    }),
  )
  app.onError(onError)

  mountApi(app)

  app.get("/health", (c) =>
    c.json({
      status: "ok",
      previewApi: true,
      timestamp: new Date().toISOString(),
    }),
  )

  return app
}
