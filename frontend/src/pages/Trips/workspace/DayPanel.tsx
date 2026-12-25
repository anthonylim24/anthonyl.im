import { useLook } from "../orbit/look"
import { Postcard } from "../orbit/Postcard"
import { TonightLine } from "../bookings/TonightLine"
import { memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { lazyRetry } from "@/lib/lazyRetry"
import { flushSync } from "react-dom"
import { Link, useNavigate } from "react-router-dom"
import { Reorder, useDragControls } from "motion/react"
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CalendarMinus,
  CalendarPlus,
  ChevronsLeft,
  ChevronsRight,
  CopyPlus,
  Eraser,
  Heart,
  Lightbulb,
  List,
  MapPin,
  MoreHorizontal,
  NotebookPen,
  Orbit,
  Compass,
  TimerOff,
} from "lucide-react"
import { sx } from "@/styles/merge"
import { daysBetween, formatClock, formatTripDate, plural, todayIsoIn } from "../meta"
import { dayRoute, isLocated, isStop, isToSchedule, routeMeters, splitDay, type LngLat } from "../map/geo"
import { dayZone } from "../dayClock"
import { LIMITS } from "../limits"
import { formatDistance } from "../reservationView"
import { addItem, ideasFull, saveForLater } from "../tripEdits"
import { Modal } from "../components/kit"
import { Presence } from "../components/presence"
import { canAddDay, dayAfterDelete, deleteDay, duplicateDay, insertDayAfter, moveDay, outOfOrder, sortByTime, type DayPlan } from "./dayOps"
import { composing } from "@/lib/ime"
import type { EnhancementRun, ItineraryItem, Trip, TripDay } from "../types"
import type { DayOption } from "../useTripEditor"
import type { UndoMark } from "../editorMachine"
import { useLatestCallback } from "@/hooks/useLatestCallback"
import { a } from "../atlas.stylex"
import { ws as s } from "../workspace.stylex"
import { Menu, type MenuItem } from "../components/kit"
import { calendarMenuItem } from "../calendar/calendarMenu"
import { DaySky } from "./DaySky"
import { weatherKind, wetDuring, wetSpells, type DaySky as Sky, type WetSpell } from "../forecast"
import { NowLine } from "../live/NowLine"
import { clockText, dayNow, liveState, nowSlot } from "../live/liveTrip"
import { useNow } from "../live/useNow"
import type { DayTimelineProps } from "../timeline/DayTimeline"
import { ModeIcon } from "../timeline/ModeIcon"
import { timetable } from "../timeline/timeline.stylex"
import { useHolds, useLiveValue, type LiveValue } from "./liveValue"
import { DoneFold } from "../timeline/DoneFold"
import { clockLabel, stopTitle } from "../timeline/timeline"
import { sunsetPlan } from "../timing"
import { suggestStart } from "../timeline/suggestStart"
import type { DayView } from "./dayView"
import { scrollBehavior } from "./scroll"
import { stopEdits, type EditorSurface } from "./stopEdits"
import { defaultCurrency } from "../budget/currency"
import { AddStop } from "./AddStop"
import { useInsteadPrompt } from "./useInsteadPrompt"
import type { ReviewProgress } from "./aiBrief"
import { ItemCard, type CardConflict, type ItemCardProps } from "./ItemCard"
import { sameDayList, type Leg } from "./dayList"
import type { Holiday } from "../holidays"
import { Parts } from "./Parts"
import { rainBrief, stopAlerts } from "./stopAlerts"
import { stopRow } from "./stopRow"

const DayTimeline = lazyRetry(() => import("../timeline/DayTimeline").then((m) => ({ default: m.DayTimeline })))
const StopSheet = lazyRetry(() => import("./StopEditor").then((m) => ({ default: m.StopSheet })))
const AiBusy = lazyRetry(() => import("./AiPanels").then((m) => ({ default: m.AiBusy })))
const SuggestionsReview = lazyRetry(() => import("./AiPanels").then((m) => ({ default: m.SuggestionsReview })))

export interface DayPanelProps {
  trip: Trip
  day: TripDay
  dayIndex: number
  basePath: string
  editable: boolean
  locked: boolean
  /** A review is running, whichever part of the trip it covers. */
  enhancing: boolean
  /** Where that review is in the server's queue (`reviewProgress`); without it the busy line says what is running. */
  progress?: ReviewProgress
  applying: boolean
  run: EnhancementRun | null
  /** Why suggestions of `run` couldn’t be applied, by id. */
  skipReasons?: Readonly<Record<string, string>>
  dayOptions: DayOption[]
  recentIds: ReadonlySet<string>
  /** The stop under the pointer, shared with the map's pins. Only the cards it names re-render. */
  hot: LiveValue<string | null>
  activeId: string | null
  /** Stop whose editor should open (from the map's "Edit stop"); `n` is new for each request. */
  edit: { id: string; n: number } | null
  /** The day's layout, remembered on this device. */
  dayView: DayView
  onDayView: (view: DayView) => void
  surface: EditorSurface
  near: LngLat | null
  onChange: (fn: (days: TripDay[]) => TripDay[], undo?: UndoMark) => void
  /**
   * Edits the whole trip document (`editor.edit`): day operations change the
   * dates, and "Save for later" moves a stop into `trip.ideas`. Without it
   * those actions are not offered.
   */
  onEditTrip?: (fn: (doc: Trip) => Trip, undo?: UndoMark) => void
  onDelete: (dayId: string, item: ItineraryItem) => void
  onAdded: (id: string) => void
  onLocate: (id: string) => void
  /** Opens "Ideas for this day", with a brief already written when one is given. */
  onAskAi: (prompt?: string) => void
  onClear: () => void
  onApplyRun: (ids: string[]) => void
  onDismissRun: () => void
  onStopAi: () => void
  /** Present when the photoreal 3D view can open in this build. */
  onPhotoreal?: () => void
  /** Opens the Instagram import with these post links. */
  onInstagram?: (urls: string[]) => void
  /** The day's weather: the live forecast, the AI's, a held place while loading, or none. */
  sky: Sky
  /** Public holidays where the day is spent (`useHolidays`). */
  holidays?: readonly Holiday[]
}

type SortableProps = Omit<ItemCardProps, "hot" | "onHover"> & {
  hotSource: LiveValue<string | null>
  leg: Leg | null
  legWet: number | null
  /** This stop's grip is held: only then can it be dragged. */
  held: boolean
  /** Changes whenever the rows can have moved (`layoutKey` in DayPanel). */
  layoutKey: string
  onHold: (id: string | null) => void
}

/** Rebuilt with every edit to the day, so compared by their words, not by identity. */
const BY_VALUE = new Set<keyof SortableProps>(["leg", "conflict", "startAt"])
const sameProps = (prev: SortableProps, next: SortableProps) =>
  (Object.keys(next) as (keyof SortableProps)[]).every(
    (key) => Object.is(prev[key], next[key]) || (BY_VALUE.has(key) && JSON.stringify(prev[key]) === JSON.stringify(next[key])),
  )

/**
 * Memoized: typing in one stop re-renders that stop, not the whole day. Every prop must be stable.
 *
 * Motion measures a `Reorder.Item` (two forced layouts) on every render while
 * it is draggable or has no `layoutDependency`, and every item renders with
 * the group, so each keystroke anywhere on the day measured every stop. So an
 * item is draggable only while its grip is held, and measures only when
 * `layoutKey` says the rows can have moved: a reorder, an add or a delete,
 * the fold, a grip pressed or let go.
 */
const Sortable = memo(function Sortable(props: SortableProps) {
  const controls = useDragControls()
  const { leg, legWet, held, layoutKey, onHold, hotSource, ...card } = props
  const id = props.item.id
  const hot = useHolds(hotSource, id)
  const onGrip = useCallback(
    (event: ReactPointerEvent) => {
      // Motion reads `drag` when the pointer first moves: commit it before the gesture starts.
      flushSync(() => onHold(id))
      controls.start(event)
      // Added after the gesture's own listeners, so the drag has ended when this runs.
      const release = () => {
        window.removeEventListener("pointerup", release)
        window.removeEventListener("pointercancel", release)
        onHold(null)
      }
      window.addEventListener("pointerup", release)
      window.addEventListener("pointercancel", release)
    },
    [controls, onHold, id],
  )
  return (
    <Reorder.Item
      as="li"
      value={id}
      drag={held ? "y" : false}
      layoutDependency={layoutKey}
      dragListener={false}
      dragControls={controls}
      style={{ position: "relative", listStyle: "none" }}
      whileDrag={{ scale: 1.02, zIndex: 5 }}
    >
      {leg && <LegRow leg={leg} wet={legWet} atlas={card.atlas} />}
      <ItemCard {...card} hot={hot} onHover={hotSource.set} onGrip={onGrip} />
    </Reorder.Item>
  )
}, sameProps)

/**
 * The way into a stop: "940 m · 12 min walk · 1 h 08 free", then "Leave by
 * 3:18 PM", wrapping on narrow screens. `wet`: the WMO code of what falls on the way, drawn
 * after the journey as on the timeline.
 */
function LegRow({ leg, wet, atlas }: { leg: Leg; wet: number | null; atlas: boolean }) {
  const Wet = wet === null ? null : weatherKind(wet).icon
  const warning = atlas && leg.mode === "overlap" && timetable.conflict
  return (
    <div {...sx(s.item)} role="group" aria-label="Travel to this stop">
      <div {...sx(s.gutter, s.legRail)} aria-hidden>
        <span {...sx(s.gutterLine, atlas && timetable.path, "trips-gutterLine")} />
        <span {...sx(s.legGlyph, warning)}>{leg.mode === "overlap" ? <TimerOff size={14} strokeWidth={2} aria-hidden /> : <ModeIcon mode={leg.mode} />}</span>
      </div>
      <p {...sx(s.leg, atlas && timetable.leg, warning)}>
        <span>
          <Parts
            parts={[
              leg.distance,
              <>
                {leg.travel}
                {Wet && (
                  <>
                    {" "}
                    <Wet size={12} strokeWidth={1.75} aria-hidden {...sx(s.legWet)} />
                  </>
                )}
              </>,
              leg.free,
            ]}
          />
        </span>
        {leg.leave && <span {...sx(s.legLeave)}>{leg.leave}</span>}
      </p>
    </div>
  )
}

/** Focus target after a stop leaves the list: the next stop, else the one before, else the composer. */
const COMPOSER = "composer"
/** Focus target after a duplicate: the copy, found once the list has it. */
const COPY = "copy"

export function DayPanel({
  trip,
  day,
  dayIndex,
  basePath,
  editable,
  locked,
  enhancing,
  progress,
  applying,
  run,
  skipReasons,
  dayOptions,
  recentIds,
  hot,
  activeId,
  edit,
  dayView,
  onDayView,
  surface,
  near,
  onChange,
  onEditTrip,
  onDelete,
  onAdded,
  onLocate,
  onAskAi,
  onClear,
  onApplyRun,
  onDismissRun,
  onStopAi,
  onPhotoreal,
  onInstagram,
  sky,
  holidays,
}: DayPanelProps) {
  const [notesOpen, setNotesOpen] = useState(false)
  const notesRef = useRef<HTMLTextAreaElement>(null)
  // Asked for from the day's menu, which hands focus back to its button first.
  const [notesAsked, setNotesAsked] = useState(0)
  useEffect(() => {
    if (notesAsked) notesRef.current?.focus()
  }, [notesAsked])
  const [spoken, setSpoken] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)
  const navigate = useNavigate()
  const rootRef = useRef<HTMLDivElement>(null)
  /** Where keyboard focus goes once the list has re-rendered without a stop. */
  const focusNext = useRef<string | null>(null)
  // Today or already over, where the day is lived: stops can be marked Done,
  // Skipped or Loved, and the journal opens.
  const zoneToday = todayIsoIn(dayZone(trip, day))
  const lived = day.date <= zoneToday
  // The day's own clock (its zone, running into the small hours while a
  // night stop is on), ticking only on the day itself or either side of it.
  const aroundToday = Math.abs(daysBetween(day.date, zoneToday)) <= 1
  const now = useNow(60_000, aroundToday)
  const dayClock = aroundToday ? dayNow(trip, day, now) : null
  const orbit = useLook() === "orbit"
  const isToday = dayClock !== null
  const clock = dayClock === null ? null : clockText(dayClock)
  const list = sameDayList(day, dayClock)
  const slot = isToday ? nowSlot(day, trip, now) : null
  const nowLine = slot === null || clock === null ? null : <NowLine key="now-line" time={formatClock(clock)} atlas={!orbit} />
  // After the last timed stop the marker can sit before an untimed or skipped row.
  const upcoming = slot === null ? undefined : day.items[slot]
  const nextId = upcoming?.time && isStop(upcoming) && !list.past.has(upcoming.id) ? upcoming.id : undefined
  const prev = dayIndex > 0 ? trip.days[dayIndex - 1] : undefined
  const next = dayIndex < trip.days.length - 1 ? trip.days[dayIndex + 1] : undefined
  const route = useMemo(() => dayRoute(day), [day])
  const { planned, parked } = useMemo(() => splitDay(day), [day])
  const stops = planned.filter((i) => i.kind !== "section" && i.kind !== "note").length
  const toSchedule = parked.filter((i) => i.kind !== "section" && i.kind !== "note").length
  const meters = routeMeters(route)

  // The one stop whose editor (or, for a viewer, details) is open, under its
  // card or in a sheet. Every way in sets it: the card, a timeline block, the
  // map, the 3D view, a stop just added untitled.
  const [editing, setEditing] = useState<string | null>(() => edit?.id ?? null)
  /** A stop opened from outside the list, scrolled to once its editor is under its card. */
  const [summoned, setSummoned] = useState(edit)
  const [seenEdit, setSeenEdit] = useState(edit)
  if (edit !== seenEdit) {
    setSeenEdit(edit)
    if (edit) {
      setEditing(edit.id)
      setSummoned(edit)
    }
  }
  const openStop = (id: string) => {
    setEditing(id)
    setSummoned((last) => ({ id, n: (last?.n ?? 0) + 1 }))
  }
  const toggleEditor = useCallback((id: string) => setEditing((open) => (open === id ? null : id)), [setEditing])
  const setDayView = (view: DayView) => {
    setEditing(null)
    onDayView(view)
  }
  const scrollTo = surface === "inline" ? summoned : null
  useEffect(() => {
    if (scrollTo) document.getElementById(`item-${scrollTo.id}`)?.scrollIntoView({ block: "center", behavior: scrollBehavior() })
  }, [scrollTo])
  const currency = defaultCurrency(trip)
  const forecast = sky.status === "forecast" ? sky.forecast : undefined
  const alerts = useMemo(() => stopAlerts(day, forecast?.hours), [day, forecast])
  const spells = useMemo(() => wetSpells(forecast?.hours ?? []), [forecast])
  const legWet = (leg: Leg | undefined) => (leg?.on ? (wetDuring(spells, leg.on.from, leg.on.to)?.code ?? null) : null)
  const summary =
    [stops > 0 ? plural(stops, "stop") : null, meters > 100 ? formatDistance(meters) : null, toSchedule > 0 ? `${toSchedule} to schedule` : null]
      .filter(Boolean)
      // An empty day's card already says "Nothing planned yet"; the header does not echo it.
      .join(" · ") || (day.items.length === 0 ? null : "Nothing planned")

  const unsorted = useMemo(() => outOfOrder(day.items), [day.items])
  const parkedAt = day.items.findIndex(isToSchedule)

  const patchDay = (patch: Partial<TripDay>, undo?: UndoMark) =>
    onChange((days) => days.map((d) => (d.id === day.id ? { ...d, ...patch } : d)), undo)

  const { prompt, askInstead } = useInsteadPrompt(
    trip,
    editable && !locked ? (id, change, undo) => onChange((days) => days.map((d) => (d.id === id ? change(d) : d)), undo) : undefined,
  )
  const onSkipped = useLatestCallback((dayId: string, itemId: string) => {
    // An earlier day can still be filled in while the trip is underway.
    if (liveState(trip, new Date()).phase === "during") askInstead(dayId, itemId)
  })

  // Whole-day edits change the dates, so they go through the trip document.
  const editPlan = (op: (plan: DayPlan) => DayPlan | null, undo: UndoMark) =>
    onEditTrip?.((doc) => {
      const plan = op(doc)
      return plan ? { ...doc, ...plan } : doc
    }, undo)
  const dayName = `day ${dayIndex + 1}`
  const removeDay = () => {
    setConfirmDelete(false)
    const after = dayAfterDelete(trip.days, day.id)
    if (!after) return
    editPlan((plan) => deleteDay(plan, day.id), { label: `Deleted ${dayName}`, toast: true })
    // This page's day is gone: show the one that took its place.
    navigate(`${basePath}/day/${after.id}`, { replace: true })
  }
  const dayHasContent = day.items.length > 0 || !!day.notes || !!day.journal

  // The card names the other stop in a clash by its number on the map, as the pins do.
  const conflicts = useMemo(() => {
    const byId = new Map(day.items.map((item) => [item.id, item]))
    const named = new Map<string, CardConflict>()
    for (const [id, { conflict }] of alerts) {
      if (!conflict) continue
      const other = byId.get(conflict.otherId)
      const label = list.labels.get(conflict.otherId)
      named.set(id, { ...conflict, otherNumber: label ? Number(label) : null, otherTitle: other ? stopTitle(other) : "another stop" })
    }
    return named
  }, [alerts, list, day.items])

  // On today the finished head of the list folds into one row, open or shut in
  // both layouts. A stop in it that is selected (on the map, by a deep link),
  // opened for editing, or holding focus (its editor in use) opens it.
  const [foldOpen, setFoldOpen] = useState(false)
  const [focused, setFocused] = useState<string | null>(null)
  const reveal = list.done?.stops.find((id) => id === activeId || id === editing || id === focused) ?? null
  const revealKey = reveal && `${reveal}:${summoned?.id === reveal ? summoned.n : 0}`
  const [revealed, setRevealed] = useState<string | null>(null)
  if (revealKey !== revealed) {
    setRevealed(revealKey)
    if (revealKey) setFoldOpen(true)
  }
  const toggleFold = () => setFoldOpen((open) => !open)
  const hidden = list.done && !foldOpen ? list.done.length : 0
  const shown = useMemo(() => (hidden > 0 ? day.items.slice(hidden) : day.items), [day.items, hidden])
  // The list reorders ids, not stops: an edited stop is a new object, and
  // Motion drops a value it no longer finds until that row is measured again.
  const shownIds = useMemo(() => shown.map((item) => item.id), [shown])
  const [held, setHeld] = useState<string | null>(null)
  // When Motion must measure the rows again (see `Sortable`). Pressing a grip
  // re-measures every row, so a drag starts from where they are now.
  const layoutKey = `${held ?? ""}|${hidden}|${slot ?? ""}|${list.anytimeAt ?? ""}|${shownIds.join(",")}`

  const rework = useLatestCallback((spell: WetSpell) => onAskAi(rainBrief(spell)))
  const findStop = useLatestCallback((id: string) => {
    const item = day.items.find((i) => i.id === id)
    if (item && isLocated(item)) onLocate(id)
    else if (item) openStop(id)
  })

  // A deleted or moved stop takes focus with it; hand it to its neighbor
  // so a keyboard user carries on from where they were.
  const leave = useLatestCallback((index: number) => {
    const after = day.items[index + 1] ?? day.items[index - 1]
    focusNext.current = after?.id ?? COMPOSER
    if (day.items[index]?.id === editing) setEditing(null)
  })
  const removeStop = useCallback(
    (dayId: string, item: ItineraryItem, index: number) => {
      leave(index)
      onDelete(dayId, item)
    },
    [leave, onDelete],
  )
  // Stable for the memoized cards; absent (not offered) until the trip can be edited as a whole.
  const keepForLater = useLatestCallback((dayId: string, item: ItineraryItem, index: number) => {
    leave(index)
    onEditTrip?.((doc) => saveForLater(doc, dayId, item.id), { label: `Saved “${item.title || "Untitled"}” for later`, toast: true })
    setSpoken(`${item.title || "Stop"} saved to the wishlist.`)
  })
  const onSaveForLater = onEditTrip ? keepForLater : undefined
  const noRoomForIdeas = ideasFull(trip)
  // The edit that removed the stop re-renders this panel; focus moves once it has.
  /** A stop's row in the list (its edit button on the timeline), else the composer. */
  const stopControl = (id: string) =>
    (id === COMPOSER ? null : stopRow(rootRef.current, id)) ??
    rootRef.current?.querySelector<HTMLElement>('input[role="combobox"]')
  /** The day's ids before a duplicate, and what to say once it is done: the copy is the one new id. */
  const copyOf = useRef<{ before: Set<string>; spoken: string } | null>(null)
  const findCopy = () => {
    const from = copyOf.current
    return from ? day.items.find((item) => !from.before.has(item.id))?.id : undefined
  }
  useLayoutEffect(() => {
    const target = focusNext.current
    if (!target) return
    const id = target === COPY ? findCopy() : target
    if (!id) return
    focusNext.current = null
    if (target === COPY) copyOf.current = null
    stopControl(id)?.focus()
  })

  // The sheet's stop, read from the day so every edit shows; gone once it is
  // deleted or moved, and the sheet leaves. Focus then goes to its neighbor,
  // once the sheet has: the dialog holds focus until then.
  const sheetFocus = useRef<string | null>(null)
  const leaveSheet = useLatestCallback((index: number) => {
    sheetFocus.current = (day.items[index + 1] ?? day.items[index - 1])?.id ?? COMPOSER
    setEditing(null)
  })
  const sheetReturn = useLatestCallback((id: string) => {
    const target = sheetFocus.current ?? id
    sheetFocus.current = null
    return stopControl(target)
  })
  // The stop the sheet was for is still there, so this must come ahead of it.
  const sheetCopy = useLatestCallback(() => {
    if (sheetFocus.current !== COPY) return null
    sheetFocus.current = null
    // Said now: while the sheet was up, the page's live region was hidden.
    if (copyOf.current) setSpoken(copyOf.current.spoken)
    const copy = findCopy()
    copyOf.current = null
    return copy ? stopControl(copy) : null
  })
  const duplicated = useLatestCallback((index: number, spoken: string) => {
    copyOf.current = { before: new Set(day.items.map((item) => item.id)), spoken }
    if (surface === "sheet") sheetFocus.current = COPY
    else {
      focusNext.current = COPY
      setSpoken(spoken)
    }
    if (day.items[index]?.id === editing) setEditing(null)
  })
  const editingAt = editing ? day.items.findIndex((item) => item.id === editing) : -1
  const editingItem = editingAt >= 0 ? day.items[editingAt] : undefined
  const startAt = editable && editingItem ? suggestStart(day, editingItem.id) : null
  const sheetEdits =
    editingItem && editable
      ? stopEdits({
          item: editingItem,
          dayId: day.id,
          index: editingAt,
          count: day.items.length,
          dayOptions,
          parked: parkedAt >= 0 && editingAt > parkedAt,
          onChange,
          onAnnounce: setSpoken,
          onGone: leaveSheet,
          onDuplicated: duplicated,
        })
      : null

  const menu: MenuItem[] = [
    ...(editable
      ? [
          {
            label: day.notes ? "Edit day notes" : "Add day notes",
            icon: <NotebookPen size={16} strokeWidth={1.75} aria-hidden />,
            onSelect: () => {
              setNotesOpen(true)
              setNotesAsked((n) => n + 1)
            },
          },
        ]
      : []),
    ...(editable && unsorted
      ? [
          {
            label: "Sort stops by time",
            icon: <ArrowDownUp size={16} strokeWidth={1.75} aria-hidden />,
            disabled: locked,
            onSelect: () => patchDay({ items: sortByTime(day.items) }, { label: `Sorted day ${dayIndex + 1} by time`, toast: true }),
          },
        ]
      : []),
    ...(onPhotoreal && route.length > 0
      ? [{ label: "Fly the day in 3D", icon: <Orbit size={16} strokeWidth={1.75} aria-hidden />, onSelect: onPhotoreal }]
      : []),
    calendarMenuItem(trip, day),
    ...(editable && onEditTrip
      ? [
          {
            label: "Add a day after this one",
            icon: <CalendarPlus size={16} strokeWidth={1.75} aria-hidden />,
            separated: true,
            disabled: locked || !canAddDay(trip),
            onSelect: () => {
              editPlan((plan) => insertDayAfter(plan, day.id), { label: `Added a day after ${dayName}` })
              setSpoken(`Added day ${dayIndex + 2}. Later days moved a date on.`)
            },
          },
          {
            label: "Duplicate this day",
            icon: <CopyPlus size={16} strokeWidth={1.75} aria-hidden />,
            disabled: locked || !canAddDay(trip),
            onSelect: () => {
              editPlan((plan) => duplicateDay(plan, day.id), { label: `Duplicated ${dayName}` })
              setSpoken(`Day ${dayIndex + 2} is a copy of this day. Later days moved a date on.`)
            },
          },
          {
            label: "Move this day earlier",
            icon: <ChevronsLeft size={16} strokeWidth={1.75} aria-hidden />,
            disabled: locked || dayIndex === 0,
            onSelect: () => {
              editPlan((plan) => moveDay(plan, day.id, -1), { label: `Moved ${dayName} earlier`, toast: true })
              setSpoken(`This plan is day ${dayIndex} now.`)
            },
          },
          {
            label: "Move this day later",
            icon: <ChevronsRight size={16} strokeWidth={1.75} aria-hidden />,
            disabled: locked || dayIndex === trip.days.length - 1,
            onSelect: () => {
              editPlan((plan) => moveDay(plan, day.id, 1), { label: `Moved ${dayName} later`, toast: true })
              setSpoken(`This plan is day ${dayIndex + 2} now.`)
            },
          },
        ]
      : []),
    ...(editable && day.items.length > 0
      ? [
          {
            label: "Clear this day",
            icon: <Eraser size={16} strokeWidth={1.75} aria-hidden />,
            danger: true,
            separated: true,
            disabled: locked,
            onSelect: onClear,
          },
        ]
      : []),
    ...(editable && onEditTrip
      ? [
          {
            label: "Delete this day",
            icon: <CalendarMinus size={16} strokeWidth={1.75} aria-hidden />,
            danger: true,
            separated: day.items.length === 0,
            disabled: locked || trip.days.length <= 1,
            onSelect: () => (dayHasContent ? setConfirmDelete(true) : removeDay()),
          },
        ]
      : []),
  ]

  return (
    <div {...sx(s.content)} key={day.id} ref={rootRef}>
      <header {...sx(s.dayHead, "trips-dayHead")}>
        {/* "·" + a no-break space: a wrapped line never ends on a separator. */}
        <p {...sx(a.eyebrow, s.dayEyebrow)}>
          <Link to={basePath} {...sx(s.eyebrowTrip, a.truncate)} aria-label={`${trip.name || "Trip"}, trip overview`}>
            {trip.name || "Trip"}
          </Link>
          <span {...sx(s.dayEyebrowPart)}>
            <span {...sx(s.phoneOnly)} aria-hidden>
              {"·\u00a0"}
            </span>
            Day {dayIndex + 1} of {trip.days.length}
          </span>
          <span {...sx(s.dayEyebrowPart, s.wideOnlyPart)}>
            {" ·\u00a0"}
            {formatTripDate(day.date, trip.timezone, { weekday: "long", month: "long" })}
          </span>
          {isToday && <span {...sx(s.dayEyebrowPart, s.tripText)}>{" ·\u00a0"}Today</span>}
        </p>
        <div {...sx(s.dayHeadTop)}>
          <div {...sx(s.dayHeadMain)}>
            {orbit && <div className="orbit-day-banner"><Postcard seed={trip.id} destinations={day.city ? [day.city] : trip.destinations} edition={dayIndex + 1} /></div>}
            {editable ? (
              <textarea
                rows={1}
                aria-label="Day title"
                data-route-origin={basePath}
                data-route-detail={`${basePath}/day/${day.id}`}
                value={day.title ?? ""}
                placeholder={`Name day ${dayIndex + 1}`}
                disabled={locked}
                maxLength={LIMITS.dayTitle}
                {...sx(s.titleInput, s.dayTitle, "trips-day-title-input")}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !composing(event)) {
                    event.preventDefault()
                    event.currentTarget.blur()
                  }
                }}
                onChange={(event) => patchDay({ title: event.target.value.replace(/\s*\n\s*/g, " ") || undefined })}
              />
            ) : (
              <h2 data-route-origin={basePath} data-route-detail={`${basePath}/day/${day.id}`} {...sx(a.display, s.dayTitle, a.wrapName)}>{day.title || `Day ${dayIndex + 1}`}</h2>
            )}
            <div {...sx(a.rowWrap)} style={{ columnGap: "0.875rem" }}>
              <span {...sx(a.row, a.small)} style={{ gap: "0.25rem" }}>
                <MapPin size={14} strokeWidth={1.75} aria-hidden />
                {editable ? (
                  <input
                    aria-label="City for this day"
                    value={day.city ?? ""}
                    placeholder="City"
                    disabled={locked}
                    maxLength={LIMITS.dayCity}
                    {...sx(s.inlineInput)}
                    onChange={(event) => patchDay({ city: event.target.value || undefined })}
                  />
                ) : (
                  <span {...sx(a.wrapName)}>{day.city ?? trip.destinations[0]}</span>
                )}
              </span>
              {summary && <span {...sx(a.small)}>{summary}</span>}
            </div>
            <TonightLine trip={trip} day={day} />
          </div>
          <DaySky
            sky={sky}
            day={day}
            holidays={holidays}
            now={dayClock}
            onStop={findStop}
            onRework={editable && !locked ? rework : undefined}
          />
        </div>
        <div {...sx(a.rowWrap, !orbit && s.dayControls, orbit && "orbit-day-controls")}>
          {day.items.length > 0 && <DayViewSwitch view={dayView} onChange={setDayView} atlas={!orbit} />}
          {editable && (
            <button
              type="button"
              {...sx(a.btn, day.items.length || orbit ? a.btnGhost : a.btnPrimary, s.ideasBtn)}
              aria-label={day.items.length === 0 ? undefined : "Ideas for this day"}
              disabled={locked}
              onClick={() => onAskAi()}
            >
              {day.items.length === 0 ? <Compass size={14} strokeWidth={1.75} aria-hidden /> : <Lightbulb size={14} strokeWidth={1.75} aria-hidden />}
              {day.items.length === 0 ? "Plan this day with AI" : <span>Ideas<span {...sx(s.wideOnly)}> for this day</span></span>}
            </button>
          )}
          {menu.length > 0 && (
            <Menu
              label={`More for day ${dayIndex + 1}`}
              trigger={<MoreHorizontal size={18} strokeWidth={1.75} aria-hidden />}
              triggerStyle={[a.iconBtn]}
              items={menu}
            />
          )}
        </div>
      </header>

      {(notesOpen || day.notes) &&
        (editable ? (
          <textarea
            ref={notesRef}
            aria-label="Day notes"
            value={day.notes ?? ""}
            placeholder="Notes for the day"
            disabled={locked}
            maxLength={LIMITS.dayNotes}
            autoFocus={notesOpen && !day.notes}
            {...sx(s.notes)}
            onBlur={() => !day.notes && setNotesOpen(false)}
            onChange={(event) => patchDay({ notes: event.target.value || undefined })}
          />
        ) : (
          <p {...sx(a.body, a.wrap)} style={{ whiteSpace: "pre-wrap" }}>
            {day.notes}
          </p>
        ))}

      {day.callouts?.map((callout, i) => (
        <div key={i} {...sx(s.callout)}>
          <span aria-hidden>{callout.icon}</span>
          <p {...sx(a.wrap)} style={{ margin: 0 }}>
            {callout.body}
          </p>
        </div>
      ))}

      {enhancing && (
        <Suspense fallback={null}>
          <AiBusy
            line="Reviewing this day…"
            progress={progress}
            onStop={onStopAi}
          />
        </Suspense>
      )}
      {run && !enhancing && (
        <Suspense fallback={null}>
          <SuggestionsReview run={run} trip={trip} skipReasons={skipReasons} dayOptions={dayOptions} applying={applying} onApply={onApplyRun} onDismiss={onDismissRun} />
        </Suspense>
      )}

      <p {...sx(a.srOnly)} role="status" aria-live="polite">
        {spoken}
      </p>
      <section aria-label={`Day ${dayIndex + 1} plan`}>
        {day.date >= zoneToday && day.items.map(item => {
          const plan = sunsetPlan(day, item, dayZone(trip, day), forecast?.sunset, dayClock)
          if (!plan?.miss || !item.time) return null
          return <aside key={item.id} {...sx(s.callout, s.sunset, a.wrap)}>
            <span {...sx(a.eyebrow)}>Sunset · {clockLabel(plan.sunset)}{plan.estimated && " (est.)"}</span>
            <h3 {...sx(a.display, a.ink, s.sunsetTitle)}>Catch the sunset?</h3>
            <p>{stopTitle(item)} at {formatClock(item.time)} misses sunset.</p>
            <p>Leave {stopTitle(plan.travel.from)} at {clockLabel(plan.leave)} · ~{plan.travel.label} + {plan.cushion} min cushion</p>
            <p>{plan.margin > 0 && <strong>{plan.margin} min before sunset. </strong>}{plan.ripple}</p>
            {plan.issue && <strong>{plan.issue}</strong>}
            {editable && plan.canMove && <button type="button" disabled={locked} {...sx(a.btn, a.btnPrimary, a.focusable)}
              onClick={() => {
                onChange(plan.apply, { label: "Moved sunset visit" })
                setSpoken(stopTitle(item) + " moved to " + clockLabel(plan.arrive))
              }}>Move visit to {clockLabel(plan.arrive)}</button>}
          </aside>
        })}
        {day.items.length === 0 ? (
          <div {...sx(s.emptyDay)}>
            <p {...sx(a.body, a.ink)} style={{ fontWeight: 600 }}>
              Nothing planned yet
            </p>
            {editable && <p {...sx(a.small)}>Search for a place below to add the first stop.</p>}
          </div>
        ) : dayView === "timeline" ? (
          <Suspense fallback={null}>
            <HotTimeline
              trip={trip}
              day={day}
              atlas={!orbit}
              nextId={nextId}
              activeId={activeId}
              hot={hot}
              now={dayClock ?? undefined}
              forecast={forecast}
              fold={{ open: foldOpen, onToggle: toggleFold }}
              onSelect={findStop}
              onEdit={editable ? openStop : undefined}
            />
          </Suspense>
        ) : (
          <Reorder.Group
            as="ol"
            axis="y"
            values={shownIds}
            // The folded head keeps its place: only what is shown can be dragged.
            onReorder={(ids) =>
              !locked && patchDay({ items: [...day.items.slice(0, hidden), ...byIds(shown, ids)] }, { label: `Reordered day ${dayIndex + 1}`, key: `reorder:${day.id}` })
            }
            onFocus={(event) => setFocused(event.target.closest<HTMLElement>("[id^='item-']")?.id.slice(5) ?? null)}
            onBlur={() => setFocused(null)}
            {...sx(s.timeline)}
          >
            {list.done && (
              <li key="done" {...sx(s.item, s.foldRow)}>
                <div {...sx(s.gutter)} style={{ paddingTop: 0 }} aria-hidden>
                  <span {...sx(s.gutterLine, !orbit && timetable.path, "trips-gutterLine")} />
                </div>
                <DoneFold skipped={list.done.skipped} count={list.done.stops.length} from={list.done.from} to={list.done.to} open={foldOpen} onToggle={toggleFold} />
              </li>
            )}
            {shown.flatMap((item, at) => {
              const index = hidden + at
              return [
                ...(slot === index && nowLine ? [nowLine] : []),
                ...(list.anytimeAt === index
                  ? [
                      <li key="anytime" {...sx(s.sectionRow)}>
                        <h3 {...sx(a.eyebrow)}>Anytime</h3>
                      </li>,
                    ]
                  : []),
                <Sortable
                  key={item.id}
                  atlas={!orbit}
                  upNext={!orbit && item.id === nextId}
                  item={item}
                  trip={item.kind === "reservation" ? trip : undefined}
                  day={item.kind === "reservation" ? day : undefined}
                  dayId={day.id}
                  index={index}
                  count={day.items.length}
                  pinLabel={list.labels.get(item.id) ?? null}
                  conflict={conflicts.get(item.id) ?? null}
                  rain={alerts.get(item.id)?.rain?.text ?? null}
                  rainHeavy={alerts.get(item.id)?.rain?.heavy ?? false}
                  rainCode={alerts.get(item.id)?.rain?.spell.code ?? null}
                  past={list.past.has(item.id)}
                  lived={lived}
                  onSkipped={onSkipped}
                  parked={parkedAt >= 0 && index > parkedAt}
                  onSaveForLater={onSaveForLater}
                  ideasFull={noRoomForIdeas}
                  leg={list.legs.get(item.id) ?? null}
                  legWet={legWet(list.legs.get(item.id))}
                  editable={editable}
                  locked={locked}
                  hotSource={hot}
                  active={activeId === item.id}
                  open={surface === "inline" && editing === item.id}
                  surface={surface}
                  onToggle={toggleEditor}
                  flash={recentIds.has(item.id)}
                  near={near}
                  dayOptions={dayOptions}
                  currency={currency}
                  startAt={editing === item.id ? startAt : null}
                  onChange={onChange}
                  onDelete={removeStop}
                  onGone={leave}
                  onDuplicated={duplicated}
                  onLocate={onLocate}
                  onAnnounce={setSpoken}
                  held={held === item.id}
                  layoutKey={layoutKey}
                  onHold={setHeld}
                />,
              ]
            })}
            {slot === day.items.length && nowLine}
          </Reorder.Group>
        )}
      </section>

      {editable && (
        <AddStop
          near={near}
          disabled={locked}
          onInstagram={onInstagram}
          onAdd={(item) => {
            onChange((days) => addItem(days, day.id, item), { label: `Added “${item.title || "Untitled"}”` })
            onAdded(item.id)
            // Untitled, it is only a start: it opens ready to name.
            if (!item.title && item.kind !== "section") openStop(item.id)
          }}
        />
      )}

      {prompt}
      {lived && (
        <DayJournal
          day={day}
          today={isToday}
          editable={editable}
          locked={locked}
          onChange={(journal) => patchDay({ journal })}
        />
      )}

      <Presence when={surface === "sheet" && editingItem ? editingItem.id : null}>
        {(id) => {
          const at = day.items.findIndex((item) => item.id === id)
          const item = at >= 0 ? day.items[at] : undefined
          return (
            <Suspense fallback={null}>
              <StopSheet
                item={item}
                trip={trip}
                day={day}
                index={at}
                editable={editable}
                locked={locked}
                near={near}
                currency={currency}
                dayOptions={dayOptions}
                spoken={spoken}
                edits={item && item.id === editingItem?.id ? sheetEdits : null}
                startAt={item && item.id === editingItem?.id ? startAt : null}
                onDelete={() => {
                  if (!item) return
                  leaveSheet(at)
                  onDelete(day.id, item)
                }}
                onClose={() => setEditing(null)}
                returnFocus={() => sheetReturn(id)}
                sendFocus={sheetCopy}
              />
            </Suspense>
          )
        }}
      </Presence>

      <Presence when={confirmDelete}>{() => (
        <Modal
          open
          onClose={() => setConfirmDelete(false)}
          title={`Delete day ${dayIndex + 1}?`}
          description={deleteWords(day)}
          footer={
            <>
              <button type="button" {...sx(a.btn, a.btnSecondary)} onClick={() => setConfirmDelete(false)}>
                Keep the day
              </button>
              <button type="button" {...sx(a.btn, a.btnDanger)} disabled={locked} onClick={removeDay}>
                Delete day
              </button>
            </>
          }
        >
          <p {...sx(a.body)}>
            The days after it move a date earlier, so the trip ends a day sooner. You can undo this straight after.
          </p>
        </Modal>
      )}</Presence>

      <nav {...sx(s.pager)} aria-label="Other days">
        {prev && (
          <Link to={`${basePath}/day/${prev.id}`} rel="prev" {...sx(s.pagerLink)}>
            <span {...sx(a.eyebrow)}>
              <ArrowLeft size={11} strokeWidth={2} aria-hidden style={{ display: "inline", verticalAlign: "-1px", marginRight: 4 }} />
              Day {dayIndex}
            </span>
            <span {...sx(a.truncate, s.dayRowTitle)}>{prev.title || formatTripDate(prev.date, trip.timezone)}</span>
          </Link>
        )}
        {next && (
          <Link to={`${basePath}/day/${next.id}`} rel="next" {...sx(s.pagerLink, s.pagerNext)}>
            <span {...sx(a.eyebrow)}>
              Day {dayIndex + 2}
              <ArrowRight size={11} strokeWidth={2} aria-hidden style={{ display: "inline", verticalAlign: "-1px", marginLeft: 4 }} />
            </span>
            <span {...sx(a.truncate, s.dayRowTitle)}>{next.title || formatTripDate(next.date, trip.timezone)}</span>
          </Link>
        )}
      </nav>
    </div>
  )
}

/** The timeline reads the hovered stop itself, so a hover redraws it and not the day. */
function HotTimeline({ hot, ...props }: Omit<DayTimelineProps, "hotId" | "onHover"> & { hot: LiveValue<string | null> }) {
  return <DayTimeline {...props} hotId={useLiveValue(hot)} onHover={hot.set} />
}

/** `items` in the order of `ids`. */
function byIds(items: readonly ItineraryItem[], ids: readonly string[]): ItineraryItem[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

/** "Its 5 stops and notes go with it." */
function deleteWords(day: Pick<TripDay, "items" | "notes" | "journal">): string {
  const stops = day.items.filter((i) => i.kind !== "section").length
  const parts = [stops > 0 ? plural(stops, "stop") : null, day.notes ? "notes" : null, day.journal ? "journal" : null].filter((p): p is string => !!p)
  if (parts.length === 0) return "Everything on it goes with it."
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]
  const one = parts.length === 1 && (parts[0] === "1 stop" || parts[0] === "journal")
  return `Its ${list} ${one ? "goes" : "go"} with it.`
}

/**
 * Today's and past days: the stops the traveler loved, then what they wrote.
 * Ruled paper, not a chat box; it saves as it is typed, like the day notes.
 */
function DayJournal({
  day,
  today,
  editable,
  locked,
  onChange,
}: {
  day: TripDay
  today: boolean
  editable: boolean
  locked: boolean
  onChange: (journal: string | undefined) => void
}) {
  const headingId = `journal-${day.id}`
  const loved = day.items.filter((item) => item.highlight)
  if (!editable && !day.journal && loved.length === 0) return null
  return (
    <section {...sx(s.journal)} aria-labelledby={headingId}>
      <h3 id={headingId} {...sx(a.eyebrow)}>
        Journal
      </h3>
      {loved.length > 0 && (
        <ul {...sx(s.journalLoved)} aria-label="Loved it">
          {loved.map((item) => (
            <li key={item.id} {...sx(s.journalLovedItem)}>
              <Heart size={14} strokeWidth={2} fill="currentColor" aria-hidden {...sx(s.journalHeart)} />
              <span {...sx(a.wrap)}>{stopTitle(item)}</span>
            </li>
          ))}
        </ul>
      )}
      {editable ? (
        <textarea
          aria-labelledby={headingId}
          value={day.journal ?? ""}
          maxLength={LIMITS.journal}
          disabled={locked}
          placeholder={today ? "How is the day going? What do you want to remember?" : "What do you want to remember about this day?"}
          {...sx(s.journalText)}
          onChange={(event) => onChange(event.target.value || undefined)}
        />
      ) : (
        day.journal && <p {...sx(s.journalRead, a.wrap)}>{day.journal}</p>
      )}
    </section>
  )
}

const VIEWS = [
  { id: "list", label: "List", icon: List },
  { id: "timeline", label: "Timeline", icon: CalendarClock },
] as const

/** List or Timeline: a two-way radio group, arrow keys move between them. */
function DayViewSwitch({ view, onChange, atlas }: { view: DayView; onChange: (view: DayView) => void; atlas: boolean }) {
  return (
    <div
      role="radiogroup"
      aria-label="Day layout"
      {...sx(s.viewSwitch)}
      onKeyDown={(event) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return
        // Keep the workspace's ←/→ day keys from also firing.
        event.preventDefault()
        event.stopPropagation()
        const next = view === "list" ? "timeline" : "list"
        onChange(next)
        event.currentTarget.querySelector<HTMLElement>(`[data-day-view="${next}"]`)?.focus()
      }}
    >
      {VIEWS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="radio"
          data-day-view={id}
          aria-checked={view === id}
          tabIndex={view === id ? 0 : -1}
          onClick={() => onChange(id)}
          {...sx(s.viewSwitchBtn, view === id && (atlas ? timetable.selected : s.viewSelected))}
        >
          {!atlas && <Icon size={14} strokeWidth={1.75} aria-hidden />}
          {label}
        </button>
      ))}
    </div>
  )
}
