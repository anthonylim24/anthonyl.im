import { defineConfig, devices } from '@playwright/test'

/**
 * Cold offline E2E config: builds a hermetic production bundle (with
 * import.meta.env.PROD = true so /sw.js registers) into `.e2e-offline-dist`
 * and serves it via `vite preview` proxying `/api` to the in-memory Bun API.
 *
 * Run with: `cd frontend && bun run e2e:offline`
 */
const API_PORT = 3211
const WEB_PORT = 5211
const DEV_BEARER = 'codex-dev-bearer'

export default defineConfig({
  testDir: './e2e',
  testMatch: /cold-offline\.spec\.ts/,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'bun ../server/app.ts',
      url: `http://localhost:${API_PORT}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        PORT: String(API_PORT),
        NODE_ENV: 'development',
        TRIPS_STORE: 'memory',
        IG_WORKER_ENABLED: 'false',
        IG_DEV_BEARER: DEV_BEARER,
        IG_DEV_USER_ID: 'codex-dev',
        TRIPS_DISABLE_RATE_LIMITS: '1',
        GEMINI_API_KEY: '',
        ANTHROPIC_API_KEY: '',
        GOOGLE_PLACES_API_KEY: '',
        GOOGLE_MAP_TILES_API_KEY: '',
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
        CLERK_SECRET_KEY: '',
      },
    },
    {
      command: `bunx vite build --outDir .e2e-offline-dist && bunx vite preview --outDir .e2e-offline-dist --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        ...process.env,
        API_PROXY_TARGET: `http://localhost:${API_PORT}`,
        VITE_DEV_BEARER: DEV_BEARER,
        VITE_ENABLE_SERVICE_WORKER: 'true',
        VITE_CLERK_PUBLISHABLE_KEY: '',
        VITE_GOOGLE_MAP_TILES_API_KEY: '',
        VITE_GOOGLE_PLACES_API_KEY: '',
        VITE_SUPABASE_URL: '',
        VITE_SUPABASE_ANON_KEY: '',
        VITE_POSTHOG_KEY: '',
        VITE_SENTRY_DSN: '',
      },
    },
  ],
})
