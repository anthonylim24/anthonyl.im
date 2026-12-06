import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { getRouteMetadata } from '@/lib/routeMetadata'
import { withViteBase } from '@/lib/routerBasename'
import { syncThemeColor } from '@/lib/themeColor'

const ICON_LINKS = [
  ["link[rel='icon'][type='image/svg+xml']", 'favicon'],
  ["link[rel='icon'][type='image/png']", 'pngIcon'],
  ["link[rel='apple-touch-icon']", 'touchIcon'],
] as const

/** Point the tab and Home Screen icons at the app that owns `pathname`. */
export function syncFavicon(pathname: string) {
  const metadata = getRouteMetadata(pathname)
  for (const [selector, key] of ICON_LINKS) {
    const href = withViteBase(metadata[key])
    const link = document.querySelector<HTMLLinkElement>(selector)
    if (link && link.getAttribute('href') !== href) {
      link.setAttribute('href', href)
    }
  }
}

export function useFavicon() {
  const { pathname } = useLocation()

  useEffect(() => {
    syncFavicon(pathname)
    syncThemeColor()
  }, [pathname])
}
