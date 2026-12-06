import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { getRouteMetadata } from '@/lib/routeMetadata'
import { withViteBase } from '@/lib/routerBasename'
import { syncThemeColor } from '@/lib/themeColor'

/** Point the tab icon at the app that owns `pathname`. */
export function syncFavicon(pathname: string) {
  const href = withViteBase(getRouteMetadata(pathname).favicon)
  const link = document.querySelector<HTMLLinkElement>("link[rel='icon'][type='image/svg+xml']")
  if (link && link.getAttribute('href') !== href) {
    link.setAttribute('href', href)
  }
}

export function useFavicon() {
  const { pathname } = useLocation()

  useEffect(() => {
    syncFavicon(pathname)
    syncThemeColor()
  }, [pathname])
}
