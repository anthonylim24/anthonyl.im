import { startTransition, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Router, UNSAFE_createBrowserHistory, type Location } from 'react-router-dom'

const motionPreference = '(prefers-reduced-motion: reduce)'
const SNAPSHOT_WAIT_MS = 200

function routeArtwork(origin: string, destination: string, direction: 'preview' | 'detail') {
  return document.querySelector<HTMLElement>(
    `[data-route-${direction}="${CSS.escape(destination)}"][data-route-origin="${CSS.escape(origin)}"]`,
  )
}

function nameArtwork(element: HTMLElement, name: string) {
  const previous = element.style.viewTransitionName
  element.style.viewTransitionName = name
  return () => { element.style.viewTransitionName = previous }
}

export function ViewTransitionRouter({ basename, children }: { basename?: string; children: ReactNode }) {
  const [history] = useState(() => UNSAFE_createBrowserHistory({ v5Compat: true }))
  const [state, setState] = useState(() => ({ action: history.action, location: history.location }))
  const committed = useRef(state.location)
  const pending = useRef<{ location: Location; resolve: () => void } | null>(null)
  const scroll = useRef<{ location: Location; restore: (committed: boolean) => void } | null>(null)

  useLayoutEffect(() => {
    committed.current = state.location
    if (scroll.current?.location === state.location) {
      scroll.current.restore(true)
      scroll.current = null
    }
    if (pending.current?.location === state.location) {
      pending.current.resolve()
      pending.current = null
    }
  }, [state.location])

  useLayoutEffect(() => {
    const motion = window.matchMedia?.(motionPreference)
    let active: ViewTransition | undefined
    let clearArtwork: (() => void) | undefined
    let sequence = 0
    const positions = new Map<string, { left: number; top: number }>()
    const path = (location: Location) => location.pathname.slice(basename?.length ?? 0).replace(/\/$/, '') || '/'

    const skip = () => {
      active?.skipTransition()
      active = undefined
      clearArtwork?.()
      clearArtwork = undefined
    }
    const onMotionChange = () => {
      if (motion?.matches) skip()
    }
    motion?.addEventListener?.('change', onMotionChange)

    const unlisten = history.listen((next) => {
      const request = ++sequence
      skip()
      pending.current?.resolve()
      pending.current = null
      scroll.current?.restore(false)
      scroll.current = null

      const update = () => startTransition(() => setState(next))
      const from = committed.current
      const fromPath = path(from)
      const toPath = path(next.location)
      if (fromPath.split('/')[1] !== toPath.split('/')[1] && !next.location.hash) {
        positions.set(from.key, { left: window.scrollX, top: window.scrollY })
        const restoration = window.history.scrollRestoration
        // Native Back restores against the outgoing app's height, before the
        // destination commits. Keep the old and new snapshots at their own scroll positions.
        window.history.scrollRestoration = 'manual'
        scroll.current = {
          location: next.location,
          restore: (didCommit) => {
            window.history.scrollRestoration = restoration
            if (!didCommit) return
            const position = next.action === 'POP' ? positions.get(next.location.key) : undefined
            window.scrollTo({ ...position ?? { left: 0, top: 0 }, behavior: 'instant' })
          },
        }
      }
      if (
        !document.startViewTransition ||
        motion?.matches ||
        next.action === 'REPLACE' ||
        from.pathname === next.location.pathname
      ) {
        update()
        return
      }

      const preview = routeArtwork(fromPath, toPath, 'preview')
      const artwork = preview ?? routeArtwork(toPath, fromPath, 'detail')
      const origin = preview ? fromPath : toPath
      const destination = preview ? toPath : fromPath
      const name = CSS.escape(`route-artwork-${destination}`)
      const restoreOld = artwork ? nameArtwork(artwork, name) : undefined
      let restoreNew: (() => void) | undefined
      const clear = () => {
        restoreOld?.()
        restoreNew?.()
        if (clearArtwork === clear) clearArtwork = undefined
      }
      clearArtwork = clear

      let transition: ViewTransition
      try {
        transition = document.startViewTransition(() => {
          if (request !== sequence) return
          const deadline = window.setTimeout(() => {
            if (active === transition) skip()
          }, SNAPSHOT_WAIT_MS)
          // React may keep the old route while the new route's lazy chunk loads.
          // Capture the new view after React commits, not merely after queueing it.
          return new Promise<void>((resolve) => {
            pending.current = {
              location: next.location,
              resolve: () => {
                window.clearTimeout(deadline)
                if (artwork && clearArtwork === clear) {
                  const target = routeArtwork(origin, destination, preview ? 'detail' : 'preview')
                  if (target && target !== artwork) restoreNew = nameArtwork(target, name)
                }
                resolve()
              },
            }
            update()
          })
        })
      } catch {
        clear()
        update()
        return
      }
      active = transition
      const captured = () => {
        if (clearArtwork === clear) clear()
      }
      void transition.ready.then(captured, captured)
      const finished = () => {
        if (active === transition) active = undefined
      }
      void transition.finished.then(finished, finished)
    })

    return () => {
      ++sequence
      skip()
      pending.current?.resolve()
      pending.current = null
      scroll.current?.restore(false)
      scroll.current = null
      motion?.removeEventListener?.('change', onMotionChange)
      unlisten()
    }
  }, [basename, history])

  return (
    <Router basename={basename} location={state.location} navigationType={state.action} navigator={history}>
      {children}
    </Router>
  )
}
