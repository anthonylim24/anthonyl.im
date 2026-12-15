import path from "path"
import { brotliCompressSync, constants, gzipSync, zstdCompressSync } from "node:zlib"
import react from "@vitejs/plugin-react"
import { sentryVitePlugin } from "@sentry/bundler-plugins/vite"
import stylex from "@stylexjs/unplugin"
import { defineConfig, searchForWorkspaceRoot } from "vite"

// The commit this build is of, which is the Sentry release its events carry
// and its source maps are uploaded under (docs/observability.md#sentry).
// Railway's image build and GitHub's preview build each name it; a build on
// a laptop has none and reports no release.
const appCommit = (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.GITHUB_SHA || "").trim()
// The repository as Sentry's GitHub integration knows it.
const SENTRY_REPO = "anthonylim24/anthonyl.im";

export default defineConfig({
  plugins: [
    stylex.vite({
      importSources: [
        "@stylexjs/stylex",
        "stylex",
        { from: "@/styles/merge", as: "stylex" },
      ],
      // The plugin's default looks for a literal `index.css`, which never
      // matches hashed output, then falls back to the first CSS asset — a lazy
      // route chunk once routes ship their own CSS. Pin it to the entry sheet.
      cssInjectionTarget: (file: string) => /(^|\/)index-[^/]*\.css$/.test(file),
      useCSSLayers: {
        before: ["reset", "base"],
        after: ["utilities"],
        prefix: "stylex",
      },
      // The plugin adds its CSS after Vite has minified the sheet.
      lightningcssOptions: { minify: true },
    }),
    react(),
    {
      name: "studio-hdr-compression",
      apply: "build",
      generateBundle(_, bundle) {
        for (const asset of Object.values(bundle)) {
          if (asset.type !== "asset" || !/^assets\/studio-[\w-]+\.hdr$/.test(asset.fileName)) continue
          this.emitFile({ type: "asset", fileName: asset.fileName + ".gz", source: gzipSync(asset.source, { level: 9 }) })
          this.emitFile({
            type: "asset",
            fileName: asset.fileName + ".br",
            source: brotliCompressSync(asset.source, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }),
          })
          this.emitFile({
            type: "asset",
            fileName: asset.fileName + ".zst",
            source: zstdCompressSync(asset.source, { params: { [constants.ZSTD_c_compressionLevel]: 19 } }),
          })
        }
      },
    },
    // The entry stylesheet goes after the boot script, at the end of <body>: in <head> it held back the
    // first paint, boot screen included, until all of it had arrived (about 0.8 s on a slow 3G line).
    // Scripts still wait for it, and main.tsx renders nothing until it has loaded.
    {
      name: "entry-css-after-boot",
      apply: "build",
      transformIndexHtml: {
        order: "post" as const,
        handler(html: string) {
          const link = html.match(/\s*<link rel="stylesheet"[^>]*href="[^"]*\/assets\/index-[^"]+\.css"[^>]*>/)
          if (!link) return html
          // The link marks itself settled, so the entry module, which can run after the link has
          // already loaded or failed, never waits for an event that has passed (main.tsx, `styled`).
          const marked = link[0].trim().replace(/>$/, ` onload="this.dataset.settled=''" onerror="this.dataset.settled=''">`)
          return html.replace(link[0], "").replace(/(\s*)<\/body>/, `$1${marked}$1</body>`)
        },
      },
    },
    // Lim's live scene, as the files its lazy chunk pulls in beyond the page's own and their sizes, in a
    // meta tag: the stage's bar counts their bytes as each arrives (LimStage.tsx, `importScene`).
    {
      name: "lim-scene-files",
      apply: "build",
      transformIndexHtml: {
        order: "post" as const,
        handler(html: string, ctx: { bundle?: Record<string, { type: string; fileName: string; code?: string; imports?: string[]; isEntry?: boolean; facadeModuleId?: string | null }> }) {
          const bundle = ctx.bundle
          if (!bundle) return html
          const chunks = Object.values(bundle).filter((c) => c.type === "chunk")
          const graph = (from: string[], into = new Set<string>()) => {
            for (const name of from) {
              if (into.has(name)) continue
              into.add(name)
              graph(bundle[name]?.imports ?? [], into)
            }
            return into
          }
          // Already on the page by the time the stage asks: the entry and Lim's page itself.
          const entry = graph(chunks.filter((c) => c.isEntry || c.facadeModuleId?.endsWith("/src/App.tsx")).map((c) => c.fileName))
          const root = chunks.find((c) => c.facadeModuleId?.endsWith("/chat/scene/limScene.ts"))
          if (!root) return html
          const files = [...graph([root.fileName])].filter((f) => !entry.has(f))
          const content = files.map((f) => `${f}:${Buffer.byteLength(bundle[f].code ?? "")}`).join(" ")
          return [{ tag: "meta", attrs: { name: "lim-scene", content }, injectTo: "head" as const }]
        },
      },
    },
    // The commit goes into index.html, the one file with no hash in its name,
    // where lib/sentryClient.ts reads it. In a script it would change that
    // chunk's hash, then the hash of every chunk that names it, on every deploy.
    {
      name: "app-commit-meta",
      transformIndexHtml: () =>
        appCommit ? [{ tag: "meta", attrs: { name: "app-commit", content: appCommit }, injectTo: "head" as const }] : [],
    },
    // Source maps for Sentry's stack traces (docs/observability.md#sentry),
    // only in a build that was given the token to upload them. The maps are
    // sent to Sentry and never written to dist. Without the token the plugin
    // is not there at all and the build is what it was. Last, as Sentry asks.
    ...(process.env.SENTRY_AUTH_TOKEN
      ? [
          sentryVitePlugin({
            org: "anthonylim",
            project: "anthonyl-im-web",
            authToken: process.env.SENTRY_AUTH_TOKEN,
            sourcemaps: { delete: true },
            // The release the browser reports (the `app-commit` meta above).
            // Not injected by the plugin: that writes the commit into every
            // chunk, and every deploy would then change every file's hash.
            // setCommits names the repository and commit outright: the image
            // build has no git checkout for the plugin's default to read. It
            // is what lets Sentry name suspect commits on an issue.
            release: appCommit
              ? { name: appCommit, inject: false, setCommits: { repo: SENTRY_REPO, commit: appCommit } }
              : { create: false, inject: false, setCommits: false },
            telemetry: false,
            // A refused token, an outage at Sentry or a commit GitHub cannot
            // find costs the maps or the commit list, not the deploy.
            errorHandler: (error) => console.warn(`[sentry] release step skipped: ${error.message}`),
          }),
        ]
      : []),
  ],
  base: (() => {
    const raw = process.env.VITE_BASE?.trim()
    if (!raw || raw === "/") return "/"
    return raw.endsWith("/") ? raw : `${raw}/`
  })(),
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    // Emits dist/.vite/manifest.json so the server can inject per-route
    // modulepreload tags and HTTP Link Early Hints without bundling route graphs.
    manifest: true,
    // MapLibre (the Trips maps) is the largest lazy vendor chunk at ~1.07 MB
    // (~290 kB gzip); the ceiling sits just above it.
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        // Rolldown's codeSplitting (formerly advancedChunks) replaces
        // manualChunks. Groups force a split even when a chunk has a
        // single importer (rolldown otherwise merges single-importer
        // chunks back into their parent). Higher priority wins when
        // multiple groups match the same module.
        codeSplitting: {
          groups: [
            // Vite wraps every import() in its preload helper. motion 15 ships
            // import() calls of its own (motion-async feature loaders), so the
            // `motion` group pulled the helper in as a dependency and the entry
            // then static-imported all of motion to reach it.
            { name: 'preload-helper', test: /vite[\\/]preload-helper/, priority: 110 },
            // three.core is shared; the WebGL build (photoreal 3D view) and the
            // WebGPU/TSL build + three-blocks (landing hero) never load together.
            { name: 'three-core', test: /[\\/]node_modules[\\/]three[\\/]build[\\/]three\.core/, priority: 102 },
            {
              name: 'three-webgpu',
              test: /[\\/]node_modules[\\/](three[\\/](build[\\/]three\.(webgpu|tsl)|examples[\\/]jsm[\\/]tsl)|three-blocks)[\\/.]/,
              priority: 101,
            },
            // Lim's one WebGL-era loader. Inside `three` it made the chat page
            // download the whole WebGL build for it.
            {
              name: 'three-hdr',
              test: /[\\/]node_modules[\\/]three[\\/]examples[\\/]jsm[\\/]loaders[\\/]HDRLoader/,
              priority: 101,
              includeDependenciesRecursively: false,
            },
            { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/, priority: 100 },
            // 3DTilesRendererJS only loads when the photoreal 3D view opens
            // with a tiles key.
            { name: 'tiles3d', test: /[\\/]node_modules[\\/]3d-tiles-renderer[\\/]/, priority: 95, includeDependenciesRecursively: false },
            // MapLibre draws every Trips map; it loads with the first map, not
            // with the Trips shell. The MLT/style-spec deps ride along.
            { name: 'maplibre', test: /[\\/]node_modules[\\/](maplibre-gl|@maplibre|@mapbox)[\\/]/, priority: 94 },
            { name: 'react-vendor', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 90 },
            // motion/react is shared by many routes; its own group keeps it
            // from being buried in a chunk that static-imports three.js.
            { name: 'motion', test: /[\\/]node_modules[\\/](motion|framer-motion)[\\/]/, priority: 85 },
            // Loaded after the page has, and only with a DSN (lib/sentry.ts).
            // Session Replay, fetched when the browser is idle (lib/sentryReplay.ts).
            { name: 'sentry-replay', test: /[\\/]node_modules[\\/]@sentry(-internal)?[\\/]replay[\\/]/, priority: 84, includeDependenciesRecursively: false },
            { name: 'sentry', test: /[\\/]node_modules[\\/]@sentry(-internal)?[\\/]/, priority: 83 },
            // Loaded after the page has, and only with a key (lib/analytics.ts).
            { name: 'posthog', test: /[\\/]node_modules[\\/](posthog-js|@posthog)[\\/]/, priority: 83 },
            { name: 'effect', test: /[\\/]node_modules[\\/](effect|@effect)[\\/]/, priority: 82 },
            // tslib's helpers (__assign, __rest) are shared by @supabase/* and
            // Radix's react-remove-scroll. Ungrouped, Rolldown parks them in
            // `supabase`, so every Radix dialog also downloaded Supabase.
            { name: 'tslib', test: /[\\/]node_modules[\\/]tslib[\\/]/, priority: 81 },
            { name: 'supabase', test: /[\\/]node_modules[\\/]@supabase[\\/]/, priority: 80 },
            { name: 'router', test: /[\\/]node_modules[\\/]react-router/, priority: 70 },
            // The Trips Select and what only it needs (Popper, Floating UI).
            // Inside `radix`, the landing page's tabs downloaded it too.
            {
              name: 'radix-select',
              test: /[\\/]node_modules[\\/](@radix-ui[\\/](react-select|react-popper|react-arrow|react-use-rect|react-use-size|react-use-previous|react-visually-hidden|rect|number)|@floating-ui)[\\/]/,
              priority: 61,
              includeDependenciesRecursively: false,
            },
            { name: 'radix', test: /[\\/]node_modules[\\/]@radix-ui[\\/]/, priority: 60 },
            { name: 'state', test: /[\\/]node_modules[\\/]zustand[\\/]/, priority: 50 },
            // No group for lucide-react: as one chunk, every route downloaded
            // every app's icons (docs/bundles.md).
            // Shared by the homepage chatbot and the trip concierge.
            { name: 'markdown', test: /[\\/]node_modules[\\/](react-markdown|remark-gfm|remark-parse|remark-rehype|unified)[\\/]/, priority: 38 },
            // The photoreal 3D view ("Fly the day"). `available.ts` is left
            // out: the workspace imports it eagerly, and it must not drag
            // this chunk (and three.js behind it) into the Trips route.
            {
              name: 'photoreal',
              test: /[\\/]pages[\\/]Trips[\\/]photoreal[\\/](?!available)/,
              priority: 30,
              // Only these files: the atlas primitives, meta and geo they
              // import are shared with the workspace and must stay out.
              includeDependenciesRecursively: false,
            },
          ],
        },
      }
    }
  },
  server: {
    fs: {
      // Pure modules the trip map shares with the server live in server/src/trips (the preview API ships only server/src).
      allow: [searchForWorkspaceRoot(process.cwd()), path.resolve(import.meta.dirname, "../server/src/trips")],
    },
    proxy: {
      "/api": {
        // A second checkout can run its API on another port: API_PROXY_TARGET=http://localhost:3099
        target: process.env.API_PROXY_TARGET ?? "http://localhost:3000",
        changeOrigin: true
      }
    }
  }
})
