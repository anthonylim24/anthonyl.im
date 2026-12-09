import { createContext, useCallback, useContext, useEffect, useState, type AnimationEvent, type RefObject } from "react"

// The hooks and context behind presence.tsx: what a dialog inside a
// `Presence` asks, and `useLeaving` for an element a component shows itself.

/** Longest exit (the 220 ms phone sheet) plus slack for a busy main thread. */
export const EXIT_DEADLINE_MS = 600

interface Closing {
  /** True once the caller let go: the dialog inside should animate out. */
  closing: boolean
  /** The dialog inside has finished leaving (its content unmounted). */
  exited: () => void
}

export const ClosingContext = createContext<Closing | null>(null)

/** Whether the surrounding `Presence` is closing what it holds. */
export function useClosing(): boolean {
  return useContext(ClosingContext)?.closing ?? false
}

/** Whether `node` has an exit animation to wait for (none under test DOMs). */
function animates(node: HTMLElement | null): boolean {
  if (!node || typeof getComputedStyle !== "function") return false
  const name = getComputedStyle(node).animationName
  return Boolean(name) && name !== "none"
}

/**
 * Keeps an element mounted after `open` turns false until its exit
 * animation ends. `ref` is the element's own ref; spread `bind` on it too:
 * it marks the closing state (`data-state="closed"`, which index.css
 * animates), makes the element inert so no focus or click lands on it, and
 * hides it from assistive tech at once.
 */
export function useLeaving<E extends HTMLElement>(open: boolean, ref: RefObject<E | null>) {
  const [seen, setSeen] = useState(open)
  const [leaving, setLeaving] = useState(false)
  if (open !== seen) {
    setSeen(open)
    setLeaving(!open)
  }

  useEffect(() => {
    if (!leaving) return
    // The animation ends it; this is the backstop, or the whole of it when
    // nothing animates.
    const timer = setTimeout(() => setLeaving(false), animates(ref.current) ? EXIT_DEADLINE_MS : 0)
    return () => clearTimeout(timer)
  }, [leaving, ref])

  const onAnimationEnd = useCallback(
    (event: AnimationEvent<E>) => {
      if (leaving && event.target === event.currentTarget) setLeaving(false)
    },
    [leaving],
  )

  return {
    present: open || leaving,
    bind: {
      "data-state": open ? "open" : "closed",
      inert: !open,
      "aria-hidden": open ? undefined : true,
      onAnimationEnd,
    } as const,
  }
}
