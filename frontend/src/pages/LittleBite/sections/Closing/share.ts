/*
 * Share this page (direction 3.9): the Web Share API where there is one, otherwise the address is
 * copied. Pure but for what it is handed, so it is tested with fakes.
 */

export interface ShareData {
  title: string
  url: string
}

export interface ShareEnv {
  /** `navigator.share`, bound; absent where the browser has none. */
  share?: (data: ShareData) => Promise<void>
  /** `navigator.clipboard.writeText`, bound; absent on an insecure origin. */
  writeText?: (text: string) => Promise<void>
  /** The old way to copy, for where the clipboard API is missing or refuses. True when it copied. */
  legacyCopy?: (text: string) => boolean
}

/**
 * - `shared`: the native sheet took it. No toast: the sheet was the feedback.
 * - `dismissed`: the visitor closed the sheet. Nothing happens.
 * - `copied`: the address is on the clipboard. The toast says so.
 * - `failed`: nothing could be done.
 */
export type ShareOutcome = 'shared' | 'dismissed' | 'copied' | 'failed'

function isAbort(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
}

export async function sharePage(env: ShareEnv, data: ShareData): Promise<ShareOutcome> {
  if (env.share) {
    try {
      await env.share(data)
      return 'shared'
    } catch (error) {
      if (isAbort(error)) return 'dismissed'
      // The sheet refused (no permission, nothing to share to): copy instead.
    }
  }
  if (env.writeText) {
    try {
      await env.writeText(data.url)
      return 'copied'
    } catch {
      // Blocked: try the old way.
    }
  }
  return env.legacyCopy?.(data.url) ? 'copied' : 'failed'
}

/** The page's own address, without a hash or a query: what a friend should open. */
export function pageAddress(location: Pick<Location, 'origin' | 'pathname'>): string {
  return `${location.origin}${location.pathname}`
}

/** The browser's share environment. */
export function browserShareEnv(): ShareEnv {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  return {
    share: typeof nav?.share === 'function' ? (data) => nav.share(data) : undefined,
    writeText: typeof nav?.clipboard?.writeText === 'function' ? (text) => nav.clipboard.writeText(text) : undefined,
    legacyCopy: (text) => {
      const field = document.createElement('textarea')
      field.value = text
      field.setAttribute('readonly', '')
      field.setAttribute('aria-hidden', 'true')
      field.style.position = 'fixed'
      field.style.opacity = '0'
      field.style.pointerEvents = 'none'
      document.body.appendChild(field)
      field.select()
      try {
        return document.execCommand('copy')
      } catch {
        return false
      } finally {
        field.remove()
      }
    },
  }
}
