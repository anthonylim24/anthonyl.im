// server/src/igPlaces/worker.test.ts
import { test, expect, describe, mock } from 'bun:test';
import { createWorkerLoop, processTimeoutFor } from './worker';
import { WorkerDraining } from './types';

describe('createWorkerLoop', () => {
  test('claims up to concurrency jobs per tick', async () => {
    let claimed = 0;
    const claim = mock(async () => claimed++ < 3 ? ({ id: claimed } as any) : null);
    const process = mock(async () => { await new Promise(r => setTimeout(r, 5)); });
    const reapStale = mock(async () => 0);
    const wl = createWorkerLoop({ claim, process, reapStale, concurrency: 3, workerId: 'w' });
    await wl.tick();
    expect(claim).toHaveBeenCalledTimes(3); // 3 successful claims, then loop exits because slots full
    expect(process).toHaveBeenCalledTimes(3);
  });

  test('reaps at startup and at most once per minute, even across repeated ticks', async () => {
    let time = 0;
    const claim = mock(async () => null);
    const reapStale = mock(async () => 0);
    const wl = createWorkerLoop({
      claim, process: mock(async () => {}), reapStale, concurrency: 3, workerId: 'w', now: () => time,
    });
    await wl.tick();
    expect(reapStale).toHaveBeenCalledTimes(1);
    time = 59_999;
    await wl.tick();
    expect(reapStale).toHaveBeenCalledTimes(1);
    time = 60_000;
    await wl.tick();
    expect(reapStale).toHaveBeenCalledTimes(2);
    expect(claim).toHaveBeenCalledTimes(3);
  });

  test('stops claiming after stop() called', async () => {
    const claim = mock(async () => ({ id: 1 } as any));
    const wl = createWorkerLoop({
      claim, process: mock(async () => {}), reapStale: mock(async () => 0),
      concurrency: 3, workerId: 'w',
    });
    wl.stop();
    await wl.tick();
    expect(claim).not.toHaveBeenCalled();
  });

  test('overlapping ticks do not claim twice for the same free slots', async () => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    let claimed = 0;
    const claim = mock(async () => {
      await hold;
      return claimed++ < 10 ? ({ id: claimed } as any) : null;
    });
    const wl = createWorkerLoop({
      claim, process: mock(() => new Promise<void>(() => {})), reapStale: mock(async () => 0),
      concurrency: 2, workerId: 'w',
    });
    const first = wl.tick();
    const second = wl.tick(); // the poll timer firing while the first is still claiming
    release();
    await Promise.all([first, second]);
    expect(wl.inflight()).toBe(2);
    expect(claim).toHaveBeenCalledTimes(2);
  });

  test('a job that overruns its deadline is aborted and frees its slot', async () => {
    let seen: AbortSignal | undefined;
    const process = mock((_job: any, signal: AbortSignal) => {
      seen = signal;
      return new Promise<void>(() => {}); // ignores the signal entirely
    });
    const wl = createWorkerLoop({
      claim: mock(async () => ({ id: 1 } as any)), process, reapStale: mock(async () => 0),
      concurrency: 1, workerId: 'w', processTimeoutMs: 5,
    });
    await wl.tick();
    expect(wl.inflight()).toBe(1);
    await Bun.sleep(20);
    expect(seen?.aborted).toBe(true);
    expect(wl.inflight()).toBe(0);
    wl.stop();
  });

  test('drain stops the jobs in progress as a shutdown and waits for them to settle', async () => {
    const reasons: unknown[] = [];
    const settled: number[] = [];
    let n = 0;
    const process = mock((job: any, signal: AbortSignal) => new Promise<void>((resolve) => {
      signal.addEventListener('abort', () => {
        reasons.push(signal.reason);
        // The hand-back is a database write: it settles a moment after the abort.
        setTimeout(() => { settled.push(job.id); resolve(); }, 10);
      }, { once: true });
    }));
    const claim = mock(async () => (n < 2 ? ({ id: ++n } as any) : null));
    const wl = createWorkerLoop({ claim, process, reapStale: mock(async () => 0), concurrency: 2, workerId: 'w' });
    await wl.tick();
    expect(wl.inflight()).toBe(2);
    await wl.drain(1_000);
    expect(reasons.map((r) => r instanceof WorkerDraining)).toEqual([true, true]);
    expect(settled.sort()).toEqual([1, 2]);
    // A drained loop claims nothing more.
    await wl.tick();
    expect(claim).toHaveBeenCalledTimes(2);
  });

  test('drain gives up waiting after its timeout', async () => {
    const wl = createWorkerLoop({
      claim: mock(async () => ({ id: 1 } as any)), process: mock(() => new Promise<void>(() => {})),
      reapStale: mock(async () => 0), concurrency: 1, workerId: 'w',
    });
    await wl.tick();
    const started = Date.now();
    await wl.drain(20);
    expect(Date.now() - started).toBeLessThan(500);
  });

  test('a process that rejects does not become an unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown) => unhandled.push(err);
    globalThis.process.on('unhandledRejection', onUnhandled);
    try {
      let n = 0;
      const wl = createWorkerLoop({
        claim: mock(async () => (n++ === 0 ? ({ id: 1 } as any) : null)),
        process: mock(async () => { throw new Error('fail rpc down'); }),
        reapStale: mock(async () => 0),
        concurrency: 1, workerId: 'w',
      });
      await wl.tick();
      await Bun.sleep(5);
      expect(unhandled).toEqual([]);
      expect(wl.inflight()).toBe(0);
    } finally {
      globalThis.process.off('unhandledRejection', onUnhandled);
    }
  });

  test('a kick before start() claims nothing, so a process with the worker off never runs jobs', async () => {
    const claim = mock(async () => ({ id: 1 } as any));
    const wl = createWorkerLoop({
      claim, process: mock(async () => {}), reapStale: mock(async () => 0), concurrency: 1, workerId: 'w',
    });
    wl.kick();
    await Bun.sleep(5);
    expect(claim).not.toHaveBeenCalled();
  });

  test('an idle loop backs off after an empty poll', async () => {
    const claim = mock(async () => null);
    const reapStale = mock(async () => 0);
    const wl = createWorkerLoop({ claim, process: mock(async () => {}), reapStale, concurrency: 3, workerId: 'w' });
    wl.start(50);
    await Bun.sleep(125);
    wl.stop();
    expect(reapStale).toHaveBeenCalledTimes(1);
    expect(claim).toHaveBeenCalledTimes(2);
  });

  test('a kick claims a newly queued job without waiting for the sweep', async () => {
    let queued = false;
    const claim = mock(async () => (queued ? (queued = false, { id: 7 } as any) : null));
    const process = mock(async () => {});
    const wl = createWorkerLoop({ claim, process, reapStale: mock(async () => 0), concurrency: 1, workerId: 'w' });
    wl.start(60_000);
    await Bun.sleep(5);
    queued = true;
    wl.kick();
    await Bun.sleep(5);
    wl.stop();
    expect(process).toHaveBeenCalledTimes(1);
  });

  test('a finished job frees its slot and the next queued job starts without waiting for the sweep', async () => {
    let backlog = 2;
    const claim = mock(async () => (backlog > 0 ? ({ id: backlog-- } as any) : null));
    const process = mock(async () => { await Bun.sleep(5); });
    const wl = createWorkerLoop({ claim, process, reapStale: mock(async () => 0), concurrency: 1, workerId: 'w' });
    wl.start(60_000);
    await Bun.sleep(40);
    wl.stop();
    expect(process).toHaveBeenCalledTimes(2);
  });

  test('a kick that arrives during a tick is not lost', async () => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    const claim = mock(async () => {
      calls++;
      if (calls === 1) { await hold; return null; }
      return calls === 2 ? ({ id: 1 } as any) : null;
    });
    const process = mock(async () => {});
    const wl = createWorkerLoop({ claim, process, reapStale: mock(async () => 0), concurrency: 1, workerId: 'w' });
    wl.start(60_000);
    await Bun.sleep(5);
    wl.kick();
    release();
    await Bun.sleep(10);
    wl.stop();
    expect(process).toHaveBeenCalledTimes(1);
  });

  test('the default deadline sits under the stale-reap threshold', () => {
    expect(processTimeoutFor(600)).toBe(540_000);
    expect(processTimeoutFor(60)).toBe(30_000);
  });
});
