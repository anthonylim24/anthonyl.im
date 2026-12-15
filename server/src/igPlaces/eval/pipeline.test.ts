import { expect, test } from 'bun:test';
import Groq from 'groq-sdk';
import { createBundleBuilder } from '../buildBundle';
import { createExtractor } from '../extractPlaces';
import { createBusynessFetcher } from '../fetchBusyness';
import { createBusynessEnrichment } from '../enrichBusyness';
import { createGeminiExtractor, parseGeminiPlaces } from '../gemini';
import { createGeocoder, realGoogleLookup } from '../geocode';
import { createProcessor } from '../process';
import type { EnrichedPlace, IgEmptyOutcome, IgJob, IgJobStep, PostPayload, RawExtractedPlace } from '../types';
import { pipelineFixtures, venue, type PipelineFixture, type Reply } from './pipelineFixtures';
import { scorePipeline } from './pipelineScore';

function responsePlaces(replies: Reply[] = [], prompt: string): RawExtractedPlace[] {
  return replies.filter(({ quote, source }) => {
    if (!source || source === 'caption') return prompt.includes(quote);
    return prompt.includes(`[${source === 'comment' ? 'comments' : source}`) && prompt.includes(quote);
  }).map(({ key, alias, address, mention, quote, source }) => {
    const v = venue(key);
    return {
      name: alias ? v.aliases![0]! : v.name, name_romanized: alias ? v.name : v.aliases?.[0] ?? null,
      city: v.city, address: address ?? null, category: v.category, confidence: 0.99,
      is_subject: !mention, supporting_quote: quote, signal_source: source ?? 'caption',
    };
  });
}

const STEP_ORDER: IgJobStep[] = ['fetching', 'bundling', 'extracting', 'geocoding', 'saving'];

async function replay(fixture: PipelineFixture, opts: {
  blocking?: boolean; slowMs?: number; mediaUnavailable?: boolean; providersDown?: boolean;
  groqDown?: boolean; expiredImages?: boolean;
} = {}) {
  const calls: Record<string, number> = {};
  const stages: IgJobStep[] = [];
  const controller = new AbortController();
  const count = (name: string) => { calls[name] = (calls[name] ?? 0) + 1; };
  let canceledRequest = false;
  async function maybeDeadline(stage: PipelineFixture['deadline'], signal?: AbortSignal | null) {
    if (stage !== fixture.deadline) return;
    if (!signal) throw new Error('Missing provider signal');
    return new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => {
        canceledRequest = true;
        reject(signal.reason);
      }, { once: true });
      controller.abort(new Error('job deadline exceeded'));
    });
  }
  const shortcode = 'fixture';
  const url = `https://www.instagram.com/${fixture.media === 'video' ? 'reel' : 'p'}/${shortcode}/`;
  const job: IgJob = {
    id: 1, userId: 'fixture-user', url, dedupeKey: url, step: 'queued', stepStartedAt: null,
    attempts: 1, maxAttempts: 3, lastError: null, scheduledFor: '2026-01-01', postId: null,
    skipVideo: !!fixture.quick, status: 'running', lockedAt: '2026-01-01', lockedBy: 'eval',
  };
  const keys = [...new Set([...fixture.expected, ...(fixture.text ?? []), ...(fixture.groq ?? [])].map(({ key }) => key))];
  const payload: PostPayload = {
    shortcode: fixture.wrongShortcode ? 'other' : shortcode, caption: fixture.caption, raw: {}, source: 'bright-data',
    mediaItems: fixture.media === 'video' ? [{ type: 'video', url: 'https://fixtures.invalid/reel' }]
      : fixture.media === 'carousel' ? ['a', 'b'].map((path) => ({ type: 'image', url: `https://fixtures.invalid/${path}` })) : [],
    locationTag: fixture.tag ? {
      name: venue(fixture.tag).name, lat: venue(fixture.tag).point[0], lng: venue(fixture.tag).point[1],
    } : undefined,
  };
  const buildBundle = createBundleBuilder({
    downloadVideo: async () => {
      count('video');
      if (opts.mediaUnavailable) throw new Error('recorded video unavailable');
      return '/fixture-media/video.mp4';
    },
    downloadImage: async (address) => {
      count('image');
      if (address.endsWith('/expired')) throw new Error('image 403');
      return '/fixture-media/image.jpg';
    },
    transcribe: async () => { count('speech'); return fixture.speech ?? ''; },
    extractFrames: async () => { count('frames'); return ['/fixture-media/frame.jpg']; },
    ocr: async () => { count('ocr'); return fixture.overlay ?? ''; },
    geminiVideoAnalyzer: async () => {
      count('videoModel');
      if (!fixture.videoReply) throw new Error('media analyzer unavailable');
      const transcript = fixture.speech ?? '';
      const ocrText = fixture.overlay ?? '';
      const places = responsePlaces(fixture.videoReply, `[transcript]\n${transcript}\n[ocr]\n${ocrText}`);
      return { transcript, ocrText, places: parseGeminiPlaces(JSON.stringify({ places })) };
    },
    geminiCarouselAnalyzer: async () => {
      count('carousel');
      const ocrText = fixture.overlay ?? '';
      const places = responsePlaces(fixture.carouselReply, `[ocr]\n${ocrText}`);
      return { ocrText, places: parseGeminiPlaces(JSON.stringify({ places })) };
    },
  });
  const extract = createGeminiExtractor({
    apiKey: 'replay', fetch: (async (_url: string, init?: RequestInit) => {
      count('gemini');
      if (opts.providersDown) return new Response('unavailable', { status: 503 });
      await maybeDeadline('gemini', init?.signal);
      const { contents } = JSON.parse(String(init?.body));
      const places = responsePlaces(fixture.text, contents[0].parts[0].text);
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ places }) }] } }] });
    }) as typeof fetch,
  });
  const groq = new Groq({
    apiKey: 'replay', maxRetries: 0,
    fetch: async (_url, init) => {
      count('groq');
      if (opts.providersDown || opts.groqDown) return new Response('unavailable', { status: 503 });
      await maybeDeadline('groq', init?.signal);
      const { messages } = JSON.parse(String(init?.body));
      const places = responsePlaces(fixture.groq, messages[1].content);
      return Response.json({ choices: [{ message: { content: JSON.stringify({ places }) } }] });
    },
  });
  const googleLookup = realGoogleLookup('replay', (async (_url: string, init?: RequestInit) => {
    count('google');
    await maybeDeadline('google', init?.signal);
    const { textQuery } = JSON.parse(String(init?.body));
    const key = keys.find((key) => [venue(key).name, ...(venue(key).aliases ?? [])].some((name) => textQuery.includes(name)));
    if (!key) return Response.json({ places: [] });
    const v = venue(key);
    const [latitude, longitude] = fixture.wrongCountryLookup ? [48.85, 2.35] : v.point;
    return Response.json({ places: [{
      id: key, displayName: { text: v.name }, formattedAddress: v.city, location: { latitude, longitude },
      types: [v.category], rating: 4.7, userRatingCount: 200,
    }] });
  }) as typeof fetch);
  const fetchBusyness = createBusynessFetcher({
    geminiApiKey: 'replay',
    fetch: (async (_url: string, init?: RequestInit) => {
      count('busyness');
      await maybeDeadline('busyness', init?.signal);
      if (opts.slowMs) await Bun.sleep(opts.slowMs);
      const { contents } = JSON.parse(String(init?.body));
      const busyness = String(contents[0].parts[0].text).includes('this restaurant') ? 'busy' : 'quiet';
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ busyness, confidence: 0.8 }) }] } }] });
    }) as typeof fetch,
  });

  let saved: EnrichedPlace[] | undefined;
  let atPublication: EnrichedPlace[] | undefined;
  let timeToPublication = 0;
  const started = performance.now();
  const enrich = createBusynessEnrichment({
    rpc: async () => { throw new Error('no database claims in fixture replay'); },
    update: async (_table, patch, { id }) => {
      const { busyness_due_at: _dueAt, ...fields } = patch as Record<string, unknown>;
      Object.assign(saved![Number(id) - 1]!, fields);
      return [];
    },
  }, fetchBusyness);
  const runEnrichment = async () => {
    await Promise.all((saved ?? []).map((place, i) => enrich.process({
      ...place, id: i + 1, busyness_due_at: 'lease', busyness_attempts: 1,
    }, controller.signal)));
  };
  let completed = false;
  let continuation = false;
  let emptyOutcome: IgEmptyOutcome | null | undefined;
  let failure: { error: Error; retryable: boolean } | undefined;
  const process = createProcessor({
    findCachedPost: async () => opts.expiredImages ? {
      ...payload, storedMedia: [{ n: 0, type: 'image' }],
      mediaItems: payload.mediaItems.map((item) => ({ ...item, url: `${item.url}/expired` })),
    } : fixture.cached ? payload : null,
    fetchPost: async (_url, cached) => { count(cached ? 'cache' : 'scrape'); return cached ?? payload; },
    upsertPost: async () => 1,
    buildBundle,
    geminiPrimaryExtract: extract, geminiExtract: extract, extract: createExtractor({ groq }),
    fetchComments: async () => {
      count('comments');
      return fixture.comment ? [{ id: 'comment', text: fixture.comment, likesCount: 5 }] : [];
    },
    geocode: createGeocoder({ googleLookup, kakaoLookup: async () => { count('kakao'); return null; } }),
    setStep: async (_, stage) => { stages.push(stage); },
    savePlaces: async (_, user, places) => {
      expect(user).toBe(job.userId);
      saved = places;
      if (opts.blocking) await runEnrichment();
    },
    complete: async (_, _postId, outcome) => {
      atPublication = saved?.map((place) => ({ ...place }));
      timeToPublication = performance.now() - started;
      completed = true;
      emptyOutcome = outcome;
    },
    continueWithMedia: async () => { continuation = true; },
    fail: async (_, error, retryable) => { failure = { error, retryable }; },
    log: async () => {},
  });
  await process(job, controller.signal);
  let enrichmentFailure: unknown;
  if (completed && !opts.blocking) {
    try { await runEnrichment(); }
    catch (error) { enrichmentFailure = error; }
  }
  return { calls, stages, saved, atPublication, timeToPublication, completed, continuation, emptyOutcome, failure, canceledRequest, enrichmentFailure };
}

for (const fixture of pipelineFixtures) {
  test(`Instagram replay: ${fixture.id}`, async () => {
    const result = await replay(fixture);
    expect(result.calls).toEqual(fixture.calls);
    if (fixture.wrongShortcode || fixture.deadline) {
      expect(result.completed).toBe(false);
      expect(result.saved).toBeUndefined();
      expect(result.failure?.retryable).toBe(Boolean(fixture.deadline));
      expect(result.canceledRequest).toBe(Boolean(fixture.deadline));
      expect(result.stages).toEqual(fixture.deadline ? STEP_ORDER.slice(0, 3) : ['fetching']);
      return;
    }
    expect(result.failure).toBeUndefined();
    expect(result.completed).toBe(true);
    expect(result.emptyOutcome).toBe(fixture.expected.length ? null : 'no_named_venue');
    expect(result.enrichmentFailure).toBeUndefined();
    expect(result.stages).toEqual(STEP_ORDER);
    expect(scorePipeline(result.saved!, fixture.expected)).toMatchObject({
      subjectPrecision: 1, subjectRecall: 1, unexpected: 0, wrongLocation: 0,
      categoryHits: fixture.expected.length, supported: fixture.expected.length,
      mentionHits: fixture.expected.filter((place) => place.mention).length,
      locationHits: fixture.expected.filter((place) => !place.unverified).length,
      correctEmpty: fixture.expected.length ? null : true,
    });
  });
}

test('quick empty queues a media read; unreadable evidence is not a valid empty', async () => {
  const fixture = pipelineFixtures.find(({ id }) => id === 'audio-only-reel')!;
  const quick = await replay({ ...fixture, quick: true });
  expect(quick.continuation).toBe(true);
  expect(quick.completed).toBe(false);
  expect(quick.saved).toBeUndefined();
  expect(quick.calls).toEqual({ scrape: 1, gemini: 1, groq: 3, comments: 1 });

  const full = await replay(fixture);
  expect(full.continuation).toBe(false);
  expect(scorePipeline(full.saved!, fixture.expected)).toMatchObject({ subjectRecall: 1 });

  const missing = await replay(fixture, { mediaUnavailable: true });
  expect(missing.continuation).toBe(false);
  expect(missing.completed).toBe(true);
  expect(missing.emptyOutcome).toBe('evidence_unavailable');
});

test('partial caption hit misses an audio-only subject but does not auto-deepen', async () => {
  const fixture: PipelineFixture = {
    id: 'partial-caption-hit', caption: 'Coffee at Mint Ladder', media: 'video',
    speech: 'Coffee at Mint Ladder, then Blue Arch Gallery',
    text: [{ key: 'mint', quote: 'Mint Ladder' }],
    videoReply: [
      { key: 'mint', quote: 'Mint Ladder', source: 'transcript' },
      { key: 'arch', quote: 'Blue Arch Gallery', source: 'transcript' },
    ],
    expected: [{ key: 'mint' }, { key: 'arch' }], calls: {},
  };
  const quick = await replay({ ...fixture, quick: true });
  const full = await replay(fixture);
  expect(quick.continuation).toBe(false);
  expect(scorePipeline(quick.saved!, fixture.expected)).toMatchObject({ subjectPrecision: 1, subjectRecall: 0.5 });
  expect(scorePipeline(full.saved!, fixture.expected)).toMatchObject({ subjectPrecision: 1, subjectRecall: 1 });
  expect(quick.calls).toEqual({ scrape: 1, gemini: 1, google: 1, busyness: 1 });
  expect(full.calls).toEqual({ scrape: 1, video: 1, videoModel: 1, google: 2, busyness: 2 });
});

test('failed extraction providers are retryable failures, not empty results', async () => {
  const result = await replay(pipelineFixtures[1]!, { providersDown: true });
  expect(result.failure).toMatchObject({ error: { message: 'place extraction providers failed' }, retryable: true });
  expect(result.completed).toBe(false);
  expect(result.continuation).toBe(false);
  expect(result.saved).toBeUndefined();
});

test('a text fallback outage does not prevent a reel from reaching the media analyzer', async () => {
  const fixture = pipelineFixtures.find(({ id }) => id === 'audio-only-reel')!;
  const quick = await replay({ ...fixture, quick: true }, { groqDown: true });
  expect(quick.calls.groq).toBe(3);
  expect(quick.failure).toBeUndefined();
  expect(quick.continuation).toBe(true);
  const full = await replay(fixture, { groqDown: true });
  expect(full.calls.groq).toBeUndefined();
  expect(scorePipeline(full.saved!, fixture.expected)).toMatchObject({ subjectRecall: 1 });
});

test('a cached carousel with expired slides and a kept preview refreshes its slide URLs once', async () => {
  const fixture = pipelineFixtures.find(({ id }) => id === 'carousel-ocr')!;
  const result = await replay(fixture, { expiredImages: true });
  expect(result.calls).toEqual({ ...fixture.calls, cache: 1, image: 4 });
  expect(result.emptyOutcome).toBeNull();
  expect(scorePipeline(result.saved!, fixture.expected)).toMatchObject({ subjectRecall: 1 });
});

for (const deadline of ['groq', 'google'] as const) {
  test(`Instagram deadline aborts the in-flight ${deadline} request without saving`, async () => {
    const positive = pipelineFixtures[1]!;
    const result = await replay({
      ...positive, deadline, ...(deadline === 'groq' ? { text: undefined, groq: positive.text } : {}),
    });
    expect(result.canceledRequest).toBe(true);
    expect(result.failure?.error.message).toBe('job deadline exceeded');
    expect(result.completed).toBe(false);
    expect(result.saved).toBeUndefined();
    expect(result.stages).toEqual(STEP_ORDER.slice(0, deadline === 'groq' ? 3 : 4));
  });
}

test('a busyness deadline leaves the already published verified locations intact', async () => {
  const fixture = pipelineFixtures[1]!;
  const result = await replay({ ...fixture, deadline: 'busyness' });
  expect(result.canceledRequest).toBe(true);
  expect(result.enrichmentFailure).toHaveProperty('message', 'job deadline exceeded');
  expect(result.completed).toBe(true);
  expect(result.failure).toBeUndefined();
  expect(result.saved).toEqual(result.atPublication!);
  expect(result.saved!.every((place) => place.busyness === null)).toBe(true);
  expect(scorePipeline(result.saved!, fixture.expected)).toMatchObject({ locationHits: 1, wrongLocation: 0, subjectRecall: 1 });
});

for (const fixture of [pipelineFixtures[1]!, pipelineFixtures[2]!]) {
  test(`Instagram time to useful locations: ${fixture.id}`, async () => {
    const slowMs = 150;
    const blocking = await replay(fixture, { blocking: true, slowMs });
    const deferred = await replay(fixture, { slowMs });
    expect(blocking.completed && deferred.completed).toBe(true);
    expect(deferred.atPublication).toHaveLength(fixture.expected.length);
    expect(deferred.atPublication!.every((place) => place.busyness === null)).toBe(true);
    expect(deferred.saved).toEqual(blocking.saved!);
    expect(deferred.calls).toEqual(blocking.calls);
    expect(deferred.timeToPublication).toBeLessThan(blocking.timeToPublication);
    expect(blocking.timeToPublication).toBeGreaterThanOrEqual(slowMs - 5);
    console.log(`[ig-publication-eval] ${fixture.id}: blocking=${blocking.timeToPublication.toFixed(1)}ms deferred=${deferred.timeToPublication.toFixed(1)}ms`);
  });
}

test('scorecard catches hallucinations, wrong branch and city, duplicates and missing subjects', async () => {
  const fixture = pipelineFixtures[1]!;
  const { saved } = await replay(fixture);
  const [place] = saved!;
  expect(scorePipeline([], fixture.expected).subjectRecall).toBe(0);
  expect(scorePipeline([], []).correctEmpty).toBe(true);
  expect(scorePipeline([place!], []).correctEmpty).toBe(false);
  expect(scorePipeline([{ ...place!, lat: place!.lat! + 0.05 }], fixture.expected).wrongLocation).toBe(1);
  expect(scorePipeline([{ ...place!, city: 'Porto' }], fixture.expected).wrongLocation).toBe(1);
  expect(scorePipeline([place!, place!], fixture.expected)).toMatchObject({ unexpected: 1, subjectPrecision: 0.5 });
});
