import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Starter } from '../Starter'
import { SUGGESTIONS } from '../suggestions'

afterEach(cleanup)

it('keeps stage tricks local and restores questions when play is unavailable', () => {
  const ask = vi.fn()
  const play = vi.fn()
  const look = vi.fn()
  const { rerender } = render(<Starter ask={ask} look={look} play={play} />)
  const tricks = screen.getByRole('button', { name: 'Show tricks' })
  fireEvent.click(tricks)
  expect(tricks).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Backflip' }))
  expect(play).toHaveBeenCalledWith('flip', 'Backflip')
  expect(ask).not.toHaveBeenCalled()
  rerender(<Starter ask={ask} look={look} />)
  expect(screen.queryByRole('group', { name: 'Tricks' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Show tricks' })).toBeNull()
  fireEvent.click(screen.getByText(SUGGESTIONS[0].short))
  expect(ask).toHaveBeenCalledWith(SUGGESTIONS[0].text)
})

it('keeps the question and a local icon when a sticker cannot load', () => {
  const ask = vi.fn()
  render(<Starter ask={ask} look={vi.fn()} />)
  const button = screen.getByText('Building now').closest('button')!
  fireEvent.error(button.querySelector('img')!)
  expect(button.querySelector('img')).toBeNull()
  expect(button.querySelector('svg')).toBeTruthy()
  fireEvent.click(button)
  expect(ask).toHaveBeenCalledWith(SUGGESTIONS[3].text)
})
