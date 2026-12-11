import { describe, expect, it } from 'vitest'
import { initialLoader, loaderEvent, loaderReducer, slowDetail, startTrace, traceLoad, traceVisibility, type LoaderEvent, type LoaderState } from '../loader'

const run = (events: LoaderEvent[], from: LoaderState = initialLoader(1000, false)) => events.reduce(loaderReducer, from)
const progress = (step: Extract<LoaderEvent, { type: 'progress' }>['step'], done: number): LoaderEvent => ({ type: 'progress', step, done })

describe("Lim's loading bar", () => {
  it('starts on the code, from nothing', () => {
    expect(initialLoader(1000, false)).toEqual({ phase: 'loading', step: 'code', done: 0, from: 0, since: 1000 })
  })

  it("carries on from the boot screen's bar instead of starting again, and still ends full", () => {
    const carried = initialLoader(1000, false, 0.2)
    expect(carried).toMatchObject({ done: 0.2 })
    expect(run([progress('code', 0.1)], carried)).toMatchObject({ done: 0.28 })
    expect(run([progress('warm', 1)], carried)).toMatchObject({ done: 1 })
  })

  it('follows the stage step by step, and its bar never runs backwards', () => {
    const later = run([progress('gpu', 0.15), progress('toys', 0.45), progress('light', 0.57)])
    expect(later).toMatchObject({ phase: 'loading', step: 'light', done: 0.57 })
    // A rebuild starts its count again from the code.
    expect(run([progress('code', 0)], later)).toMatchObject({ step: 'code', done: 0.57 })
  })

  it('fills all the way as the warm-up ends, with no hold short of it', () => {
    expect(run([progress('warm', 0.9), progress('warm', 1)])).toMatchObject({ phase: 'loading', done: 1 })
  })

  it('cheers on its way out when the stage arrives, and simply goes when it cannot', () => {
    expect(run([progress('warm', 1), { type: 'ready' }])).toEqual({ phase: 'gone', arrived: true })
    expect(run([progress('gpu', 0.15), { type: 'failed' }])).toEqual({ phase: 'gone', arrived: false })
  })

  it('never comes back once gone, whatever the stage does next', () => {
    const gone = run([{ type: 'ready' }])
    const rebuild: LoaderEvent[] = [progress('code', 0), progress('gpu', 0.15), { type: 'ready' }, { type: 'failed' }]
    expect(run(rebuild, gone)).toBe(gone)
  })

  it('is not shown again on a later visit to the page in the same session', () => {
    const again = initialLoader(1000, true)
    expect(again).toEqual({ phase: 'gone', arrived: false })
    expect(run([progress('code', 0)], again)).toBe(again)
  })

  it("reads the stage's reports", () => {
    expect(loaderEvent({ kind: 'loading', step: 'light', done: 0.6 })).toEqual({ type: 'progress', step: 'light', done: 0.6 })
    expect(loaderEvent({ kind: 'ready' })).toEqual({ type: 'ready' })
    expect(loaderEvent({ kind: 'failed' })).toEqual({ type: 'failed' })
  })
})

describe('the report on a load that missed its deadline', () => {
  const webgl = { backend: 'webgl2', tier: 'lit' } as const

  it('says how long each step took, what the stage draws with, and where the bar stood', () => {
    let trace = startTrace(1000, false)
    trace = traceLoad(trace, { kind: 'loading', step: 'code', done: 0 }, 1010)
    trace = traceLoad(trace, { kind: 'loading', step: 'gpu', done: 0.15 }, 2200)
    trace = traceLoad(trace, { kind: 'loading', step: 'gpu', done: 0.32, renderer: webgl }, 2500)
    trace = traceLoad(trace, { kind: 'loading', step: 'toys', done: 0.45, renderer: webgl }, 2600)
    trace = traceLoad(trace, { kind: 'loading', step: 'light', done: 0.57, renderer: webgl }, 4100)
    trace = traceLoad(trace, { kind: 'loading', step: 'warm', done: 0.7, renderer: webgl }, 4300)
    trace = traceLoad(trace, { kind: 'ready' }, 12_900)
    expect(slowDetail({ step: 'warm', done: 0.97 }, trace, 13_000)).toEqual({
      step: 'warm',
      done: 0.97,
      codeMs: 1200,
      gpuMs: 400,
      toysMs: 1500,
      lightMs: 200,
      warmMs: 8700,
      backend: 'webgl2',
      tier: 'lit',
      hiddenMs: 0,
    })
  })

  it('adds up a step run twice by a rebuild, and leaves out a renderer it never heard of', () => {
    let trace = startTrace(0, false)
    trace = traceLoad(trace, { kind: 'loading', step: 'gpu', done: 0.15 }, 100)
    trace = traceLoad(trace, { kind: 'loading', step: 'code', done: 0 }, 300)
    trace = traceLoad(trace, { kind: 'loading', step: 'gpu', done: 0.15 }, 400)
    expect(slowDetail({ step: 'gpu', done: 0.2 }, trace, 1000)).toEqual({ step: 'gpu', done: 0.2, codeMs: 200, gpuMs: 800, hiddenMs: 0 })
  })

  it('counts the time the page was hidden, which holds the warm-up still', () => {
    let trace = startTrace(0, true)
    trace = traceVisibility(trace, false, 3000)
    trace = traceVisibility(trace, true, 5000)
    trace = traceVisibility(trace, true, 6000)
    expect(slowDetail({ step: 'light', done: 0.57 }, trace, 12_000).hiddenMs).toBe(10_000)
    expect(slowDetail({ step: 'light', done: 0.57 }, traceVisibility(trace, false, 9000), 12_000).hiddenMs).toBe(7000)
  })
})
