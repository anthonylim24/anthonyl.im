import { describe, expect, it } from 'vitest'
import { formatLocalDate, formatPracticeTime } from '../format'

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

describe('formatPracticeTime', () => {
  it('says seconds under a minute and minutes after, never "0 minutes" for a short session', () => {
    expect(formatPracticeTime(20)).toBe('20 seconds')
    expect(formatPracticeTime(1)).toBe('1 second')
    expect(formatPracticeTime(59.4)).toBe('59 seconds')
    expect(formatPracticeTime(60)).toBe('1 minute')
    expect(formatPracticeTime(908)).toBe('15 minutes')
    expect(formatPracticeTime(0)).toBe('0 minutes')
  })

  it('has a short form for figures and chart labels', () => {
    expect(formatPracticeTime(20, 'short')).toBe('20s')
    expect(formatPracticeTime(600, 'short')).toBe('10m')
    expect(formatPracticeTime(3900, 'short')).toBe('1h 5m')
    expect(formatPracticeTime(0, 'short')).toBe('0m')
  })
})
