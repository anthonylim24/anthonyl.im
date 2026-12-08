import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { X } from "lucide-react"
import { lookupGooglePlacePhoto, lookupPhoto } from "./placePhoto"
import { a } from "./atlas.stylex"
import { c } from "./chat.stylex"
import { sx } from "@/styles/merge"

export async function lookupConciergePhoto(args: {
  name: string
  city?: string
  lat?: number
  lng?: number
  size?: number
}): Promise<string | null> {
  const size = args.size ?? 800
  let googleFailed = false
  if (typeof args.lat === "number" && typeof args.lng === "number") {
    // Google not answering still leaves Wikipedia to ask.
    const google = await lookupGooglePlacePhoto({
      name: args.name,
      city: args.city ?? "",
      lat: args.lat,
      lng: args.lng,
      maxWidth: size,
    }).catch(() => {
      googleFailed = true
      return null
    })
    if (google) return google
  }
  const queries = [args.name]
  if (args.city) queries.push(`${args.name} ${args.city}`)
  const wiki = await lookupPhoto(queries, { size })
  if (wiki || !googleFailed) return wiki
  throw new Error("A photo source gave no answer.")
}

export function ConciergePhotoThumb({
  name,
  city,
  lat,
  lng,
  compact,
  fallback,
  onOpen,
}: {
  name: string
  city?: string
  lat?: number
  lng?: number
  /** Square thumbnail beside the card text instead of a 16:9 banner. */
  compact?: boolean
  /** Shown while there is no photo (a category icon). */
  fallback?: ReactNode
  onOpen: (url: string | null) => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  // The photo that failed to load; a new lookup result gets its own try.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void lookupConciergePhoto({ name, city, lat, lng, size: 640 })
      .then((found) => {
        if (!cancelled) setUrl(found)
      })
      .catch(() => {
        if (!cancelled) setUrl(null)
      })
    return () => {
      cancelled = true
    }
  }, [name, city, lat, lng])

  const showImage = url && url !== failedUrl

  return (
    <button
      type="button"
      onClick={() => onOpen(showImage ? url : null)}
      aria-label={`View photos of ${name}`}
      {...sx(c.thumb, compact ? c.thumbCompact : undefined)}
    >
      {showImage ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          {...sx(c.thumbImg)}
          onError={() => setFailedUrl(url)}
        />
      ) : (
        <span {...sx(fallback ? c.thumbIcon : c.thumbFallback)} aria-hidden>
          {fallback ?? (name.trim().slice(0, 1) || "·")}
        </span>
      )}
    </button>
  )
}

export function ConciergePhotoViewer({
  name,
  city,
  lat,
  lng,
  initialUrl,
  onClose,
}: {
  name: string
  city?: string
  lat?: number
  lng?: number
  initialUrl?: string | null
  onClose: () => void
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const restoreRef = useRef<HTMLElement | null>(null)
  const [url, setUrl] = useState<string | null>(initialUrl ?? null)
  const [status, setStatus] = useState<"loading" | "ready" | "empty">(
    initialUrl ? "ready" : "loading",
  )

  useEffect(() => {
    if (initialUrl) return
    let cancelled = false
    void lookupConciergePhoto({ name, city, lat, lng, size: 1200 })
      .then((found) => {
        if (cancelled) return
        setUrl(found)
        setStatus(found ? "ready" : "empty")
      })
      .catch(() => {
        if (!cancelled) setStatus("empty")
      })
    return () => {
      cancelled = true
    }
  }, [name, city, lat, lng, initialUrl])

  useEffect(() => {
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    return () => {
      restoreRef.current?.focus()
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation()
        onClose()
        return
      }
      if (e.key !== "Tab") return
      const root = dialogRef.current
      if (!root) return
      const focusable = root.querySelectorAll<HTMLElement>(
        'button, [href], textarea, input, select, [tabindex]:not([tabindex="-1"])',
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement as HTMLElement | null
      if (e.shiftKey && (active === first || !root.contains(active))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [onClose])

  if (typeof document === "undefined") return null

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      {...sx("trips", "trip-chat-portal", c.viewer)}
    >
      <div {...sx(c.viewerBackdrop)} aria-hidden />
      <header {...sx(c.viewerHeader)}>
        <h2 id={titleId} {...sx(c.viewerTitle)}>
          {name}
        </h2>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close photos"
          {...sx(a.iconBtn)}
        >
          <X {...sx(c.icon18)} strokeWidth={1.75} aria-hidden />
        </button>
      </header>
      {/* "Looking up a photo…" gives way to the photo or to a note after the dialog opened: said when it does. */}
      <div {...sx(c.viewerBody)} aria-live="polite">
        {status === "loading" ? (
          <p {...sx(c.viewerNote)}>Looking up a photo…</p>
        ) : url ? (
          <img src={url} alt={name} decoding="async" {...sx(c.viewerImg)} onError={() => setUrl(null)} />
        ) : (
          <p {...sx(c.viewerNote)}>
            No photo found for {name}. Try Maps for a street view.
          </p>
        )}
      </div>
    </div>,
    document.body,
  )
}
