import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

// The hero's canvas needs a GPU; the menu does not.
vi.mock('../HeroCanvas', () => ({ HeroCanvas: () => null }))

import { Landing } from '../Landing'

describe("the lab page's mobile menu", () => {
  it('hands focus back to its button when Escape closes it', () => {
    render(
      <MemoryRouter initialEntries={['/lab']}>
        <Landing />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    const menu = screen.getByRole('navigation', { name: 'Mobile' })
    const link = menu.querySelector('a')!
    link.focus()
    expect(document.activeElement).toBe(link)

    fireEvent.keyDown(window, { key: 'Escape' })

    expect(screen.queryByRole('navigation', { name: 'Mobile' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open menu' }))
  })
})
