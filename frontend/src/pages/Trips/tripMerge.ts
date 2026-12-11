import type { ItineraryItem, Trip, TripDay } from "./types"

// Three-way merge of a trip document. `base` is the version the traveller's
// edits started from, `mine` is the editor's working copy, `theirs` is what
// the server holds now (the concierge, a collaborator, an AI run).
//
// `rebaseTrip` replays the traveller's changes onto `theirs` and gives up
// (null) when that can't be done without silently dropping somebody's work.
// `resolveTrip` is the same merge after the traveller has answered "Keep
// mine" or "Use theirs": everything that merges cleanly still merges, and
// only the parts that truly clash go to the side they chose. One merge with
// an optional side, so the two can never drift apart.
//
// Rules, per day:
// - a day only one side touched takes that side's version;
// - for a day both touched (or both added: the same longer trip makes the
//   same day), items merge by id: the traveller's edit to an
//   item wins, items they added and items the other side added are both
//   kept, an item the other side deleted goes unless the traveller edited it,
//   an item the traveller deleted stays deleted (with "Use theirs", their
//   edit or deletion wins instead);
// - a stop is on one day: moved by one side, it goes where it was moved
//   (moved by both, the traveller's day, or the chosen side's), carrying the
//   edit the item rule picks. A move is not an edit: a stop one side deleted
//   while the other moved it follows the delete rule above. Saving it for
//   later, and putting an idea on a day, are moves (off or onto the days),
//   and the edit that wins goes with it;
// - a day field (title, city, notes, …) both sides changed differently, or a
//   change to the list of days on both sides, is a real conflict. Resolved,
//   the chosen side's list of days wins together with its dates, so the days
//   always match the trip's start and end. A stop on a day that list dropped
//   goes back where the other side has it, a day or the wishlist. With "Keep
//   mine" the traveller's copy also keeps every stop on the day it shows it
//   on, whoever moved it: a stop they moved and moved back is where they
//   want it, and the days around a move of the other side's are not theirs;
// - a stop is on a day or on the wishlist, never both: when the other side
//   scheduled a wishlist idea the traveller was editing (an AI review that
//   finished after they pressed Stop), the stop stays on its day and their
//   edits to the idea move onto it.

/** Structural equality for JSON documents; `undefined` properties count as absent. */
export function sameJson(x: unknown, y: unknown): boolean {
  if (x === y) return true
  if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) return false
  if (Array.isArray(x) !== Array.isArray(y)) return false
  if (Array.isArray(x)) {
    const ys = y as unknown[]
    return x.length === ys.length && x.every((v, i) => sameJson(v, ys[i]))
  }
  const xo = x as Record<string, unknown>
  const yo = y as Record<string, unknown>
  const keys = new Set([...Object.keys(xo), ...Object.keys(yo)])
  for (const key of keys) if (!sameJson(xo[key], yo[key])) return false
  return true
}

/** Fields the editor sends in a PATCH, besides `days`. Each merges on its own. */
const TRIP_FIELDS = [
  "name",
  "status",
  "slug",
  "appearance",
  "destinations",
  "startDate",
  "endDate",
  "timezone",
  "tags",
  "description",
  "center",
  "budget",
] as const satisfies readonly (keyof Trip)[]

/**
 * Trip-level lists of records with ids (the party, expenses, the checklist, ideas).
 * They merge entry by entry like a day's items, so two people adding at the
 * same time both keep what they added.
 */
export const TRIP_LISTS = ["party", "expenses", "checklist", "ideas"] as const satisfies readonly (keyof Trip)[]
export type TripList = (typeof TRIP_LISTS)[number]

/** Trip fields only the server writes; the editor never sends them. */
type ServerOwned = "id" | "ownerId" | "collaborators" | "invites" | "createdAt" | "updatedAt"
type IdList = { [K in keyof Trip]-?: NonNullable<Trip[K]> extends ReadonlyArray<{ id: string }> ? K : never }[keyof Trip]
type Unclassified = Exclude<keyof Trip, (typeof TRIP_FIELDS)[number] | TripList | ServerOwned | "days">
type MergedWhole = Exclude<IdList, TripList | "days">
type Assert<T extends true> = T
/**
 * Compile-time: every Trip field is sent (TRIP_FIELDS), merged entry by entry
 * (TRIP_LISTS, or `days`), or server-owned; and every list of records with ids
 * merges entry by entry, so two people adding at once both keep what they
 * added. A new list in TRIP_LISTS then also needs its words in
 * offline/saveIssues.ts and its cleaner in offline/sanitize.ts (both typed by it).
 */
export type EveryTripFieldMerges = Assert<
  [Unclassified | MergedWhole] extends [never] ? true : { addToTripFieldsOrLists: Unclassified; addToTripLists: MergedWhole }
>

/** Who wins a true conflict. Without one, a conflict makes the merge fail. */
type Side = "mine" | "theirs"

const NO_MERGE = Symbol("conflict")
type Merged<T> = T | typeof NO_MERGE

function pick<T>(base: T, mine: T, theirs: T, side?: Side): Merged<T> {
  if (sameJson(mine, base)) return theirs
  if (sameJson(theirs, base) || sameJson(mine, theirs)) return mine
  return side === "mine" ? mine : side === "theirs" ? theirs : NO_MERGE
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i])
}

/** Ids in `list` that are also in `keep`, in `list`'s order. */
const common = (list: readonly { id: string }[], keep: ReadonlySet<string>) => list.map((x) => x.id).filter((id) => keep.has(id))

/** True when `side` put the entries it shares with `base` in another order. */
function reordered(base: readonly { id: string }[], side: readonly { id: string }[]): boolean {
  return !sameOrder(common(side, new Set(base.map((x) => x.id))), common(base, new Set(side.map((x) => x.id))))
}

/**
 * Lay out `survivors` in `primary`'s order, then slot each id only
 * `secondary` has in after the item it followed there.
 */
function arrange(primary: readonly string[], secondary: readonly string[], survivors: ReadonlySet<string>): string[] {
  const out = primary.filter((id) => survivors.has(id))
  const placed = new Set(out)
  let after: string | null = null
  for (const id of secondary) {
    if (!survivors.has(id)) continue
    if (!placed.has(id)) {
      const at = after === null ? 0 : out.indexOf(after) + 1
      out.splice(at, 0, id)
      placed.add(id)
    }
    after = id
  }
  return out
}

/**
 * Coupled fields that must resolve atomically to one side when both writers
 * touch any member of the group:
 * - Stops: `status` + `reservation` (reservation status), and location (`coords` + `address` + `placeId`).
 * - Expenses: `amount` + `currency` (so a number and currency from different writers never mix).
 */
const COUPLED_STOP_GROUPS: readonly (readonly string[])[] = [
  ["status", "reservation"],
  ["coords", "address", "placeId"],
]
const COUPLED_EXPENSE_GROUPS: readonly (readonly string[])[] = [["amount", "currency"]]

/**
 * Merge a single record field-by-field so disjoint edits on the same entry
 * both survive; coupled field groups and same-field clashes go to `side`.
 * New on both sides: `side`'s.
 */
function mergeRecord<T>(
  base: T | undefined,
  mine: T,
  theirs: T,
  side: Side,
  coupled: readonly (readonly string[])[] = [],
): T {
  if (base === undefined) return side === "theirs" ? theirs : mine
  if (sameJson(mine, base)) return theirs
  if (sameJson(theirs, base) || sameJson(mine, theirs)) return mine
  if (typeof base !== "object" || base === null || typeof mine !== "object" || mine === null || typeof theirs !== "object" || theirs === null) {
    return side === "mine" ? mine : theirs
  }
  const b = base as unknown as Record<string, unknown>
  const m = mine as unknown as Record<string, unknown>
  const t = theirs as unknown as Record<string, unknown>
  const out: Record<string, unknown> = {}
  const handled = new Set<string>()
  for (const group of coupled) {
    const mineChanged = group.some((k) => !sameJson(m[k], b[k]))
    const theirsChanged = group.some((k) => !sameJson(t[k], b[k]))
    const source = !mineChanged ? t : !theirsChanged ? m : side === "mine" ? m : t
    for (const k of group) {
      handled.add(k)
      if (source[k] !== undefined) out[k] = source[k]
    }
  }
  for (const key of new Set([...Object.keys(b), ...Object.keys(m), ...Object.keys(t)])) {
    if (handled.has(key)) continue
    const bv = b[key]
    const mv = m[key]
    const tv = t[key]
    const val = sameJson(mv, bv) ? tv : sameJson(tv, bv) || sameJson(mv, tv) ? mv : side === "mine" ? mv : tv
    if (val !== undefined) out[key] = val
  }
  return out as unknown as T
}

function pickEntry<T>(base: T | undefined, mine: T, theirs: T, side: Side): T {
  return mergeRecord(base, mine, theirs, side)
}

function mergeStop(base: ItineraryItem | undefined, mine: ItineraryItem, theirs: ItineraryItem, side: Side): ItineraryItem {
  return mergeRecord(base, mine, theirs, side, COUPLED_STOP_GROUPS)
}

function mergeExpense<T>(base: T | undefined, mine: T, theirs: T, side: Side): T {
  return mergeRecord(base, mine, theirs, side, COUPLED_EXPENSE_GROUPS)
}

/**
 * Merge a list of records by id. Never a conflict: an entry both sides
 * changed, or one side deleted while the other edited it, goes to `side`
 * (the traveller's by default, which is what a rebase wants).
 */
export function mergeItems<T extends { id: string }>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
  side: Side = "mine",
  combine: (base: T | undefined, mine: T, theirs: T, side: Side) => T = pickEntry,
): T[] {
  const b = new Map(base.map((i) => [i.id, i]))
  const m = new Map(mine.map((i) => [i.id, i]))
  const t = new Map(theirs.map((i) => [i.id, i]))
  const result = new Map<string, T>()
  for (const id of new Set([...m.keys(), ...t.keys()])) {
    const bi = b.get(id)
    const mi = m.get(id)
    const ti = t.get(id)
    if (mi && ti) result.set(id, combine(bi, mi, ti, side))
    else if (!bi) result.set(id, (mi ?? ti)!) // new on one side: keep it
    // Deleted on one side: gone, unless the other side edited it and wins.
    else if (mi && side === "mine" && !sameJson(mi, bi)) result.set(id, mi)
    else if (ti && side === "theirs" && !sameJson(ti, bi)) result.set(id, ti)
  }
  const survivors = new Set(result.keys())
  const mineMoved = reordered(base, mine)
  const mineLeads = side === "mine" ? mineMoved : mineMoved && !reordered(base, theirs)
  const order = mineLeads
    ? arrange(mine.map((i) => i.id), theirs.map((i) => i.id), survivors)
    : arrange(theirs.map((i) => i.id), mine.map((i) => i.id), survivors)
  return order.map((id) => result.get(id)!)
}

/** Every field a day carries besides its id and stops, so a field added later merges too. */
function dayFields(...days: TripDay[]): string[] {
  const keys = new Set(days.flatMap((d) => Object.keys(d)))
  keys.delete("id")
  keys.delete("items")
  return [...keys]
}

function mergeDay(base: TripDay, mine: TripDay, theirs: TripDay, side?: Side): Merged<TripDay> {
  if (sameJson(mine, base)) return theirs
  if (sameJson(theirs, base) || sameJson(mine, theirs)) return mine
  const out: Record<string, unknown> = { ...theirs, items: mergeItems(base.items, mine.items, theirs.items, side, mergeStop) }
  const [b, m, t] = [base, mine, theirs] as unknown as Record<string, unknown>[]
  for (const field of dayFields(base, mine, theirs)) {
    const value = pick(b![field], m![field], t![field], side)
    if (value === NO_MERGE) return NO_MERGE
    if (value === undefined) delete out[field]
    else out[field] = value
  }
  return out as unknown as TripDay
}

interface MergedPlan {
  days: TripDay[]
  /** The side whose list of days the merge took, and so whose dates: the one that changed it, or the winner of a clash. Null when neither changed it. */
  layoutFrom: Side | null
}

/** Ids on each side's wishlist: a stop that left the days for it was moved, not deleted. */
interface Shelved {
  mine: ReadonlySet<string>
  theirs: ReadonlySet<string>
}

const shelvedIn = (mine: Pick<Trip, "ideas">, theirs: Pick<Trip, "ideas">): Shelved => ({
  mine: new Set((mine.ideas ?? []).map((i) => i.id)),
  theirs: new Set((theirs.ideas ?? []).map((i) => i.id)),
})

function mergePlan(
  base: readonly TripDay[],
  mine: readonly TripDay[],
  theirs: readonly TripDay[],
  shelved: Shelved,
  side?: Side,
  layoutSide: Side | undefined = side,
  replayLocalEdit = false,
): Merged<MergedPlan> {
  // A day's date is part of the list: new dates re-date days without changing their ids.
  const calendar = (days: readonly TripDay[]) => days.map((d) => `${d.id}@${d.date}`)
  const baseCalendar = calendar(base)
  const mineChanged = !sameOrder(calendar(mine), baseCalendar)
  const theirsChanged = !sameOrder(calendar(theirs), baseCalendar)
  const b = new Map(base.map((d) => [d.id, d]))
  const m = new Map(mine.map((d) => [d.id, d]))
  const t = new Map(theirs.map((d) => [d.id, d]))
  // Both changed the list of days differently, or one side dropped a day
  // (shorter dates) that the other changed: keeping either list loses the
  // other's work.
  const clash =
    (mineChanged && theirsChanged && !sameOrder(calendar(mine), calendar(theirs))) ||
    [...b].some(([id, day]) => {
      const mi = m.get(id)
      const ti = t.get(id)
      return (!mi && ti !== undefined && !sameJson(ti, day)) || (!ti && mi !== undefined && !sameJson(mi, day))
    })
  if (clash && !layoutSide) return NO_MERGE
  const layoutFrom = clash ? layoutSide! : mineChanged ? "mine" : theirsChanged ? "theirs" : null
  const layout = layoutFrom === "mine" ? mine : theirs
  const days: TripDay[] = []
  for (const { id, date } of layout) {
    const bd = b.get(id)
    const md = m.get(id)
    const td = t.get(id)
    if (!md || !td) {
      days.push((side === "theirs" ? (td ?? md) : (md ?? td))!)
      continue
    }
    // A day both sides added (the same longer trip makes the same day) merges from an empty one.
    const merged = mergeDay(bd ?? ({ id, items: [] } as unknown as TripDay), md, td, side)
    if (merged === NO_MERGE) return NO_MERGE
    days.push(merged.date === date ? merged : { ...merged, date })
  }
  // Keep mine on a clash of days: the traveller's days, each stop where their copy has it.
  const keepPlaces = clash && side === "mine" && layoutFrom === "mine"
  return { days: onePlacePerStop(base, mine, theirs, days, side ?? "mine", shelved, keepPlaces, replayLocalEdit), layoutFrom }
}

interface Placed {
  day: string
  item: ItineraryItem
  /** The stop before it on that day; null when it leads. */
  after: string | null
}

/** Where each stop is: its day, its version there, and the stop before it. */
function placesOf(days: readonly TripDay[]): Map<string, Placed> {
  const out = new Map<string, Placed>()
  for (const day of days) {
    day.items.forEach((item, i) => {
      if (!out.has(item.id)) out.set(item.id, { day: day.id, item, after: i > 0 ? day.items[i - 1]!.id : null })
    })
  }
  return out
}

/**
 * A stop is on one day. Days merge one at a time, so a stop one side moved
 * to another day meets the other side's edit on the day it left: kept there
 * (an edit beats a delete), or dropped with the edit lost. Every stop both
 * sides still have goes on one day: the move decides the day (both moved:
 * `side`), the edit decides the content (`pickEntry`). It stays where the
 * merge put it on that day, else after the stop it followed there. When that
 * day is gone (the other side's list of days won), it goes back to the day
 * the other side has it on. With `keepPlaces` (Keep mine on a clash of days)
 * the traveller's day wins for every stop both sides have on a day, even one
 * only the other side moved.
 *
 * On its new day a moved stop looks new to the day merge, which keeps it
 * whatever the other side did. So a stop one side took off the days while
 * the other moved it is settled here. Saved for later, it was moved too, and
 * `side` decides. Deleted, the item rule decides: a move is not an edit, and
 * only an edit that wins keeps it.
 */
function onePlacePerStop(
  base: readonly TripDay[],
  mine: readonly TripDay[],
  theirs: readonly TripDay[],
  days: TripDay[],
  side: Side,
  shelved: Shelved,
  keepPlaces = false,
  replayLocalEdit = false,
): TripDay[] {
  const b = placesOf(base)
  const m = placesOf(mine)
  const t = placesOf(theirs)
  const dayIds = new Set(days.map((d) => d.id))
  const gone = new Set<string>()
  for (const [id, bs] of b) {
    const ms = m.get(id)
    const ts = t.get(id)
    if (ms && ts) continue
    const kept = ms ?? ts
    const keeper: Side = ms ? "mine" : "theirs"
    const remover = ms ? theirs : mine
    // A day dropped with the stop on it is a change of dates, which the day merge settles.
    if (!kept || kept.day === bs.day || !remover.some((d) => d.id === bs.day)) continue
    const shelvedByRemover = (ms ? shelved.theirs : shelved.mine).has(id)
    const keptWins = side === keeper && (shelvedByRemover || !sameJson(kept.item, bs.item) || (replayLocalEdit && keeper === "mine"))
    if (!keptWins) gone.add(id)
  }
  const settled = new Map<string, Placed>()
  for (const [id, ms] of m) {
    const ts = t.get(id)
    const bs = b.get(id)
    // On one side only (deleted, or moved to the wishlist): settled above or by the day merge.
    if (!ts || (ms.day === bs?.day && ts.day === bs.day)) continue
    const mineMoved = keepPlaces || ms.day !== bs?.day
    const theirsMoved = ts.day !== bs?.day
    const [mover, other] = mineMoved && (!theirsMoved || side === "mine") ? [ms, ts] : [ts, ms]
    const at = dayIds.has(mover.day) ? mover : other
    settled.set(id, { day: at.day, after: at.after, item: mergeStop(bs?.item, ms.item, ts.item, side) })
  }
  if (settled.size === 0 && gone.size === 0) return days
  return days.map((day) => {
    const here = [...settled].filter(([, s]) => s.day === day.id)
    if (here.length === 0 && !day.items.some((i) => settled.has(i.id) || gone.has(i.id))) return day
    const items = day.items.flatMap((item) => {
      if (gone.has(item.id)) return []
      const s = settled.get(item.id)
      return !s ? [item] : s.day === day.id ? [s.item] : []
    })
    for (const [id, s] of here) {
      if (items.some((i) => i.id === id)) continue
      const after = s.after === null ? -1 : items.findIndex((i) => i.id === s.after)
      items.splice(after + 1, 0, s.item)
    }
    return { ...day, items }
  })
}

function mergeTrip(base: Trip, mine: Trip, theirs: Trip, side: Side, layoutSide?: Side): Trip
function mergeTrip(base: Trip, mine: Trip, theirs: Trip, side?: undefined, layoutSide?: undefined, replayLocalEdit?: boolean): Trip | null
function mergeTrip(base: Trip, mine: Trip, theirs: Trip, side?: Side, layoutSide: Side | undefined = side, replayLocalEdit = false): Trip | null {
  const plan = mergePlan(base.days, mine.days, theirs.days, shelvedIn(mine, theirs), side, layoutSide, replayLocalEdit)
  if (plan === NO_MERGE) return null
  const out: Record<string, unknown> = { ...theirs, days: plan.days }
  const [b, m, t] = [base, mine, theirs] as unknown as Record<string, unknown>[]
  for (const field of TRIP_FIELDS) {
    // The list of days brings its dates with it.
    const value =
      plan.layoutFrom && (field === "startDate" || field === "endDate")
        ? (plan.layoutFrom === "mine" ? mine : theirs)[field]
        : pick(b![field], m![field], t![field], side)
    if (value === NO_MERGE) return null
    if (value === undefined) delete out[field]
    else out[field] = value
  }
  for (const field of TRIP_LISTS) {
    const bl = base[field] as readonly { id: string }[] | undefined
    const ml = mine[field] as readonly { id: string }[] | undefined
    const tl = theirs[field] as readonly { id: string }[] | undefined
    if (sameJson(ml, bl)) continue // theirs already
    out[field] =
      sameJson(tl, bl)
        ? ml
        : field === "ideas"
          ? mergeItems(
              (bl ?? []) as readonly ItineraryItem[],
              (ml ?? []) as readonly ItineraryItem[],
              (tl ?? []) as readonly ItineraryItem[],
              side,
              mergeStop,
            )
          : field === "expenses"
            ? mergeItems(bl ?? [], ml ?? [], tl ?? [], side, mergeExpense)
            : mergeItems(bl ?? [], ml ?? [], tl ?? [], side)
  }
  const stray = strays(mine, theirs, out as unknown as Trip)
  if (stray.length > 0) out.ideas = [...((out.ideas as ItineraryItem[] | undefined) ?? []), ...stray]
  return scheduledOnce(base, mine, shelvedContent(base, mine, theirs, out as unknown as Trip, side ?? "mine"))
}

const everyStop = (trip: Pick<Trip, "days" | "ideas">) => [...trip.days.flatMap((d) => d.items), ...(trip.ideas ?? [])]

/**
 * Stops both sides kept that the merge left nowhere: one side put an idea on
 * a day the other side's list of days dropped. Like a stop on a dropped day
 * (`onePlacePerStop`), it goes back where the other side has it: the wishlist.
 */
function strays(mine: Trip, theirs: Trip, out: Pick<Trip, "days" | "ideas">): ItineraryItem[] {
  const here = new Set(everyStop(out).map((i) => i.id))
  const theirsHas = new Map(everyStop(theirs).map((i) => [i.id, i]))
  const wished = new Map([...(theirs.ideas ?? []), ...(mine.ideas ?? [])].map((i) => [i.id, i]))
  return everyStop(mine).flatMap((item) => {
    if (here.has(item.id) || !theirsHas.has(item.id)) return []
    return [wished.get(item.id) ?? (split(item).content as unknown as ItineraryItem)]
  })
}

/** Fields that putting a stop on a day or the wishlist sets or clears (`asIdea`, a move): never an edit. */
const PLACED = new Set(["time", "endTime", "highlight", "fromWishlist", "status"])

const split = (item: ItineraryItem) => {
  const content: Record<string, unknown> = {}
  const placed: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(item)) (PLACED.has(key) ? placed : content)[key] = value
  return { content, placed }
}

/**
 * A stop that went between the days and the wishlist on either side: saved
 * for later, or an idea put on a day, while the other side kept it where it
 * was or did the same (and maybe edited it). Where it goes is settled by the
 * moves; its content is settled here by the item rule, the same wherever it
 * went, so an edit made on the day reaches the wishlist and an edit to the
 * idea reaches the day. Measured by the whole item, the move itself
 * (`fromWishlist`, a time dropped) would read as an edit, and with both sides
 * moving it, the stop would look new to both and one side's would win whole.
 */
function shelvedContent<T extends Pick<Trip, "days" | "ideas">>(
  base: Pick<Trip, "days" | "ideas">,
  mine: Pick<Trip, "days" | "ideas">,
  theirs: Pick<Trip, "days" | "ideas">,
  out: T,
  side: Side,
): T {
  const [m, t] = [placesOf(mine.days), placesOf(theirs.days)]
  const [bIdeas, mIdeas, tIdeas] = [base, mine, theirs].map((s) => new Map((s.ideas ?? []).map((i) => [i.id, i])))
  const onDays = placesOf(base.days)
  const b = new Map([...bIdeas!, ...[...onDays].map(([id, p]) => [id, p.item] as const)])
  const content = new Map<string, Record<string, unknown>>()
  for (const [id, bi] of b) {
    const ms = m.get(id)?.item
    const ts = t.get(id)?.item
    const mc = ms ?? mIdeas!.get(id)
    const tc = ts ?? tIdeas!.get(id)
    const wasOnDay = onDays.has(id)
    if (!mc || !tc || (!!ms === wasOnDay && !!ts === wasOnDay)) continue
    const [before, mineSide, theirsSide] = [bi, mc, tc].map((i) => split(i).content)
    const merged = mergeRecord(before!, mineSide!, theirsSide!, side, COUPLED_STOP_GROUPS)
    const mineResChanged = !sameJson(mineSide!.reservation, before!.reservation)
    const theirsResChanged = !sameJson(theirsSide!.reservation, before!.reservation)
    if (mineResChanged || theirsResChanged) {
      const resSource = !mineResChanged ? tc : !theirsResChanged ? mc : side === "mine" ? mc : tc
      if (resSource.status !== undefined) merged.status = resSource.status
    }
    content.set(id, merged)
  }
  if (content.size === 0) return out
  const withContent = (item: ItineraryItem) => {
    const c = content.get(item.id)
    if (!c) return item
    const placed = split(item).placed
    return ("status" in c ? { ...placed, ...c } : { ...c, ...placed }) as unknown as ItineraryItem
  }
  const days = out.days.map((d) => (d.items.some((i) => content.has(i.id)) ? { ...d, items: d.items.map(withContent) } : d))
  return { ...out, days, ideas: out.ideas?.map(withContent) }
}

/** Fields only a stop on a day has, which an edit to an idea never sets. */
const DAY_ONLY = new Set(["id", "time", "endTime", "highlight"])

/**
 * Take off the wishlist every idea that is also on a day, carrying the
 * traveller's edits to it (from `base` to `mine`) onto that stop. In a merge
 * an edit beats a delete, so without this an idea someone else scheduled
 * comes back as soon as the traveller touches it (or undoes an edit to it),
 * and the trip lists it twice.
 */
function scheduledOnce<T extends Pick<Trip, "days" | "ideas">>(base: Pick<Trip, "ideas">, mine: Pick<Trip, "ideas">, trip: T): T {
  const ideas = trip.ideas ?? []
  if (ideas.length === 0) return trip
  const onDays = new Set(trip.days.flatMap((d) => d.items.map((i) => i.id)))
  const twice = ideas.filter((idea) => onDays.has(idea.id))
  if (twice.length === 0) return trip
  const edits = new Map<string, Record<string, unknown>>()
  for (const idea of twice) {
    const before = base.ideas?.find((i) => i.id === idea.id) as Record<string, unknown> | undefined
    const after = mine.ideas?.find((i) => i.id === idea.id) as Record<string, unknown> | undefined
    if (!before || !after || sameJson(before, after)) continue
    const changed: Record<string, unknown> = {}
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (!DAY_ONLY.has(key) && !sameJson(before[key], after[key])) changed[key] = after[key]
    }
    edits.set(idea.id, changed)
  }
  const gone = new Set(twice.map((idea) => idea.id))
  const days =
    edits.size === 0
      ? trip.days
      : trip.days.map((day) =>
          day.items.some((i) => edits.has(i.id))
            ? {
                ...day,
                items: day.items.map((item) => {
                  const changed = edits.get(item.id)
                  if (!changed) return item
                  const next: Record<string, unknown> = { ...item, ...changed }
                  for (const [key, value] of Object.entries(changed)) if (value === undefined) delete next[key]
                  return next as unknown as typeof item
                }),
              }
            : day,
        )
  return { ...trip, days, ideas: ideas.filter((idea) => !gone.has(idea.id)) }
}

/**
 * How many places two copies differ in, on the fields a save sends: a trip
 * field, a day's field, where a stop is, each field of a stop, each entry of a
 * trip-level list. Each counts once.
 */
export function differences(a: Trip, b: Trip): number {
  const keyed = <T>(x: readonly T[], y: readonly T[], id: (v: T) => string, count: (p: T, q: T) => number) => {
    const xs = new Map(x.map((v) => [id(v), v]))
    const ys = new Map(y.map((v) => [id(v), v]))
    let n = 0
    for (const key of new Set([...xs.keys(), ...ys.keys()])) {
      const p = xs.get(key)
      const q = ys.get(key)
      n += p === undefined || q === undefined ? 1 : count(p, q)
    }
    return n
  }
  const fields = (p: object, q: object, skip: ReadonlySet<string>) => {
    const [pr, qr] = [p, q] as Record<string, unknown>[]
    return [...new Set([...Object.keys(pr!), ...Object.keys(qr!)])].filter((k) => !skip.has(k) && !sameJson(pr![k], qr![k])).length
  }
  const [ar, br] = [a, b] as unknown as Record<string, unknown>[]
  let n = TRIP_FIELDS.filter((f) => !sameJson(ar![f], br![f])).length
  n += keyed(a.days, b.days, (d) => d.id, (p, q) => fields(p, q, new Set(["id", "items"])))
  const none = new Set<string>()
  n += keyed([...placesOf(a.days)], [...placesOf(b.days)], ([id]) => id, ([, p], [, q]) => (p.day === q.day ? 0 : 1) + fields(p.item, q.item, none))
  for (const list of TRIP_LISTS) {
    const [x, y] = [a[list] ?? [], b[list] ?? []] as readonly { id: string }[][]
    n += keyed(x!, y!, (e) => e.id, (p, q) => (sameJson(p, q) ? 0 : 1))
  }
  return n
}

/** `theirs` with the traveller's changes since `base` replayed on top, or null on a real conflict. */
export function rebaseTrip(base: Trip, mine: Trip, theirs: Trip): Trip | null {
  return mergeTrip(base, mine, theirs)
}

/** Replay one observed local edit onto the save snapshot. A move can restore
 * a stop missing from that snapshot, but editing a removed day still clashes. */
export function replayLocalTripEdit(before: Trip, after: Trip, snapshot: Trip): Trip | null {
  return mergeTrip(before, after, snapshot, undefined, undefined, true)
}

/**
 * Settle a conflict the traveller has decided: the same merge as
 * `rebaseTrip`, with every true clash going to `side`. "Keep mine" still
 * keeps the stops someone else added on other days; "Use theirs" still
 * keeps the traveller's edits that clash with nothing.
 */
export function resolveTrip(base: Trip, mine: Trip, theirs: Trip, side: Side): Trip {
  return mergeTrip(base, mine, theirs, side)
}

/**
 * What the merges after a resolution start from: `theirs`, with every stop
 * the resolution took off a day of theirs that is gone (Keep mine on a clash
 * of days) where `resolved` put it. Nobody moved that stop; measured from
 * `theirs`, the traveller would seem to have, and that move would beat a
 * later real move of theirs.
 */
export function settledBase(theirs: Trip, resolved: Trip): Trip {
  const kept = new Set(resolved.days.map((d) => d.id))
  const there = new Set(theirs.days.map((d) => d.id))
  const now = placesOf(resolved.days)
  const put = new Map<string, ItineraryItem>()
  for (const [id, p] of placesOf(theirs.days)) {
    const at = now.get(id)
    if (at && !kept.has(p.day) && there.has(at.day)) put.set(id, p.item)
  }
  if (put.size === 0) return theirs
  const days = theirs.days.map((day) => {
    const items = day.items.filter((i) => !put.has(i.id))
    for (const placed of resolved.days.find((d) => d.id === day.id)?.items ?? []) {
      const item = put.get(placed.id)
      if (!item) continue
      const after = now.get(placed.id)!.after
      items.splice(after === null ? 0 : items.findIndex((i) => i.id === after) + 1, 0, item)
    }
    return items.length === day.items.length && items.every((i, n) => i === day.items[n]) ? day : { ...day, items }
  })
  return { ...theirs, days }
}

/**
 * Undo or redo: `doc` turned from `from` to `to`, keeping whatever changed
 * since. A newer change that clashes with the step loses that field to the
 * step, but a clash over the list of days keeps the document's list, with its
 * dates: what `doc` holds beyond `from` is someone else's work (or the side
 * the traveller chose for it), and a step never takes that back.
 */
export function replayTrip(doc: Trip, from: Trip, to: Trip): Trip {
  return mergeTrip(from, to, doc, "mine", "theirs")
}
