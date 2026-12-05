import type { Trip } from "../types"
import { copyText, type CopyResult } from "./clipboard"
import { itineraryText } from "./itineraryText"

// Hand the itinerary to another app: the clipboard, or the system share
// sheet. The text is built before the first await so the browser still
// counts the call as part of the click (clipboard and share both need that).

export type ShareResult = "shared" | "cancelled" | CopyResult

/** What to announce after each outcome; a dismissed share sheet says nothing. */
export const COPY_MESSAGE: Record<ShareResult, string | null> = {
  copied: "Itinerary copied",
  shared: "Itinerary shared",
  cancelled: null,
  failed: "Couldn't copy the itinerary",
}

/** Copy the itinerary as plain text, ready to paste into a message. */
export function copyItinerary(trip: Trip, options: { includeNotes?: boolean } = {}): Promise<CopyResult> {
  return copyText(itineraryText(trip, { format: "plain", includeNotes: options.includeNotes }))
}

/** Open the share sheet with the itinerary; copy it where there is no share sheet. */
export async function shareItinerary(trip: Trip): Promise<ShareResult> {
  const text = itineraryText(trip, { format: "plain" })
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title: trip.name, text })
      return "shared"
    } catch (error) {
      // Closing the sheet is a choice, not a failure. Compared by name, not
      // `instanceof DOMException`, which differs across test realms.
      if ((error as { name?: unknown } | null)?.name === "AbortError") return "cancelled"
      // Anything else (no permission, nothing to share to): copy instead.
    }
  }
  return copyText(text)
}
