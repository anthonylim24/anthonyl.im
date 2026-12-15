import { useLook } from "../orbit/look"
import { Suspense, useCallback, useEffect, useId, useImperativeHandle, type Ref, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import * as stylex from "@stylexjs/stylex"
import { Box, Heart, Minus, Plus, Scan } from "lucide-react"
import { sx } from "@/styles/merge"
import { layout } from "@/styles/common.stylex"
import { OverlayBoundary } from "@/components/OverlayBoundary"
import { useReducedMotion } from "@/hooks/useReducedMotion"
import { useLatestCallback } from "@/hooks/useLatestCallback"
import { boxProjection, numberedDestination, pinsKey, placeBadges, routesKey, sliceView, spanMeters, type AreaShape, type AtlasPin, type LngLat } from "./geo"
import type { AtlasMapHandle, FrameOptions, MapAngles } from "./engine"
import { ideaHoverHandlers, type IdeaHover, type ReportIdeaHover } from "./ideaHover"
import { IdeaHoverCard } from "./IdeaHoverCard"
import { useIdeaHover } from "./useIdeaHover"
import { canRenderMap, loadMapEngine, useIsDark } from "./mapSupport"
import { mapStyles as s } from "./map.stylex"

// React host for the Trips map. The MapLibre engine is a lazy chunk; until it
// arrives (and wherever WebGL is missing) a static chart of the same pins
// stands in, so the page never has a hole in it.

export interface AtlasMapProps {
  readAngles?: Ref<() => MapAngles | undefined>
  pins: readonly AtlasPin[]
  routes?: readonly LngLat[][]
  /** Small non-interactive dots under the pins. */
  dots?: readonly LngLat[]
  /** The camera re-frames whenever this string changes. */
  frameKey: string
  /** Points to frame; defaults to the pins. */
  framePoints?: readonly LngLat[]
  /** Where to look when there is nothing to frame. */
  restCenter?: LngLat
  restZoom?: number
  activeId?: string | null
  hotId?: string | null
  onSelect?: (id: string) => void
  onHover?: (id: string | null) => void
  /** Wishlist places, drawn in the wishlist color over the stops; hearts that would meet fold into one. Never framed, counted or toured. */
  ideaPins?: readonly AtlasPin[]
  /** An idea pin was picked; the id is the idea's (`trip.ideas[].id`). */
  onSelectIdea?: (ideaId: string) => void
  /** What a wishlist pin's preview card says while it is hovered or focused; no card without it. */
  ideaPreview?: (ideaId: string, via: IdeaHover["via"]) => ReactNode
  /** What a pin's preview card says while it is hovered or focused; no card without it (the Instagram sheet's places). */
  pinPreview?: (pinId: string, via: IdeaHover["via"]) => ReactNode
  /** One neighborhood drawn under the pins, framed top-down while it is. Keep the object stable: a new one redraws it. */
  area?: AreaShape | null
  /** Hero globe: slow spin, page scroll passes through, no controls. */
  ambient?: boolean
  padding?: FrameOptions["padding"]
  maxZoom?: number
  /** Hide the zoom / tilt / fit buttons (small decorative previews). */
  bare?: boolean
  /** Start top-down rather than tilted into the buildings. */
  flat?: boolean
  /** Basemap labels can crowd out the destination pins on thumbnails. */
  labels?: boolean
  label: string
  children?: ReactNode
}

const IDEAS_KEY = "trips-map-wishlist"
const NO_PINS: readonly AtlasPin[] = []

function readIdeasShown(): boolean {
  try {
    return localStorage.getItem(IDEAS_KEY) !== "hidden"
  } catch {
    return true
  }
}

/** Whether this viewer shows wishlist pins on the map: shown unless they hid them on this device. */
function useIdeasShown(): [boolean, (shown: boolean) => void] {
  const [shown, setShown] = useState(readIdeasShown)
  const change = useCallback((next: boolean) => {
    setShown(next)
    try {
      if (next) localStorage.removeItem(IDEAS_KEY)
      else localStorage.setItem(IDEAS_KEY, "hidden")
    } catch {
      // Private mode: the choice lasts for this page only.
    }
  }, [])
  return [shown, change]
}

export function AtlasMap({
  readAngles,
  pins,
  routes,
  dots,
  frameKey,
  framePoints,
  restCenter,
  restZoom,
  activeId = null,
  hotId = null,
  onSelect,
  onHover,
  ideaPins = NO_PINS,
  onSelectIdea,
  ideaPreview,
  pinPreview,
  area = null,
  ambient = false,
  padding,
  maxZoom,
  bare = false,
  flat = false,
  labels = true,
  label,
  children,
}: AtlasMapProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<AtlasMapHandle | null>(null)
  useImperativeHandle(readAngles, () => () => handleRef.current?.angles(), [])
  // No WebGL 2 means the static picture from the first paint.
  const [status, setStatus] = useState<"loading" | "ready" | "static">(() => (canRenderMap() ? "loading" : "static"))
  const [tilted, setTilted] = useState(!flat)
  const reducedMotion = useReducedMotion()
  const dark = useIsDark()
  const orbit = useLook() === "orbit"
  const select = useLatestCallback((id: string) => onSelect?.(id))
  const hover = useLatestCallback((id: string | null) => onHover?.(id))
  const selectIdea = useLatestCallback((id: string) => onSelectIdea?.(id))
  const [ideasShown, setIdeasShown] = useIdeasShown()
  const ideas = ideasShown && !ambient ? ideaPins : NO_PINS
  const [ideaHover, reportIdeaHover, holdIdeaHover] = useIdeaHover()
  // A pin hidden from the key or taken off the wishlist sends no leave event: its preview goes with it.
  const previewsIdea = ideaHover !== null && ideaPreview !== undefined && ideas.some((pin) => pin.id === ideaHover.id)
  const previewsPin = ideaHover !== null && !previewsIdea && pinPreview !== undefined && pins.some((pin) => pin.id === ideaHover.id)
  const previewed = previewsIdea || previewsPin ? ideaHover : null
  const reportPinHover = useLatestCallback((next: IdeaHover | null, how?: "leave") => {
    if (pinPreview) reportIdeaHover(next, how)
  })
  const flatPreview = bare && flat
  const latest = useRef({ pins, ideas, routes, dots, framePoints, restCenter, restZoom, padding, maxZoom, activeId, hotId, dark, orbit, area, flatPreview })
  useLayoutEffect(() => {
    latest.current = { pins, ideas, routes, dots, framePoints, restCenter, restZoom, padding, maxZoom, activeId, hotId, dark, orbit, area, flatPreview }
  })
  const framedRef = useRef(false)

  const frame = (animate: boolean) => {
    const handle = handleRef.current
    if (!handle) return
    const now = latest.current
    const points = now.framePoints ?? now.pins
    if (points.length > 0) handle.frame(points, {
      animate,
      padding: now.padding,
      maxZoom: now.maxZoom,
      // A top-down preview has no tilt controls. Fit it with absolute padding on every move.
      flat: now.area !== null || now.flatPreview,
    })
    else if (now.restCenter) handle.flyTo(now.restCenter, now.restZoom ?? 4, { animate, padding: now.padding })
  }

  useEffect(() => {
    const host = hostRef.current
    if (!host || status === "static") return
    let cancelled = false
    let handle: AtlasMapHandle | null = null
    let observer: ResizeObserver | null = null
    let raf = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const letGo = () => {
      observer?.disconnect()
      observer = null
      handle?.destroy()
      handle = null
      handleRef.current = null
      framedRef.current = false
      reportIdeaHover(null)
    }
    void loadMapEngine()
      // The chunk's evaluation, the map's construction and MapLibre's first
      // render each take a frame's worth of a phone's time. Building the map
      // just after the next paint gives each its own frame, and lets the tap
      // that showed the map paint first, instead of one long frame.
      .then(
        (mod) =>
          new Promise<typeof mod>((resolve) => {
            raf = requestAnimationFrame(() => {
              timer = setTimeout(() => resolve(mod), 0)
            })
          }),
      )
      .then(({ createAtlasMap }) => {
        if (cancelled) return
        const now = latest.current
        handle = createAtlasMap(host, {
          dark: now.dark,
          orbit: now.orbit,
          reducedMotion,
          ambient,
          flat,
          labels,
          center: now.restCenter,
          zoom: now.restZoom,
          onSelect: select,
          onHover: hover,
          onSelectIdea: selectIdea,
          onIdeaHover: reportIdeaHover,
          onPinHover: reportPinHover,
          // A dead GL context: the chart takes over for good, and the map's context and listeners go.
          onError: () => {
            letGo()
            setStatus("static")
          },
          onTilt: setTilted,
          // The workspace supplies the day label, fly button and selected
          // place alongside the map's own controls. Measure each separately.
          overlays: () => host.parentElement?.querySelectorAll("[data-map-overlay], .maplibregl-ctrl-attrib") ?? [],
          onReady: () => {
            if (cancelled) return
            // The chart's pins, one of which may be previewed, give way to the map's.
            reportIdeaHover(null)
            setStatus("ready")
          },
        })
        handleRef.current = handle
        handle.setPins(now.pins)
        handle.setIdeaPins(now.ideas)
        handle.setRoute(now.routes ?? [])
        handle.setDots(now.dots ?? [])
        handle.setActive(now.activeId)
        handle.setHot(now.hotId)
        handle.setArea(now.area)
        frame(false)
        framedRef.current = true
        if (ambient) handle.setSpin(true)
        // A hidden map (a phone on the itinerary) has no size: nothing to
        // redraw until it is shown again, which fires this once more.
        observer = new ResizeObserver(([entry]) => {
          if (entry && (entry.contentRect.width === 0 || entry.contentRect.height === 0)) return
          handle?.resize()
        })
        observer.observe(host)
      })
      .catch(() => {
        if (!cancelled) setStatus("static")
      })
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      clearTimeout(timer)
      letGo()
    }
    // The engine is created once; later prop changes flow through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ambient, labels, reducedMotion])

  // Pages rebuild pins on every edit (a keystroke in a stop's notes makes a
  // new array). MapLibre is only told when what it draws has changed.
  const pinKey = pinsKey(pins)
  const ideaKey = pinsKey(ideas)
  const routeKey = routesKey(routes ?? [])
  const dotKey = routesKey([dots ?? []])
  useEffect(() => {
    handleRef.current?.setPins(latest.current.pins)
  }, [pinKey])
  // Wishlist pins have their own marker set: a changed (or hidden) idea
  // never rebuilds the stops' markers or moves the camera.
  useEffect(() => {
    handleRef.current?.setIdeaPins(latest.current.ideas)
  }, [ideaKey, status, activeId, padding?.bottom])
  useEffect(() => {
    handleRef.current?.setRoute(latest.current.routes ?? [])
  }, [routeKey])
  useEffect(() => {
    handleRef.current?.setDots(latest.current.dots ?? [])
  }, [dotKey])
  useEffect(() => {
    handleRef.current?.setActive(activeId)
  }, [activeId])
  useEffect(() => {
    handleRef.current?.setHot(hotId)
  }, [hotId])
  useEffect(() => {
    handleRef.current?.setDark(dark, orbit)
  }, [dark, orbit])
  useEffect(() => {
    handleRef.current?.setArea(area)
  }, [area])
  useEffect(() => {
    if (!framedRef.current) return
    frame(true)
  }, [frameKey])

  const showControls = status === "ready" && !ambient && !bare
  const showLegend = ideaPins.length > 0 && !ambient && !bare

  return (
    <div {...sx(s.root, ambient && s.rootAmbient, showLegend && !showControls && s.legendAtTop)} role="region" aria-label={ideas.length > 0 ? `${label} and ${ideas.length} wishlist place${ideas.length === 1 ? "" : "s"}` : label}>
      <div ref={hostRef} {...sx(s.canvas, !ambient && s.canvasQuick, status === "ready" && s.canvasReady, "trips-map-canvas")} />
      {status !== "ready" && !(ambient && status === "loading") && (
        <StaticChart pins={pins} ideas={ideas} loading={status === "loading"} onSelectIdea={selectIdea} onIdeaHover={reportIdeaHover} />
      )}
      {status === "ready" && ambient && <span {...sx(s.shade)} aria-hidden />}
      {(showControls || showLegend) && (
        <div {...sx(s.rail)}>
          {showControls && (
            <div data-map-overlay {...sx(s.controls, "trips-ui-pill")}>
              <button type="button" {...sx(s.control)} aria-label="Zoom in" onClick={() => handleRef.current?.zoomBy(1)}>
                <Plus size={16} strokeWidth={1.75} aria-hidden />
              </button>
              <button type="button" {...sx(s.control)} aria-label="Zoom out" onClick={() => handleRef.current?.zoomBy(-1)}>
                <Minus size={16} strokeWidth={1.75} aria-hidden />
              </button>
              <span {...sx(s.controlRule)} aria-hidden />
              <button
                type="button"
                {...sx(s.control, tilted && s.controlOn)}
                aria-label="3D tilt"
                aria-pressed={tilted}
                onClick={() => setTilted(handleRef.current?.toggleTilt() ?? tilted)}
              >
                <Box size={16} strokeWidth={1.75} aria-hidden />
              </button>
              <button type="button" {...sx(s.control)} aria-label="Fit all stops" onClick={() => frame(true)}>
                <Scan size={16} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
          )}
          {/* The wishlist's key: what the hearts are, and a switch to hide them. */}
          {showLegend && (
            <div data-map-overlay {...sx(s.legend, "trips-ui-pill")}>
              <button
                type="button"
                {...sx(s.legendBtn, !ideasShown && s.legendBtnOff)}
                aria-pressed={ideasShown}
                onClick={() => setIdeasShown(!ideasShown)}
              >
                <Heart size={13} strokeWidth={2} fill={ideasShown ? "currentColor" : "none"} {...sx(s.legendMark)} aria-hidden />
                <span aria-hidden>{`Wishlist · ${ideaPins.length}`}</span>
                <span {...sx(layout.srOnly)}>{`Wishlist places on the map: ${ideaPins.length}`}</span>
              </button>
            </div>
          )}
        </div>
      )}
      {previewed && (
        // The content may load lazily: no empty frame while it does, and no broken page if it cannot.
        <OverlayBoundary key={previewed.id} onError={() => reportIdeaHover(null)}>
          <Suspense fallback={null}>
            <IdeaHoverCard hover={previewed} hold={holdIdeaHover}>
              {previewsIdea ? ideaPreview?.(previewed.id, previewed.via) : pinPreview?.(previewed.id, previewed.via)}
            </IdeaHoverCard>
          </Suspense>
        </OverlayBoundary>
      )}
      {children}
    </div>
  )
}

const CHART_W = 400
const CHART_H = 300

/**
 * Graticule + plotted pins: the loading state and the no-WebGL fallback.
 * Stops are a picture; wishlist places are real buttons on a layer of their
 * own, since in a browser with no WebGL this is the only map there is.
 */
function StaticChart({
  pins,
  ideas,
  loading,
  onSelectIdea,
  onIdeaHover,
}: {
  pins: readonly AtlasPin[]
  ideas: readonly AtlasPin[]
  loading: boolean
  onSelectIdea: (ideaId: string) => void
  onIdeaHover: ReportIdeaHover
}) {
  const uid = useId()
  // The stops set the frame and the ideas are placed in it, so a far-off idea
  // never shrinks the day; one stop (or none) has no frame of its own to keep.
  const project = boxProjection(spanMeters(pins) > 0 ? pins : [...pins, ...ideas], CHART_W, CHART_H, 56)
  const points = project ? pins.map(project) : []
  // The route joins the stops; a hotel is the day's reference, not a leg of it.
  const route = points.filter((_, i) => pins[i]!.variant !== "hotel")
  // The chart fills its box and crops the rest ("slice"): an idea in the
  // cropped band would be an invisible button that Tab still reaches.
  const chart = useRef<SVGSVGElement>(null)
  const [box, setBox] = useState<{ width: number; height: number } | null>(null)
  useEffect(() => {
    const node = chart.current
    if (!node || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setBox({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const shown = (box && sliceView(box.width, box.height, CHART_W, CHART_H)) ?? { left: 0, top: 0, right: CHART_W, bottom: CHART_H }
  // Fit the numbered postcard to the visible chart in CSS pixels. A fixed
  // viewBox would crop the outer badges or shrink their type on phones.
  const numbered = pins.length > 1 && pins.every(numberedDestination)
  const fit = numbered && box && boxProjection(pins, box.width, box.height, 16)
  const badges = fit && box
    ? placeBadges(pins.map((pin) => ({ ...fit(pin), id: pin.id, rank: Number(pin.label) })), box.width, box.height)
    : []
  const placed = project
    ? ideas.flatMap((idea) => {
        const at = project(idea)
        return at.x >= shown.left && at.x <= shown.right && at.y >= shown.top && at.y <= shown.bottom ? [{ idea, ...at }] : []
      })
    : []
  const onKey = (event: KeyboardEvent, ideaId: string) => {
    if (event.key !== "Enter" && event.key !== " ") return
    event.preventDefault()
    onSelectIdea(ideaId)
  }
  return (
    <>
      <svg
        ref={chart}
        {...sx(s.chart, loading && s.chartLoading)}
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        preserveAspectRatio="xMidYMid slice"
        aria-hidden
      >
        {Array.from({ length: 9 }, (_, i) => (
          <line key={`v${i}`} x1={i * 50} y1={0} x2={i * 50} y2={CHART_H} {...sx(s.chartRule)} />
        ))}
        {Array.from({ length: 7 }, (_, i) => (
          <line key={`h${i}`} x1={0} y1={i * 50} x2={CHART_W} y2={i * 50} {...sx(s.chartRule)} />
        ))}
        {!numbered && route.length > 1 && <polyline points={route.map((p) => `${p.x},${p.y}`).join(" ")} {...sx(s.chartRoute)} />}
        {!numbered && points.map((p, i) =>
          pins[i]!.variant === "hotel" ? (
            <rect key={pins[i]!.id} x={p.x - 5} y={p.y - 5} width={10} height={10} rx={2.5} {...sx(s.chartHotel)} />
          ) : (
            <circle key={pins[i]!.id} cx={p.x} cy={p.y} r={4} {...sx(s.chartDot)} />
          ),
        )}
      </svg>
      {numbered && (
        <svg {...sx(s.chart)} aria-hidden>
          <polyline points={badges.map(({ x, y }) => `${x},${y}`).join(" ")} {...sx(s.chartRoute)} />
          {badges.map(({ id, x, y, rank }) => (
            <g key={id} transform={`translate(${x} ${y})`}>
              <circle r={10} fill="var(--brand)" stroke="var(--trips-raised)" strokeWidth={2} />
              <text textAnchor="middle" dominantBaseline="central" fill="var(--trips-canvas)" fontFamily="var(--trips-mono)" fontSize={12} fontWeight={600}>{rank}</text>
            </g>
          ))}
        </svg>
      )}
      {placed.length > 0 && (
        // Same viewBox and slice as the chart, so the two layers line up exactly.
        <svg {...sx(s.chart)} viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="xMidYMid slice">
          {placed.map(({ idea, x, y }, index) => (
            <g
              key={idea.id}
              role="button"
              tabIndex={0}
              aria-label={`${idea.title}, on the wishlist`}
              aria-describedby={idea.description ? `${uid}-${index}` : undefined}
              transform={`translate(${x} ${y})`}
              onClick={() => onSelectIdea(idea.id)}
              onKeyDown={(event) => onKey(event, idea.id)}
              {...ideaHoverHandlers(idea.id, onIdeaHover)}
              {...sx(stylex.defaultMarker(), s.chartIdea)}
            >
              {idea.description && <desc id={`${uid}-${index}`}>{idea.description}</desc>}
              <circle r={11} {...sx(s.chartIdeaHit)} />
              <circle r={8.5} {...sx(s.chartIdeaFocus)} />
              <circle r={6} {...sx(s.chartIdeaRing)} />
              <Heart x={-3.25} y={-3.25} width={6.5} height={6.5} strokeWidth={0} fill="currentColor" aria-hidden />
            </g>
          ))}
        </svg>
      )}
    </>
  )
}
