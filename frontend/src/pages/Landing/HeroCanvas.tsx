import { useEffect, useRef, useState, type RefObject } from 'react'
import { sx } from '@/styles/merge'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { canRender3D } from '@/three/canRender3D'
import { hero } from './landing.stylex'

/**
 * Two layers: a static painted field (tiny chunk, shows at once and is the
 * fallback) and the live WebGPU scene (three.js chunk), which fades in on its
 * first frame. The GL canvas is created per effect run so StrictMode's double
 * mount never shares a GPU context between renderers.
 */
export function HeroCanvas({ hostRef, onLive }: { hostRef: RefObject<HTMLElement | null>; onLive?: (live: boolean) => void }) {
  const liveRef = useRef<HTMLDivElement>(null)
  const lostRef = useRef(false)
  const [painted, setPainted] = useState<string>()
  const [live, setLive] = useState(false)
  const [stillOnly, setStillOnly] = useState(false)
  useEffect(() => { onLive?.(live) }, [live, onLive])
  // Portrait vs landscape decides where the droplet (and the painting around
  // it) sits; flipping orientation rebuilds the scene instead of re-laying it.
  const [landscape, setLandscape] = useState<boolean | null>(null)
  const reducedMotion = useReducedMotion()

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (height > 0) setLandscape(width / height > 1)
    })
    ro.observe(host)
    return () => ro.disconnect()
  }, [hostRef])

  useEffect(() => {
    const host = hostRef.current
    const liveSlot = liveRef.current
    if (!host || !liveSlot || landscape === null) return

    let disposed = false
    let scene: { dispose: () => void } | null = null
    const gl = document.createElement('canvas')
    const releaseScene = () => {
      const current = scene
      scene = null
      gl.remove()
      current?.dispose()
    }
    gl.setAttribute('aria-hidden', 'true')
    Object.assign(gl.style, { width: '100%', height: '100%', display: 'block' })

    void (async () => {
      const { paintField, dropletFocus } = await import('./scene/painter')
      if (disposed) return
      const w = Math.max(1, host.clientWidth)
      const h = Math.max(1, host.clientHeight)
      const scale = Math.min(1, (w < 820 ? 1100 : 1700) / Math.max(w, h))
      const field = paintField(Math.round(w * scale), Math.round(h * scale), dropletFocus(w / h))
      setPainted(field.color.toDataURL())

      if (lostRef.current || !await canRender3D() || disposed) {
        if (!disposed) setStillOnly(true)
        return
      }
      const { createHeroScene } = await import('./scene/heroScene')
      if (disposed) return
      liveSlot.appendChild(gl)
      const created = await createHeroScene({
        canvas: gl,
        host,
        field,
        reducedMotion,
        onFirstFrame: () => {
          if (!disposed && !lostRef.current) setLive(true)
        },
        onLost: () => {
          if (disposed) return
          lostRef.current = true
          setStillOnly(true)
          setLive(false)
          releaseScene()
        },
      })
      if (disposed || lostRef.current) created.dispose()
      else scene = created
    })().catch((error: unknown) => {
      if (disposed) return
      gl.remove()
      setStillOnly(true)
      // No WebGPU/WebGL2: the painted field stays as a still.
      console.warn('[landing] live hero unavailable; showing the painted still.', error)
    })

    return () => {
      disposed = true
      releaseScene()
      setLive(false)
    }
  }, [hostRef, reducedMotion, landscape])

  return (
    <div {...sx(hero.stage)} aria-hidden="true">
      <img src={painted} alt="" {...sx(hero.still, Boolean(painted) && hero.stillShown)} />
      <div ref={liveRef} {...sx(hero.live, live && hero.liveShown)} />
      {stillOnly && !live && <img alt="" src="/collection/lab.jpg" {...sx(hero.stillLens)} />}
    </div>
  )
}
