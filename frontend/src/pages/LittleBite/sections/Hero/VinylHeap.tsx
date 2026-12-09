import { useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from 'react'
import { useLatestCallback } from '@/hooks/useLatestCallback'
import type { StickerHandle } from '../../foundation/Sticker'
import type { FoodId } from '../../foundation/stickers'
import type { HeapTable } from './heap'
import { startScene, type Scene } from './vinylScene'

/*
 * The lazy half of the hero heap: lit vinyl on a WebGL2 canvas (`vinylScene.ts`). It renders
 * nothing itself; the canvas goes into `host`, and the DOM places it draws over are hidden as it
 * draws them. `onReady` once its first frame is up, `onFail` when WebGL2 is missing or lost.
 */

export interface VinylHeapHandle {
  /** Press the heap on, each place `delays[i]` ms from now. */
  arrive(delays: readonly number[]): void
}

export default function VinylHeap({
  ref,
  table,
  arrived,
  inviting,
  host,
  bounds,
  box,
  handles,
  places,
  onReady,
  onFail,
  onTouched,
}: {
  ref?: Ref<VinylHeapHandle>
  table: HeapTable
  /** Read once: whether the stickers are already on the page when the canvas takes over. */
  arrived: boolean
  /** Read once: whether the invitation still stands. */
  inviting: boolean
  host: RefObject<HTMLElement | null>
  bounds: RefObject<HTMLElement | null>
  box: RefObject<HTMLElement | null>
  handles: RefObject<Partial<Record<FoodId, StickerHandle>>>
  places: RefObject<Partial<Record<FoodId, HTMLElement>>>
  onReady: (table: string) => void
  onFail: () => void
  onTouched: () => void
}) {
  const scene = useRef<Scene | null>(null)
  const [startArrived] = useState(arrived)
  const [startInviting] = useState(inviting)
  const touched = useLatestCallback(() => onTouched())
  const ready = useLatestCallback(() => onReady(table.name))
  const failed = useLatestCallback((error: unknown) => {
    console.warn('[littlebite] vinyl stickers fell back to the DOM:', error)
    onFail()
  })

  useImperativeHandle(ref, () => ({ arrive: (delays) => scene.current?.arrive(delays) }), [])

  useEffect(() => {
    const hostEl = host.current
    const boundsEl = bounds.current
    const boxEl = box.current
    if (!hostEl || !boundsEl || !boxEl) return
    let current: Scene
    try {
      current = startScene({
        table,
        arrived: startArrived,
        inviting: startInviting,
        host: hostEl,
        bounds: boundsEl,
        box: boxEl,
        handles: handles.current,
        places: places.current,
        onReady: ready,
        onFail: failed,
        onTouched: touched,
      })
    } catch (error) {
      failed(error)
      return
    }
    scene.current = current
    return () => {
      current.dispose()
      scene.current = null
    }
  }, [table, startArrived, startInviting, host, bounds, box, handles, places, ready, failed, touched])

  return null
}
