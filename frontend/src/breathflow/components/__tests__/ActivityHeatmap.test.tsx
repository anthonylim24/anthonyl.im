import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { addLocalDays, formatLocalDateKey, getLocalDayStart } from '@/lib/localDates'
import type { CompletedSession } from '@/stores/historyStore'
import { ActivityHeatmap } from '../ActivityHeatmap'

function session(id: string, daysAgo: number): CompletedSession {
  const day = addLocalDays(getLocalDayStart(), -daysAgo)
  return {
    id,
    techniqueId: 'box_breathing',
    date: new Date(day.getTime() + 12 * 3_600_000).toISOString(),
    localDay: formatLocalDateKey(day),
    durationSeconds: 300,
    rounds: 19,
    holdTimes: [],
    maxHoldTime: 0,
    avgHoldTime: 0,
  }
}

describe('ActivityHeatmap', () => {
  it('tells a screen reader what the painted grid shows, not only what it is', () => {
    // Two sessions today, one three days ago, and one far outside the twelve weeks drawn.
    render(<ActivityHeatmap sessions={[session('a', 0), session('b', 0), session('c', 3), session('d', 400)]} />)
    expect(screen.getByRole('img')).toHaveAccessibleName('Practice activity by day, last 12 weeks: 3 sessions on 2 days')
  })

  it('says so when the weeks drawn are empty', () => {
    render(<ActivityHeatmap sessions={[session('d', 400)]} />)
    expect(screen.getByRole('img')).toHaveAccessibleName('Practice activity by day, last 12 weeks: no sessions')
  })
})
