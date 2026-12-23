/**
 * Lim's world, client side: read the model's world orders out of the chat
 * stream, and keep what the visitor has built between visits.
 */
import { INK, ITEMS, MAX_ITEMS, PLACES, WORLD_MARK, cleanItem, cleanOps, cleanPlace, cleanTweak, type ItemSpec, type PlaceSpec, type Tweak, type WorldOp } from "./spec"

type SavedWorld = { items: ItemSpec[]; place: PlaceSpec | null; tweak?: Tweak; wornAt?: number[]; score?: { you: number; lim: number } }

/** A finished or streaming reply that carries an order: the marker and its opening brace, wherever the model put them (bare, fenced, quoted, after a preface). */
export const hasWorldOrder = (content: string) => new RegExp(`^\\s*${WORLD_MARK}|${WORLD_MARK}\\s*\\{`).test(content)

/**
 * What a reply looks like so far: an order ("yes"), prose ("no"), or too early
 * to tell ("maybe": only whitespace, the start of a code fence, or the start
 * of the marker has arrived, so nothing should be shown yet).
 */
export function orderState(content: string): 'no' | 'maybe' | 'yes' {
  if (hasWorldOrder(content)) return 'yes'
  if (/^\s*`{1,3}[a-z]*\s*$/i.test(content)) return 'maybe'
  const head = content.replace(/^\s*(?:```[a-z]*\s*)?/i, '')
  if (!head) return content.trim() ? 'maybe' : 'no'
  return head.length < WORLD_MARK.length && WORLD_MARK.startsWith(head) ? 'maybe' : 'no'
}

/** The first balanced {...} after the marker, minding strings. */
function firstObject(text: string): string | null {
  const start = text.indexOf('{', Math.max(0, text.indexOf(WORLD_MARK)))
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
    } else if (ch === '"') inString = true
    else if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) return text.slice(start, i + 1)
  }
  return null
}

/** The model's `@@world {json}` answer as safe ops and Lim's line. Never throws. */
export function readWorldReply(content: string): { ops: WorldOp[]; reply: string } {
  const json = firstObject(content)
  if (!json) return { ops: [], reply: '' }
  try {
    const raw = JSON.parse(json) as { ops?: unknown; reply?: unknown }
    const reply = typeof raw.reply === 'string' ? raw.reply.replace(/\s+/g, ' ').trim().slice(0, 140) : ''
    return { ops: cleanOps(raw.ops), reply }
  } catch {
    return { ops: [], reply: '' }
  }
}

/* ── Between visits ──────────────────────────────────────────────── */

const WORLD_KEY = "lim-world-v1"
const MADE_KEY = "lim-made-v1"
const MADE_MAX = 8

const read = (key: string): unknown => {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}
const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* private mode / quota: the world just won't persist */
  }
}

/*
 * A catalog toy is saved as the catalog has it, and cleaning it on the way back in changes it (the
 * gumball grows to the size every toy is scaled to), so a spec that cleans to what its catalog
 * entry cleans to is read back as the entry. A recolored or reshaped one cleans to something else
 * and stays as it was made. Two differences don't count, because worlds saved before December 2026
 * hold them: the cleaner then lifted the ink to #5F498D, and set a place's dots and rug apart from
 * its floor its own way.
 */
const LIFTED_INK = /#5F498D/g
const itemKey = (item: ItemSpec) => JSON.stringify(item).replace(LIFTED_INK, INK)
const placeKey = (place: PlaceSpec) => JSON.stringify({ ...place, dots: null, rug: null })
let catalog: { items: Map<string, ItemSpec>; places: Map<string, PlaceSpec> } | null = null
const fromCatalog = () =>
  (catalog ??= {
    items: new Map(Object.values(ITEMS).map(({ spec }) => [itemKey(cleanItem(spec)!), spec])),
    places: new Map(Object.values(PLACES).map(({ spec }) => [placeKey(cleanPlace(spec)!), spec])),
  })
const readItem = (raw: unknown): ItemSpec | null => {
  const item = cleanItem(raw)
  return item && (fromCatalog().items.get(itemKey(item)) ?? item)
}
const readPlace = (raw: unknown): PlaceSpec | null => {
  const place = cleanPlace(raw)
  return place && (fromCatalog().places.get(placeKey(place)) ?? place)
}

/** The world as it was left, or undefined on a first visit (so the starter toys appear). */
export function loadWorld(): SavedWorld | undefined {
  const raw = read(WORLD_KEY) as { items?: unknown; place?: unknown; tweak?: unknown; worn?: unknown; wornAt?: unknown; score?: { you?: unknown; lim?: unknown } | null } | null
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.items)) return undefined
  // The stage collection, plus a hoop and a goal.
  const kept = raw.items
    .map((item, was) => ({ spec: readItem(item), was }))
    .filter((x): x is { spec: ItemSpec; was: number } => x.spec !== null)
    .slice(0, MAX_ITEMS + 2)
  const items = kept.map((x) => x.spec)
  const points = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(999, Math.max(0, Math.round(v))) : 0)
  const score = raw.score && typeof raw.score === "object" ? { you: points(raw.score.you), lim: points(raw.score.lim) } : undefined
  // A hat and a pair of glasses at most, where they are now that anything unreadable is gone.
  // Worlds saved before December 2026 have only the names.
  const places: unknown[] | null = Array.isArray(raw.wornAt) ? raw.wornAt : null
  const names: unknown[] = Array.isArray(raw.worn) ? raw.worn : []
  const wornAt = (["hat", "glasses"] as const).flatMap((slot) => {
    const i = kept.findIndex(({ spec, was }) =>
      (spec.traits.includes("hat") ? "hat" : spec.traits.includes("glasses") ? "glasses" : null) === slot && (places ? places.includes(was) : names.includes(spec.name)))
    return i < 0 ? [] : [i]
  })
  return { items, place: readPlace(raw.place), tweak: cleanTweak(raw.tweak) ?? undefined, wornAt, score }
}
export const saveWorld = (world: SavedWorld) => write(WORLD_KEY, world)

type Made = { items: ItemSpec[]; places: PlaceSpec[] }

/** Things the model invented earlier, kept so they can be had again for free. */
export function loadMade(): Made {
  const raw = read(MADE_KEY) as { items?: unknown; places?: unknown } | null
  return {
    items: (Array.isArray(raw?.items) ? raw.items : []).map(readItem).filter((x): x is ItemSpec => x !== null).slice(0, MADE_MAX),
    places: (Array.isArray(raw?.places) ? raw.places : []).map(readPlace).filter((x): x is PlaceSpec => x !== null).slice(0, MADE_MAX),
  }
}

export function rememberMade(made: Made, ops: WorldOp[], known: { items: Set<string>; places: Set<string> }): Made {
  const next: Made = { items: [...made.items], places: [...made.places] }
  for (const op of ops) {
    // A spec the cleaner had to name itself is not worth remembering.
    if (op.op === "item" && !known.items.has(op.spec.name) && op.spec.name !== "thing") {
      next.items = [op.spec, ...next.items.filter((x) => x.name !== op.spec.name)].slice(0, MADE_MAX)
    } else if (op.op === "place" && op.spec && !known.places.has(op.spec.name) && op.spec.name !== "somewhere") {
      const spec = op.spec
      next.places = [spec, ...next.places.filter((x) => x.name !== spec.name)].slice(0, MADE_MAX)
    }
  }
  write(MADE_KEY, next)
  return next
}
