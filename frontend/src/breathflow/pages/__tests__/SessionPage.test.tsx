import { act, fireEvent, render, screen } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getInitialProgressState, totalXP, useGamificationStore } from '@/stores/gamificationStore'
import { useHistoryStore } from '@/stores/historyStore'
import { getDefaultPracticeState, usePracticeStore } from '@/stores/practiceStore'
import { DEFAULT_SETTINGS_STATE, useSettingsStore } from '@/stores/settingsStore'
import { LEAD_IN_SECONDS } from '../../protocols/coaching'
import { SessionPage } from '../SessionPage'
import { isReloadBlocked } from '@/lib/serviceWorker'

function renderSession(search: string) {
  return render(
    <MemoryRouter initialEntries={[`/breathwork/session?${search}`]}>
      <Link to="/breathwork/session">Breathe</Link>
      <Routes>
        <Route path="/breathwork/session" element={<SessionPage />} />
        <Route path="/breathwork/progress" element={<div>progress page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** Press Start and sit through the "get ready" lead-in, one second per act so each timer is scheduled. */
function startSession() {
  fireEvent.click(screen.getByRole('button', { name: /start/i }))
  for (let second = 0; second < LEAD_IN_SECONDS; second++) {
    act(() => {
      vi.advanceTimersByTime(1000)
    })
  }
}

const BOX_FAST = 'technique=box_breathing&rounds=1&phase_inhale=1&phase_hold_in=1&phase_exhale=1&phase_hold_out=1'

describe('SessionPage', () => {
  beforeEach(() => {
    localStorage.clear()
    usePracticeStore.setState(getDefaultPracticeState())
    useHistoryStore.getState().clearHistory()
    useGamificationStore.setState(getInitialProgressState())
    useSettingsStore.setState({ ...DEFAULT_SETTINGS_STATE })
  })

  afterEach(() => {
    setVisibility('visible')
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('falls back to Cyclic Sighing for unknown techniques and default rounds', () => {
    renderSession('technique=juggling&rounds=nope')
    expect(screen.getByRole('heading', { level: 2, name: 'Cyclic Sighing' })).toBeInTheDocument()
    expect(screen.getByText('30')).toBeInTheDocument()
  })

  it('gates advanced protocols behind the full safety checklist', () => {
    renderSession('technique=co2_tolerance&rounds=8')
    const start = screen.getByRole('button', { name: /start/i })
    expect(start).toBeDisabled()

    // Hold ladder previews the progressive holds.
    expect(screen.getByText(/15s, 20s, 25s/)).toBeInTheDocument()

    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(3)
    checkboxes.forEach((checkbox) => fireEvent.click(checkbox))
    expect(screen.getByRole('button', { name: /start/i })).toBeEnabled()

    // Unchecking one disables Start again.
    fireEvent.click(checkboxes[0])
    expect(screen.getByRole('button', { name: /start/i })).toBeDisabled()
  })

  it('does not show a safety checklist for gentle protocols', () => {
    renderSession('technique=box_breathing&rounds=19')
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /start/i })).toBeEnabled()
  })

  it('blocks advanced Start during the 90s recovery window with a countdown', () => {
    useHistoryStore.getState().addSession({
      techniqueId: 'power_breathing',
      date: new Date().toISOString(),
      durationSeconds: 120,
      rounds: 30,
      holdTimes: [],
      maxHoldTime: 0,
      avgHoldTime: 0,
    })

    renderSession('technique=co2_tolerance&rounds=8')
    expect(screen.getByText('Recovery in progress')).toBeInTheDocument()
    expect(screen.getByText(/Breathe easy for \d+s/)).toBeInTheDocument()

    screen.getAllByRole('checkbox').forEach((checkbox) => fireEvent.click(checkbox))
    expect(screen.getByRole('button', { name: /start/i })).toBeDisabled()
  })

  it('keeps gentle protocols available during recovery', () => {
    useHistoryStore.getState().addSession({
      techniqueId: 'co2_tolerance',
      date: new Date().toISOString(),
      durationSeconds: 388,
      rounds: 8,
      holdTimes: [15],
      maxHoldTime: 15,
      avgHoldTime: 15,
    })

    renderSession('technique=cyclic_sighing&rounds=30')
    expect(screen.getByRole('button', { name: /start/i })).toBeEnabled()
  })

  it('blocks advanced protocols in a constrained (in-car) viewport', () => {
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 Tesla/2026.8 Chrome/126' })

    renderSession('technique=power_breathing&rounds=30')
    expect(screen.getByRole('alert')).toHaveTextContent(/Cyclic Sighing or Resonance/)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /start/i })).toBeDisabled()
  })

  it('runs a full session to the summary: history, XP, first badge, Repeat', () => {
    vi.useFakeTimers()
    renderSession(BOX_FAST)

    startSession()
    expect(screen.getByText('Round 1 of 1')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(4000)
    })

    expect(screen.getByText('Session complete')).toBeInTheDocument()
    // 50 XP * 1.1 streak, scaled to a 4 s session's floor share of box breathing's default length.
    expect(screen.getByText('+14')).toBeInTheDocument()
    expect(screen.getByText('First Breath')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /repeat/i })).toBeInTheDocument()

    const history = useHistoryStore.getState()
    expect(history.sessions).toHaveLength(1)
    expect(history.sessions[0].customPhaseDurations).toEqual({
      inhale: 1, hold_in: 1, exhale: 1, hold_out: 1,
    })
    expect(history.sessions[0].durationSeconds).toBe(4)
    expect(history.sessions[0].holdTimes).toEqual([1, 1])
    expect(totalXP(useGamificationStore.getState())).toBeGreaterThan(0)
    expect(useGamificationStore.getState().earnedBadges).toContain('first_session')
  })

  it('offers no Repeat after an advanced session; reminds about recovery instead', () => {
    vi.useFakeTimers()
    renderSession('technique=co2_tolerance&rounds=1&phase_inhale=1&phase_hold_in=1&phase_exhale=1&phase_rest=1')

    screen.getAllByRole('checkbox').forEach((checkbox) => fireEvent.click(checkbox))
    startSession()
    act(() => {
      vi.advanceTimersByTime(4000)
    })

    expect(screen.getByText('Session complete')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /repeat/i })).not.toBeInTheDocument()
    expect(screen.getByText(/90 seconds of easy breathing/)).toBeInTheDocument()
  })

  it('holds off update reloads from the lead-in to the summary, and releases on unmount', () => {
    vi.useFakeTimers()
    const { unmount } = renderSession(BOX_FAST)
    expect(isReloadBlocked()).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /start/i }))
    expect(isReloadBlocked()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(isReloadBlocked()).toBe(false)

    startSession()
    expect(isReloadBlocked()).toBe(true)
    act(() => {
      vi.advanceTimersByTime(4000)
    })
    expect(screen.getByText('Session complete')).toBeInTheDocument()
    expect(isReloadBlocked()).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /repeat/i }))
    expect(isReloadBlocked()).toBe(true)
    unmount()
    expect(isReloadBlocked()).toBe(false)
  })

  it('counts down a lead-in before the first breath, and Cancel returns to setup', () => {
    vi.useFakeTimers()
    renderSession(BOX_FAST)

    fireEvent.click(screen.getByRole('button', { name: /start/i }))
    expect(screen.getByText('Get ready')).toBeInTheDocument()
    expect(screen.queryByText(/Round 1 of 1/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(screen.getByRole('button', { name: /start/i })).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(useHistoryStore.getState().sessions).toHaveLength(0)
  })

  it('ending inside the first round discards the session: no history, no XP', () => {
    vi.useFakeTimers()
    renderSession(BOX_FAST)

    startSession()
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    fireEvent.click(screen.getByRole('button', { name: 'End session' }))

    // Back to setup, nothing saved.
    expect(screen.getByRole('button', { name: /start/i })).toBeInTheDocument()
    expect(useHistoryStore.getState().sessions).toHaveLength(0)
    expect(totalXP(useGamificationStore.getState())).toBe(0)
  })

  it('ending early keeps the rounds already breathed, with XP in proportion', () => {
    vi.useFakeTimers()
    renderSession(BOX_FAST.replace('rounds=1', 'rounds=4'))

    startSession()
    act(() => {
      vi.advanceTimersByTime(9000) // two full rounds and one second
    })
    fireEvent.click(screen.getByRole('button', { name: 'End session and keep 2 rounds', hidden: true }))

    expect(screen.getByText('Ended early')).toBeInTheDocument()
    expect(screen.getByText('2 of 4')).toBeInTheDocument()
    const [session] = useHistoryStore.getState().sessions
    expect(session.rounds).toBe(2)
    expect(session.durationSeconds).toBe(8)
    expect(totalXP(useGamificationStore.getState())).toBe(Math.round(50 * 1.1 * 0.5 * 0.25))
  })

  it('announces phase changes through the live region', () => {
    vi.useFakeTimers()
    renderSession(BOX_FAST)

    startSession()
    act(() => {
      vi.advanceTimersByTime(1000) // inhale (1s) → hold
    })

    const liveRegions = screen.getAllByRole('status')
    expect(liveRegions.some((region) => /Hold for 1 second/.test(region.textContent ?? ''))).toBe(true)
  })

  it('makes hidden session controls inert after idle', () => {
    vi.useFakeTimers()
    renderSession(BOX_FAST)

    startSession()
    const controls = screen.getByTestId('session-controls')
    expect(controls).not.toHaveAttribute('inert')

    act(() => {
      vi.advanceTimersByTime(3000)
    })

    expect(controls).toHaveAttribute('inert')
    expect(controls).toHaveAttribute('aria-hidden', 'true')
  })

  it('mood before the session persists onto the saved record', () => {
    vi.useFakeTimers()
    renderSession(BOX_FAST)

    fireEvent.click(screen.getByRole('button', { name: 'Tense' }))
    startSession()
    act(() => {
      vi.advanceTimersByTime(4000)
    })

    expect(useHistoryStore.getState().sessions[0].moodBefore).toBe(1)

    // After-mood from the summary persists too.
    fireEvent.click(screen.getByRole('button', { name: 'Calm' }))
    expect(useHistoryStore.getState().sessions[0].moodAfter).toBe(5)
  })

  it('moves focus with the session: Cancel, then Pause, then the summary heading', () => {
    vi.useFakeTimers()
    renderSession(BOX_FAST)

    fireEvent.click(screen.getByRole('button', { name: /start/i }))
    expect(screen.getByRole('button', { name: /cancel/i })).toHaveFocus()
    tick(LEAD_IN_SECONDS)
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveFocus()
    tick(4)
    expect(screen.getByRole('heading', { level: 2, name: 'Box Breathing' })).toHaveFocus()
  })

  it('a stepper that reaches its limit hands focus to its partner, not the page body', () => {
    renderSession('technique=box_breathing&rounds=2&phase_inhale=2')

    const fewer = screen.getByRole('button', { name: 'One round fewer' })
    fewer.focus()
    fireEvent.click(fewer)
    expect(fewer).toBeDisabled()
    expect(screen.getByRole('button', { name: 'One round more' })).toHaveFocus()

    const shorter = screen.getByRole('button', { name: 'Decrease Breathe In by one second' })
    shorter.focus()
    fireEvent.click(shorter)
    expect(shorter).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Increase Breathe In by one second' })).toHaveFocus()

    const reset = screen.getByRole('button', { name: 'Reset to default cadence' })
    reset.focus()
    fireEvent.click(reset)
    expect(screen.queryByRole('button', { name: 'Reset to default cadence' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Decrease Breathe In by one second' })).toHaveFocus()
  })

  it('Cancel hands focus back to Start', () => {
    vi.useFakeTimers()
    renderSession(BOX_FAST)
    fireEvent.click(screen.getByRole('button', { name: /start/i }))
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(screen.getByRole('button', { name: /start/i })).toHaveFocus()
  })

  it('the Breathe link leaves the summary for a fresh setup', () => {
    vi.useFakeTimers()
    renderSession(BOX_FAST)
    startSession()
    tick(4)
    expect(screen.getByText('Session complete')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: 'Breathe' }))
    expect(screen.queryByText('Session complete')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /start/i })).toBeInTheDocument()
  })

  it('an autostart link opened in a background tab does not breathe unseen', () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    renderSession(`${BOX_FAST}&autostart=1`)
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(useHistoryStore.getState().sessions).toHaveLength(0)
    expect(totalXP(useGamificationStore.getState())).toBe(0)
    expect(screen.queryByText('Session complete')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /start/i })).toBeInTheDocument()
  })

  it('pauses when the page is left in the background, then picks up at the start of the phase', () => {
    vi.useFakeTimers()
    renderSession(BOX_FAST.replace('rounds=1', 'rounds=3').replace('phase_exhale=1', 'phase_exhale=6'))
    startSession()
    tick(2) // into the 6 s exhale

    setVisibility('hidden')
    tick(60)
    expect(useHistoryStore.getState().sessions).toHaveLength(0)

    setVisibility('visible')
    expect(screen.getByText('Welcome back')).toBeInTheDocument()
    expect(screen.getAllByRole('status').some((region) => /^Welcome back/.test(region.textContent ?? ''))).toBe(true)
    expect(screen.getByText('Round 1 of 3')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByText('Get ready')).toBeInTheDocument()
    expect(screen.getByText('Breathe Out again, from the beginning.')).toBeInTheDocument()
    tick(LEAD_IN_SECONDS)
    expect(screen.getByText('Breathe Out')).toBeInTheDocument()
    expect(screen.getByText('6')).toBeInTheDocument()
  })

  it('a journey day ended before half its rounds is not checked off', () => {
    vi.useFakeTimers()
    for (const step of [0, 1, 2, 3]) usePracticeStore.getState().completeJourneyStep('first_week', step)
    renderSession(`${BOX_FAST.replace('rounds=1', 'rounds=4')}&journey=first_week&step=4`)
    startSession()
    tick(5) // one round and a second
    fireEvent.click(screen.getByRole('button', { name: 'End session and keep 1 round', hidden: true }))

    expect(screen.getByText('Ended early')).toBeInTheDocument()
    expect(usePracticeStore.getState().journeys.first_week?.done).not.toContain(4)
  })

  it('a journey day breathed at least halfway is checked off', () => {
    vi.useFakeTimers()
    for (const step of [0, 1, 2, 3]) usePracticeStore.getState().completeJourneyStep('first_week', step)
    renderSession(`${BOX_FAST.replace('rounds=1', 'rounds=4')}&journey=first_week&step=4`)
    startSession()
    tick(9)
    fireEvent.click(screen.getByRole('button', { name: 'End session and keep 2 rounds', hidden: true }))

    expect(usePracticeStore.getState().journeys.first_week?.done).toContain(4)
    expect(screen.getByText(/First week: day 5 of 7 done/)).toBeInTheDocument()
  })

  it('a journey day out of order is not checked off', () => {
    vi.useFakeTimers()
    renderSession(`${BOX_FAST}&journey=first_week&step=4`)
    startSession()
    tick(4)

    expect(screen.getByText('Session complete')).toBeInTheDocument()
    expect(usePracticeStore.getState().journeys.first_week?.done ?? []).toEqual([])
  })
})

/** Advance the clock `seconds`, one act per second. */
function tick(seconds: number) {
  for (let second = 0; second < seconds; second++) {
    act(() => {
      vi.advanceTimersByTime(1000)
    })
  }
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}
