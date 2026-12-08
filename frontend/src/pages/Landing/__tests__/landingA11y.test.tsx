import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

// The hero's canvas needs a GPU; these checks do not.
vi.mock('../HeroCanvas', () => ({ HeroCanvas: () => null }))

import { Landing } from '../Landing'

const renderLanding = () =>
  render(
    <MemoryRouter initialEntries={['/lab']}>
      <Landing />
    </MemoryRouter>,
  )

describe('the lab page, by keyboard', () => {
  // axe scrollable-region-focusable: the sample scrolls sideways at 390 px (audit F12).
  it('lets the code sample, which scrolls sideways on a phone, take the focus under a name', () => {
    renderLanding()
    const sample = screen.getByRole('region', { name: 'TypeScript example' })
    expect(sample.tagName).toBe('PRE')
    expect(sample).toHaveAttribute('tabindex', '0')
    // One tab stop: the panel around it no longer takes one of its own.
    expect(sample.closest('[role="tabpanel"]')).toHaveAttribute('tabindex', '-1')
  })

  // WCAG 2.2.2: the customer names move for ever; hover alone held them.
  it('holds the moving customer names still while they have the focus', () => {
    renderLanding()
    const frame = screen.getByRole('group', { name: 'Customer names' })
    const track = within(frame).getByRole('list')
    expect(frame).toHaveAttribute('tabindex', '0')
    const moving = track.className
    fireEvent.focus(frame)
    expect(track.className).not.toBe(moving)
    fireEvent.blur(frame)
    expect(track.className).toBe(moving)
  })
})
