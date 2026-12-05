import type { Trip } from "../types"
import { copyText, type CopyResult } from "./clipboard"
import { itineraryText } from "./itineraryText"

// The itinerary as text on the clipboard. The text is built before the
// first await so the browser still counts the call as part of the click.

/** What to announce after each outcome. */
export const COPY_MESSAGE: Record<CopyResult, string> = {
  copied: "Itinerary copied",
  failed: "Couldn't copy the itinerary",
}

/** Copy the itinerary as plain text, ready to paste into a message. */
export function copyItinerary(trip: Trip, options: { includeNotes?: boolean } = {}): Promise<CopyResult> {
  return copyText(itineraryText(trip, { format: "plain", includeNotes: options.includeNotes }))
}
