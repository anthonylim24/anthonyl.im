import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { reportClientEvent } from '@/lib/telemetry'
import { BreathflowLayout } from '../BreathflowLayout'

vi.mock('@/lib/clerk', async (original) => ({ ...(await original<typeof import('@/lib/clerk')>()), CLERK_ENABLED: true }))
vi.mock('@/lib/telemetry', () => ({ reportClientEvent: vi.fn() }))
vi.mock('@/components/layout/CloudSync', () => {
  throw new TypeError('Failed to fetch dynamically imported module: /assets/CloudSync-0ld.js')
})

describe('BreathflowLayout with sync that cannot load', () => {
  it('keeps the page and reports the failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <MemoryRouter initialEntries={['/breathwork']}>
        <Routes>
          <Route path="/breathwork" element={<BreathflowLayout />}>
            <Route index element={<p>Today's practice</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => expect(reportClientEvent).toHaveBeenCalledWith('lazy_part_failed', expect.any(String), { part: 'CloudSync' }), { timeout: 3000 })
    expect(screen.getByText("Today's practice")).toBeInTheDocument()
    expect(screen.getByText('Skip to content')).toBeInTheDocument()
  })
})
