import { useEffect, useRef } from "react"
import { drawLandscape } from "./landscape"

/** Keep only a static print in the page. Draw again when the size or edition
 * changes, dropping old encodes when an observer fires during a resize. */
export function Postcard({ seed, edition = 0 }: { seed: string; edition?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const print = ref.current
    if (!print || typeof ResizeObserver === "undefined") return
    let version = 0
    let url: string | undefined
    const release = () => {
      if (url) URL.revokeObjectURL(url)
      url = undefined
      print.style.removeProperty("background-image")
    }
    const observer = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = print
      if (!clientWidth || !clientHeight) return
      const canvas = document.createElement("canvas")
      const ctx = canvas.getContext("2d")
      if (!ctx) return
      const scale = Math.min(window.devicePixelRatio, 2, 2400 / clientWidth)
      canvas.width = Math.round(clientWidth * scale)
      canvas.height = Math.round(clientHeight * scale)
      drawLandscape(ctx, canvas.width, canvas.height, seed, edition)
      const current = ++version
      canvas.toBlob(blob => {
        if (!blob || current !== version) return
        release()
        url = URL.createObjectURL(blob)
        print.style.backgroundImage = `url("${url}")`
      }, "image/webp", .91)
    })
    const visible = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) observer.observe(print)
      else {
        version++
        observer.unobserve(print)
        release()
      }
    }, { rootMargin: "400px" })
    if (visible) visible.observe(print)
    else observer.observe(print)
    return () => {
      version++
      visible?.disconnect()
      observer.disconnect()
      release()
    }
  }, [seed, edition])
  return <span ref={ref} aria-hidden className="orbit-art" />
}
