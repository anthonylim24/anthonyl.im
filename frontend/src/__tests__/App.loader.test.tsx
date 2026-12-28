import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StageLoad } from '../chat/LimStage'

const reported = vi.hoisted(() => vi.fn())
vi.mock('../lib/telemetry', async (original) => ({
  ...(await original<typeof import('../lib/telemetry')>()),
  reportClientEvent: reported,
}))

/** The stage as the page drives it: what it was last told, and a way to report its load. */
const stage: { onLoad: (load: StageLoad) => void; revealed: boolean | undefined; gpu: boolean } = { onLoad: () => {}, revealed: undefined, gpu: true }
vi.mock('../three/canRender3D', () => ({ mayRender3D: () => stage.gpu }))
vi.mock('../chat/LimStage', () => ({
  LimStage: (props: { onLoad: (load: StageLoad) => void; revealed: boolean }) => {
    stage.onLoad = props.onLoad
    stage.revealed = props.revealed
    return null
  },
}))

const report = (load: StageLoad) => act(() => stage.onLoad(load))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  stage.gpu = true
})

const renderPage = async () => {
  vi.resetModules()
  const { default: App } = await import('../App')
  return render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  )
}
// The stage is hidden from assistive tech; the bar is inside it.
const bar = () => screen.queryByRole('progressbar', { hidden: true })

// The bar shows once per visit, so each test imports a fresh page.
describe('Lim page loading', () => {
  it('never holds the chat: the bar fills on the stage while the page is usable', async () => {
    await renderPage()
    expect(document.getElementById('chat-main')).not.toHaveAttribute('inert')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(stage.revealed).toBeUndefined()
    report({ kind: 'loading', step: 'light', done: 0.6 })
    expect(bar()).toHaveAttribute('aria-valuenow', '60')
    report({ kind: 'loading', step: 'warm', done: 1 })
    expect(bar()).toHaveAttribute('aria-valuenow', '100')
  })

  it('cheers when the stage is ready, says so, and never comes back', async () => {
    const { unmount } = await renderPage()
    report({ kind: 'ready' })
    expect(bar()).toHaveAttribute('aria-valuetext', "100%, Lim's here!")
    // In a live region, so a reader who cannot see the stage is told (the stage has its own region as well).
    expect(screen.getByText("Lim's playground is ready.")).toHaveAttribute('role', 'status')
    report({ kind: 'loading', step: 'code', done: 0 })
    expect(bar()).toHaveAttribute('aria-valuenow', '100')
    unmount()
    const { default: App } = await import('../App')
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    )
    expect(bar()).toBeNull()
  })

  it('reports a load that misses its deadline, and keeps going', async () => {
    vi.useFakeTimers()
    await renderPage()
    const { LOAD_DEADLINE_MS } = await import('../chat/loader')
    report({ kind: 'loading', step: 'gpu', done: 0.2, renderer: { backend: 'webgpu', tier: 'high' } })
    act(() => vi.advanceTimersByTime(LOAD_DEADLINE_MS))
    expect(reported).toHaveBeenCalledWith('lim_stage_slow', expect.any(String), expect.objectContaining({ step: 'gpu', done: 0.2, backend: 'webgpu', tier: 'high' }))
    expect(bar()).toHaveAttribute('aria-valuenow', '20')
  })

  it('goes when there is no live stage, and never shows without a GPU', async () => {
    await renderPage()
    report({ kind: 'failed' })
    expect(bar()).toBeNull()
    cleanup()
    stage.gpu = false
    await renderPage()
    expect(bar()).toBeNull()
  })
})
