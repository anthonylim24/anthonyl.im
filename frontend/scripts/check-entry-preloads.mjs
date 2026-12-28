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

// TripWorkspace must not statically pull hidden panels, dialogs, editors,
// AI panels, Select / radix-select, or budget math into the initial overview graph.
const WORKSPACE_ENTRY = 'src/pages/Trips/TripWorkspace.tsx'
const WORKSPACE_LAZY_ONLY = [
  'radix-select',
  'Select',
  'AiPanels',
  'budget',
  'DayPanel',
  'DayTimeline',
  'StopEditor',
  'AddBookingDialog',
  'ShareDialog',
]
const manifest = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'))
if (!manifest[WORKSPACE_ENTRY]) {
  console.error(`dist/.vite/manifest.json is missing ${WORKSPACE_ENTRY}`)
  process.exit(1)
}
const workspaceStatic = new Set()
const walkWorkspace = (key) => {
  if (workspaceStatic.has(key)) return
  workspaceStatic.add(key)
  for (const imp of manifest[key]?.imports ?? []) walkWorkspace(imp)
}
walkWorkspace(WORKSPACE_ENTRY)
const workspaceBanned = [...workspaceStatic]
  .map((key) => manifest[key]?.file)
  .filter((file) => file && WORKSPACE_LAZY_ONLY.some((name) => group(file) === name))
if (workspaceBanned.length) {
  console.error(`${WORKSPACE_ENTRY} statically imports lazy-only chunks: ${workspaceBanned.join(', ')}`)
  console.error('Keep DayPanel, dialogs, editors, AI panels, Select/radix-select, and budget lazy via lazyRetry.')
  process.exit(1)
}
