import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { Footprints, Pencil, Plane, Route, Sunrise, Sunset, TrainFront, TriangleAlert } from "lucide-react"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { clockMinutes } from "../dayClock"
import { ItemIcon } from "../ItemIcon"
import { splitDay } from "../map/geo"
import { FAHRENHEIT, formatTemp, soaking, weatherKind, wetDuring, wetSpells, wetWord, type DayForecast, type WetSpell } from "../forecast"
import { capitalise, plural, titleCase } from "../meta"
import type { ItineraryItem, Trip, TripDay } from "../types"
import { scrollBehavior } from "../workspace/scroll"
import { rainLine } from "../workspace/stopAlerts"
import { DoneFold } from "./DoneFold"
import { StopRef } from "./StopRef"
import {
  clockLabel,
  clockRange,
  doneFold,
  FREE_LABEL_MIN,
  freeAhead,
  isOver,
  layoutDay,
  outcomeOf,
  leaveAt,
  legWords,
  stopNumbers,
  stopTitle,
  timeScale,
  yAt,
  type TimelineBlock,
  type TimelineConflict,
  type TimelineGap,
} from "./timeline"
import { timetable, tl } from "./timeline.stylex"
import { formatMinutes, type TravelMode } from "./travel"

/** A wet spell's glyph: snow falls as snow, thunder as a bolt. */
function WetIcon({ spell, strong = false, label }: { spell: WetSpell; strong?: boolean; label?: string }) {
  const Icon = weatherKind(spell.code).icon
  return (
    <Icon
      size={12}
      strokeWidth={strong ? 2.25 : 1.75}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      {...sx(tl.noShrink)}
    />
  )
}

export interface DayTimelineProps {
  trip: Trip
  day: TripDay
  atlas?: boolean
  nextId?: string
  activeId: string | null
  hotId: string | null
  onSelect: (itemId: string) => void
  /** Opens a stop's editor; without it the timeline offers none (a viewer). */
  onEdit?: (itemId: string) => void
  onHover: (itemId: string | null) => void
  /**
   * Now on this day's clock, when the day is under way: minutes from its
   * midnight, past 1440 in the small hours after it (`dayNow` in
   * `live/liveTrip.ts`), or "HH:mm" when the day's own date is today. Draws
   * the now line and decides what is over.
   */
  now?: number | string
  /** The day's live forecast: hour temperatures, likely rain and the light on the ruler. */
  forecast?: DayForecast
  /** Today's finished stops, folded or not; shared with the list. Without it the timeline keeps its own. */
  fold?: { open: boolean; onToggle: () => void }
}

/** An hour is 60px: a long stop stays a card, not a tall empty box; short ones grow to their minimum. */
const PX_PER_MIN = 1
/** Blocks sit 1px inside their minutes so the hour rule between two shows. */
const INSET = 1
/** The smallest block is still a 44px target with a time and a title. */
const BLOCK_MIN_PX = 44
/** Stacked beside an overlapping stop the column is narrow: room for the time and two title lines. */
const STACKED_MIN_PX = 12 + 22 + 36
const WARN_PX = 18
/** A leg's label: one line, or two with "Leave by". */
const GAP_LABEL_PX = { one: 26, two: 42 }
/** Line boxes inside a block, in px (see timeline.stylex.ts). */
const LINE = { chrome: 12, time: 16, badge: 22, title: 18, meta: 16, warn: 18 }

const DAY_MIN = 24 * 60
const STOP = "data-timeline-stop"
const EDIT = "data-timeline-edit"

/** "9 AM", "12 PM": the ruler's hour labels. */
function hourLabel(minutes: number): string {
  const hour = Math.floor((((minutes % DAY_MIN) + DAY_MIN) % DAY_MIN) / 60)
  return `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? "AM" : "PM"}`
}

/** "10:15": beside the ruler, whose hour labels already say AM or PM. */
const bareClock = (minutes: number) => clockLabel(minutes).replace(/ [AP]M$/, "")

/** Screen readers say "tilde" for ~; "about" is what is meant. */
const spoken = (text: string) => text.replace(/~(?=\d)/g, "about ")

function category(item: ItineraryItem): string | null {
  const raw = item.kind === "reservation" ? (item.reservation?.type ?? "booking") : item.location?.category
  return raw?.trim().replace(/[_-]+/g, " ").toLowerCase() || null
}


/** The glyph for a leg's mode; the list view's leg rows use it too. */
export function ModeIcon({ mode }: { mode: TravelMode }) {
  const props = { size: 12, strokeWidth: 2, "aria-hidden": true } as const
  switch (mode) {
    case "walk":
      return <Footprints {...props} />
    case "transit":
      return <TrainFront {...props} />
    case "road":
      return <Route {...props} />
    case "flight":
      return <Plane {...props} />
  }
}

function stopButtons(root: HTMLElement | null): HTMLElement[] {
  return Array.from(root?.querySelectorAll<HTMLElement>(`[${STOP}]`) ?? [])
}

/**
 * The day on a clock: a ruler of hours with each timed stop placed by the
 * minute, side by side where they overlap, the leg between them, the free
 * time worth knowing about and anything that doesn't fit. Stops with no time
 * (and places still to schedule) wait in an "Anytime" list underneath.
 */
export function DayTimeline({ trip, day, atlas = true, nextId, activeId, hotId, onSelect, onEdit, onHover, now, forecast, fold: shared }: DayTimelineProps) {
  const rootRef = useRef<HTMLElement>(null)
  const baseId = useId()
  const [focusId, setFocusId] = useState<string | null>(null)
  const [ownOpen, setOwnOpen] = useState(false)

  const full = useMemo(() => layoutDay(day), [day])
  const numbers = useMemo(() => stopNumbers(day), [day])
  const byId = useMemo(() => new Map(day.items.map((item) => [item.id, item])), [day.items])
  const parked = useMemo(() => new Set(splitDay(day).parked.map((item) => item.id)), [day])
  const dayNumber = trip.days.findIndex((d) => d.id === day.id) + 1

  // Each warning sits on the later stop: the one you would arrive late to.
  const warnings = useMemo(() => {
    const byStop = new Map<string, TimelineConflict[]>()
    for (const conflict of full.conflicts) byStop.set(conflict.ids[1], [...(byStop.get(conflict.ids[1]) ?? []), conflict])
    return byStop
  }, [full])
  const arrivals = useMemo(() => new Map(full.gaps.map((gap) => [gap.beforeId, gap])), [full])

  // Now on the ruler's clock, which decides what is over and what is free; the
  // Now line is drawn only where the ruler runs. A "HH:mm" is the day's own
  // date, so a small hour is its morning; the night after it comes as a number.
  const since = typeof now === "number" ? now : clockMinutes(now)

  // On today the stops already over fold into one line and the ruler starts at
  // the hour of now; a selected stop among them keeps the fold open.
  const folding = useMemo(() => doneFold(full, since), [full, since])
  const open = (shared?.open ?? ownOpen) || (activeId !== null && (folding?.ids.includes(activeId) ?? false))
  const toggle = shared?.onToggle ?? (() => setOwnOpen((o) => !o))
  const layout = useMemo(() => {
    if (!folding || open) return full
    const at = folding.foldAt
    return { ...full, start: at, blocks: full.blocks.filter((b) => b.end > at), gaps: full.gaps.filter((g) => g.to > at).map((g) => (g.from < at ? { ...g, from: at } : g)) }
  }, [full, folding, open])
  const nowAt = since !== null && since >= layout.start && since <= layout.end ? since : null
  // A leg is drawn when it has a journey or free time ahead worth pointing out.
  const labelled = (gap: TimelineGap) => gap.to > gap.from && (gap.travel !== undefined || freeAhead(gap, since) >= FREE_LABEL_MIN)
  const gapPx = (gap: TimelineGap) => (legWords(gap, since).leave ? GAP_LABEL_PX.two : GAP_LABEL_PX.one)

  const scale = useMemo(
    () =>
      timeScale(layout.start, layout.end, PX_PER_MIN, [
        ...layout.blocks.map((block) => ({
          from: Math.max(block.start, layout.start),
          to: block.end,
          px: (block.lanes > 1 ? STACKED_MIN_PX : BLOCK_MIN_PX) + INSET * 2 + (warnings.has(block.itemId) ? WARN_PX : 0),
        })),
        ...layout.gaps.filter(labelled).map((gap) => ({ from: gap.from, to: gap.to, px: gapPx(gap) })),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `labelled` reads only `since`
    [layout, warnings, since],
  )

  // One tab stop for the whole timeline; arrows move within it (clock order, then Anytime).
  const order = useMemo(() => [...layout.blocks.map((block) => block.itemId), ...layout.untimed], [layout])
  const tabStop = (focusId && order.includes(focusId) ? focusId : activeId && order.includes(activeId) ? activeId : order[0]) ?? null

  useEffect(() => {
    if (!activeId) return
    const target = stopButtons(rootRef.current).find((el) => el.getAttribute(STOP) === activeId)
    target?.scrollIntoView?.({ block: "nearest", behavior: scrollBehavior() })
  }, [activeId])

  // The forecast on the ruler's own clock: a time is drawn only where the ruler runs.
  const sky = useMemo(() => {
    const onRuler = (clock: string | undefined) => {
      const minutes = clockMinutes(clock)
      if (minutes === null) return null
      return [minutes, minutes + DAY_MIN].find((t) => t >= layout.start && t <= layout.end) ?? null
    }
    // The forecast's hours are the day's own date: past midnight they would be this morning's.
    const temps = new Map<number, number>()
    for (const hour of forecast?.hours ?? []) {
      const at = clockMinutes(hour.time)
      if (at !== null) temps.set(at, hour.tempC)
    }
    const rain = wetSpells(forecast?.hours ?? [])
      .map((spell) => ({ ...spell, from: Math.max(spell.from, layout.start), to: Math.min(spell.to, layout.end) }))
      .filter((spell) => spell.to > spell.from)
    return { temps, rain, sunrise: onRuler(forecast?.sunrise), sunset: onRuler(forecast?.sunset) }
  }, [forecast, layout])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const from = event.target as HTMLElement
    const editing = from.getAttribute(EDIT)
    const id = from.closest(`[${STOP}]`)?.getAttribute(STOP) ?? editing
    if (!id) return
    if (event.key === "Enter" && !editing) {
      // Handled here so the native click that would follow doesn't select twice.
      event.preventDefault()
      onSelect(id)
      return
    }
    const at = order.indexOf(id)
    const to =
      event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? order.length - 1 : null
    if (to === null) return
    event.preventDefault()
    const target = order[Math.max(0, Math.min(order.length - 1, to))]
    stopButtons(rootRef.current)
      .find((el) => el.getAttribute(STOP) === target)
      ?.focus()
  }

  const events = (id: string) => ({
    [STOP]: id,
    tabIndex: id === tabStop ? 0 : -1,
    onClick: () => onSelect(id),
    onFocus: () => {
      setFocusId(id)
      onHover(id)
    },
    onBlur: () => onHover(null),
    onMouseEnter: () => onHover(id),
    onMouseLeave: () => onHover(null),
  })

  // Beside the block, not in it: one button can't hold another. Tab goes from
  // the block to its edit button and on out of the timeline; arrows move between blocks.
  const editButton = (item: ItineraryItem, row: boolean) =>
    onEdit && (
      <button
        type="button"
        {...{ [EDIT]: item.id }}
        tabIndex={item.id === tabStop ? 0 : -1}
        aria-label={`Edit ${stopTitle(item)}`}
        title="Edit stop"
        {...sx(a.focusable, tl.edit, row && tl.editRow, "trips-tl-edit")}
        onClick={() => onEdit(item.id)}
        onFocus={() => {
          setFocusId(item.id)
          onHover(item.id)
        }}
        onBlur={() => onHover(null)}
      >
        <Pencil size={14} strokeWidth={1.75} aria-hidden />
      </button>
    )

  const descriptions: Array<{ id: string; text: string }> = []
  const describe = (text: string) => {
    if (!text) return undefined
    const id = `${baseId}-d${descriptions.length}`
    descriptions.push({ id, text })
    return id
  }

  // The hour it is now, from the forecast: the Now label carries it, since Now takes that hour's label.
  const nowTemp = nowAt === null || nowAt >= DAY_MIN ? undefined : sky.temps.get(Math.floor(nowAt / 60) * 60)
  const hours: number[] = []
  for (let t = layout.start; t <= layout.end; t += 60) hours.push(t)
  const free = layout.gaps.reduce((sum, gap) => {
    const ahead = freeAhead(gap, since)
    return ahead >= FREE_LABEL_MIN ? sum + ahead : sum
  }, 0)
  // What is still on the ruler: a clash among folded stops is behind you.
  const shown = new Set(layout.blocks.map((b) => b.itemId))
  const clashes = layout.conflicts.filter((conflict) => shown.has(conflict.ids[1]))
  const overlaps = clashes.filter((conflict) => conflict.kind === "overlap").length
  const tight = clashes.length - overlaps
  const anytimeHeading = `${baseId}-anytime`

  /** "Overlaps ②", "Tight after ②": the other stop by its map number, the same words in every view. */
  const clash = (warning: TimelineConflict) => {
    const other = byId.get(warning.ids[0])
    const ref = <StopRef number={numbers.get(warning.ids[0]) ?? null} title={other ? stopTitle(other) : "another stop"} />
    return (
      <>
        {warning.kind === "overlap" ? "Overlaps" : "Tight after"} {ref}
      </>
    )
  }

  /** A lane too narrow for the words keeps just the other stop's badge (`.trips-lane-warn` in index.css). */
  const laneWarning = (warning: TimelineConflict) => (
    <span className="trips-lane-warn">
      <span>{clash(warning)}</span>
      <span>
        <StopRef number={numbers.get(warning.ids[0]) ?? null} title="!" />
      </span>
    </span>
  )

  const paper = atlas && timetable.block
  const hover = atlas ? timetable.highlighted : tl.blockHot
  const selection = atlas ? timetable.active : tl.blockActive
  const warningInk = atlas && timetable.conflict

  const block = (b: TimelineBlock) => {
    const item = byId.get(b.itemId)
    if (!item) return null
    const number = numbers.get(item.id) ?? null
    const kind = category(item)
    const title = stopTitle(item)
    const stopWarnings = warnings.get(item.id) ?? []
    const arrival = arrivals.get(item.id)
    const from = arrival ? byId.get(arrival.afterId) : undefined
    const minutes = b.end - b.start
    const active = activeId === item.id
    const runsOn = b.end > layout.end
    const past = isOver(b, since)
    const skipped = b.outcome === "skipped"
    const wet = wetDuring(sky.rain, b.start, b.end)
    const heavy = wet !== null && soaking(wet)

    const runsIn = b.start < layout.start
    const top = yAt(scale, Math.max(b.start, layout.start)) + INSET
    const height = Math.max(0, yAt(scale, Math.min(b.end, layout.end)) - INSET - top)
    const stacked = b.lanes > 1
    // Fill the card in order of what matters: time, a title line, the warning, the rain, the kind, more title.
    // Stacked, the column is narrow: a second title line comes before the kind.
    let room = height - LINE.chrome - (stacked ? LINE.badge + LINE.title : LINE.time) - LINE.title - (stopWarnings.length > 0 ? LINE.warn : 0)
    const showRain = wet !== null && room >= LINE.meta
    if (showRain) room -= LINE.meta
    const showMeta = kind !== null && !stacked && room >= LINE.meta
    if (showMeta) room -= LINE.meta
    const lines = (stacked ? 2 : 1) + Math.max(0, Math.min(stacked ? 1 : 2, Math.floor(room / LINE.title)))

    const name = [
      b.departs ? `departs ${clockLabel(b.start)}` : b.estimated ? clockLabel(b.start) : `${clockLabel(b.start)} to ${clockLabel(b.end)}`,
      title,
      kind,
      number ? `stop ${number}` : null,
      b.outcome === "done" ? "done" : skipped ? "skipped" : null,
    ]
      .filter(Boolean)
      .join(", ")
    const description = describe(
      [
        b.estimated && !b.departs ? `Length estimated, about ${formatMinutes(minutes)}` : null,
        arrival?.travel && from ? `${spoken(arrival.travel.label)} from ${stopTitle(from)}` : null,
        ...stopWarnings.map((warning) => spoken(warning.detail)),
        wet ? `${rainLine(wet, b.start, b.end).replace(" · ", ", ")} chance` : null,
      ]
        .filter((part): part is string => Boolean(part))
        .map(capitalise)
        .join(". "),
    )

    return (
      <li
        key={item.id}
        data-active={active || undefined}
        {...sx(tl.slot, (active || hotId === item.id) && tl.slotRaised, stacked && "trips-lane", "trips-tl-stop")}
        style={{
          top,
          height,
          left: `calc(${(b.lane / b.lanes) * 100}% + 2px)`,
          width: `calc(${100 / b.lanes}% - 4px)`,
        }}
      >
        <button
          type="button"
          aria-label={name}
          aria-describedby={description}
          aria-current={active || undefined}
          {...events(item.id)}
          {...sx(
            a.focusable,
            tl.block,
            paper,
            stacked && tl.blockStacked,
            onEdit && tl.blockEditable,
            b.estimated && !b.departs && tl.blockEstimated,
            runsOn && tl.blockRunsOn,
            runsIn && tl.blockRunsIn,
            past && tl.blockPast,
            hotId === item.id && hover,
            active && selection,
          )}
        >
          {number ? (
            <span {...sx(tl.badge, past && tl.badgePast, active && tl.badgeActive)}>{number}</span>
          ) : (
            <span {...sx(tl.disc)}>
              <ItemIcon kind={item.kind} category={item.location?.category} reservationType={item.reservation?.type} size={12} strokeWidth={1.75} aria-hidden />
            </span>
          )}
          <span {...sx(tl.time, atlas && item.id === nextId && timetable.nextTime)}>
            {b.departs ? (
              `Departs ${stacked ? bareClock(b.start) : clockLabel(b.start)}`
            ) : b.estimated ? (
              <>
                {stacked ? bareClock(b.start) : clockLabel(b.start)}
                <span {...sx(tl.estimate)} title="Estimated length">
                  {" "}
                  · ~{formatMinutes(minutes)}
                </span>
              </>
            ) : (
              clockRange(b.start, b.end, stacked ? "lane" : "card")
            )}
            {stacked && kind && (
              <ItemIcon kind={item.kind} category={item.location?.category} reservationType={item.reservation?.type} size={12} strokeWidth={1.75} aria-hidden {...sx(tl.timeIcon)} />
            )}
          </span>
          <span {...sx(tl.title, past && tl.titlePast, skipped && tl.titleSkipped)} style={{ WebkitLineClamp: lines }}>
            {title}
          </span>
          {showMeta && (
            <span {...sx(tl.meta)}>
              {number && (
                <ItemIcon kind={item.kind} category={item.location?.category} reservationType={item.reservation?.type} size={12} strokeWidth={1.75} aria-hidden {...sx(tl.noShrink)} />
              )}
              {titleCase(kind)}
            </span>
          )}
          {stopWarnings.length > 0 && (
            <span {...sx(tl.warn, warningInk)}>
              <TriangleAlert size={12} strokeWidth={2} aria-hidden {...sx(tl.noShrink)} />
              <span {...sx(tl.warnText)}>
                {stacked ? laneWarning(stopWarnings[0]!) : clash(stopWarnings[0]!)}
                {!stacked && stopWarnings[0]!.kind === "tight" && <span {...sx(tl.warnDetail)}> · {stopWarnings[0]!.detail.replace(/^Tight · /, "")}</span>}
                {stopWarnings.length > 1 ? ` · +${stopWarnings.length - 1}` : ""}
              </span>
            </span>
          )}
          {showRain && wet && (
            <span {...sx(tl.meta, tl.wet, heavy && tl.wetStrong)} aria-hidden>
              <WetIcon spell={wet} strong={heavy} />
              {stacked ? `${wet.chance}%` : rainLine(wet, b.start, b.end)}
            </span>
          )}
        </button>
        {editButton(item, false)}
      </li>
    )
  }

  const gap = (g: TimelineGap) => {
    const top = yAt(scale, g.from)
    const tight = g.travel !== undefined && g.travel.minutes > g.to - g.from
    const { free, leave } = legWords(g, since)
    // The journey itself out in the rain: from when you set off to when you arrive.
    const wetLeg = g.travel === undefined ? null : wetDuring(sky.rain, leaveAt(g), g.to)
    return (
      <div key={`${g.afterId}>${g.beforeId}`} {...sx(tl.gap)} style={{ top, height: yAt(scale, g.to) - top }}>
        <span {...sx(tl.gapLine, atlas && timetable.connector, tight && tl.gapLineTight)} />
        <span {...sx(tl.gapLabel)}>
          <span {...sx(tl.gapRow)}>
            {g.travel && (
              <span {...sx(tl.gapLeg, tight && (atlas ? timetable.conflict : tl.gapTight))}>
                {tight ? <TriangleAlert size={12} strokeWidth={2} aria-hidden /> : <ModeIcon mode={g.travel.mode} />}
                {g.travel.label}
                {wetLeg && <WetIcon spell={wetLeg} label={weatherKind(wetLeg.code).sky === "snow" ? "in the snow" : "in the rain"} />}
              </span>
            )}
            {free && <span {...sx(tl.gapFree, g.travel && tl.sep)}>{free}</span>}
          </span>
          {leave && <span {...sx(tl.gapLeave)}>{leave}</span>}
        </span>
      </div>
    )
  }

  const anytimeRow = (id: string) => {
    const item = byId.get(id)
    if (!item) return null
    const number = numbers.get(id) ?? null
    const kind = category(item)
    const toSchedule = parked.has(id)
    const active = activeId === id
    const when = toSchedule ? "To schedule" : "Anytime"
    const outcome = outcomeOf(item)
    const name = [when, stopTitle(item), kind, number ? `stop ${number}` : null, outcome === "planned" ? null : outcome].filter(Boolean).join(", ")
    return (
      <li key={id} data-active={active || undefined} {...sx(tl.anyItem, "trips-tl-stop")}>
        <button
          type="button"
          aria-label={name}
          aria-current={active || undefined}
          {...events(id)}
          {...sx(a.focusable, tl.block, paper, tl.anyRow, onEdit && tl.blockEditable, hotId === id && hover, active && selection)}
        >
          {number ? (
            <span {...sx(tl.badge, active && tl.badgeActive)}>{number}</span>
          ) : (
            <span {...sx(tl.disc)}>
              <ItemIcon kind={item.kind} category={item.location?.category} reservationType={item.reservation?.type} size={12} strokeWidth={1.75} aria-hidden />
            </span>
          )}
          <span {...sx(tl.text)}>
            <span {...sx(tl.anyTitle, outcome !== "planned" && tl.titlePast, outcome === "skipped" && tl.titleSkipped)}>{stopTitle(item)}</span>
            {(kind || toSchedule) && (
              <span {...sx(tl.meta)}>
                {[kind ? titleCase(kind) : null, toSchedule ? "To schedule" : null].filter(Boolean).join(" · ")}
              </span>
            )}
          </span>
        </button>
        {editButton(item, true)}
      </li>
    )
  }

  const blocks = layout.blocks.map(block)
  const gaps = layout.gaps.filter(labelled).map(gap)

  return (
    <section ref={rootRef} aria-label={`Day ${dayNumber} timeline`} onKeyDown={onKeyDown} {...sx(tl.root)}>
      {layout.blocks.length === 0 ? (
        <p {...sx(tl.empty)}>
          {layout.untimed.length > 0
            ? "Stops with a start time appear on the timeline; the rest wait under Anytime."
            : "Nothing on the clock yet. Stops with a start time appear on the timeline."}
        </p>
      ) : (
        <>
          {/* Said for a screen reader; the sky band names the light and each leg its free time. */}
          <p {...sx(a.srOnly)}>
            {plural(layout.blocks.length, "timed stop")}
            {free > 0 && `, ${formatMinutes(free)} free${since !== null ? " from now" : ""}`}
            {(["sunrise", "sunset"] as const).map((edge) =>
              sky[edge] !== null && sky[edge] > layout.start ? `, ${edge === "sunrise" ? "sunrise" : "sunset"} ${clockLabel(sky[edge])}` : null,
            )}
            {nowAt !== null && `, now ${clockLabel(nowAt)}`}
            {sky.rain.map((spell) => `, ${wetWord(spell.code).toLowerCase()} likely ${clockRange(spell.from, spell.to, "prose")}, ${spell.chance}% chance`)}
          </p>
          {/* Clashes are the one thing a glance at the ruler can miss. */}
          {(overlaps > 0 || tight > 0) && (
            <p {...sx(tl.summary)}>
              {overlaps > 0 && (
                <span {...sx(tl.summaryPart, tl.summaryWarn, warningInk)}>
                  <TriangleAlert size={12} strokeWidth={2} aria-hidden />
                  {plural(overlaps, "overlap")}
                </span>
              )}
              {tight > 0 && (
                <span {...sx(tl.summaryPart, tl.summaryWarn, warningInk)}>
                  <TriangleAlert size={12} strokeWidth={2} aria-hidden />
                  {plural(tight, "tight leg")}
                </span>
              )}
            </p>
          )}
          {folding && (
            <DoneFold count={folding.ids.length} skipped={folding.skipped} from={folding.from} to={folding.to} open={open} onToggle={toggle} controls={`${baseId}-stops`} />
          )}
          <div {...sx(tl.ruler)}>
            <div {...sx(tl.canvas)} style={{ height: scale.height }}>
              {(["sunrise", "sunset"] as const).map((edge) => {
                const at = sky[edge]
                if (at === null || at <= layout.start) return null
                const Icon = edge === "sunrise" ? Sunrise : Sunset
                return (
                  <div key={edge} aria-hidden {...sx(tl.sun)} style={{ top: yAt(scale, at) }}>
                    <span {...sx(tl.sunMark)}>
                      <Icon size={12} strokeWidth={1.75} aria-hidden />
                    </span>
                  </div>
                )
              })}
              {sky.rain.map((spell) => {
                const strong = soaking(spell)
                return (
                  <div
                    key={spell.from}
                    aria-hidden
                    {...sx(tl.rain, strong && tl.rainStrong)}
                    style={{ top: yAt(scale, spell.from), height: yAt(scale, spell.to) - yAt(scale, spell.from) }}
                  >
                    <span {...sx(tl.rainMark)}>
                      <WetIcon spell={spell} strong={strong} />
                    </span>
                  </div>
                )
              })}
              {hours.map((t) => {
                const y = yAt(scale, t)
                // Now takes the hour's place when they would touch.
                const crowded = nowAt !== null && Math.abs(yAt(scale, nowAt) - y) < 26
                // Every third hour: enough to read the day's warming and cooling.
                const temp = (t - layout.start) % 180 === 0 && t < DAY_MIN ? sky.temps.get(t) : undefined
                return (
                  <div key={t} aria-hidden>
                    <span {...sx(tl.hourRule)} style={{ top: y }} />
                    {!crowded && (
                      <span {...sx(tl.hourLabel)} style={{ top: y }}>
                        {hourLabel(t)}
                        {temp !== undefined && <span {...sx(tl.hourTemp)}>{formatTemp(temp, FAHRENHEIT)}</span>}
                      </span>
                    )}
                  </div>
                )
              })}
              <div {...sx(tl.track)} aria-hidden>
                {gaps}
              </div>
              <ol id={`${baseId}-stops`} {...sx(tl.track)} aria-label={`${plural(layout.blocks.length, "stop")} on the clock`}>
                {blocks}
              </ol>
              {nowAt !== null && (
                <div aria-hidden>
                  <span {...sx(tl.now)} style={{ top: yAt(scale, nowAt) }} />
                  <span {...sx(tl.nowLabel)} style={{ top: yAt(scale, nowAt) }}>
                    Now
                    {nowTemp !== undefined && <span {...sx(tl.hourTemp, tl.nowTemp)}>{formatTemp(nowTemp, FAHRENHEIT)}</span>}
                  </span>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {layout.untimed.length > 0 && (
        <section aria-labelledby={anytimeHeading} {...sx(tl.anytime)}>
          <h3 id={anytimeHeading} {...sx(a.eyebrow)}>
            Anytime
          </h3>
          <ul {...sx(tl.anyList)}>{layout.untimed.map(anytimeRow)}</ul>
        </section>
      )}

      <div hidden>
        {descriptions.map((d) => (
          <span key={d.id} id={d.id}>
            {d.text}
          </span>
        ))}
      </div>
    </section>
  )
}
