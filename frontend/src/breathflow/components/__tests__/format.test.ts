import { describe, expect, it } from 'vitest'
import { formatLocalDate } from '../format'

const dayMonth = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

// These hold in any time zone; they only fail before the fix west of UTC
// (run with TZ=America/Los_Angeles), where a bare "YYYY-MM-DD" read as UTC
// midnight is the evening before.
describe('formatLocalDate', () => {
  it('reads a local day key as that day', () => {
    expect(formatLocalDate('2026-03-02')).toBe(dayMonth(new Date(2026, 2, 2)))
    expect(formatLocalDate('2026-11-01')).toBe(dayMonth(new Date(2026, 10, 1)))
  })

  it('formats a full timestamp on the local day it falls on', () => {
    const instant = new Date(2026, 2, 1, 21, 30)
    expect(formatLocalDate(instant.toISOString())).toBe(dayMonth(instant))
  })

  it('is empty for nonsense', () => {
    expect(formatLocalDate('not a date')).toBe('')
  })
})
