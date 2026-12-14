import { useEffect, useState } from "react"
import { coverFromLinks } from "./instagram/instagram"
import { lookupGooglePlacePhoto, lookupPhoto } from "./placePhoto"

// A photo for a stop: the picture kept from the Instagram post it was added
// from, then Google Places (when the build has a key), then Wikipedia. "none" means the card should not reserve any space for one.

export type PhotoState = { status: "loading" } | { status: "ready"; url: string } | { status: "none" }

/** Definite answers only: a photo, or none anywhere. A lookup that got no answer is asked again next time. */
const settled = new Map<string, string | null>()

/**
 * Wikipedia's fuzzy search finds the right palace but the wrong hotel or
 * restaurant ("Park Hyatt" → Grand Hyatt), and a wrong photo is worse than
 * none. Businesses only get a Google photo.
 */
export const BUSINESS = /hotel|lodging|hostel|stay|restaurant|meal|food|market|café|cafe|coffee|bakery|bar|pub|shop|store|boutique|salon|spa|clinic/i

/** Whether a picture is there to show. Kept pictures are small and cached, so loading one to find out costs little. */
function loads(url: string): Promise<boolean> {
  if (typeof Image === "undefined") return Promise.resolve(false)
  return new Promise((resolve) => {
    const probe = new Image()
    const timer = setTimeout(() => resolve(false), 4000)
    const done = (ok: boolean) => () => {
      clearTimeout(timer)
      resolve(ok)
    }
    probe.onload = done(true)
    probe.onerror = done(false)
    probe.src = url
  })
}

/** The photo, or null when no source has one. Rejects when a source that might have had one gave no answer. */
async function find(name: string, city: string, lat: number, lng: number, size: number, business: boolean, cover?: string | null): Promise<string | null> {
  // The traveller saved this place from a post: its picture is the one they know it by.
  if (cover && (await loads(cover))) return cover
  let googleFailed = false
  const google = await lookupGooglePlacePhoto({ name, city, lat, lng, maxWidth: size }).catch(() => {
    googleFailed = true
    return null
  })
  if (google) return google
  if (!business) {
    const wiki = await lookupPhoto([name], { size, point: { lat, lng } })
    if (wiki) return wiki
  }
  if (googleFailed) throw new Error("A photo source gave no answer.")
  return null
}

export function useStopPhoto(
  stop: { id: string; title: string; lat: number; lng: number; category?: string; links?: readonly string[] } | null,
  city: string,
  size = 800,
): PhotoState {
  const cover = stop ? coverFromLinks(stop.links) : null
  const business = BUSINESS.test(stop?.category ?? "")
  // A different crop needs a fresh URL. A prior landmark result must never
  // leak through once the traveller identifies a stop as a business.
  const key = stop ? JSON.stringify([stop.title, city, stop.lat.toFixed(4), stop.lng.toFixed(4), size, business, cover]) : ""
  const known = key ? settled.get(key) : null
  const [state, setState] = useState<{ key: string; photo: PhotoState }>({ key: "", photo: { status: "none" } })

  useEffect(() => {
    if (!stop || !key || settled.has(key)) return
    // Until this key's answer lands, the render below reads "loading".
    let cancelled = false
    void find(stop.title, city, stop.lat, stop.lng, size, business, cover).then(
      (url) => {
        settled.set(key, url)
        if (!cancelled) setState({ key, photo: url ? { status: "ready", url } : { status: "none" } })
      },
      () => {
        // No answer (offline, a timeout): no photo for now, but not remembered as none.
        if (!cancelled) setState({ key, photo: { status: "none" } })
      },
    )
    return () => {
      cancelled = true
    }
    // The key covers every lookup argument.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  if (!stop) return { status: "none" }
  if (known !== undefined && known !== null) return { status: "ready", url: known }
  if (known === null && settled.has(key)) return { status: "none" }
  return state.key === key ? state.photo : { status: "loading" }
}
