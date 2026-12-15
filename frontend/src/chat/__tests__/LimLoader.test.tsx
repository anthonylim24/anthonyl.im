import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { StageLoader } from '../LimLoader'

afterEach(cleanup)

describe('StageLoader', () => {
  it('reports the real progress and says what is happening', () => {
    render(<StageLoader state={{ phase: 'loading', step: 'toys', done: 0.45, from: 0, since: 0 }} />)
    const bar = screen.getByRole('progressbar')
    expect(bar).toHaveAttribute('aria-valuenow', '45')
    expect(bar).toHaveAttribute('aria-valuetext', '45%, Unpacking the toy box')
    expect(screen.getByText('Unpacking the toy box')).toBeInTheDocument()
    expect(screen.getByText('45%')).toBeInTheDocument()
  })

  it('cheers when Lim arrives, full', () => {
    render(<StageLoader state={{ phase: 'gone', arrived: true }} />)
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
    expect(screen.getByText("Lim's here!")).toBeInTheDocument()
  })

  it('is not there once gone without an arrival', () => {
    const { container } = render(<StageLoader state={{ phase: 'gone', arrived: false }} />)
    expect(container).toBeEmptyDOMElement()
  })
})
