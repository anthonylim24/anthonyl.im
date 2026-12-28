import { GREETINGS } from './content'
import { CREAM_INK, INK, lightAt } from './nib/light'

/** The visitor's clock as an hour with a fraction. */
export const hourOf = (now: Date) => now.getHours() + now.getMinutes() / 60

/**
 * The hour the opening is lit for. Around sunrise and sunset the sky is too mixed to read type on, so the light holds a
 * little to either side of it.
 */
export function openingHour(hour: number): number {
  if (hour >= 5 && hour < 5.8) return 5
  if (hour >= 5.8 && hour < 6.9) return 6.9
  if (hour >= 17.9 && hour < 18.9) return 17.9
  if (hour >= 18.9 && hour < 19.9) return 19.9
  return hour
}

export type SkyTime = 'dawn' | 'day' | 'dusk' | 'night'

/** Which painted still stands in for the live scene at an hour. */
export function skyTime(hour: number): SkyTime {
  if (hour < 5.8 || hour >= 18.9) return 'night'
  if (hour < 8) return 'dawn'
  if (hour < 16.2) return 'day'
  return 'dusk'
}

export const isNight = (hour: number) => skyTime(hour) === 'night'
/** The color type takes straight on the sky. */
export const skyInk = (hour: number) => (lightAt(hour).ink === INK ? INK : CREAM_INK)

/** What Nib says first. It is morning once the sky is light. */
export function greeting(hour: number): string {
  if (hour >= 17 && hour < 22) return GREETINGS.evening
  if (isNight(hour)) return GREETINGS.night
  if (hour < 11) return GREETINGS.morning
  return GREETINGS.day
}

/** The same time of day, whichever way round the clock is nearer to where the light is now. */
export function nearestHour(from: number, to: number): number {
  const turn = 24 * Math.round((from - to) / 24)
  return to + turn
}
