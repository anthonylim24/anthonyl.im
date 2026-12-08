declare global {
  interface Window {
    // Defined by index.html's `data-web-fonts` script, which adds the first page's sheet before any bundle runs.
    __fontsWorldAt?: (pathname: string) => string
    __loadFonts?: (sheet: string) => void
  }
}

/** Adds the web-font sheet of the world at `pathname` (the router's path), once per page. */
export function loadWorldFonts(pathname: string): void {
  const world = window.__fontsWorldAt?.(pathname)
  if (world) window.__loadFonts?.(world)
}

/** Adds the error screen's serif (RouteErrorBoundary), which no world's sheet carries but Trips'. */
export function loadErrorFont(): void {
  window.__loadFonts?.('serif')
}
