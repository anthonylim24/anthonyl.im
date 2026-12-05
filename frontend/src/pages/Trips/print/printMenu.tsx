import { ClipboardCopy, Printer } from "lucide-react"
import type { MenuItem } from "../components/kit"
import type { Trip } from "../types"

/** "Print itinerary" for the trip menu. Pair with `usePrintItinerary`. */
export function printMenuItem(controls: { printing: boolean; print: () => void }): MenuItem {
  return {
    label: "Print itinerary",
    icon: <Printer size={16} strokeWidth={1.75} aria-hidden />,
    disabled: controls.printing,
    onSelect: controls.print,
  }
}

type Copier = typeof import("./copyItinerary")
let copier: Copier | null = null

/**
 * Fetch the itinerary-to-text code ahead of a copy. Once it is here a copy
 * runs inside the click, which the clipboard needs (Safari most strictly).
 */
export function warmCopy(): Promise<Copier> {
  return import("./copyItinerary").then((loaded) => (copier = loaded))
}

/** Copy the itinerary as plain text for a message; `announce` gets the outcome. */
export function copyTrip(trip: Trip, announce: (message: string) => void): void {
  const copy = (loaded: Copier) =>
    loaded.copyItinerary(trip).then((result) => {
      const message = loaded.COPY_MESSAGE[result]
      if (message) announce(message)
    })
  void (copier ? copy(copier) : warmCopy().then(copy)).catch(() => announce("Couldn't copy the itinerary"))
}

/** "Copy itinerary" for the trip menu. */
export function copyMenuItem(trip: Trip, announce: (message: string) => void): MenuItem {
  return {
    label: "Copy itinerary",
    icon: <ClipboardCopy size={16} strokeWidth={1.75} aria-hidden />,
    onSelect: () => copyTrip(trip, announce),
  }
}
