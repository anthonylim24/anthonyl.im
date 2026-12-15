# syntax=docker/dockerfile:1
# check=skip=SecretsUsedInArgOrEnv
#
# (The skipped check flags the VITE_* build arguments below. They are the
# publishable keys the browser bundle ships anyway, not secrets.)
#
# The anthonyl.im server as one image: the Bun + Hono server (site and API),
# the built frontend it serves, and the tools the Instagram import shells out
# to (yt-dlp, ffmpeg, dev-browser driving headless Chromium).
#
# Railway builds this file on every push to main that changes something it
# reads (docs/railway.md). A new COPY from the repository needs its path in
# IMAGE_SOURCES in .railway/railway.ts, or a change there deploys nothing.
#
#   docker build -t anthonyl.im .
#   docker run --rm -p 3000:3000 -e IG_WORKER_ENABLED=false -e TRIPS_REVIEW_WORKER=false anthonyl.im
#
# Versions. BUN_VERSION must equal .bun-version (the build fails when they
# differ, so bump both together). YT_DLP_VERSION and DEV_BROWSER_VERSION are
# pinned so a rebuild cannot change the tools under an unchanged commit; bump
# yt-dlp when Instagram downloads start failing.
ARG BUN_VERSION=1.4.5
ARG NODE_VERSION=26
ARG YT_DLP_VERSION=2026.12.06
ARG DEV_BROWSER_VERSION=1.0.0

FROM oven/bun:${BUN_VERSION}-slim AS bun
COPY .bun-version /tmp/.bun-version
RUN want="$(tr -d '[:space:]' < /tmp/.bun-version)"; have="$(bun --version)"; \
    if [ "$want" != "$have" ]; then \
      echo "Dockerfile BUN_VERSION ($have) differs from .bun-version ($want): bump both" >&2; exit 1; \
    fi

# ── Frontend ─────────────────────────────────────────────────────────────
# `bun run build` also runs node scripts, so this stage has Node as well.
FROM node:${NODE_VERSION}-bookworm-slim AS frontend
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app/frontend
COPY frontend/package.json frontend/bun.lock frontend/bunfig.toml ./
RUN bun install --frozen-lockfile
# The frontend imports pure modules from server/src (trip types, limits).
COPY server /app/server
COPY frontend ./

# Build-time frontend configuration. These are the publishable keys Vite bakes
# into the bundle; Railway passes a service variable to the build only when it
# is declared as an ARG here. An ARG nobody sets stays unset, so the app's own
# default applies. VITE_DEV_BEARER (the local Clerk bypass), VITE_API_BASE and
# VITE_BASE (PR previews) are left out on purpose: this image is production.
ARG VITE_CLERK_PUBLISHABLE_KEY
ARG VITE_CLERK_PROXY_URL
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_POSTHOG_KEY
ARG VITE_GOOGLE_INBOX_CLIENT_ID
ARG VITE_GOOGLE_PLACES_API_KEY
ARG VITE_GOOGLE_MAP_TILES_API_KEY
ARG VITE_ENABLE_SERVICE_WORKER
ARG VITE_SENTRY_DSN
# A secret, unlike the keys above: it uploads the build's source maps to
# Sentry (frontend/vite.config.ts). The image keeps no trace of it: the
# runtime stage copies dist from this one and nothing else. Railway still
# gives the running service every variable, this one included; nothing at
# runtime reads it. Unset, no maps are made.
ARG SENTRY_AUTH_TOKEN
# The commit, as the Sentry release of the browser's events and of the source
# maps above. Railway leaves it unset on a rollback, which builds nothing.
ARG RAILWAY_GIT_COMMIT_SHA
RUN bun run build

# Earlier builds' hashed files, kept for two weeks so a tab open across a
# deploy can still lazy-load (server/src/carryAssets.ts). It downloads them
# from the live site only in Railway's production build, which is the one
# build where RAILWAY_ENVIRONMENT_NAME is "production"; any other build just
# writes dist/asset-manifest.json. It never fails the build.
ARG RAILWAY_ENVIRONMENT_NAME
ARG CARRY_ASSETS_FROM=https://anthonyl.im
RUN bun /app/server/src/carryAssets.ts dist

# ── Server dependencies (production only) ────────────────────────────────
FROM bun AS deps
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile --production

# ── dev-browser ──────────────────────────────────────────────────────────
# The npm package downloads a native binary in its postinstall and never
# fails the install when that download does, so check for the binary here:
# an image that is silently missing a tool is worse than a failed build.
FROM node:${NODE_VERSION}-bookworm-slim AS devbrowser
ARG DEV_BROWSER_VERSION
RUN npm install -g "dev-browser@${DEV_BROWSER_VERSION}" \
 && install -m 0755 "$(npm root -g)/dev-browser/bin/dev-browser-bin" /dev-browser \
 && /dev-browser --version

# ── Runtime ──────────────────────────────────────────────────────────────
FROM bun AS runtime

# ffmpeg: transcription audio and frame extraction. chromium: the browser
# dev-browser drives. tini: PID 1, so the browser daemon's orphaned children
# are reaped and SIGTERM reaches the server.
# An interrupted BuildKit step is discarded, so dpkg need not sync each
# file before renaming it.
RUN apt-get update \
 && apt-get install -y --no-install-recommends -o Dpkg::Options::=--force-unsafe-io \
      ca-certificates curl ffmpeg chromium tini \
 && rm -rf /var/lib/apt/lists/* \
 && ffmpeg -version | head -n 1 \
 && chromium --version

# dev-browser opens a visible window unless told otherwise, and there is no
# display here. Its config also points it at the apt Chromium, instead of a
# Chrome it would download on first use.
RUN install -d -o bun -g bun /home/bun/.dev-browser /home/bun/.dev-browser/v1 \
 && printf '{ "headless": true, "chrome": "/usr/bin/chromium" }\n' > /home/bun/.dev-browser/v1/config.json \
 && chown bun:bun /home/bun/.dev-browser/v1/config.json

# Standalone yt-dlp (no Python). Keep its version out of the Debian layers.
ARG YT_DLP_VERSION
ARG TARGETARCH
RUN case "${TARGETARCH}" in \
      amd64) asset=yt-dlp_linux ;; \
      arm64) asset=yt-dlp_linux_aarch64 ;; \
      *) echo "no yt-dlp build for ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
 && curl -fsSL --retry 3 -o /usr/local/bin/yt-dlp \
      "https://github.com/yt-dlp/yt-dlp/releases/download/${YT_DLP_VERSION}/${asset}" \
 && chmod 0755 /usr/local/bin/yt-dlp \
 && yt-dlp --version

WORKDIR /app
COPY --link --from=devbrowser /dev-browser /usr/local/bin/dev-browser
COPY --link --from=deps /app/node_modules ./node_modules
COPY --link package.json bun.lock bunfig.toml index.ts ./
COPY --link server ./server
COPY --link deploy/docker-entrypoint.sh ./deploy/docker-entrypoint.sh
COPY --link --from=frontend /app/frontend/dist ./frontend/dist

# NODE_ENV=production is what turns dev bearers off and rate limits on
# (server/src/config.ts). Railway sets PORT itself; 3000 is for a plain
# `docker run`.
ENV NODE_ENV=production \
    PORT=3000 \
    LANG=C.UTF-8 \
    HOME=/home/bun

# The commit the image was built from, for /health. Railway passes its own
# variable to a build that declares it; any other build leaves it empty. Last,
# so a new commit rebuilds no layer above.
ARG RAILWAY_GIT_COMMIT_SHA
ENV APP_COMMIT=${RAILWAY_GIT_COMMIT_SHA}

# The server downloads and decodes media from the internet; it does not need
# root for any of it.
USER bun
EXPOSE 3000

ENTRYPOINT ["tini", "--", "/app/deploy/docker-entrypoint.sh"]
# The preload turns tracing on before the app loads (server/src/tracing.ts).
CMD ["bun", "--preload", "./server/src/tracingPreload.ts", "index.ts"]
