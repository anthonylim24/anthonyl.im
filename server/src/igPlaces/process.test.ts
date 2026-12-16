// server/src/igPlaces/process.test.ts
import { test, expect, describe, mock } from 'bun:test';
import { createCategoryRefiner } from './categories';
import { createGeocoder } from './geocode';
import { createProcessor } from './process';
import { createGeminiExtractor } from './gemini';
import { MAX_PLACES_PER_POST, NonRetryableError, WorkerDraining, type PostPayload, type VotedPlace, type EnrichedPlace } from './types';
import type { IgComment } from './fetchComments';

const payload: PostPayload = {
  shortcode: 'A', caption: 'cap', mediaItems: [{ type: 'image', url: 'i.jpg' }],
  source: 'bright-data', raw: {},
};
const voted: VotedPlace = {
  name: '어니언', name_romanized: 'Onion', city: 'Seoul', category: 'cafe',
  confidence: 0.9, is_subject: true, supporting_quote: 'cap', signal_source: 'caption',
  vote_count: 3, confidence_band: 'high',
};
const enriched: EnrichedPlace = {
  ...voted, address: 'A', lat: 37.5, lng: 127, google_place_id: null, phone: null,
  rating: null, business_types: [], geocode_source: 'google', geocode_kakao_id: null,
  geocode_disagree: false, busyness: null, busyness_source: null, busyness_confidence: null,
};

describe('process', () => {
  test('pictures are kept once per post and saved with it; a failed copy never fails the job', async () => {
    const base = () => ({
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract: mock(async () => [voted]), geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined), complete: mock(async () => undefined),
      fail: mock(async () => undefined), setStep: mock(async () => undefined), log: mock(async () => undefined),
    });
    const job = { id: 1, userId: 'u', url: 'https://i', dedupeKey: 'https://www.instagram.com/p/A' } as any;

    const fresh = { ...base(), fetchPost: mock(async () => payload), upsertPost: mock(async () => 99), keepMedia: mock(async () => [{ n: 0, type: 'image' as const }]) };
    await createProcessor(fresh)(job);
    expect(fresh.keepMedia).toHaveBeenCalledTimes(1);
    expect((fresh.upsertPost.mock.calls[0] as unknown[])[5]).toEqual([{ n: 0, type: 'image' }]);

    const cached = { ...base(), fetchPost: mock(async () => ({ ...payload, storedMedia: [{ n: 0, type: 'image' as const }] })), upsertPost: mock(async () => 99), keepMedia: mock(async () => []) };
    await createProcessor(cached)(job);
    expect(cached.keepMedia).not.toHaveBeenCalled();
    expect((cached.upsertPost.mock.calls[0] as unknown[])[5]).toBeUndefined();

    const broken = { ...base(), fetchPost: mock(async () => payload), upsertPost: mock(async () => 99), keepMedia: mock(async () => { throw new Error('storage down'); }) };
    await createProcessor(broken)(job);
    expect(broken.complete).toHaveBeenCalled();
    expect(broken.fail).not.toHaveBeenCalled();
  });

  test('refines unknown categories in one batch after geocoding without changing pins', async () => {
    const bodies: string[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      const probabilities = { restaurant: 0, cafe: 0, bar: 0, shopping: 0, activity: 0, hotel: 0, landmark: 0 };
      return Response.json({ answers: {
        p1: { type: 'choice', choice: 'cafe', probabilities: { ...probabilities, cafe: 0.95, other: 0.05 } },
        p2: { type: 'choice', choice: 'bar', probabilities: { ...probabilities, bar: 0.6, other: 0.4 } },
      } });
    }) as unknown as typeof fetch;
    const refineCategories = createCategoryRefiner('key', fetchImpl);
    expect(await refineCategories([voted])).toEqual([voted]);
    const places: VotedPlace[] = [
      voted,
      { ...voted, name: 'Sunlight Cafe', name_romanized: '솔빛 다방', category: 'other', supporting_quote: 'espresso' },
      { ...voted, name: 'Next', category: 'other' },
    ];
    const saved: EnrichedPlace[] = [];
    const proc = createProcessor({
      fetchPost: async () => payload, upsertPost: async () => 99,
      buildBundle: async () => ({ caption: 'cap', hashtags: [], mentions: [], preExtractedPlaces: places }),
      extract: async () => [], refineCategories,
      geocode: createGeocoder({
        googleLookup: async (query) => query.name === 'Sunlight Cafe' ? {
          place_id: 'GP', name: '솔빛 다방', address: 'Seoul', lat: 37.5, lng: 127,
          types: ['cafe'], rating: 4, userRatingCount: 2, phone: null,
        } : null,
        kakaoLookup: async () => null,
      }),
      savePlaces: async (_id, _user, rows) => { saved.push(...rows); },
      complete: async () => {}, fail: async () => {}, setStep: async () => {}, log: async () => {},
    });
    await proc({ id: 1, userId: 'u', url: 'https://i', dedupeKey: 'https://www.instagram.com/p/A' } as any);
    expect(bodies).toHaveLength(1);
    expect(Object.keys(JSON.parse(bodies[0]!).questions)).toEqual(['p1', 'p2']);
    expect(bodies[0]).not.toContain(voted.name);
    expect(saved.map(p => p.category)).toEqual(['cafe', 'cafe', 'other']);
    expect(saved[1]).toMatchObject({ geocode_source: 'google', google_place_id: 'GP', lat: 37.5, lng: 127 });
    expect(places[1]!.category).toBe('other');
  });

  test('a failed category decision keeps extraction results but respects job cancellation', async () => {
    const places: VotedPlace[] = [{ ...voted, category: 'other' }];
    const refine = createCategoryRefiner('key', (async () => new Response(null, { status: 429 })) as unknown as typeof fetch);
    expect(await refine(places)).toEqual(places);
    await expect(refine(places, AbortSignal.abort(new Error('stopped')))).rejects.toThrow('stopped');
  });

  test('happy path: fetch → bundle → extract → enrich → save → complete', async () => {
    const stepLog: string[] = [];
    const fetchPost = mock(async () => payload);
    const upsertPost = mock(async () => 99);
    const buildBundle = mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] }));
    const extract = mock(async () => [voted]);
    const geocode = mock(async () => enriched);
    const savePlaces = mock(async () => undefined);
    const complete = mock(async () => undefined);
    const fail = mock(async () => undefined);
    const setStep = mock(async (_id: number, step: string) => { stepLog.push(step); });
    const log = mock(async () => undefined);

    const proc = createProcessor({
      fetchPost, upsertPost, buildBundle, extract, geocode, savePlaces, complete, fail, setStep, log,
    });
    await proc({ id: 1, userId: 'u', url: 'https://i', dedupeKey: 'https://www.instagram.com/p/A' } as any);

    expect(fetchPost).toHaveBeenCalled();
    expect(upsertPost).toHaveBeenCalled();
    expect(savePlaces).toHaveBeenCalledWith(99, 'u', [enriched]);
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 99, null);
    expect(fail).not.toHaveBeenCalled();
    expect(stepLog).toEqual(['fetching', 'bundling', 'extracting', 'geocoding', 'saving']);
    expect(log).toHaveBeenCalled();
  });

  test('error path: fail invoked with retryable=true on generic error', async () => {
    const fail = mock(async () => undefined);
    const log = mock(async () => undefined);
    const proc = createProcessor({
      fetchPost: mock(async () => { throw new Error('network'); }),
      upsertPost: mock(async () => 0),
      buildBundle: mock(async () => ({} as any)),
      extract: mock(async () => []),
      geocode: mock(async () => ({} as any)),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail,
      setStep: mock(async () => undefined),
      log,
    });
    await proc({ id: 1, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A' } as any);
    expect(fail).toHaveBeenCalledWith(1, expect.any(Error), true);
    // error log should have been emitted
    expect(log).toHaveBeenCalledWith(1, 'fetching', 'error', 'network');
  });

  test('NonRetryableError → fail called with retryable=false', async () => {
    const fail = mock(async () => undefined);
    const log = mock(async () => undefined);
    const proc = createProcessor({
      fetchPost: mock(async () => { throw new (await import('./types')).NonRetryableError('bad url'); }),
      upsertPost: mock(async () => 0),
      buildBundle: mock(async () => ({} as any)),
      extract: mock(async () => []),
      geocode: mock(async () => ({} as any)),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail,
      setStep: mock(async () => undefined),
      log,
    });
    await proc({ id: 1, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A' } as any);
    expect(fail).toHaveBeenCalledWith(1, expect.any(Error), false);
  });

  test('comment fallback: fetchComments called when primary extract returns []', async () => {
    const payloadWithUrl: PostPayload = {
      ...payload,
      shortcode: 'DX0KioDtDz_',
      url: 'https://www.instagram.com/p/DX0KioDtDz_/',
    };
    const comments: IgComment[] = [
      { id: '1', text: 'Food section at the basement of Hyundai dept store (Gangnam) was a solid 10/10 too', ownerUsername: 'user1', likesCount: 160 },
    ];
    const fetchComments = mock(async () => comments);
    // First extract returns [], second returns the voted place
    let extractCallCount = 0;
    const extract = mock(async () => {
      extractCallCount++;
      return extractCallCount === 1 ? [] : [voted];
    });
    const geocode = mock(async () => enriched);
    const savePlaces = mock(async () => undefined);
    const complete = mock(async () => undefined);
    const fail = mock(async () => undefined);
    const log = mock(async () => undefined);

    const proc = createProcessor({
      fetchPost: mock(async () => payloadWithUrl),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract,
      geocode,
      savePlaces,
      complete,
      fail,
      setStep: mock(async () => undefined),
      log,
      fetchComments,
    });
    await proc({ id: 1, userId: 'u', url: payloadWithUrl.url!, dedupeKey: 'https://www.instagram.com/p/DX0KioDtDz_' } as any);

    // fetchComments must have been called with the post URL
    expect(fetchComments).toHaveBeenCalledWith(
      'https://www.instagram.com/p/DX0KioDtDz_',
      expect.objectContaining({ limit: 50 }),
    );
    // extract called twice: once for primary, once for comment-enriched bundle
    expect(extract).toHaveBeenCalledTimes(2);
    // Final result: the comment-path voted place was saved
    expect(savePlaces).toHaveBeenCalledWith(99, 'u', [enriched]);
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 99, null);
    expect(fail).not.toHaveBeenCalled();
  });

  test('comment fallback: skipped when primary extract returns results', async () => {
    const payloadWithUrl: PostPayload = {
      ...payload,
      url: 'https://www.instagram.com/p/abc/',
    };
    const fetchComments = mock(async () => []);
    const extract = mock(async () => [voted]);
    const proc = createProcessor({
      fetchPost: mock(async () => payloadWithUrl),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract,
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
      fetchComments,
    });
    await proc({ id: 1, userId: 'u', url: 'https://www.instagram.com/p/abc/', dedupeKey: 'https://www.instagram.com/p/A' } as any);
    // fetchComments should NOT be called since primary extract succeeded
    expect(fetchComments).not.toHaveBeenCalled();
    expect(extract).toHaveBeenCalledTimes(1);
  });

  test('comment fallback: skipped when no fetchComments dep provided', async () => {
    const payloadWithUrl: PostPayload = { ...payload, url: 'https://www.instagram.com/p/abc/' };
    let extractCallCount = 0;
    const extract = mock(async () => { extractCallCount++; return []; });
    const proc = createProcessor({
      fetchPost: mock(async () => payloadWithUrl),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract,
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
      // no fetchComments
    });
    await proc({ id: 1, userId: 'u', url: 'https://www.instagram.com/p/abc/', dedupeKey: 'https://www.instagram.com/p/A' } as any);
    // extract called exactly once — no retry
    expect(extractCallCount).toBe(1);
  });

  test('comment fallback: fetchComments error is swallowed, job completes with 0 places', async () => {
    const payloadWithUrl: PostPayload = { ...payload, url: 'https://www.instagram.com/p/abc/' };
    const fetchComments = mock(async () => { throw new Error('network error'); });
    const extract = mock(async () => []);
    const complete = mock(async () => undefined);
    const fail = mock(async () => undefined);
    const proc = createProcessor({
      fetchPost: mock(async () => payloadWithUrl),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract,
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete,
      fail,
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
      fetchComments,
    });
    await proc({ id: 1, userId: 'u', url: 'https://www.instagram.com/p/abc/', dedupeKey: 'https://www.instagram.com/p/A' } as any);
    // Error from fetchComments must not propagate — job should complete normally
    expect(complete).toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });

  test('comment fallback: empty comments array → no second extract', async () => {
    const payloadWithUrl: PostPayload = { ...payload, url: 'https://www.instagram.com/p/abc/' };
    const fetchComments = mock(async () => [] as IgComment[]);
    let extractCallCount = 0;
    const extract = mock(async () => { extractCallCount++; return []; });
    const proc = createProcessor({
      fetchPost: mock(async () => payloadWithUrl),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract,
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
      fetchComments,
    });
    await proc({ id: 1, userId: 'u', url: 'https://www.instagram.com/p/abc/', dedupeKey: 'https://www.instagram.com/p/A' } as any);
    // fetchComments was called, but returned 0 comments → extract only once
    expect(fetchComments).toHaveBeenCalled();
    expect(extractCallCount).toBe(1);
  });

  test('skipVideo: geminiPrimaryExtract runs FIRST, gpt-oss-120b not called when Gemini returns places', async () => {
    const geminiPrimaryExtract = mock(async () => [voted]);
    const extract = mock(async () => [voted]);
    const proc = createProcessor({
      fetchPost: mock(async () => payload),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract,
      geminiPrimaryExtract,
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
    });
    await proc({ id: 1, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A', skipVideo: true } as any);
    expect(geminiPrimaryExtract).toHaveBeenCalledTimes(1);
    expect(extract).not.toHaveBeenCalled();
  });

  test('skipVideo: when geminiPrimaryExtract returns [], gpt-oss-120b backup is called', async () => {
    const geminiPrimaryExtract = mock(async () => []);
    const extract = mock(async () => [voted]);
    const proc = createProcessor({
      fetchPost: mock(async () => payload),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract,
      geminiPrimaryExtract,
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
    });
    await proc({ id: 1, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A', skipVideo: true } as any);
    expect(geminiPrimaryExtract).toHaveBeenCalledTimes(1);
    expect(extract).toHaveBeenCalledTimes(1);
  });

  test('skipVideo: when geminiPrimaryExtract throws, gpt-oss-120b backup is called', async () => {
    const geminiPrimaryExtract = mock(async () => { throw new Error('gemini 500'); });
    const extract = mock(async () => [voted]);
    const proc = createProcessor({
      fetchPost: mock(async () => payload),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract,
      geminiPrimaryExtract,
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
    });
    await proc({ id: 1, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A', skipVideo: true } as any);
    expect(extract).toHaveBeenCalledTimes(1);
  });

  test('skipVideo=false: Gemini leads here too; the gpt-oss-120b vote is not needed when it finds places', async () => {
    const geminiPrimaryExtract = mock(async () => [voted]);
    const extract = mock(async () => [voted]);
    const proc = createProcessor({
      fetchPost: mock(async () => payload),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract,
      geminiPrimaryExtract,
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
    });
    await proc({ id: 1, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A', skipVideo: false } as any);
    expect(geminiPrimaryExtract).toHaveBeenCalledTimes(1);
    expect(extract).not.toHaveBeenCalled();
  });

  test('hasVenueMention=false skips gpt-oss-120b backup on 0-place Gemini result and useless comments', async () => {
    const geminiPrimaryExtract = mock(async () => []);
    const geminiExtract = mock(async () => []);
    const extract = mock(async () => [voted]);
    const hasVenueMention = mock(async () => false);
    const proc = createProcessor({
      fetchPost: mock(async () => ({ ...payload, url: 'https://www.instagram.com/p/A' })),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'Wait till the end!', hashtags: [], mentions: [] })),
      extract,
      geminiPrimaryExtract,
      geminiExtract,
      hasVenueMention,
      fetchComments: mock(async () => [{ id: '1', text: 'OMG where is this??', likesCount: 5 }]),
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
    });
    await proc({ id: 1, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A', skipVideo: true } as any);
    expect(geminiPrimaryExtract).toHaveBeenCalledTimes(1);
    expect(hasVenueMention).toHaveBeenCalledTimes(2);
    expect(extract).not.toHaveBeenCalled();
    expect(geminiExtract).not.toHaveBeenCalled();
  });

  test('hasVenueMention is bypassed when geminiPrimaryExtract throws so gpt-oss-120b still acts as error fallback', async () => {
    const geminiPrimaryExtract = mock(async () => { throw new Error('gemini 500'); });
    const extract = mock(async () => [voted]);
    const hasVenueMention = mock(async () => false);
    const proc = createProcessor({
      fetchPost: mock(async () => payload),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract,
      geminiPrimaryExtract,
      hasVenueMention,
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
    });
    await proc({ id: 1, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A', skipVideo: true } as any);
    expect(extract).toHaveBeenCalledTimes(1);
    expect(hasVenueMention).not.toHaveBeenCalled();
  });
});

describe('process: the last-resort Gemini read', () => {
  const answer = (places: unknown[]) =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ places }) }] } }] }));

  /** Both Gemini readers on one counting fetch, as wire.ts builds them. */
  function run(opts: { primary: (body: string) => Response; comments?: IgComment[] }) {
    const bodies: string[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      return opts.primary(String(init.body));
    }) as unknown as typeof globalThis.fetch;
    const proc = createProcessor({
      fetchPost: mock(async () => ({ ...payload, url: 'https://www.instagram.com/p/A' })),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'nice day out', hashtags: [], mentions: [] })),
      extract: mock(async () => []),
      geminiPrimaryExtract: createGeminiExtractor({ apiKey: 'k', fetch }),
      geminiExtract: createGeminiExtractor({ apiKey: 'k', fetch }),
      fetchComments: mock(async () => opts.comments ?? []),
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
    });
    return { bodies, done: proc({ id: 1, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A', skipVideo: true } as any) };
  }

  test('is not paid for twice when Gemini already read the same bundle and found nothing', async () => {
    const { bodies, done } = run({ primary: () => answer([]) });
    await done;
    expect(bodies).toHaveLength(1);
  });

  test('runs again when comments were added to the bundle since', async () => {
    const comment: IgComment = { id: 'c1', text: 'Go to Tosokchon near Gyeongbokgung', likesCount: 40, ownerUsername: 'a' };
    const { bodies, done } = run({ primary: () => answer([]), comments: [comment] });
    await done;
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toContain('Tosokchon');
  });

  test('runs again when the first read failed rather than finding nothing', async () => {
    let calls = 0;
    const { bodies, done } = run({ primary: () => (++calls <= 2 ? new Response('down', { status: 503 }) : answer([])) });
    await done;
    expect(bodies).toHaveLength(3);
  });
});

describe('process: deadlines and failures', () => {
  function deps(overrides: Record<string, unknown> = {}) {
    return {
      fetchPost: mock(async () => payload),
      upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract: mock(async () => [voted]),
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
      ...overrides,
    };
  }

  test('a job past its deadline is failed (retryable) at once and never completes', async () => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const d = deps({ extract: mock(async () => { await hold; return [voted]; }) });
    const proc = createProcessor(d as any);
    const ctrl = new AbortController();
    const running = proc({ id: 5, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A' } as any, ctrl.signal);
    await Bun.sleep(5);
    ctrl.abort(new Error('job timed out after 1s'));
    await running;
    expect(d.fail).toHaveBeenCalledTimes(1);
    const [id, err, retryable] = (d.fail as any).mock.calls[0];
    expect(id).toBe(5);
    expect(err.message).toMatch(/timed out/);
    expect(retryable).toBe(true);
    // The pipeline wakes up later and must stop instead of writing.
    release();
    await Bun.sleep(5);
    expect(d.savePlaces).not.toHaveBeenCalled();
    expect(d.complete).not.toHaveBeenCalled();
  });

  test('a job stopped for a shutdown is handed back, not failed, and never completes', async () => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const handBack = mock(async () => undefined);
    const d = deps({ extract: mock(async () => { await hold; return [voted]; }), release: handBack });
    const ctrl = new AbortController();
    const job = { id: 8, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A' } as any;
    const running = createProcessor(d as any)(job, ctrl.signal);
    await Bun.sleep(5);
    ctrl.abort(new WorkerDraining());
    await running;
    expect(handBack).toHaveBeenCalledWith(job);
    expect(d.fail).not.toHaveBeenCalled();
    release();
    await Bun.sleep(5);
    expect(d.savePlaces).not.toHaveBeenCalled();
    expect(d.complete).not.toHaveBeenCalled();
  });

  test('a failing fail() is logged, not thrown', async () => {
    const d = deps({
      fetchPost: mock(async () => { throw new Error('fetch down'); }),
      fail: mock(async () => { throw new Error('db down'); }),
    });
    const proc = createProcessor(d as any);
    await proc({ id: 6, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A' } as any);
    expect(d.fail).toHaveBeenCalledTimes(1);
  });

  test('a post upsert that fails while extraction fails too is never an unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const d = deps({
        upsertPost: mock(async () => { throw new Error('supabase POST /instagram_posts → 503'); }),
        extract: mock(async () => { throw new Error('extract rate-limited'); }),
      });
      await createProcessor(d as any)({ id: 7, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A' } as any);
      await Bun.sleep(20);
      expect(d.fail).toHaveBeenCalledTimes(1);
      expect((d.fail as any).mock.calls[0][1].message).toMatch(/rate-limited/);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  test('the job signal reaches the bundle and the comments read', async () => {
    const job = new AbortController();
    const d = deps({
      fetchPost: mock(async () => ({ ...payload, url: 'https://www.instagram.com/p/A' })),
      extract: mock(async () => []),
      fetchComments: mock(async () => []),
    });
    await createProcessor(d as any)({ id: 9, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A' } as any, job.signal);
    expect((d.buildBundle as any).mock.calls[0][1].signal).toBe(job.signal);
    expect((d.fetchComments as any).mock.calls[0][1].signal).toBe(job.signal);
  });

  test('a job that stops during the comments read pays for no last-resort Gemini read', async () => {
    const job = new AbortController();
    const d = deps({
      fetchPost: mock(async () => ({ ...payload, url: 'https://www.instagram.com/p/A' })),
      extract: mock(async () => []),
      fetchComments: mock(async () => { job.abort(new Error('job timed out after 1s')); return []; }),
      geminiExtract: mock(async () => [voted]),
    });
    await createProcessor(d as any)({ id: 10, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A' } as any, job.signal);
    await Bun.sleep(10);
    expect(d.geminiExtract).not.toHaveBeenCalled();
    expect(d.savePlaces).not.toHaveBeenCalled();
    expect((d.fail as any).mock.calls[0][1].message).toMatch(/timed out/);
  });

  test('a post upsert that fails still fails the job once extraction is done', async () => {
    const d = deps({ upsertPost: mock(async () => { throw new Error('supabase POST /instagram_posts → 503'); }) });
    await createProcessor(d as any)({ id: 8, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A' } as any);
    expect(d.savePlaces).not.toHaveBeenCalled();
    expect((d.fail as any).mock.calls[0][1].message).toMatch(/503/);
  });

  describe('early video download', () => {
    const reel = { id: 11, userId: 'u', url: 'https://www.instagram.com/reel/A', dedupeKey: 'https://www.instagram.com/reel/A' } as any;

    test("a reel's download starts before the scrape answers, and reaches the bundle builder", async () => {
      const order: string[] = [];
      const prefetchVideo = mock(async () => { order.push('download'); return '/nowhere/video.mp4'; });
      const d = deps({
        prefetchVideo,
        fetchPost: mock(async () => { order.push('fetch'); return payload; }),
      });
      await createProcessor(d as any)(reel);
      expect(order).toEqual(['download', 'fetch']);
      const given = (d.buildBundle as any).mock.calls[0][1].prefetchedVideo;
      expect(given.url).toBe(reel.url);
      expect(await given.path).toBe('/nowhere/video.mp4');
    });

    test('a /p/ post, which may be photos, and a skip-video job start no download', async () => {
      const prefetchVideo = mock(async () => '/nowhere/video.mp4');
      const run = createProcessor(deps({ prefetchVideo }) as any);
      await run({ ...reel, url: 'https://www.instagram.com/p/A', dedupeKey: 'https://www.instagram.com/p/A' });
      await run({ ...reel, skipVideo: true });
      expect(prefetchVideo).not.toHaveBeenCalled();
    });

    test('a failed scrape stops the download', async () => {
      let downloadSignal: AbortSignal | undefined;
      const d = deps({
        prefetchVideo: mock((_url: string, signal?: AbortSignal) => {
          downloadSignal = signal;
          return new Promise<string>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('yt-dlp aborted'))));
        }),
        fetchPost: mock(async () => { throw new Error('scrape failed'); }),
      });
      await createProcessor(d as any)(reel);
      expect(downloadSignal?.aborted).toBe(true);
      expect((d.fail as any).mock.calls[0][1].message).toBe('scrape failed');
    });
  });

  test('log lines do not hold the pipeline up, keep their order, and are written before the job completes', async () => {
    const written: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const d = deps({
      log: mock(async (_id: number, _step: string, _level: string, message: string) => {
        await gate;
        written.push(message);
      }),
      complete: mock(async () => { written.push('<complete>'); }),
    });
    const running = createProcessor(d as any)({ id: 12, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A' } as any);
    // Every log write is stuck, and the pipeline still reaches the save.
    while ((d.savePlaces as any).mock.calls.length === 0) await Bun.sleep(1);
    expect(written).toEqual([]);
    release();
    await running;
    expect(written[0]).toBe('starting fetch');
    expect(written.at(-1)).toBe('done');
    expect(written.indexOf('<complete>')).toBe(written.length - 2);
  });

  test('a failed job writes its log lines, the error last, before it is recorded as failed', async () => {
    const written: string[] = [];
    const d = deps({
      log: mock(async (_id: number, _step: string, _level: string, message: string) => {
        await Bun.sleep(1);
        written.push(message);
      }),
      fetchPost: mock(async () => { throw new Error('scrape failed'); }),
      fail: mock(async () => { written.push('<fail>'); }),
    });
    await createProcessor(d as any)({ id: 13, userId: 'u', url: 'x', dedupeKey: 'https://www.instagram.com/p/A' } as any);
    expect(written).toEqual(['starting fetch', 'scrape failed', '<fail>']);
  });
});

describe('process: the requested post', () => {
  const canonical = 'https://www.instagram.com/reel/BBB';
  // A job stored before the job kept its canonical address: `url` is the
  // link as pasted, which yt-dlp would read as some other address.
  const job = {
    id: 20, userId: 'u', dedupeKey: canonical,
    url: 'https://www.instagram.com/reel/AAA/../../reel/BBB?igsh=dHJhY2tpbmc',
  } as any;
  const bbb: PostPayload = { ...payload, shortcode: 'BBB', url: job.url };
  function deps(overrides: Record<string, unknown> = {}) {
    return {
      fetchPost: mock(async () => bbb),
      upsertPost: mock(async () => 99),
      keepMedia: mock(async () => []),
      prefetchVideo: mock(async () => '/nowhere/video.mp4'),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract: mock(async () => [voted]),
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
      ...overrides,
    };
  }

  test('the scrape, the early download and the shared post use the canonical address, not the pasted link', async () => {
    const d = deps();
    await createProcessor(d as any)(job);
    expect(d.prefetchVideo.mock.calls[0]?.[0]).toBe(canonical);
    expect(d.fetchPost.mock.calls[0]?.[0]).toBe(canonical);
    expect((d.upsertPost.mock.calls[0] as unknown[])?.[1]).toBe(canonical);
    expect(((d.upsertPost.mock.calls[0] as unknown[])?.[2] as PostPayload).url).toBe(canonical);
    expect((d.buildBundle.mock.calls[0] as unknown[])?.[0]).toMatchObject({ url: canonical });
    expect(d.complete).toHaveBeenCalledTimes(1);
  });

  test('a scrape that answers with another post fails the job and files nothing', async () => {
    const d = deps({ fetchPost: mock(async () => ({ ...bbb, shortcode: 'OTHER' })) });
    await createProcessor(d as any)(job);
    expect(d.keepMedia).not.toHaveBeenCalled();
    expect(d.upsertPost).not.toHaveBeenCalled();
    expect(d.savePlaces).not.toHaveBeenCalled();
    expect(d.complete).not.toHaveBeenCalled();
    expect(d.fail).toHaveBeenCalledWith(20, expect.any(Error), false);
    expect((d.fail.mock.calls[0] as unknown[])[1]).toMatchObject({ message: expect.stringMatching(/OTHER.*BBB/) });
  });

  test('a stored post that is not this post is not reused', async () => {
    const d = deps({ findCachedPost: mock(async () => ({ ...bbb, shortcode: 'OTHER' })) });
    await createProcessor(d as any)(job);
    expect(d.fetchPost.mock.calls[0]?.[1]).toBeNull();
    expect(d.complete).toHaveBeenCalledTimes(1);
  });

  test('a job whose key names no post fails without a scrape or download', async () => {
    const d = deps();
    await createProcessor(d as any)({ ...job, dedupeKey: 'https://www.instagram.com/explore/' });
    expect(d.prefetchVideo).not.toHaveBeenCalled();
    expect(d.fetchPost).not.toHaveBeenCalled();
    expect(d.fail).toHaveBeenCalledWith(20, expect.any(Error), false);
  });
});

describe('process: share links', () => {
  const share = 'https://www.instagram.com/share/reel/BARSSL4rTu';
  const post = 'https://www.instagram.com/reel/DHbVbT4Jx0c';
  const real: PostPayload = { ...payload, shortcode: 'DHbVbT4Jx0c', url: post };
  function deps(overrides: Record<string, unknown> = {}) {
    return {
      resolveShareLink: mock(async () => `${post}/?igsh=x`),
      fetchPost: mock(async () => real),
      upsertPost: mock(async () => 99),
      keepMedia: mock(async () => []),
      prefetchVideo: mock(async () => '/nowhere/video.mp4'),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract: mock(async () => [voted]),
      geocode: mock(async () => enriched),
      savePlaces: mock(async () => undefined),
      complete: mock(async () => undefined),
      fail: mock(async () => undefined),
      setStep: mock(async () => undefined),
      log: mock(async () => undefined),
      ...overrides,
    };
  }
  const job = { id: 30, userId: 'u', url: share, dedupeKey: share } as any;

  test('a share link is followed to its post, and only that post is scraped, downloaded and saved', async () => {
    const d = deps();
    await createProcessor(d as any)(job);
    expect(d.resolveShareLink.mock.calls[0]?.[0]).toBe(share);
    expect(d.fetchPost.mock.calls[0]?.[0]).toBe(post);
    expect(d.prefetchVideo.mock.calls[0]?.[0]).toBe(post);
    expect((d.upsertPost.mock.calls[0] as unknown[])?.slice(0, 2)).toEqual([post, post]);
    expect(((d.upsertPost.mock.calls[0] as unknown[])?.[2] as PostPayload).url).toBe(post);
    expect(d.complete).toHaveBeenCalledTimes(1);
  });

  test('a post imported by its share link and by its own link is one post, so both jobs get its places', async () => {
    const posts = new Map<string, number>();
    const upsertPost = mock(async (key: string) => posts.get(key) ?? (posts.set(key, posts.size + 1), posts.size));
    const findCachedPost = mock(async () => null);
    const viaShare = deps({ upsertPost, findCachedPost });
    await createProcessor(viaShare as any)(job);
    const direct = deps({ upsertPost, findCachedPost });
    await createProcessor(direct as any)({ id: 31, userId: 'u', url: post, dedupeKey: post });
    expect(findCachedPost.mock.calls.map((c) => (c as unknown[])[0])).toEqual([post, post]);
    expect(posts).toEqual(new Map([[post, 1]]));
    expect((viaShare.savePlaces.mock.calls[0] as unknown[])?.[0]).toBe(1);
    expect((direct.savePlaces.mock.calls[0] as unknown[])?.[0]).toBe(1);
  });

  test("a scrape that answers with a post other than the share link's fails the job and files nothing", async () => {
    for (const shortcode of ['BARSSL4rTu', 'OTHER', '']) {
      const d = deps({ fetchPost: mock(async () => ({ ...real, shortcode })) });
      await createProcessor(d as any)(job);
      expect(d.keepMedia).not.toHaveBeenCalled();
      expect(d.upsertPost).not.toHaveBeenCalled();
      expect(d.savePlaces).not.toHaveBeenCalled();
      expect(d.fail).toHaveBeenCalledWith(30, expect.any(Error), false);
    }
  });

  test('a share link that leads nowhere, or to another share link, is never scraped', async () => {
    for (const resolveShareLink of [
      mock(async () => { throw new NonRetryableError('leads to no post'); }),
      mock(async () => share),
      mock(async () => 'https://evil.example/reel/DHbVbT4Jx0c'),
      undefined,
    ]) {
      const d = deps({ resolveShareLink });
      await createProcessor(d as any)(job);
      expect(d.fetchPost).not.toHaveBeenCalled();
      expect(d.prefetchVideo).not.toHaveBeenCalled();
      expect(d.fail).toHaveBeenCalledWith(30, expect.any(Error), false);
    }
  });

  test('a job queued when share links were keyed by their token still follows its share link', async () => {
    const d = deps();
    await createProcessor(d as any)({ ...job, url: `${share}/?igsh=x`, dedupeKey: 'https://www.instagram.com/reel/BARSSL4rTu' });
    expect(d.resolveShareLink.mock.calls[0]?.[0]).toBe(share);
    expect(d.fetchPost.mock.calls[0]?.[0]).toBe(post);
    expect(d.complete).toHaveBeenCalledTimes(1);
  });
});

describe('process: paid lookups per post', () => {
  test('a 500-place extraction geocodes and saves only the cap, a few at a time', async () => {
    const many: VotedPlace[] = Array.from({ length: 500 }, (_, i) => ({
      ...voted, name: `Place ${i}`, confidence: (i % 100) / 100,
    }));
    let geocodeCalls = 0, inFlight = 0, peak = 0;
    const lookup = async <T>(value: T): Promise<T> => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      return value;
    };
    const savePlaces = mock(async (_postId: number, _userId: string, _places: EnrichedPlace[]) => undefined);
    const proc = createProcessor({
      fetchPost: mock(async () => payload), upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract: mock(async () => many),
      geocode: async (v) => { geocodeCalls++; return lookup({ ...enriched, name: v.name, confidence: v.confidence }); },
      savePlaces, complete: mock(async () => undefined), fail: mock(async () => undefined),
      setStep: mock(async () => undefined), log: mock(async () => undefined),
    });
    await proc({ id: 1, userId: 'u', url: 'https://www.instagram.com/reel/A', dedupeKey: 'https://www.instagram.com/reel/A' } as any);

    expect(geocodeCalls).toBe(MAX_PLACES_PER_POST);
    expect(peak).toBeLessThanOrEqual(4);
    const saved = savePlaces.mock.calls[0][2];
    expect(saved.length).toBe(MAX_PLACES_PER_POST);
    expect(saved.every((p) => p.confidence >= 0.95 && p.busyness === null)).toBe(true);
  });

  test('a job past its deadline starts no more queued lookups', async () => {
    const many: VotedPlace[] = Array.from({ length: 500 }, (_, i) => ({ ...voted, name: `Place ${i}` }));
    const ctrl = new AbortController();
    let geocodeCalls = 0;
    const d = {
      fetchPost: mock(async () => payload), upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract: mock(async () => many),
      geocode: async (v: VotedPlace) => {
        geocodeCalls++;
        await Bun.sleep(5);
        return { ...enriched, name: v.name };
      },
      savePlaces: mock(async () => undefined), complete: mock(async () => undefined), fail: mock(async () => undefined),
      setStep: mock(async () => undefined), log: mock(async () => undefined),
    };
    const running = createProcessor(d)({ id: 1, userId: 'u', url: 'https://www.instagram.com/reel/A', dedupeKey: 'https://www.instagram.com/reel/A' } as any, ctrl.signal);
    while (geocodeCalls === 0) await Bun.sleep(1);
    ctrl.abort(new Error('job timed out after 1s'));
    await running;
    await Bun.sleep(30);

    expect(d.fail).toHaveBeenCalledTimes(1);
    expect(geocodeCalls).toBe(4);
    expect(d.savePlaces).not.toHaveBeenCalled();
  });

  test('a geocode failure still fails the job', async () => {
    const fail = mock(async () => undefined);
    const proc = createProcessor({
      fetchPost: mock(async () => payload), upsertPost: mock(async () => 99),
      buildBundle: mock(async () => ({ caption: 'cap', hashtags: [], mentions: [] })),
      extract: mock(async () => [voted, voted, voted]),
      geocode: mock(async () => { throw new Error('places down'); }),
      savePlaces: mock(async () => undefined), complete: mock(async () => undefined), fail,
      setStep: mock(async () => undefined), log: mock(async () => undefined),
    });
    await proc({ id: 1, userId: 'u', url: 'https://www.instagram.com/reel/A', dedupeKey: 'https://www.instagram.com/reel/A' } as any);
    expect(fail).toHaveBeenCalledTimes(1);
  });
});
