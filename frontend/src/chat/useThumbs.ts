import { useEffect, useRef, useState } from 'react'
import type { Thumbs } from './scene/thumbs'

/**
 * The live picture renderer for toys Lim made up, which have no pre-render:
 * made the first time the box opens with one (it shares the 3D scene's chunk,
 * which is loaded by then) and kept. Null until ready, or where there is no
 * GPU: those cards then show a colour swatch.
 */
export function useThumbs(open: boolean, night: boolean, reducedMotion: boolean): Thumbs | null {
  const [thumbs, setThumbs] = useState<Thumbs | null>(null)
  const [wanted, setWanted] = useState(false)
  if (open && !wanted) setWanted(true)
  const nightRef = useRef(night)
  useEffect(() => {
    nightRef.current = night
    thumbs?.setNight(night)
  }, [night, thumbs])
  useEffect(() => {
    if (!wanted) return
    let gone = false
    let made: Thumbs | null = null
    void (async () => {
      const { createThumbs } = await import('./scene/thumbs')
      const created = await createThumbs({ night: nightRef.current, reducedMotion })
      if (gone) created.dispose()
      else setThumbs((made = created))
    })().catch((error: unknown) => {
      console.warn('[chat] toy pictures unavailable; showing swatches.', error)
    })
    return () => {
      gone = true
      made?.dispose()
      setThumbs(null)
    }
  }, [wanted, reducedMotion])
  return thumbs
}
