import {
  Suspense,
  memo,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import { ArrowRight, Copy, Orbit as OrbitIcon, MoreHorizontal, Plus, RotateCcw, Search, Share2, Sparkles, Trash2, Users, X } from "lucide-react"
import { OverlayBoundary } from "@/components/OverlayBoundary"
import { lazyRetry } from "@/lib/lazyRetry"
import { reportClientEvent } from "@/lib/telemetry"
import { stylex, sx } from "@/styles/merge"
import { useLatestCallback } from "@/hooks/useLatestCallback"
import { useReloadBlock } from "@/hooks/useReloadBlock"
import { useTabTitle } from "@/hooks/useTabTitle"
import { useAuthReady, useGetToken, useViewer } from "@/lib/safeAuth"
import { deleteTrip, duplicateTrip, getTrip } from "./tripsApi"
import { extractInstagramUrls } from "./instagram/instagram"
import { ACCENT_FILL, dayCount, formatRange, plural, resolveAccent, tripTiming, visibleTags, type TripPhase } from "./meta"
import { AtlasMap } from "./map/AtlasMap"
import { canRenderMap, useIsDark } from "./map/mapSupport"
import { formatCoord, type AtlasPin, type LngLat } from "./map/geo"
import { Menu, Modal, Spinner, type MenuItem } from "./components/kit"
import { ShareDialog } from "./components/ShareDialog"
import { Presence } from "./components/presence"
import { TripCover } from "./components/TripCover"
import { atlasFigures } from "./live/atlasFigures"
import { countdownLabel } from "./live/liveTrip"
import { useNow } from "./live/useNow"
import { todayDay } from "./today"
import { useShowCopy, useTripsDevice } from "./offline/tripsDevice"
import { canLoadTripList, loadTripList } from "./offline/tripList"
import { READ_TIMEOUT_MS } from "./offline/network"
import type { Trip, TripSummary } from "./types"
import { a } from "./atlas.stylex"
import { foldText } from "./command/commands"
import { tripListCommands } from "./command/tripCommands"
import { useRegisterCommands } from "./command/commandHooks"
import { idx as s } from "./index.stylex"

const Orbit = lazyRetry(() => import("./orbit/Orbit"))
const ORBIT_KEY = "trips-orbit"

function prefersOrbit() {
  try {
    return localStorage.getItem(ORBIT_KEY) === "on"
  } catch {
    return false
  }
}

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; trips: TripSummary[] }

const BUCKETS: Array<{ phase: TripPhase; label: string }> = [
  { phase: "now", label: "Happening now" },
  { phase: "upcoming", label: "Upcoming" },
  { phase: "past", label: "Past" },
]

const REST_CENTER: LngLat = { lat: 22, lng: 12 }

/**
 * The cards' countdowns change at midnight in each trip's zone. A quarter-hour
 * clock lands on every zone's midnight (all offsets are whole quarter hours)
 * and does next to nothing in between.
 */
const COUNTDOWN_STEP_MS = 15 * 60_000

function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable || Boolean(target.closest('[role="dialog"]'))
}

function tripHref(trip: Pick<TripSummary, "id" | "slug">): string {
  return `/trips/${trip.slug ?? trip.id}`
}

/** Runs `fn` when the browser is next idle (by `timeout` at the latest); returns a cancel. */
function whenIdle(fn: () => void, timeout: number): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(fn, { timeout })
    return () => window.cancelIdleCallback(id)
  }
  const timer = setTimeout(fn, 300)
  return () => clearTimeout(timer)
}

/**
 * Cover pictures drawn this session, by trip version and theme, so coming
 * back to the index draws nothing again. Oldest first; a few dozen at most.
 */
const drawnStills = new Map<string, string>()
const STILLS_KEPT = 48

function keepStill(key: string, url: string) {
  drawnStills.delete(key)
  drawnStills.set(key, url)
  if (drawnStills.size > STILLS_KEPT) drawnStills.delete(drawnStills.keys().next().value!)
}

const PHONE_QUERY = "(max-width: 899.98px)"

/** On a phone the globe waits for its turn: the list comes first. Elsewhere, or without the APIs to wait with, it mounts at once. */
function deferGlobe(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    typeof IntersectionObserver !== "undefined" &&
    window.matchMedia(PHONE_QUERY).matches
  )
}

/**
 * True once `ref` has been on screen and the browser has had an idle moment,
 * so the ambient globe (MapLibre, tiles, WebGL) never competes with a phone's
 * first paint of the trip list. Always true where `deferGlobe` says not to wait.
 */
function useGlobeReady(ref: RefObject<HTMLElement | null>, orbit: boolean): boolean {
  const [ready, setReady] = useState(() => !deferGlobe())
  useEffect(() => {
    const element = ref.current
    if (orbit || ready || !element) return
    let cancelIdle = () => {}
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        cancelIdle = whenIdle(() => setReady(true), 2000)
      },
      { rootMargin: "200px" },
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
      cancelIdle()
    }
  }, [ready, ref, orbit])
  return ready
}

interface CardActions {
  share: (trip: TripSummary) => void
  duplicate: (trip: TripSummary) => void
  remove: (trip: TripSummary) => void
}

const TripCard = memo(function TripCard({
  trip,
  live,
  when,
  order,
  still,
  actions,
  onHot,
  grouped,
}: {
  trip: TripSummary
  /** The trip is under way. */
  live: boolean
  /** The countdown chip ("In 23 days"), or the month for long-past trips. */
  when: string
  /** Position in its row, for the staggered rise. */
  order: number
  still: string | undefined
  /** The card's menu; "working" while a duplicate or delete runs; null on the device copy. */
  actions: CardActions | "working" | null
  onHot: Dispatch<SetStateAction<string | null>>
  /** Under a Now / Upcoming / Past h3: the card's title is one level below it. */
  grouped: boolean
}) {
  const Title = grouped ? "h4" : "h3"
  const tags = visibleTags(trip.tags)
  const points = useMemo(() => (trip.points ?? []).map(([lng, lat]) => ({ lat, lng })), [trip.points])
  const coverPoints = useMemo(() => (points.length > 0 ? points : trip.center ? [trip.center] : []), [points, trip.center])
  const shared = trip.collaborators.length > 0
  const places = trip.destinations.join(" · ")
  const line = [places.toLowerCase() === trip.name.trim().toLowerCase() ? "" : places, ...tags.slice(0, 2)].filter(Boolean).join(" · ")
  const enter = () => onHot(trip.id)
  const leave = () => onHot((current) => (current === trip.id ? null : current))
  const items: MenuItem[] =
    actions && actions !== "working"
      ? [
          { label: "Share…", icon: <Share2 size={16} strokeWidth={1.75} aria-hidden />, onSelect: () => actions.share(trip) },
          { label: "Duplicate", icon: <Copy size={16} strokeWidth={1.75} aria-hidden />, onSelect: () => actions.duplicate(trip) },
          ...(trip.access === "owner"
            ? [
                {
                  label: "Delete trip…",
                  icon: <Trash2 size={16} strokeWidth={1.75} aria-hidden />,
                  danger: true,
                  separated: true,
                  onSelect: () => actions.remove(trip),
                },
              ]
            : []),
        ]
      : []
  return (
    <article
      {...sx(stylex.defaultMarker(), s.card)}
      style={{ animationDelay: `${Math.min(order, 8) * 60}ms` }}
      data-trip-accent={resolveAccent(trip.accent)}
      onMouseEnter={enter}
      onMouseLeave={leave}
    >
      <span {...sx(s.cardLift)} aria-hidden />
      <Link
        to={tripHref(trip)}
        {...sx(s.cardLink)}
        aria-label={`${trip.name}, ${formatRange(trip.startDate, trip.endDate)}`}
        onFocus={enter}
        onBlur={leave}
      />
      <div {...sx(s.cardCover)}>
        <TripCover seed={trip.id} points={coverPoints} still={still} />
        <div {...sx(s.cardBadges)}>
          <span {...sx(s.badge)}>
            {live && <span {...sx(s.liveDot)} aria-hidden />}
            {when}
          </span>
          {trip.status === "draft" && <span {...sx(s.badge)}>Draft</span>}
        </div>
      </div>
      <div {...sx(s.cardBody)}>
        <Title {...sx(a.display, s.cardTitle, a.wrapName)}>{trip.name}</Title>
        <p {...sx(a.small)}>
          {formatRange(trip.startDate, trip.endDate)} · {plural(dayCount(trip.startDate, trip.endDate), "day")}
        </p>
        {line ? <p {...sx(a.small, a.wrap)}>{line}</p> : null}
      </div>
      <div {...sx(s.cardFoot)}>
        <span {...sx(a.row, a.small)}>
          {plural(trip.placeCount ?? 0, "place")}
          <span aria-hidden>·</span>
          {shared ? (
            <span {...sx(a.chip)} title={plural(trip.collaborators.length, "guest")}>
              <Users size={12} strokeWidth={2} aria-hidden />
              {trip.collaborators.length + 1} people
            </span>
          ) : (
            "Only you"
          )}
        </span>
        <span {...sx(s.cardMenu)}>
          {actions === null ? null : actions === "working" ? (
            <span {...sx(a.iconBtn)} role="status" aria-label="Working">
              <Spinner />
            </span>
          ) : (
            <Menu
              label={`Options for ${trip.name}`}
              side="up"
              trigger={<MoreHorizontal size={18} strokeWidth={1.75} aria-hidden />}
              items={items}
            />
          )}
        </span>
      </div>
    </article>
  )
})

/** The day of a trip under way that is today, as a path; the trip itself when no day is today. */
function todayPath(trip: Pick<TripSummary, "id" | "slug">, doc: Pick<Trip, "timezone" | "days">, now: number): string {
  const day = todayDay(doc, now)
  return day ? `${tripHref(trip)}/day/${encodeURIComponent(day.id)}` : tripHref(trip)
}

/** What a trip's card already shows, for the share sheet to lay itself out from. */
function knownForShare(trip: TripSummary | undefined) {
  return trip && { name: trip.name, access: trip.access, people: trip.collaborators.length }
}

export function TripsIndex() {
  useTabTitle("Trips")
  const navigate = useNavigate()
  const getToken = useGetToken()
  const readToken = useLatestCallback(getToken)
  const authReady = useAuthReady()
  const viewer = useViewer()
  const [state, setState] = useState<LoadState>({ status: "loading" })
  const [reloadKey, setReloadKey] = useState(0)
  const [, startTransition] = useTransition()
  const { store, owner, mode } = useTripsDevice()
  /** Set while the list on screen is the copy kept on this device: when it was taken. */
  const [copiedAt, setCopiedAt] = useState<number | null>(null)
  useShowCopy(copiedAt === null ? null : { what: "list", savedAt: copiedAt, unsaved: false })
  /** Nothing that needs the server (create, share, duplicate, delete) while reading the device copy. */
  const onDevice = copiedAt !== null || mode === "copy"
  const [query, setQuery] = useState("")
  const deferredQuery = useDeferredValue(query)
  const [hot, setHot] = useState<string | null>(null)
  const [shareId, setShareId] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<TripSummary | null>(null)
  /** The delete or duplicate in flight, and the trip it is for. */
  const [action, setAction] = useState<{ kind: "delete" | "duplicate"; id: string } | null>(null)
  // A duplicate is two requests (create, then copy the plan in): an app update between them leaves an empty copy.
  useReloadBlock("trips-index-action", action !== null)
  const mounted = useRef(true)
  const [toast, setToast] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const dark = useIsDark()
  const [stills, setStills] = useState<Record<string, string>>(() => Object.fromEntries(drawnStills))
  const now = useNow(COUNTDOWN_STEP_MS)
  const globeRef = useRef<HTMLDivElement>(null)
  const [orbit, setOrbit] = useState(prefersOrbit)
  const globeReady = useGlobeReady(globeRef, orbit)
  function chooseOrbit(enabled: boolean) {
    setOrbit(enabled)
    setHot(null)
    try {
      if (enabled) localStorage.setItem(ORBIT_KEY, "on")
      else localStorage.removeItem(ORBIT_KEY)
    } catch {
      // The toggle still works when the browser blocks storage.
    }
  }
  /** The days of the trip under way, read when someone reaches for the "Now" link. */
  const [liveDoc, setLiveDoc] = useState<{ id: string; doc: Pick<Trip, "timezone" | "days"> } | null>(null)
  const liveFetch = useRef<{ id: string; promise: Promise<Pick<Trip, "timezone" | "days"> | null> } | null>(null)

  useEffect(() => {
    if (!canLoadTripList(authReady, { mode })) return
    let cancelled = false
    loadTripList(readToken, { store, owner, mode }).then(
      ({ trips, copiedAt: at }) => {
        if (cancelled) return
        setCopiedAt(at)
        startTransition(() => setState({ status: "success", trips }))
      },
      (err: unknown) => {
        if (cancelled) return
        const message = err instanceof Error ? err.message : String(err)
        // A background refresh that fails keeps the list already on screen.
        setState((current) => (current.status === "success" ? current : { status: "error", message }))
      },
    )
    return () => {
      cancelled = true
    }
  }, [authReady, reloadKey, readToken, store, owner, mode])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return
      if (event.key === "/") {
        event.preventDefault()
        searchRef.current?.focus()
      } else if (event.key === "n") {
        event.preventDefault()
        navigate("/trips/new")
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [navigate])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(timer)
  }, [toast])

  const trips = state.status === "success" ? state.trips : null
  const listCommands = useMemo(() => (trips ? tripListCommands(trips, navigate) : []), [trips, navigate])
  useRegisterCommands("trips", listCommands)

  // Cover pictures: one off-screen map draws each trip in turn. Cards show
  // their chart until the picture arrives (and for good without WebGL). The
  // map waits for an idle moment, so it never competes with the list's first
  // paint or the globe's.
  const stillKey = (trip: TripSummary) => `${trip.id}:${trip.updatedAt}:${dark ? "d" : "l"}`
  useEffect(() => {
    if (!trips || !canRenderMap()) return
    const todo = trips
      .filter((trip) => (trip.points?.length || trip.center) && !stills[stillKey(trip)])
      .map((trip) => ({
        key: stillKey(trip),
        points: (trip.points ?? []).map(([lng, lat]) => ({ lat, lng })),
        center: trip.center,
        color: ACCENT_FILL[resolveAccent(trip.accent)],
      }))
    if (todo.length === 0) return
    let cancel = () => {}
    let dead = false
    const cancelIdle = whenIdle(() => {
      void import("./map/engine").then(({ renderStills }) => {
        if (dead) return
        cancel = renderStills(todo, dark, (key, url) => {
          keepStill(key, url)
          setStills((current) => ({ ...current, [key]: url }))
        })
      })
    }, 1500)
    return () => {
      dead = true
      cancelIdle()
      cancel()
    }
    // `stills` is read, not a trigger: finished pictures must not restart the queue.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trips, dark])
  // Recomputed on each clock step, so a trip that starts at midnight moves to
  // "Happening now" along with its chip. The chip is the precise countdown;
  // long-past trips (no countdown) keep their month.
  const timed = useMemo(
    () => (trips ?? []).map((trip) => ({ trip, timing: tripTiming(trip), chip: countdownLabel(trip, now) })),
    [trips, now],
  )
  const figures = useMemo(() => (trips && trips.length > 0 ? atlasFigures(trips) : null), [trips])

  // An Instagram link shared to the app (share sheet → /trips?url=…) goes
  // straight to the trip it most likely belongs to: the one under way, else
  // the next one, else the latest.
  const [searchParams] = useSearchParams()
  const sharedPost = extractInstagramUrls(
    [searchParams.get("instagram"), searchParams.get("url"), searchParams.get("text")].filter(Boolean).join(" "),
  )[0]
  // With no trip to put it on, the link stays and the empty state offers to start one.
  useEffect(() => {
    if (!sharedPost || timed.length === 0) return
    const rank = { now: 0, upcoming: 1, past: 2 } as const
    const target = [...timed].sort(
      (x, y) => rank[x.timing.phase] - rank[y.timing.phase] || Math.abs(x.timing.daysAway) - Math.abs(y.timing.daysAway),
    )[0]!.trip
    navigate(`/trips/${target.slug ?? target.id}?instagram=${encodeURIComponent(sharedPost)}`, { replace: true })
  }, [sharedPost, timed, navigate])

  // Folded like the palette: "sao" finds "São Paulo", "ㅅ" finds "서울".
  const searching = foldText(deferredQuery)
  const filtered = useMemo(() => {
    if (!searching) return timed
    return timed.filter(({ trip }) => [trip.name, ...trip.destinations, ...trip.tags].some((text) => foldText(text).includes(searching)))
  }, [timed, searching])

  // A handful of trips reads best as one row (each card already says when it
  // is); the Now / Upcoming / Past headings earn their place from four up,
  // and only for buckets with trips in them (no "Past · 0").
  const groups = useMemo(() => {
    const order: Record<TripPhase, number> = { now: 0, upcoming: 1, past: 2 }
    const byDate = (phase: TripPhase) => (x: (typeof filtered)[number], y: (typeof filtered)[number]) =>
      phase === "past" ? y.trip.startDate.localeCompare(x.trip.startDate) : x.trip.startDate.localeCompare(y.trip.startDate)
    if (filtered.length <= 3) {
      const rows = [...filtered].sort(
        (x, y) => order[x.timing.phase] - order[y.timing.phase] || byDate(x.timing.phase)(x, y),
      )
      return [{ phase: "all", label: null as string | null, rows }]
    }
    return BUCKETS.map(({ phase, label }) => ({
      phase: phase as string,
      label: label as string | null,
      rows: filtered.filter((t) => t.timing.phase === phase).sort(byDate(phase)),
    })).filter((group) => group.rows.length > 0)
  }, [filtered])

  const orbitTrips = useMemo(() => groups.flatMap(group => group.rows.map(row => row.trip)), [groups])
  const pins = useMemo<AtlasPin[]>(
    () =>
      filtered.flatMap(({ trip }) =>
        trip.center
          ? [{ id: trip.id, lat: trip.center.lat, lng: trip.center.lng, title: trip.name, variant: "trip" as const, accent: resolveAccent(trip.accent) }]
          : [],
      ),
    [filtered],
  )

  const nextUp = useMemo(() => {
    const live = timed.find((t) => t.timing.phase === "now")
    if (live) return live
    return timed.filter((t) => t.timing.phase === "upcoming").sort((x, y) => x.timing.daysAway - y.timing.daysAway)[0]
  }, [timed])

  const hotTrip = hot ? timed.find((t) => t.trip.id === hot)?.trip : undefined
  // At rest the globe faces the next trip, so its pin and label sit mid-sphere.
  const framePoints = hotTrip?.center ? [hotTrip.center] : nextUp?.trip.center ? [nextUp.trip.center] : pins
  const upcomingCount = timed.filter((t) => t.timing.phase !== "past").length

  // "Now: Seoul" opens today's day. The list has no days, so the trip is read
  // the first time someone points at, focuses or taps the link.
  const liveTrip = nextUp?.timing.phase === "now" ? nextUp.trip : null
  const loadLive = (trip: TripSummary) => {
    if (liveFetch.current?.id === trip.id) return liveFetch.current.promise
    const promise = getTrip(readToken, trip.id, { timeoutMs: READ_TIMEOUT_MS }).then(
      ({ trip: full }) => {
        const doc = { timezone: full.timezone, days: full.days }
        if (mounted.current) setLiveDoc({ id: trip.id, doc })
        return doc
      },
      () => {
        liveFetch.current = null
        return null
      },
    )
    liveFetch.current = { id: trip.id, promise }
    return promise
  }
  const nextHref = !nextUp
    ? null
    : liveTrip && liveDoc?.id === liveTrip.id
      ? todayPath(liveTrip, liveDoc.doc, now.getTime())
      : tripHref(nextUp.trip)

  const remove = async (trip: TripSummary) => {
    const mine = { kind: "delete" as const, id: trip.id }
    setAction(mine)
    setActionError(null)
    try {
      await deleteTrip(readToken, trip.id)
      setConfirm(null)
      setToast(`Deleted “${trip.name}”.`)
      setState((current) =>
        current.status === "success" ? { status: "success", trips: current.trips.filter((t) => t.id !== trip.id) } : current,
      )
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setAction((current) => (current === mine ? null : current))
    }
  }

  const duplicate = async (trip: TripSummary) => {
    const mine = { kind: "duplicate" as const, id: trip.id }
    setAction(mine)
    try {
      const { trip: full } = await getTrip(readToken, trip.id, { timeoutMs: READ_TIMEOUT_MS })
      const copy = await duplicateTrip(readToken, full)
      // Only open the copy if the index is still on screen.
      if (mounted.current) navigate(tripHref(copy))
    } catch (err) {
      setToast(`Couldn’t duplicate that trip. (${err instanceof Error ? err.message : String(err)})`)
    } finally {
      setAction((current) => (current === mine ? null : current))
    }
  }

  const deleting = confirm !== null && action?.kind === "delete" && action.id === confirm.id

  // Stable, so a card re-renders only when its own trip, picture or chip changes.
  const share = useLatestCallback((trip: TripSummary) => setShareId(trip.id))
  const copy = useLatestCallback((trip: TripSummary) => void duplicate(trip))
  const askDelete = useLatestCallback((trip: TripSummary) => {
    setActionError(null)
    setConfirm(trip)
  })
  const cardActions = useMemo<CardActions>(() => ({ share, duplicate: copy, remove: askDelete }), [share, copy, askDelete])

  return (
    <>
    <div {...sx(orbit && s.night)}>
    <div {...sx(s.page, s.heroPage)}>
      <div {...sx(s.viewBar)}>
        <button type="button" {...sx(s.orbitToggle, orbit && s.orbitOn)} aria-pressed={orbit} aria-label="Orbit experimental view" onClick={() => chooseOrbit(!orbit)}>
          <OrbitIcon size={18} aria-hidden />
          Orbit <span {...sx(s.experimental)}>Experimental</span>
          <span {...sx(s.track, orbit && s.trackOn)} aria-hidden><span {...sx(s.knob, orbit && s.knobOn)} /></span>
        </button>
      </div>
      {orbit ? (
        <OverlayBoundary onError={(error) => {
          reportClientEvent("trips_orbit_failed", error.message)
          chooseOrbit(false)
          setToast("Orbit couldn’t load. Showing the standard view.")
        }}>
          <Suspense fallback={<p role="status" {...sx(s.loadingOrbit)}>Loading Orbit…</p>}>
            {trips && <Orbit trips={orbitTrips} onDevice={onDevice} href={tripHref} still={trip => stills[stillKey(trip)]} />}
          </Suspense>
        </OverlayBoundary>
      ) : (
      <section {...sx(s.hero)} aria-labelledby="trips-hero-title">
        <div {...sx(s.heroCopy)}>
          <p {...sx(a.eyebrow)}>
            {trips
              ? trips.length === 0
                ? "No trips yet"
                : `${plural(trips.length, "trip")}${upcomingCount > 0 ? ` · ${upcomingCount} ahead` : ""}`
              : "Trips"}
          </p>
          <h1 id="trips-hero-title" {...sx(a.display, s.heroTitle)}>
            Where to <span {...sx(a.italic)}>next?</span>
          </h1>
          {!onDevice && (
            <div {...sx(s.heroActions)}>
              <Link to="/trips/new" {...sx(a.btn, a.btnPrimary)}>
                <Plus size={18} strokeWidth={2} aria-hidden />
                Plan a trip
              </Link>
              <Link to="/trips/new?ai=1" {...sx(a.btn, a.btnSecondary)}>
                <Sparkles size={16} strokeWidth={1.75} aria-hidden />
                Draft one with AI
              </Link>
            </div>
          )}
          {/* Holds the "Next" link's place while the list loads, so the globe
              and the list under it (on phones) don't jump when it arrives. */}
          {state.status === "loading" && <span {...sx(a.skeleton, s.nextUpSkeleton)} aria-hidden />}
          {nextUp && nextHref && (
            <Link
              to={nextHref}
              {...sx(s.nextUp)}
              data-trip-accent={resolveAccent(nextUp.trip.accent)}
              onPointerEnter={() => liveTrip && void loadLive(liveTrip)}
              onFocus={() => liveTrip && void loadLive(liveTrip)}
              onClick={(event) => {
                if (!liveTrip || liveDoc?.id === liveTrip.id) return
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                // Not read yet (a tap gives no hover): read it, then go. A failed read opens the trip.
                event.preventDefault()
                void loadLive(liveTrip).then((doc) => {
                  if (mounted.current) navigate(doc ? todayPath(liveTrip, doc, Date.now()) : tripHref(liveTrip))
                })
              }}
            >
              <span {...sx(s.liveDot)} aria-hidden />
              <span {...sx(a.truncate)}>
                {nextUp.timing.phase === "now" ? "Now" : "Next"}: {nextUp.trip.name}
              </span>
              <span {...sx(a.mono, a.muted, a.noShrink)}>{nextUp.chip ?? nextUp.timing.label}</span>
              <ArrowRight size={16} strokeWidth={1.75} aria-hidden {...sx(a.noShrink)} />
            </Link>
          )}
        </div>
        <div ref={globeRef} {...sx(s.globe)}>
          {globeReady && (
            <AtlasMap
              ambient
              pins={pins}
              framePoints={framePoints}
              frameKey={`${hot ?? "all"}:${pins.map((p) => p.id).join(",")}`}
              restCenter={REST_CENTER}
              hotId={hot}
              onSelect={(id) => {
                const trip = trips?.find((t) => t.id === id)
                if (trip) navigate(tripHref(trip))
              }}
              onHover={setHot}
              label={
                pins.length > 0
                  ? `Globe with ${plural(pins.length, "trip")} pinned. Each pin opens its trip.`
                  : "Globe. Trips appear here as pins once they have a destination."
              }
            />
          )}
          {hotTrip?.center && (
            <p {...sx(a.eyebrow, s.globeCaption)} aria-hidden>
              {hotTrip.name} · {formatCoord(hotTrip.center)}
            </p>
          )}
        </div>
      </section>
      )}
    </div>
    </div>
    <div {...sx(s.page)}>
      {state.status === "loading" && (
        <div role="status" aria-label="Loading trips">
          {/* The same shape as the loaded head (figures, search), so the cards
              below don't shift when it fills in. */}
          <div {...sx(s.listHead)}>
            <div {...sx(s.listLead)}>
              <h2 {...sx(a.display, s.listTitle)}>Your trips</h2>
              <span {...sx(a.skeleton, s.figuresSkeleton)} aria-hidden />
            </div>
            <span {...sx(a.skeleton, s.search, s.searchSkeleton)} aria-hidden />
          </div>
          <div {...sx(s.bucket, s.grid)}>
            {[0, 1, 2].map((i) => (
              <div key={i} {...sx(a.skeleton, s.skeletonCard)} />
            ))}
          </div>
        </div>
      )}

      {state.status === "error" && (
        <div {...sx(s.empty)} role="alert">
          <h2 {...sx(a.display, s.emptyTitle)}>Couldn’t load your trips</h2>
          <p {...sx(a.body)}>Check your connection and try again. ({state.message})</p>
          <button
            type="button"
            {...sx(a.btn, a.btnSecondary)}
            onClick={() => {
              setState({ status: "loading" })
              setReloadKey((k) => k + 1)
            }}
          >
            <RotateCcw size={16} strokeWidth={1.75} aria-hidden />
            Try again
          </button>
        </div>
      )}

      {trips && trips.length === 0 && (
        <div {...sx(s.empty)}>
          <h2 {...sx(a.display, s.emptyTitle)}>
            A blank <span {...sx(a.italic)}>map.</span>
          </h2>
          {sharedPost ? (
            <p {...sx(a.body)}>Start a trip to add the places from the Instagram post you shared.</p>
          ) : (
            <p {...sx(a.body)}>Name a place and some dates, then fill in the days yourself or have AI draft them.</p>
          )}
          {!onDevice && (
            <Link to={sharedPost ? `/trips/new?instagram=${encodeURIComponent(sharedPost)}` : "/trips/new"} {...sx(a.btn, a.btnPrimary)}>
              <Plus size={18} strokeWidth={2} aria-hidden />
              Plan your first trip
            </Link>
          )}
        </div>
      )}

      {trips && trips.length > 0 && (
        <section aria-labelledby="trips-list-title">
          <div {...sx(s.listHead)}>
            <div {...sx(s.listLead)}>
              <h2 id="trips-list-title" {...sx(a.display, s.listTitle)}>
                Your trips
              </h2>
              {figures && (
                <dl {...sx(s.figures)}>
                  {[
                    { value: figures.trips, one: "Trip", many: "Trips" },
                    { value: figures.days, one: "Day", many: "Days" },
                    { value: figures.places, one: "Place", many: "Places" },
                    { value: figures.destinations, one: "Destination", many: "Destinations" },
                  ].map((figure, i) => (
                    <div key={figure.many} {...sx(s.figure, i === 0 && s.figureLead, i === 2 && s.figureRowNarrow)}>
                      <dt {...sx(a.eyebrow)}>{figure.value === 1 ? figure.one : figure.many}</dt>
                      <dd {...sx(s.figureValue)}>{figure.value.toLocaleString("en-US")}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
            <label {...sx(s.search)}>
              <Search size={16} strokeWidth={1.75} aria-hidden {...sx(a.noShrink)} />
              <span {...sx(a.srOnly)}>Search trips</span>
              <input
                ref={searchRef}
                type="search"
                value={query}
                placeholder="Search trips"
                {...sx(a.fieldBare)}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setQuery("")
                    event.currentTarget.blur()
                  }
                }}
              />
              {query ? (
                <button type="button" aria-label="Clear search" {...sx(a.iconBtn, a.iconBtnSm, s.searchClear)} onClick={() => setQuery("")}>
                  <X size={16} strokeWidth={1.75} aria-hidden />
                </button>
              ) : (
                <kbd {...sx(s.kbd)}>/</kbd>
              )}
            </label>
          </div>

          <p {...sx(a.srOnly)} role="status">
            {searching ? (filtered.length === 0 ? "No matching trips." : `${plural(filtered.length, "matching trip")}.`) : ""}
          </p>
          {filtered.length === 0 && (
            <div {...sx(s.empty)}>
              <p {...sx(a.body, a.ink)}>No trips match “{deferredQuery.trim()}”.</p>
              <button type="button" {...sx(a.btn, a.btnSecondary, a.btnSm)} onClick={() => setQuery("")}>
                Clear search
              </button>
            </div>
          )}

          {groups.map(({ phase, label, rows }, index) => {
            return (
              <div key={phase} {...sx(s.bucket)}>
                {label && (
                  <div {...sx(s.bucketHead)}>
                    <h3 {...sx(a.eyebrow)}>
                      {label} · {rows.length}
                    </h3>
                    <span {...sx(s.bucketRule)} aria-hidden />
                  </div>
                )}
                <ul {...sx(s.grid, filtered.length <= 2 && s.gridFew)}>
                  {rows.map(({ trip, timing, chip }, order) => (
                    <li key={trip.id}>
                      <TripCard
                        trip={trip}
                        live={timing.phase === "now"}
                        when={chip ?? timing.label}
                        order={order}
                        still={stills[stillKey(trip)]}
                        actions={onDevice ? null : action?.id === trip.id ? "working" : cardActions}
                        onHot={setHot}
                        grouped={label !== null}
                      />
                    </li>
                  ))}
                  {index === groups.length - 1 && !searching && !onDevice && (
                    <li>
                      <Link to="/trips/new" {...sx(s.newCard)}>
                        <span {...sx(s.newCardPlus)}>
                          <Plus size={20} strokeWidth={1.75} aria-hidden />
                        </span>
                        <span {...sx(a.body, a.ink)} style={{ fontWeight: 500 }}>
                          Plan another trip
                        </span>
                        <span {...sx(a.small)}>
                          or press <kbd {...sx(s.kbd)}>N</kbd>
                        </span>
                      </Link>
                    </li>
                  )}
                </ul>
              </div>
            )
          })}
        </section>
      )}

      <Presence when={shareId}>
        {(shareId) => (
          <ShareDialog
            open
            tripId={shareId}
            getToken={readToken}
            viewerId={viewer.id}
            known={knownForShare(trips?.find((t) => t.id === shareId))}
            onClose={() => {
              setShareId(null)
              setReloadKey((k) => k + 1)
            }}
            onLeft={() => {
              setShareId(null)
              setReloadKey((k) => k + 1)
            }}
          />
        )}
      </Presence>

      <Modal
        open={confirm !== null}
        onClose={() => !deleting && setConfirm(null)}
        title={confirm ? `Delete “${confirm.name}”?` : "Delete trip?"}
        description="The itinerary, bookings and invite links are removed for everyone on the trip. This can’t be undone."
        footer={
          <>
            <button type="button" {...sx(a.btn, a.btnSecondary)} disabled={deleting} onClick={() => setConfirm(null)}>
              Keep trip
            </button>
            <button type="button" {...sx(a.btn, a.btnDanger)} disabled={deleting} onClick={() => confirm && void remove(confirm)}>
              {deleting ? <Spinner /> : <Trash2 size={16} strokeWidth={1.75} aria-hidden />}
              Delete trip
            </button>
          </>
        }
      >
        {actionError ? (
          <p {...sx(a.alert)} role="alert">
            Couldn’t delete this trip. ({actionError})
          </p>
        ) : null}
      </Modal>

      {/* Mounted before any toast, so a screen reader hears the first one too. */}
      <p {...sx(a.srOnly)} role="status">
        {toast ?? ""}
      </p>
      {toast && (
        <div {...sx(s.toast)} aria-hidden>
          {toast}
        </div>
      )}
    </div>
    </>
  )
}
