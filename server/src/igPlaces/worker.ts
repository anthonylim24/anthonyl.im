// server/src/igPlaces/worker.ts
import { inSpan } from '../tracing';
import { WorkerDraining, type IgJob } from './types';

export interface WorkerDeps<Job extends { id: number } = IgJob> {
  claim:     (workerId: string) => Promise<Job | null>;
  /** Runs one job. The signal aborts at the deadline or on shutdown. */
  process:   (job: Job, signal: AbortSignal) => Promise<void>;
  reapStale?: (thresholdSec: number) => Promise<number>;
  span?: { name: string; idAttribute: string };
  concurrency: number;
  workerId: string;
  staleThresholdSec?: number;
  now?: () => number;
  /** Hard cap on one job. Defaults to a minute under the stale threshold
   *  (at least half of it), so a slow job is failed by its own worker
   *  before the reaper could hand it to a second one. */
  processTimeoutMs?: number;
}

export interface WorkerLoop {
  tick(): Promise<void>;
  kick(): void;
  start(sweepMs: number): void;
  stop(): void;
  /** Stop, abort the jobs in progress with `WorkerDraining` (the processor
   *  hands them back) and wait for them to settle, for at most `timeoutMs`. */
  drain(timeoutMs: number): Promise<void>;
  inflight(): number;
}

const DEFAULT_STALE_SEC = 600;
const REAP_INTERVAL_MS = 60_000;
const IDLE_POLL_CAP_MS = 30_000;

export function processTimeoutFor(staleThresholdSec: number): number {
  const staleMs = staleThresholdSec * 1000;
  return Math.max(staleMs / 2, staleMs - 60_000);
}

export function createWorkerLoop<Job extends { id: number }>(deps: WorkerDeps<Job>): WorkerLoop {
  const slots = new Set<Promise<unknown>>();
  const staleSec = deps.staleThresholdSec ?? DEFAULT_STALE_SEC;
  const timeoutMs = deps.processTimeoutMs ?? processTimeoutFor(staleSec);
  const now = deps.now ?? (() => performance.now());
  let state: 'idle' | 'running' | 'stopped' = 'idle';
  const stopped = () => state === 'stopped';
  let sweep: ReturnType<typeof setTimeout> | undefined;
  let basePollMs = 0;
  let pollDelayMs = 0;
  let nextReapAt = -Infinity;
  let ticking = false;
  let tickAgain = false;
  /** Each job in progress: how to stop it, and the processor's own promise,
   *  which outlives the slot when the job is stopped. */
  const running = new Map<AbortController, Promise<void>>();

  function run(job: Job): Promise<void> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error(`job timed out after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs);
    // Free the slot at the deadline even if the processor ignores the signal.
    const deadline = new Promise<void>((resolve) => ctrl.signal.addEventListener('abort', () => resolve(), { once: true }));
    const { name, idAttribute } = deps.span ?? { name: 'instagram import', idAttribute: 'job.id' };
    const work = inSpan(name, { [idAttribute]: String(job.id) }, () => deps.process(job, ctrl.signal));
    running.set(ctrl, work.catch(() => {}).finally(() => running.delete(ctrl)));
    return Promise.race([work, deadline])
      .catch((err) => {
        // process() is meant to settle the job itself; reaching here means
        // even that failed (e.g. the fail RPC threw). The reaper will
        // recover the row; the loop must not die of an unhandled rejection.
        console.warn(`[ig-worker] job ${job.id} ended with an unhandled error:`, err instanceof Error ? err.message : err);
      })
      .finally(() => clearTimeout(timer));
  }

  async function tick() {
    if (stopped()) return;
    if (ticking) {
      tickAgain = true;
      return;
    }
    ticking = true;
    try {
      do {
        tickAgain = false;
        const startedAt = now();
        if (deps.reapStale && startedAt >= nextReapAt) {
          nextReapAt = startedAt + REAP_INTERVAL_MS;
          await deps.reapStale(staleSec).catch(err =>
            console.warn('[ig-worker] reap error', err));
        }
        while (!stopped() && slots.size < deps.concurrency) {
          const job = await deps.claim(deps.workerId).catch(() => null);
          if (!job) break;
          pollDelayMs = basePollMs;
          const p: Promise<void> = run(job).finally(() => {
            slots.delete(p);
            kick();
          });
          slots.add(p);
        }
      } while (tickAgain && !stopped());
    } finally {
      ticking = false;
      if (state === 'running') {
        clearTimeout(sweep);
        sweep = setTimeout(() => {
          pollDelayMs = Math.min(pollDelayMs * 2, Math.max(basePollMs, IDLE_POLL_CAP_MS));
          void tick();
        }, pollDelayMs);
      }
    }
  }

  function kick() {
    if (state !== 'running') return;
    clearTimeout(sweep);
    pollDelayMs = basePollMs;
    void tick();
  }

  return {
    tick,
    kick,
    start(sweepMs) {
      if (state !== 'idle') return;
      state = 'running';
      basePollMs = sweepMs;
      pollDelayMs = basePollMs;
      void tick();
    },
    stop() {
      state = 'stopped';
      clearTimeout(sweep);
    },
    async drain(timeoutMs) {
      state = 'stopped';
      clearTimeout(sweep);
      // Every hand-back starts now, together: the process may be killed soon.
      for (const ctrl of running.keys()) ctrl.abort(new WorkerDraining());
      await Promise.race([Promise.allSettled([...running.values()]), Bun.sleep(timeoutMs)]);
    },
    inflight() { return slots.size; },
  };
}
