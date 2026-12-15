/**
 * The ball pit's simulation, fetched on the first pour: a worker stepping `PitHost`, or the host inline where a
 * worker cannot start. One step is in flight at a time; the scene sends the next once it has taken the last.
 */
import { PitHost, type PitFrame, type PitStep } from '../../three/swarmHost'

export type PitSim = {
  /** A step is in flight. */
  readonly busy: boolean
  send(step: PitStep): void
  /** The last step's answer, once. */
  take(): PitFrame | null
  /** Empties the pit: every ball goes, and the answer to a step still in flight is dropped (it holds the old balls). */
  reset(): void
  dispose(): void
}

/** `answered` is called when a step's answer arrives, for an owner that is not drawing every frame. */
export function startPit(cap: number, colours: number, answered?: () => void): PitSim {
  let latest: PitFrame | null = null
  let busy = false
  /** The step in flight was sent before a `reset`: its answer is dropped. */
  let stale = false
  let inline: PitHost | null = null
  let worker: Worker | null = null
  try {
    worker = new Worker(new URL('../../three/swarmWorker.ts', import.meta.url), { type: 'module', name: 'ball-pit' })
    worker.onmessage = (e: MessageEvent<PitFrame>) => {
      if (!stale) latest = e.data
      stale = false
      busy = false
      answered?.()
    }
    // A worker that fails to load: the pit carries on, empty, on this thread.
    worker.onerror = () => {
      worker?.terminate()
      worker = null
      inline = new PitHost(cap, colours)
      busy = stale = false
    }
    worker.postMessage({ cap, colours })
  } catch {
    inline = new PitHost(cap, colours)
  }
  return {
    get busy() {
      return busy
    },
    send(step) {
      if (inline || !worker) {
        latest = (inline ??= new PitHost(cap, colours)).step(step)
        // Never inside the caller's own frame, which would take this answer and then throw its buffer away.
        if (answered) queueMicrotask(answered)
        return
      }
      busy = true
      worker.postMessage(step, step.frame ? [step.frame.buffer] : [])
    },
    take() {
      const got = latest
      latest = null
      return got
    },
    reset() {
      latest = null
      inline?.swarm.clear()
      if (!worker) return
      stale = busy
      worker.postMessage({ reset: true })
    },
    dispose() {
      worker?.terminate()
      worker = null
    },
  }
}
