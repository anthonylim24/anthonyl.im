import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { getDefaultPracticeState, usePracticeStore } from '@/stores/practiceStore'
import { getJourney } from '../../journeys/catalog'
import { JourneysSection } from '../JourneysSection'

function renderJourneys() {
  return render(<MemoryRouter><JourneysSection /></MemoryRouter>)
}

beforeEach(() => {
  localStorage.clear()
  usePracticeStore.setState(getDefaultPracticeState())
})

describe('JourneysSection focus', () => {
  it('Begin moves focus to the journey it started, not the page body', () => {
    renderJourneys()
    const begin = screen.getByRole('button', { name: 'Begin: First week' })
    begin.focus()
    fireEvent.click(begin)

    expect(usePracticeStore.getState().activeJourneyId).toBe('first_week')
    expect(screen.getByRole('link', { name: 'Begin day 1' })).toHaveFocus()
  })

  it('Leave journey hands focus to that journey in the list', () => {
    usePracticeStore.getState().startJourney('wind_down')
    renderJourneys()
    const leave = screen.getByRole('button', { name: 'Leave journey' })
    leave.focus()
    fireEvent.click(leave)

    expect(usePracticeStore.getState().activeJourneyId).toBeNull()
    expect(screen.getByRole('button', { name: 'Begin: Wind down' })).toHaveFocus()
  })

  it('Start again on a finished journey lands on its first day', () => {
    usePracticeStore.getState().startJourney('steady_focus')
    getJourney('steady_focus').steps.forEach((_, step) => usePracticeStore.getState().completeJourneyStep('steady_focus', step))
    renderJourneys()
    const again = screen.getByRole('button', { name: 'Start again' })
    again.focus()
    fireEvent.click(again)

    expect(screen.getByRole('link', { name: 'Begin day 1' })).toHaveFocus()
  })
})
