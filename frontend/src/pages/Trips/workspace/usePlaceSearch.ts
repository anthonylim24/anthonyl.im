import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useLatestCallback } from "@/hooks/useLatestCallback"
import { useGetToken } from "@/lib/safeAuth"
import { searchPlaces, type RankedPlaces } from "../geocode"
import type { LngLat } from "../map/geo"
import { TripPlacesContext } from "./tripPlacesContext"

const NO_RESULTS: RankedPlaces = { places: [], lead: 0 }

/** Typing pauses this long before a search goes out. */
export const SEARCH_DEBOUNCE_MS = 220

/** Debounced, abortable place search, the places near the trip (biased to `near`) first. */
export function usePlaceSearch(query: string, near: LngLat | null) {
  const getToken = useLatestCallback(useGetToken())
  const { anchors } = useContext(TripPlacesContext)
  const nearKey = near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : ""
  const latest = useRef({ near, anchors })
  useLayoutEffect(() => {
    latest.current = { near, anchors }
  })
  const text = query.trim()
  const searchKey = `${text}|${nearKey}`
  /** The last answer and the search it answers; loading is "no answer for this search yet". */
  const [search, setSearch] = useState<{ key: string; found: RankedPlaces }>({ key: "", found: NO_RESULTS })
  const searching = text.length >= 2
  const loading = searching && search.key !== searchKey
  // An answer to the text before the last keystroke is not an answer to this one: nothing to pick until it comes.
  const { places: results, lead } = searching && !loading ? search.found : NO_RESULTS

  useEffect(() => {
    if (text.length < 2) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      searchPlaces(text, latest.current.near, controller.signal, getToken, latest.current.anchors)
        .then((found) => {
          if (controller.signal.aborted) return
          setSearch({ key: searchKey, found })
        })
        .catch(() => {
          if (controller.signal.aborted) return
          setSearch({ key: searchKey, found: NO_RESULTS })
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [text, searchKey, getToken])

  return { results, lead, loading }
}
