// Fails the build if the entry HTML preloads a chunk that only some routes
// need. Every route pays for what `dist/index.html` preloads, so the heavy or
// route-specific vendor groups (see docs/bundles.md) must stay lazy. Also
// prints what the entry costs, raw and gzipped, for the bundle notes.
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const LAZY_ONLY = ['effect', 'motion', 'radix', 'supabase', 'maplibre', 'three', 'tiles3d', 'photoreal', 'sentry', 'posthog']

const html = readFileSync('dist/index.html', 'utf8')
const base = process.env.VITE_BASE?.trim().replace(/\/$/, '') ?? ''
const href = (tag) => tag.match(/(?:href|src)="([^"]+)"/)?.[1]
const preloads = [...html.matchAll(/<link[^>]+rel="modulepreload"[^>]*>/g)].map((m) => href(m[0]))
const entries = [...html.matchAll(/<script[^>]+type="module"[^>]*>/g)].map((m) => href(m[0]))
const files = [...entries, ...preloads].filter((f) => f?.startsWith(`${base}/assets/`))

// Chunk names are `<group>-<hash>.js`; `three-core` and `three-webgpu` count as three.
const group = (file) => file.split('/').pop().replace(/-[\w-]{8}\.js$/, '')
const banned = preloads.filter((file) => LAZY_ONLY.some((name) => group(file) === name || group(file).startsWith(`${name}-`)))

let raw = 0
let gz = 0
for (const file of files) {
  const bytes = readFileSync('dist' + file.slice(base.length))
  const size = gzipSync(bytes).length
  raw += bytes.length
  gz += size
  console.log(`  ${(size / 1024).toFixed(1).padStart(7)} kB gz  ${file.slice(base.length)}`)
}
console.log(`Entry JS: ${(raw / 1024).toFixed(1)} kB, ${(gz / 1024).toFixed(1)} kB gzip (${files.length} files)`)

if (banned.length) {
  console.error(`dist/index.html preloads lazy-only chunks: ${banned.join(', ')}`)
  console.error('Something in the entry graph imports them statically; see docs/bundles.md.')
  process.exit(1)
}

// TripWorkspace keeps DayPanel eager for synchronous day transitions, but
// conditional dialogs, editors, timeline, AI panels, Select, and budget math
// must stay lazy (not in TripWorkspace's static import graph).
const TRIPS_WORKSPACE_ENTRY = 'src/pages/Trips/TripWorkspace.tsx'
const TRIPS_LAZY_ONLY = ['radix-select', 'Select', 'AiPanels', 'budget']
const manifest = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'))
if (!manifest[TRIPS_WORKSPACE_ENTRY]) {
  console.error(`dist/.vite/manifest.json is missing ${TRIPS_WORKSPACE_ENTRY}`)
  process.exit(1)
}
const tripsStatic = new Set()
const walkTrips = (key) => {
  if (tripsStatic.has(key)) return
  tripsStatic.add(key)
  for (const imp of manifest[key]?.imports ?? []) walkTrips(imp)
}
walkTrips(TRIPS_WORKSPACE_ENTRY)

const tripsBanned = [...tripsStatic]
  .map((key) => manifest[key]?.file)
  .filter((file) => file && TRIPS_LAZY_ONLY.some((name) => group(file) === name || group(file).startsWith(`${name}-`)))

if (tripsBanned.length) {
  console.error(`${TRIPS_WORKSPACE_ENTRY} statically imports lazy-only chunks: ${tripsBanned.join(', ')}`)
  console.error('Dialogs, stop editors, AI panels, Select, and budget math must load lazily from TripWorkspace.')
  process.exit(1)
}

