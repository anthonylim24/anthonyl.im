import type { CSSProperties } from 'react'
import { STICKERS, stickerBleed, type StickerId } from '../../foundation/stickers'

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

/** The side of a small widget in px at full size; every length in a widget is a share of `--u`. */
export const UNIT = 158

/** `TodayField.small` and `.medium`, the rows for two foods, the largest first. */
export const TODAY_SMALL: readonly Place[] = [
  { x: 0.26, y: 0.97, side: 0.58 },
  { x: 0.78, y: 0.93, side: 0.62 },
]
export const TODAY_MEDIUM: readonly Place[] = [
  { x: 0.74, y: 0.32, side: 0.7 },
  { x: 0.93, y: 0.82, side: 0.66 },
]
/** `LastBiteField`: one enormous sticker, cropped by the corner. */
export const LAST_BITE: Place = { x: 0.62, y: 0.8, side: 0.98 }
/** `DayColumn`: min(column width x 1.34, column height x 0.66) of a 338 x 158 widget, as a share of its height. */
export const WEEK_SIDE = 0.385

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

/** `sizes` for a sticker whose longer edge is `side` of a full-size widget: the padded file's width in px. */
export function placeSizes(id: StickerId, side: number): string {
  return `${Math.ceil(dieWidth(id, side) * UNIT * (1 + 2 * stickerBleed(id)))}px`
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
