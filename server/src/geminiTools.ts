/** Gemini built-in grounding tools.
 *
 *  Gemini 4 Neon answers 400 to Search and Maps together ("'google_maps'
 *  and 'google_search' cannot be combined"), as does its backup, so callers
 *  send one or the other. (The trips concierge has its own tool loop: see
 *  trips/chat.ts.)
 */
export { delay, fetchGeminiWithTransientRetry } from "./igPlaces/gemini"

export type GeminiToolList = Array<Record<string, unknown>>

export const GEMINI_TOOLS_MAPS: GeminiToolList = [{ googleMaps: {} }]
export const GEMINI_TOOLS_SEARCH: GeminiToolList = [{ googleSearch: {} }]

export function toolsIncludeMaps(tools: GeminiToolList | undefined): boolean {
  return Boolean(tools?.some((t) => "googleMaps" in t))
}

export function mapsRetrievalConfig(
  latLng: { latitude: number; longitude: number } | null | undefined,
): { retrievalConfig: { latLng: { latitude: number; longitude: number } } } | undefined {
  if (
    !latLng ||
    !Number.isFinite(latLng.latitude) ||
    !Number.isFinite(latLng.longitude) ||
    latLng.latitude < -90 ||
    latLng.latitude > 90 ||
    latLng.longitude < -180 ||
    latLng.longitude > 180
  ) {
    return undefined
  }
  return { retrievalConfig: { latLng } }
}
