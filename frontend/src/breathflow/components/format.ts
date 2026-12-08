import { getLocalDayStart } from '@/lib/localDates'

/** "4:05" style countdown / duration. */
export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds))
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`
}

/** "5 min" / "45 sec" human duration for summaries and cards. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds))
  if (seconds < 60) return `${seconds} sec`
  const minutes = Math.round(seconds / 60)
  return `${minutes} min`
}

/**
 * "Mar 2". Takes an ISO timestamp or a local day key ("2026-03-02"); a bare
 * key is that local day, not UTC midnight (which west of UTC is the day before).
 */
export function formatLocalDate(iso: string): string {
  const date = getLocalDayStart(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function formatLocalTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

/**
 * A total of practice: "20 seconds" under a minute, then "1 minute" / "15 minutes"
 * ("20s" / "15m" / "1h 5m" in the short form for figures). A short session never reads as nothing.
 */
export function formatPracticeTime(totalSeconds: number, form: 'long' | 'short' = 'long'): string {
  const seconds = Math.max(0, Math.round(totalSeconds))
  if (seconds > 0 && seconds < 60) {
    return form === 'short' ? `${seconds}s` : `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`
  }
  const minutes = Math.round(seconds / 60)
  if (form === 'long') return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** "45 min", then "3 h 10 min" once it passes an hour (totals over weeks). */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}
