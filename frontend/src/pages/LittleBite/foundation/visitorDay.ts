import { useSyncExternalStore } from 'react'
import { FOODS, TODAY_START } from './content'
import type { FoodId } from './stickers'

/*
 * What the visitor has stuck on today's page in "Stick it on", in landing order, shared with the
 * sections under it (the widgets and the closing print it back). One page load long: nothing is
 * stored. It starts as the two foods the Scan put down.
 */

let foods: readonly FoodId[] = TODAY_START
const listeners = new Set<() => void>()

function same(a: readonly FoodId[], b: readonly FoodId[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index])
}

/** Stick it on calls this whenever its wall settles. */
export function setVisitorDay(next: readonly FoodId[]): void {
  if (same(foods, next)) return
  foods = [...next]
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const read = () => foods
const readServer = () => TODAY_START

/** The foods on the visitor's page, in landing order. */
export function useVisitorDay(): readonly FoodId[] {
  return useSyncExternalStore(subscribe, read, readServer)
}

/** The day's figure for a set of foods. */
export function dayKcal(ids: readonly FoodId[]): number {
  return ids.reduce((sum, id) => sum + FOODS[id].kcal, 0)
}
