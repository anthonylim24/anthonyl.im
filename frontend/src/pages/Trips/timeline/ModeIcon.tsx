import { Footprints, Plane, Route, TrainFront } from "lucide-react"
import type { TravelMode } from "./travel"

/** The glyph for a leg's mode; both the timeline and the list view's leg rows use it. */
export function ModeIcon({ mode }: { mode: TravelMode }) {
  const props = { size: 12, strokeWidth: 2, "aria-hidden": true } as const
  switch (mode) {
    case "walk":
      return <Footprints {...props} />
    case "transit":
      return <TrainFront {...props} />
    case "road":
      return <Route {...props} />
    case "flight":
      return <Plane {...props} />
  }
}
