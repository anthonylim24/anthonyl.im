import { useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { ClosingContext, EXIT_DEADLINE_MS } from "./presenceHooks"

// Overlays leave the way they came instead of vanishing in one frame. Two
// pieces, for the two ways an overlay is put on screen:
//
// - `Presence` wraps a caller that mounts a dialog only while something is
//   set (`{shareId && <ShareDialog …/>}`). It keeps the dialog mounted with
//   the last value while the kit dialog inside animates out, and tells that
//   dialog it is closing even though the caller still passes `open`.
// - `useLeaving` (presenceHooks.ts) is for an element a component shows
//   itself (a menu, the calendar): it stays mounted, inert, until its own
//   exit animation ends.
//
// The exit animations live in index.css (Trips blocks), keyed on
// `data-state="closed"`, transform and opacity only.

/**
 * Rendered inside a dialog's Content, which Radix keeps mounted until its
 * closing animation ends: its unmount is the end of a `Presence` exit.
 */
export function ExitSignal() {
  const exited = useContext(ClosingContext)?.exited
  useEffect(() => () => exited?.(), [exited])
  return null
}

/**
 * Renders `children(value)` while `when` is set, and for the length of the
 * exit after it is cleared, with the value it last had. `when` must be stable
 * between renders (state, an id, a boolean): a new object every render reads
 * as a new overlay each time.
 */
export function Presence<T>({ when, children }: { when: T | null | undefined | false; children: (value: T) => ReactNode }) {
  const [seen, setSeen] = useState(when)
  /** The value shown while leaving; null when nothing is leaving. */
  const [leaving, setLeaving] = useState<{ value: T } | null>(null)
  if (when !== seen) {
    setSeen(when)
    setLeaving(!when && seen ? { value: seen } : null)
  }

  const exited = useCallback(() => setLeaving(null), [])
  // A dialog that never mounted (its chunk still loading) reports nothing.
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(exited, EXIT_DEADLINE_MS)
    return () => clearTimeout(timer)
  }, [leaving, exited])

  const closing = !when && leaving !== null
  const context = useMemo(() => ({ closing, exited }), [closing, exited])
  const value = when || leaving?.value
  if (!value) return null
  return <ClosingContext.Provider value={context}>{children(value)}</ClosingContext.Provider>
}
