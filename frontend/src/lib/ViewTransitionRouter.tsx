import { startTransition, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Router, UNSAFE_createBrowserHistory, type Location } from 'react-router-dom'

const motionPreference = '(prefers-reduced-motion: reduce)'
const SNAPSHOT_WAIT_MS = 200
const SHARED_SNAPSHOT_WAIT_MS = 500
const ARTWORK_PRELOAD_MS = 750

function scrollEntry({ key, pathname, search, hash }: Location) {
  return `${key}:${pathname}${search}${hash}`
}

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

export function ViewTransitionRouter({ basename, children, preloadArtworkRoute }: {
  basename?: string
  children: ReactNode
  preloadArtworkRoute?: (pathname: string) => Promise<void> | undefined
}) {
  const [history] = useState(() => UNSAFE_createBrowserHistory({ v5Compat: true }))
  const [state, setState] = useState(() => ({ action: history.action, location: history.location }))
  const committed = useRef(state.location)
  const pending = useRef<{ location: Location; check: () => void; cancel: () => void } | null>(null)
  const scroll = useRef<{ location: Location; restore: () => void; cancel: () => void } | null>(null)

  useLayoutEffect(() => {
    committed.current = state.location
    if (scroll.current?.location === state.location) scroll.current.restore()
    if (pending.current?.location === state.location) pending.current.check()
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
      pending.current?.cancel()
    }
    const onMotionChange = () => {
      if (motion?.matches) skip()
    }
    motion?.addEventListener?.('change', onMotionChange)

    const unlisten = history.listen((next) => {
      const request = ++sequence
      skip()
      scroll.current?.cancel()

      const update = () => startTransition(() => setState(next))
      const from = committed.current
      const fromPath = path(from)
      const toPath = path(next.location)
      if (fromPath.split('/')[1] !== toPath.split('/')[1]) {
        positions.set(scrollEntry(from), { left: window.scrollX, top: window.scrollY })
        const position = next.action === 'POP' ? positions.get(scrollEntry(next.location)) : undefined
        const restoration = window.history.scrollRestoration
        // Native Back restores against the outgoing app's height, before the
        // destination commits. Keep the old and new snapshots at their own scroll positions.
        window.history.scrollRestoration = 'manual'
        let observer: ResizeObserver | undefined
        let deadline: number | undefined
        const cancel = () => {
          observer?.disconnect()
          window.clearTimeout(deadline)
          window.history.scrollRestoration = restoration
          scroll.current = null
        }
        const restore = () => {
          if (position || !next.location.hash) {
            window.scrollTo({ ...(position ?? { left: 0, top: 0 }), behavior: 'instant' })
          }
          cancel()
          pending.current?.check()
        }
        scroll.current = {
          location: next.location,
          cancel,
          restore: () => {
            const canRestore = () => {
              const root = document.scrollingElement
              return !position || !root || root.scrollHeight - root.clientHeight >= position.top
            }
            if (canRestore()) {
              restore()
              return
            }
            // A Suspense fallback may commit before the full page has its height.
            observer = new ResizeObserver(() => {
              if (canRestore()) restore()
            })
            observer.observe(document.body)
            deadline = window.setTimeout(restore, SHARED_SNAPSHOT_WAIT_MS)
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
      const preload = artwork && preloadArtworkRoute?.(next.location.pathname)
      const animate = () => {
        if (request !== sequence) return
        if (motion?.matches) {
          update()
          return
        }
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
            return new Promise<void>((resolve) => {
              const settle = () => {
                observer?.disconnect()
                window.clearTimeout(deadline)
                pending.current = null
                resolve()
              }
              const check = () => {
                if (committed.current !== next.location || scroll.current?.location === next.location) return
                if (artwork) {
                  const target = routeArtwork(origin, destination, preview ? 'detail' : 'preview')
                  if (target && target !== artwork) restoreNew = nameArtwork(target, name)
                  else if (preload) return
                }
                settle()
              }
              // A router commit can show Suspense's fallback before the shared element mounts.
              const observer = preload ? new MutationObserver(check) : undefined
              observer?.observe(document.body, { childList: true, subtree: true, attributes: true })
              const deadline = window.setTimeout(() => {
                if (active === transition) skip()
                else settle()
              }, preload ? SHARED_SNAPSHOT_WAIT_MS : SNAPSHOT_WAIT_MS)
              pending.current = {
                location: next.location,
                check,
                cancel: settle,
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
      }
      if (preload) {
        // Load the destination while the old page is still interactive, not while snapshots hold the screen.
        const start = () => {
          if (deadline === undefined) return
          window.clearTimeout(deadline)
          deadline = undefined
          animate()
        }
        let deadline: number | undefined = window.setTimeout(start, ARTWORK_PRELOAD_MS)
        void preload.then(start, start)
      } else {
        animate()
      }
    })

    return () => {
      ++sequence
      skip()
      scroll.current?.cancel()
      motion?.removeEventListener?.('change', onMotionChange)
      unlisten()
    }
  }, [basename, history, preloadArtworkRoute])

  return (
    <Router basename={basename} location={state.location} navigationType={state.action} navigator={history}>
      {children}
    </Router>
  )
}
