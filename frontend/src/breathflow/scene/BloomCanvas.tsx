import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type RefObject } from 'react'
import { sx } from '@/styles/merge'
import { canRender3D } from '@/three/canRender3D'
import { useResolvedBreathflowTheme } from '../platform/useBreathflowTheme'
import type { Pigment } from '../pigments'
import { useReducedMotion } from '../platform/useReducedMotion'
import { wc } from '../styles/watercolor.stylex'
import type { BreathSample } from './breathDrive'
import type { BloomMode, BloomScene, BloomTarget } from './catScene'
import { releaseBloomScene, sceneFailed, sceneLost, shared } from './bloomSlot'

export interface BloomCanvasHandle {
  poke(clientX: number, clientY: number): void
}

interface BloomCanvasProps {
  /** Where the bloom sits; the painted fallback is drawn inside it too. */
  anchorRef: RefObject<HTMLElement | null>
  /** The page's header band: the scene paints nothing above its lower edge. */
  ceilingRef?: RefObject<HTMLElement | null>
  /** Receives drag/poke in play mode (defaults to the canvas host). */
  pointerHostRef?: RefObject<HTMLElement | null>
  mode: BloomMode
  pigment: Pigment
  read: () => BreathSample
  vignette?: boolean
  /** Nothing of the page is drawn over the scene (full screen): it lights the paper's tooth itself. */
  ownPaper?: boolean
  /** The progress stroke the scene brushes around the anchor (BloomAnchor draws it while the scene can't). */
  stroke?: 'ring' | 'box' | null
  /** Re-render one frame when this changes (reduced motion renders on demand). */
  tick?: unknown
  /** The live scene painted its first frame (hide the CSS wash) or went away. */
  onLive?: (live: boolean) => void
  /** Time to show the page: the scene painted, failed, or is taking too long. */
  onReady?: () => void
  style?: Parameters<typeof sx>[0]
}

/** Pages hold their reveal this long at most before showing the painted wash. */
const REVEAL_TIMEOUT_MS = 5000

/**
 * Two layers: a painted CSS wash inside the anchor (stays if WebGPU/WebGL2
 * is unavailable or lost) and the live scene, lazily imported so three.js
 * stays out of BreathFlow's first chunk. The scene and its canvas outlive
 * the page: unmounting detaches it, the next BloomCanvas re-attaches it.
 */
export const BloomCanvas = forwardRef<BloomCanvasHandle, BloomCanvasProps>(function BloomCanvas(
  { anchorRef, ceilingRef, pointerHostRef, mode, pigment, read, vignette = false, ownPaper = false, stroke = null, tick, onLive, onReady, style },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<BloomScene | null>(null)
  const [live, setLive] = useState(false)
  const reducedMotion = useReducedMotion()
  const night = useResolvedBreathflowTheme() === 'dark'
  const latest = useRef({ pigment, night, read, onLive, onReady })
  latest.current.read = read
  latest.current.onLive = onLive
  latest.current.onReady = onReady

  useImperativeHandle(ref, () => ({
    poke: (x, y) => sceneRef.current?.poke(x, y),
  }), [])

  useEffect(() => {
    const host = hostRef.current
    const anchor = anchorRef.current
    if (!host || !anchor) return
    // One object for the component's life (render updates its fields), so
    // the cleanup below still reaches the newest onLive.
    const props = latest.current
    const me = {
      onLost: () => {
        sceneRef.current = null
        setLive(false)
        latest.current.onLive?.(false)
        latest.current.onReady?.()
      },
    }
    const reveal = () => {
      if (shared.owner === me) latest.current.onReady?.()
    }
    const timer = setTimeout(reveal, REVEAL_TIMEOUT_MS)
    const target: BloomTarget = {
      host,
      anchor,
      ceiling: ceilingRef?.current ?? null,
      pointerHost: pointerHostRef?.current ?? host,
      mode,
      vignette,
      ownPaper,
      stroke,
      read: () => latest.current.read(),
      onFirstFrame: () => {
        if (shared.owner !== me) return
        if (shared.slot.status === 'loading') shared.slot = { ...shared.slot, status: 'live' }
        setLive(true)
        latest.current.onLive?.(true)
        reveal()
      },
    }

    if ((shared.slot.status === 'loading' || shared.slot.status === 'live') && shared.slot.reducedMotion !== reducedMotion) releaseBloomScene()
    if (shared.slot.status === 'failed') {
      // The painted wash is all there is this visit; show the page now.
      latest.current.onReady?.()
      clearTimeout(timer)
      return
    }
    if (shared.slot.status !== 'loading' && shared.slot.status !== 'live') {
      const canvas = document.createElement('canvas')
      canvas.setAttribute('aria-hidden', 'true')
      Object.assign(canvas.style, { width: '100%', height: '100%', display: 'block' })
      const scene: Promise<BloomScene> = canRender3D().then(async (supported) => {
        if (!supported) throw new Error('No usable WebGPU or WebGL2')
        if (shared.slot.status !== 'loading' || shared.slot.scene !== scene) throw new Error('Bloom was released')
        const { createBloomScene } = await import('./catScene')
        return createBloomScene({
          canvas,
          reducedMotion,
          night: latest.current.night,
          pigment: latest.current.pigment,
          onLost: () => sceneLost(scene),
          ...target,
        })
      })
      shared.slot = { status: 'loading', canvas, reducedMotion, scene }
      scene.catch((error: unknown) => sceneFailed(scene, error))
    }
    const { scene, canvas } = shared.slot
    host.appendChild(canvas)
    shared.owner = me
    scene.then(
      (bloom) => {
        if (shared.owner !== me) return
        sceneRef.current = bloom
        bloom.attach(target)
        bloom.setPigment(latest.current.pigment)
        bloom.setNight(latest.current.night)
      },
      () => reveal(),
    )

    return () => {
      clearTimeout(timer)
      sceneRef.current = null
      setLive(false)
      props.onLive?.(false)
      if (shared.owner !== me) return
      shared.owner = null
      // Detach unless the next page has already claimed it.
      void scene.then((bloom) => {
        if (shared.owner === null) bloom.detach()
      }, () => {})
    }
  }, [anchorRef, ceilingRef, pointerHostRef, mode, reducedMotion, vignette, ownPaper, stroke])

  const { mass, glaze } = pigment
  useEffect(() => {
    latest.current.pigment = { name: '', mass, glaze }
    sceneRef.current?.setPigment({ name: '', mass, glaze })
  }, [mass, glaze])

  useEffect(() => {
    latest.current.night = night
    sceneRef.current?.setNight(night)
  }, [night])

  useEffect(() => {
    if (reducedMotion) sceneRef.current?.requestRender()
  }, [tick, reducedMotion])

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      {...sx(wc.bloomHost, live && wc.bloomHostLive, style)}
    />
  )
})
