import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useImperativeHandle, type Ref } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import type { LimStageHandle } from '../chat/LimStage'

type Invoke = (prompt: string, history: unknown[], onUpdate?: (c: string) => void, signal?: AbortSignal) => Promise<{ content: string }>
const invoke = vi.fn<Invoke>()
vi.mock('../lib/apiService', () => ({ invokeDeepseek: (...args: Parameters<Invoke>) => invoke(...args) }))

/** A stand-in stage: the ball pit stunt says what the real scene says under reduced motion. */
vi.mock('../chat/LimStage', () => ({
  LimStage: ({ ref, onNotice }: { ref: Ref<LimStageHandle>; onNotice: (line: string) => void }) => {
    useImperativeHandle(ref, () => ({
      hop: () => {},
      talk: () => {},
      cheer: () => {},
      lookAt: () => {},
      react: () => {},
      conjure: () => {},
      apply: () => true,
      world: () => null,
      stunt: () => {
        onNotice('Filling the ball pit.')
        return true
      },
    }))
    return null
  },
}))

const show = () =>
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  )

// A conversation of its own for each test: a turn one leaves open is remembered, and the page then opens
// with its stage already given over to the chat.
beforeEach(() => localStorage.clear())

afterEach(() => {
  invoke.mockReset()
  vi.restoreAllMocks()
})

describe('chatbot accessibility', () => {
  it('exposes a skip link, conversation landmark, and labeled composer', () => {
    show()

    expect(screen.getByRole('link', { name: 'Skip to conversation' })).toHaveAttribute(
      'href',
      '#chat-main',
    )
    expect(screen.getByRole('main')).toHaveAttribute('id', 'chat-main')
    expect(screen.getByRole('main')).toHaveAttribute('tabindex', '-1')
    const log = screen.getByRole('log', { name: 'Conversation' })
    expect(log).toHaveAttribute('aria-live', 'polite')
    expect(log).toHaveAttribute('aria-relevant', 'additions')
    expect(screen.getByLabelText('Ask about Anthony')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Night mode' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Send message' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: 'New chat' })).toBeInTheDocument()
    // The chat's progress and the stage's own notices each have a live region, and neither waits on the other.
    expect(screen.getAllByRole('status')).toHaveLength(2)
    expect(screen.getByRole('status', { name: "Lim's stage" })).toBeInTheDocument()
  })

  it('lets the visitor resize Lim\'s stage from the keyboard and remembers it', () => {
    localStorage.removeItem('lim-stage')
    show()

    const grip = screen.getByRole('separator', { name: "Resize Lim's stage" })
    expect(grip).toHaveAttribute('aria-valuenow', '50')
    fireEvent.keyDown(grip, { key: 'ArrowDown' })
    expect(grip).toHaveAttribute('aria-valuenow', '55')
    expect(localStorage.getItem('lim-stage')).toBe('0.550')
    fireEvent.keyDown(grip, { key: 'Enter' })
    expect(grip).toHaveAttribute('aria-valuenow', '68')
    fireEvent.keyDown(grip, { key: 'Enter' })
    expect(grip).toHaveAttribute('aria-valuenow', '50')
    expect(localStorage.getItem('lim-stage')).toBeNull()
  })

  it('says the ball pit is filling while the chat turn that asked for it is still running', async () => {
    // The turn the typed egg starts never answers, so the chat's region is held on its own progress.
    invoke.mockReturnValue(new Promise(() => {}))
    show()

    fireEvent.change(screen.getByLabelText('Ask about Anthony'), { target: { value: 'ball pit!' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    expect(screen.getByRole('log', { name: 'Conversation' })).toHaveAttribute('aria-busy', 'true')
    // Sharing the chat's region, this notice was masked by "Lim is thinking." while the turn ran and then
    // overwritten by its end: what a reader who cannot see the stage is told about the pit never arrived.
    await waitFor(() => expect(screen.getAllByRole('status').map((region) => region.textContent)).toContain('Filling the ball pit.'))
  })

  it("announces the stage's notice again when the stage says the same thing twice", async () => {
    // A ball pit that failed to load and failed again writes the same words into the region. Written into the
    // same node, that is no change at all, and assistive tech reads a live region when its contents change.
    show()
    const stage = screen.getByRole('status', { name: "Lim's stage" })
    const changes: string[] = []
    new MutationObserver(() => changes.push(stage.textContent ?? '')).observe(stage, { childList: true, characterData: true, subtree: true })

    fireEvent.change(screen.getByLabelText('Ask about Anthony'), { target: { value: 'ball pit!' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(changes).toHaveLength(1))
    fireEvent.change(screen.getByLabelText('Ask about Anthony'), { target: { value: 'ball pit!' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(changes).toHaveLength(2))

    expect(changes).toEqual(['Filling the ball pit.', 'Filling the ball pit.'])
  })
})
