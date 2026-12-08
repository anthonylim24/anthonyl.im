import { render, screen } from '@testing-library/react'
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
})
