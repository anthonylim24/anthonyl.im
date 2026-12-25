import { LITTLEBITE_VISIT_KEY } from '@/lib/constants'
import { PHOTO_FOODS, WEARABLES, type Wearable } from './content'
import { FOODS, type FoodId } from './foods'

/** What a visitor should find unchanged when they come back from the privacy or support page. */
export interface Visit {
  y: number
  fed: readonly FoodId[]
  tasted: readonly string[]
  age: number
  wearable: Wearable
}

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export function readVisit(raw: string | null): Visit | null {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<Record<keyof Visit, unknown>> | null
    if (!v || typeof v.y !== 'number' || !Number.isFinite(v.y)) return null
    return {
      y: Math.max(0, v.y),
      fed: strings(v.fed).filter((id): id is FoodId => Object.keys(FOODS).includes(id)).slice(-18),
      // Leaving mid-meal only skips the show, as scrolling past it does: the breakfast is eaten either way.
      tasted: strings(v.tasted).some((id) => PHOTO_FOODS.some((f) => f.id === id)) ? PHOTO_FOODS.map((f) => f.id) : [],
      age: [0, 1, 2, 3, 4].find((i) => i === v.age) ?? 3,
      wearable: WEARABLES.find((w) => w.id === v.wearable)?.id ?? 'scarf',
    }
  } catch {
    return null
  }
}

/**
 * The visit to pick up again. Back, Forward and a reload resume one, since the browser keeps their place on the page too; a
 * fresh arrival starts over.
 */
export function lastVisit(): Visit | null {
  try {
    const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
    return entry?.type === 'back_forward' || entry?.type === 'reload' ? readVisit(sessionStorage.getItem(LITTLEBITE_VISIT_KEY)) : null
  } catch {
    return null
  }
}

export function keepVisit(visit: Visit) {
  try {
    sessionStorage.setItem(LITTLEBITE_VISIT_KEY, JSON.stringify(visit))
  } catch {
    // No storage: Back starts the page over.
  }
}

export function forgetVisit() {
  try {
    sessionStorage.removeItem(LITTLEBITE_VISIT_KEY)
  } catch {
    // No storage, so nothing was kept.
  }
}
