import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { reportClientEvent } from '@/lib/telemetry'
import { Transcript } from '../Transcript'

vi.mock('@/lib/telemetry', () => ({ reportClientEvent: vi.fn() }))
vi.mock('@/components/message-content', () => {
  throw new TypeError('Failed to fetch dynamically imported module: /assets/message-content-0ld.js')
})

describe('Transcript when the markdown renderer cannot load', () => {
  it('shows each reply as plain text', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const noop = () => {}
    render(
      <Transcript
        messages={[
          { id: 'q', role: 'user', content: 'What does he build?', timestamp: 1 },
          { id: 'a', role: 'assistant', content: 'Mostly **web apps**.', timestamp: 2, status: 'done' },
        ]}
        making={null}
        copiedId={null}
        onCopy={noop}
        onRegenerate={noop}
        followUps={[]}
        onAsk={noop}
        onLook={noop}
      />,
    )

    await waitFor(() => expect(reportClientEvent).toHaveBeenCalledWith('lazy_part_failed', expect.any(String), { part: 'MessageContent' }), { timeout: 3000 })
    expect(screen.getByText('Mostly **web apps**.')).toBeInTheDocument()
    expect(screen.getByText('What does he build?')).toBeInTheDocument()
  })
})
