/** Gemini grounding metadata for the trips concierge: the sources a reply
 *  cites, and the URL and place-id checks applied to every grounding chunk. */

export interface ConciergeSource {
  kind: "maps" | "web"
  title: string
  uri: string
}

export interface GeminiGroundingChunk {
  kind: "maps" | "web"
  title: string
  uri: string
  placeId?: string
}

export interface GeminiGrounding {
  chunks: GeminiGroundingChunk[]
  webSearchQueries: string[]
}

export type PlaceGeocoder = (
  query: string,
) => Promise<{ lat: number; lng: number; address?: string; placeId?: string } | null>

export function safeHttpUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined
  try {
    const url = new URL(value.trim())
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
    return url.toString()
  } catch {
    return undefined
  }
}

export function normalizePlaceId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const id = trimmed.startsWith("places/") ? trimmed.slice("places/".length) : trimmed
  return /^[A-Za-z0-9_-]{8,256}$/.test(id) ? id : undefined
}

function clip(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

export function sourcesFromGrounding(grounding: GeminiGrounding | undefined): ConciergeSource[] {
  if (!grounding?.chunks.length) return []
  const out: ConciergeSource[] = []
  const seen = new Set<string>()
  for (const chunk of grounding.chunks) {
    const uri = safeHttpUrl(chunk.uri)
    if (!uri || seen.has(uri)) continue
    seen.add(uri)
    out.push({
      kind: chunk.kind,
      title: clip(chunk.title, 160) || (chunk.kind === "maps" ? "Google Maps" : "Source"),
      uri,
    })
  }
  return out.slice(0, 8)
}
