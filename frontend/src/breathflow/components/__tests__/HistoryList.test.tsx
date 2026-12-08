import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { CompletedSession } from '@/stores/historyStore'
import { HistoryList } from '../HistoryList'

function sessions(count: number, techniqueId: CompletedSession['techniqueId'] = 'box_breathing'): CompletedSession[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${techniqueId}-${index}`,
    techniqueId,
    date: new Date(Date.UTC(2026, 0, 31 - index, 12)).toISOString(),
    durationSeconds: 300,
    rounds: 19,
    holdTimes: [],
    maxHoldTime: 0,
    avgHoldTime: 0,
  }))
}

describe('HistoryList', () => {
  it('Show more moves focus to the first row it revealed, even as it goes away', () => {
    render(<MemoryRouter><HistoryList sessions={sessions(13)} /></MemoryRouter>)
    const more = screen.getByRole('button', { name: 'Show more' })
    more.focus()
    fireEvent.click(more)

    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
    const repeats = screen.getAllByRole('link', { name: /repeat box breathing session/i })
    expect(repeats).toHaveLength(13)
    expect(repeats[12]).toHaveFocus()
  })

  it('a new technique filter starts again at the first page', () => {
    render(<MemoryRouter><HistoryList sessions={[...sessions(30), ...sessions(30, 'cyclic_sighing')]} /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(screen.getAllByRole('link', { name: /^repeat/i })).toHaveLength(24)

    fireEvent.click(screen.getByRole('button', { name: 'Box Breathing' }))
    expect(screen.getAllByRole('link', { name: /^repeat/i })).toHaveLength(12)
    expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument()
  })
})
