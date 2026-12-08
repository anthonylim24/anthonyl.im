import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import MessageContent from '../components/message-content'
import { HttpStatusError } from '../effect/errors'
import { LIM_ERRORS } from '../effect/chatErrors'
import { SUGGESTIONS } from '../chat/suggestions'

vi.mock('../lib/analytics', () => ({ getPostHogConfig: () => null }))

type Invoke = (prompt: string, history: unknown[], onUpdate?: (c: string) => void, signal?: AbortSignal) => Promise<{ content: string }>
const invoke = vi.fn<Invoke>()
vi.mock('../lib/apiService', () => ({ invokeDeepseek: (...args: Parameters<Invoke>) => invoke(...args) }))

function Where() {
  const location = useLocation()
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>
}

const renderAt = (entry = '/') =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <App />
      <Where />
    </MemoryRouter>,
  )

beforeEach(() => {
  localStorage.clear()
  invoke.mockReset()
})
afterEach(() => vi.restoreAllMocks())

describe('Lim page', () => {
  it('prefills the composer from ?q= without sending, and takes it out of the address bar', async () => {
    renderAt('/?q=What%20is%20he%20building%3F&ref=x')
    expect(screen.getByLabelText('Ask about Anthony')).toHaveValue('What is he building?')
    expect(invoke).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/?ref=x'))
    expect(screen.getByRole('button', { name: 'Send message' })).toHaveAttribute('aria-disabled', 'false')
  })

  it('sizes the composer to fit a long question from ?q=', () => {
    vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockReturnValue(110)
    renderAt(`/?q=${encodeURIComponent('A long question\nover\nfour lines')}`)
    expect(screen.getByLabelText('Ask about Anthony')).toHaveStyle({ height: '110px' })
  })

  it('caps the composer at the server limit', () => {
    renderAt()
    expect(screen.getByLabelText('Ask about Anthony')).toHaveAttribute('maxLength', '8000')
  })

  it('shows how much room is left near the limit', () => {
    renderAt()
    const box = screen.getByLabelText('Ask about Anthony')
    fireEvent.change(box, { target: { value: 'x'.repeat(7_500) } })
    expect(screen.getByText('500 characters left')).toBeInTheDocument()
    expect(box).toHaveAttribute('aria-describedby', 'chat-input-count')
  })

  it("shows a failure in Lim's words beside the reply, with Try again", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    invoke.mockRejectedValueOnce(new HttpStatusError({ status: 429, message: LIM_ERRORS.busy }))
    renderAt()
    fireEvent.change(screen.getByLabelText('Ask about Anthony'), { target: { value: 'hi' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText(LIM_ERRORS.busy)).toBeInTheDocument()
    expect(screen.queryByText(/⚠️|\[object Object\]|status/)).toBeNull()
    invoke.mockResolvedValueOnce({ content: '' })
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2))
  })

  it("names each suggestion by what it shows, on a phone's short label as on a desk's question (WCAG 2.5.3)", async () => {
    invoke.mockImplementationOnce(async (_p, _h, onUpdate) => {
      onUpdate?.('He builds things.')
      return { content: 'He builds things.' }
    })
    renderAt()
    // Below 1024 px only the short label shows, so it has to be in the name (speech input says what it sees).
    for (const { text, short } of SUGGESTIONS) {
      const chip = screen.getByText(short).closest('button')!
      expect(chip).toHaveAccessibleName(expect.stringContaining(short))
      expect(chip).toHaveAccessibleName(expect.stringContaining(text))
    }
    fireEvent.click(screen.getByText(SUGGESTIONS[0].short))
    const next = await screen.findByRole('group', { name: 'Ask next' })
    for (const chip of next.querySelectorAll('button')) {
      const { text, short } = SUGGESTIONS.find((s) => chip.textContent?.startsWith(s.text))!
      expect(chip).toHaveAccessibleName(expect.stringContaining(short))
      expect(chip).toHaveAccessibleName(expect.stringContaining(text))
    }
  })

  it('labels who said what for screen readers, and offers follow-ups once a reply settles', async () => {
    invoke.mockImplementationOnce(async (_p, _h, onUpdate) => {
      onUpdate?.('He builds things.')
      return { content: 'He builds things.' }
    })
    renderAt()
    fireEvent.click(screen.getByRole('button', { name: /^What is Anthony's background\?/ }))
    await screen.findByText('He builds things.')
    expect(screen.getByText('You:')).toBeInTheDocument()
    expect(screen.getByText('Lim:')).toBeInTheDocument()
    const next = await screen.findByRole('group', { name: 'Ask next' })
    expect(next.querySelectorAll('button')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: /^What is Anthony's background\?/ })).toBeNull()
  })

  it('leaves a reply running when Escape only cancels an input method composition', () => {
    invoke.mockImplementationOnce(() => new Promise(() => {}))
    renderAt()
    const box = screen.getByLabelText('Ask about Anthony')
    fireEvent.change(box, { target: { value: 'hi' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    expect(screen.getByRole('button', { name: 'Stop generating' })).toBeInTheDocument()
    // Japanese and Chinese input methods cancel the word being composed with Escape.
    act(() => void fireEvent.keyDown(box, { key: 'Escape', isComposing: true }))
    act(() => void fireEvent.keyDown(box, { key: 'Escape', keyCode: 229 }))
    expect(screen.getByRole('button', { name: 'Stop generating' })).toBeInTheDocument()
    act(() => void fireEvent.keyDown(box, { key: 'Escape' }))
    expect(screen.getByRole('button', { name: 'Send message' })).toBeInTheDocument()
  })

  it('says so when the clipboard refuses a copy', async () => {
    invoke.mockImplementationOnce(async (_p, _h, onUpdate) => {
      onUpdate?.('He builds things.')
      return { content: 'He builds things.' }
    })
    const writeText = vi.fn(() => Promise.reject(new DOMException('Document is not focused.', 'NotAllowedError')))
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard)
    renderAt()
    fireEvent.click(screen.getByRole('button', { name: /^What is Anthony's background\?/ }))
    await screen.findByText('He builds things.')
    fireEvent.click(screen.getByRole('button', { name: 'Copy reply' }))
    expect(await screen.findByText("Couldn't copy that. Select the text to copy it instead.")).toHaveAttribute('role', 'status')
    expect(writeText).toHaveBeenCalledWith('He builds things.')
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull()
  })

  it('jumps to the latest message without a smooth scroll when motion is reduced', () => {
    const real = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
      const list = real(query)
      if (!query.includes('prefers-reduced-motion')) return list
      return { matches: true, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }
    })
    localStorage.setItem('lim-chat-v1', JSON.stringify([
      { id: 'q', role: 'user', content: 'Tell me a story', timestamp: 1 },
      { id: 'a', role: 'assistant', content: 'Once upon a time.', timestamp: 2, status: 'done' },
    ]))
    renderAt()
    const log = screen.getByRole('log', { name: 'Conversation' })
    Object.defineProperties(log, { scrollHeight: { value: 2_000 }, clientHeight: { value: 400 } })
    log.scrollTop = 0
    fireEvent.scroll(log)
    const scrollTo = vi.fn()
    log.scrollTo = scrollTo as typeof log.scrollTo
    fireEvent.click(screen.getByRole('button', { name: 'Jump to latest' }))
    expect(scrollTo).toHaveBeenCalledWith({ top: 2_000, behavior: 'auto' })
  })

  it('stays at the latest message when the transcript grows without a new message', () => {
    const observers: (() => void)[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly cb: () => void) {
        observers.push(() => this.cb())
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    localStorage.setItem('lim-chat-v1', JSON.stringify([
      { id: 'q', role: 'user', content: 'Show me some code', timestamp: 1 },
      { id: 'a', role: 'assistant', content: '```ts\nconst a = 1\n```', timestamp: 2, status: 'done' },
    ]))
    try {
      renderAt()
      const log = screen.getByRole('log', { name: 'Conversation' })
      let height = 900
      Object.defineProperties(log, { scrollHeight: { get: () => height }, clientHeight: { value: 400 } })
      // The markdown renderer arrives and the reply is taller than its plain-text stand-in.
      height = 1_600
      act(() => observers.forEach((fire) => fire()))
      expect(log.scrollTop).toBe(1_600)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('needs Alt+Shift for the lights and sound shortcuts', () => {
    renderAt()
    const night = screen.getByRole('button', { name: 'Night mode' })
    act(() => void fireEvent.keyDown(window, { key: 's', code: 'KeyS' }))
    expect(night).toHaveAttribute('aria-pressed', 'false')
    act(() => void fireEvent.keyDown(window, { key: 'S', code: 'KeyS', altKey: true, shiftKey: true }))
    expect(night).toHaveAttribute('aria-pressed', 'true')
    expect(night).toHaveAttribute('aria-keyshortcuts', 'Alt+Shift+S')
    const sound = screen.getByRole('button', { name: "Lim's sounds" })
    const before = sound.getAttribute('aria-pressed')
    act(() => void fireEvent.keyDown(window, { key: 'm', code: 'KeyM' }))
    expect(sound).toHaveAttribute('aria-pressed', before)
  })
})

describe('MessageContent', () => {
  it('never loads a model-written image, only links to it', () => {
    const { container } = render(<MessageContent content={'Look: ![a cat](https://evil.example/c.png?q=secret) and ![x](javascript:alert(1))'} />)
    expect(container.querySelector('img')).toBeNull()
    const link = screen.getByRole('link', { name: 'a cat' })
    expect(link).toHaveAttribute('href', 'https://evil.example/c.png?q=secret')
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
    expect(screen.queryByRole('link', { name: 'x' })).toBeNull()
  })
})
