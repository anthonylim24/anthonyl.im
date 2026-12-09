const files = import.meta.glob<string>('../seals/*.webp', { eager: true, query: '?url', import: 'default' })
/** Earned seals are Blender renders of pressed wax (`bun art/render.ts seals`), keyed by badge id. */
export const SEAL_ART: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, url]) => [path.slice('../seals/'.length, -'.webp'.length), url]),
)
