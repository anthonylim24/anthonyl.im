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
  dispose(): void
}

export function startPit(cap: number, colours: number): PitSim {
  let latest: PitFrame | null = null
  let busy = false
  let inline: PitHost | null = null
  let worker: Worker | null = null
  try {
    worker = new Worker(new URL('../../three/swarmWorker.ts', import.meta.url), { type: 'module', name: 'ball-pit' })
    worker.onmessage = (e: MessageEvent<PitFrame>) => {
      latest = e.data
      busy = false
    }
    // A worker that fails to load: the pit carries on, empty, on this thread.
    worker.onerror = () => {
      worker?.terminate()
      worker = null
      inline = new PitHost(cap, colours)
      busy = false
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
    dispose() {
      worker?.terminate()
      worker = null
    },
  }
}
