/**
 * Lim's loading on the stage, as a pure state machine. The stage reports how far its live scene has
 * come (`StageLoad`); the chat beside it is usable throughout, so nothing here holds the page. It
 * shows once per page visit: nothing leaves `gone`, so a graphics change loading the scene again
 * never brings it back.
 */
import type { StageLoad, StageRenderer } from './LimStage'

export type LoadStep = Extract<StageLoad, { kind: 'loading' }>['step']

export type LoaderState =
  /**
   * The bar on the stage. `since`: when the load began, in ms. `from`: where the boot screen's bar had
   * got to when the page took over; the stage's reports fill the rest of the bar from there.
   */
  | { phase: 'loading'; step: LoadStep; done: number; from: number; since: number }
  /** For the rest of the visit. `arrived`: the live stage came up (the bar cheers on its way out). */
  | { phase: 'gone'; arrived: boolean }

export type LoaderEvent =
  | { type: 'progress'; step: LoadStep; done: number }
  | { type: 'ready' }
  | { type: 'failed' }

/** Past this the load is reported as slow (`lim_stage_slow`); the bar keeps going. */
export const LOAD_DEADLINE_MS = 12_000

/** `seen`: the bar has already been and gone during this visit. `from`: the boot screen's bar, 0 to 1, carried over. */
export const initialLoader = (now: number, seen: boolean, from = 0): LoaderState =>
  seen ? { phase: 'gone', arrived: false } : { phase: 'loading', step: 'code', done: from, from, since: now }

export const loaderEvent = (load: StageLoad): LoaderEvent =>
  load.kind === 'loading' ? { type: 'progress', step: load.step, done: load.done } : load.kind === 'ready' ? { type: 'ready' } : { type: 'failed' }

export function loaderReducer(state: LoaderState, event: LoaderEvent): LoaderState {
  if (state.phase === 'gone') return state
  if (event.type === 'ready') return { phase: 'gone', arrived: true }
  if (event.type === 'failed') return { phase: 'gone', arrived: false }
  // A rebuild starts its count again; the bar never runs backwards.
  const done = Math.max(state.done, state.from + (1 - state.from) * Math.min(event.done, 1))
  return done === state.done && event.step === state.step ? state : { ...state, step: event.step, done }
}

/**
 * Where a load's time went, for the report when it misses the deadline: when each step began (a
 * rebuild runs them again), what the stage draws with, and how long the page was hidden, which
 * holds the warm-up still (it waits on animation frames, and so does WebGL2's shader compile).
 */
export type LoadTrace = {
  steps: { step: LoadStep; at: number }[]
  renderer?: StageRenderer
  hiddenMs: number
  /** When the page was hidden, while it is. */
  hiddenSince: number | null
}

export const startTrace = (since: number, hidden: boolean): LoadTrace => ({
  steps: [{ step: 'code', at: since }],
  hiddenMs: 0,
  hiddenSince: hidden ? since : null,
})

export function traceLoad(trace: LoadTrace, load: StageLoad, at: number): LoadTrace {
  if (load.kind !== 'loading') return trace
  const steps = trace.steps[trace.steps.length - 1]?.step === load.step ? trace.steps : [...trace.steps, { step: load.step, at }]
  const renderer = load.renderer ?? trace.renderer
  return steps === trace.steps && renderer === trace.renderer ? trace : { ...trace, steps, renderer }
}

export function traceVisibility(trace: LoadTrace, hidden: boolean, at: number): LoadTrace {
  if (hidden) return trace.hiddenSince === null ? { ...trace, hiddenSince: at } : trace
  return trace.hiddenSince === null ? trace : { ...trace, hiddenMs: trace.hiddenMs + (at - trace.hiddenSince), hiddenSince: null }
}

/** The `lim_stage_slow` detail: where the bar stood, ms spent in each step, the renderer and the time hidden. */
export function slowDetail(state: { step: LoadStep; done: number }, trace: LoadTrace, now: number): Record<string, string | number> {
  const detail: Record<string, string | number> = { step: state.step, done: Number(state.done.toFixed(2)) }
  trace.steps.forEach(({ step, at }, i) => {
    const key = `${step}Ms`
    detail[key] = Math.round(((detail[key] as number | undefined) ?? 0) + (trace.steps[i + 1]?.at ?? now) - at)
  })
  if (trace.renderer) {
    detail.backend = trace.renderer.backend
    detail.tier = trace.renderer.tier
  }
  detail.hiddenMs = Math.round(trace.hiddenMs + (trace.hiddenSince === null ? 0 : now - trace.hiddenSince))
  return detail
}
