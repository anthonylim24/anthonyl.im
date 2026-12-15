import { useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode } from "react"
import { useReloadBlock } from "@/hooks/useReloadBlock"
import { sx } from "@/styles/merge"
import { a } from "../../atlas.stylex"
import { createTrail, TrailContext, type Trail } from "./useTrail"
import "./history.css"

// Keep a conspicuous one-tap stop outside the chapter that started capture.
function Recording({ trail }: { trail: Trail }) {
  const { status, pending } = useSyncExternalStore(trail.subscribe, trail.snapshot)
  useReloadBlock("orbit-trail", status === "recording" || pending)
  if (status !== "recording") return null
  return <aside className="trail-recording" aria-label="Location recording">
    <span role="status">GPS active</span>
    <button type="button" {...sx(a.focusable)} onClick={trail.stop}>Stop GPS</button>
  </aside>
}

export function HistoryProvider({ owner, tripId, children }: { owner: string | null; tripId: string; children: ReactNode }) {
  const trail = useMemo(() => owner && tripId ? createTrail(JSON.stringify([owner, tripId])) : null, [owner, tripId])
  useLayoutEffect(() => () => trail?.stop(), [trail])
  return <TrailContext.Provider value={trail}>
    {children}
    {trail && <Recording trail={trail}/>}
  </TrailContext.Provider>
}
