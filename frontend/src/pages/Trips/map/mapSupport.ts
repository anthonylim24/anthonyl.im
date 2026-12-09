import { useEffect, useState } from "react"

// What a page asks before and around the Trips map: is the page dark, can
// this browser draw the map, and the engine chunk itself. Apart from
// AtlasMap.tsx so that file exports components only (Fast Refresh), and so
// pages and tests can ask without the map component.

/** Whether the page is in dark mode (the `dark` class on <html>), kept current. */
export function useIsDark(): boolean {
  const [dark, setDark] = useState(
    () => typeof document !== "undefined" && document.documentElement.classList.contains("dark"),
  )
  useEffect(() => {
    const root = document.documentElement
    const sync = () => setDark(root.classList.contains("dark"))
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ["class"] })
    return () => observer.disconnect()
  }, [])
  return dark
}

let webgl2: boolean | null = null

/**
 * Whether this browser can draw the map. Probed once: each probe creates a
 * WebGL context (a few milliseconds, and a context the page holds until GC),
 * and the answer cannot change while the page is open.
 */
export function canRenderMap(): boolean {
  if (webgl2 !== null) return webgl2
  if (typeof window === "undefined" || typeof WebGL2RenderingContext === "undefined") return false
  try {
    const gl = document.createElement("canvas").getContext("webgl2")
    webgl2 = Boolean(gl)
    gl?.getExtension("WEBGL_lose_context")?.loseContext()
  } catch {
    webgl2 = false
  }
  return webgl2
}

let engine: Promise<typeof import("./engine")> | null = null

/**
 * The MapLibre engine chunk, fetched once. Call it ahead of need (a phone
 * warms it at idle) so the first map does not wait on the download.
 */
export function loadMapEngine(): Promise<typeof import("./engine")> {
  engine ??= import("./engine").catch((error: unknown) => {
    engine = null
    throw error
  })
  return engine
}
