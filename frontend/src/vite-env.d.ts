/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CLERK_PUBLISHABLE_KEY?: string
  readonly VITE_CLERK_PROXY_URL?: string
  readonly VITE_POSTHOG_KEY?: string
  readonly VITE_SENTRY_DSN?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_API_BASE?: string
  readonly VITE_ENABLE_SERVICE_WORKER?: string
  readonly VITE_GOOGLE_MAP_TILES_API_KEY?: string
  readonly VITE_GOOGLE_INBOX_CLIENT_ID?: string
  readonly VITE_GOOGLE_PLACES_API_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module 'virtual:stylex.css' {
  const css: string
  export default css
}

declare module 'virtual:stylex:runtime' {
  const runtime: unknown
  export default runtime
}

declare module 'virtual:stylex:css-only' {
  const cssOnly: unknown
  export default cssOnly
}
