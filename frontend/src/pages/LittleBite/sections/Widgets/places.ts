import type { CSSProperties } from 'react'
import { FOODS } from '../../foundation/content'
import { STICKERS, stickerBleed, type FoodId, type StickerId } from '../../foundation/stickers'

/*
 * Where a food stands in a widget, as the app's `Place` (Widgets/WidgetStyle.swift): its centre as
 * a share of the widget, and its longer edge as a share of the widget's height. A place may be
 * past the widget's edge, which then crops the food.
 */

export interface Place {
  x: number
  y: number
  side: number
}

/**
 * The side of a small widget in px where the page draws it largest (it is 158pt on an iPhone; the
 * page prints the widgets at about that on a phone and half as large again on a wide screen).
 * Every length in a widget is a share of `--u`; this is only for asking for big enough files.
 */
export const LARGEST_UNIT = 240

/** `TodayField.medium`: the row for two foods, the largest first. (The small one is the number alone.) */
export const TODAY_MEDIUM: readonly Place[] = [
  { x: 0.74, y: 0.32, side: 0.7 },
  { x: 0.93, y: 0.82, side: 0.66 },
]
/** `LastBiteField`: one enormous sticker, cropped by the corner. */
export const LAST_BITE: Place = { x: 0.62, y: 0.8, side: 0.98 }
/**
 * Seven days: one sticker to a day's column, inside it. A column is inset by `WEEK_INSET` of a
 * small widget's side on each hand (today's tomato tab fills exactly that), and a sticker's longer
 * edge is the inset column less `WEEK_CLEAR` px, so two neighbours never touch. It is never taller
 * than `WEEK_SIDE` of the widget, the room between the day's letter and its numeral.
 */
export const WEEK_INSET = 2 / 158
export const WEEK_CLEAR = 4
export const WEEK_SIDE = 0.34

/** A day's sticker's longer edge in px, for a day column `column` px wide in a widget whose small side is `unit` px. */
export function weekSide(column: number, unit: number): number {
  return Math.min(column - 2 * WEEK_INSET * unit - WEEK_CLEAR, WEEK_SIDE * unit)
}

/** Inline style of a day's sticker box: centred in the room between letter and numeral, `weekSide` on its longer edge. */
export function weekStyle(id: StickerId): CSSProperties {
  // `100%` is the day's column. The box's width is the longer edge, less for a sticker taller than wide.
  const side = `min(100% - var(--u) * ${Math.round(2 * WEEK_INSET * 10000) / 10000} - ${WEEK_CLEAR}px, var(--u) * ${WEEK_SIDE})`
  return { left: '50%', top: '47%', width: `calc(${side} * ${round(dieWidth(id, 1))})` }
}

/**
 * `PlateSticker.tilt`: up to six degrees either way, the same for a food every time it is drawn.
 * (A 32-bit djb2-xor hash of the name, modulo 13, less 6.)
 */
export function appTilt(name: string): number {
  let seed = 5381
  for (const char of name) seed = (Math.imul(seed, 33) ^ (char.codePointAt(0) ?? 0)) >>> 0
  return (seed % 13) - 6
}

/** The die-cut's width as a share of the widget's height, for a sticker whose longer edge is `side`. */
export function dieWidth(id: StickerId, side: number): number {
  const { w, h } = STICKERS[id]
  return w >= h ? side : (side * w) / h
}

/** Inline style of the box that holds a sticker at `place`: its centre is set by the stylesheet's translate. */
export function placeStyle(id: StickerId, place: Place): CSSProperties {
  return {
    left: `${round(place.x * 100)}%`,
    top: `${round(place.y * 100)}%`,
    width: `calc(var(--u) * ${round(dieWidth(id, place.side))})`,
  }
}

/** `sizes` for a sticker whose longer edge is `side` of the widget: the padded file's width in px at the largest unit. */
export function placeSizes(id: StickerId, side: number): string {
  return `${Math.ceil(dieWidth(id, side) * LARGEST_UNIT * (1 + 2 * stickerBleed(id)))}px`
}

/** The two foods a Today widget shows: the day's latest two, the larger first (`StickerSpread`: it is drawn on top). */
export function todayPair(day: readonly FoodId[]): FoodId[] {
  return [...day.slice(-2)].sort((a, b) => FOODS[b].kcal - FOODS[a].kcal)
}

/** The food a week's day stands for: its largest. */
export function largest(day: readonly FoodId[]): FoodId | undefined {
  let top: FoodId | undefined
  for (const id of day) if (top === undefined || FOODS[id].kcal > FOODS[top].kcal) top = id
  return top
}

/** The narrow weekday letters of the seven days ending on `now`, oldest first. */
export function weekLetters(now: Date): string[] {
  const narrow = new Intl.DateTimeFormat('en-US', { weekday: 'narrow' })
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now)
    date.setDate(date.getDate() - (6 - index))
    return narrow.format(date)
  })
}

/** `TODAY · DECEMBER`: the eyebrow of the medium Today widget, with the visitor's month. */
export function monthName(now: Date): string {
  return new Intl.DateTimeFormat('en-US', { month: 'long' }).format(now)
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}
