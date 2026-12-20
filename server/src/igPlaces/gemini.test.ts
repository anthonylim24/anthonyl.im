import { test, expect, describe, mock } from 'bun:test';
import {
  createGeminiCarouselAnalyzer,
  createGeminiExtractor,
  createGeminiPlaceResolver,
  createGeminiVideoAnalyzer,
  createGeminiVideoTranscriber,
  fetchGeminiModel,
  GEMINI_BASE,
  GEMINI_FALLBACK_MODEL,
  GEMINI_MODEL,
  geminiThinking,
  IG_MAX_OUTPUT_TOKENS,
  jsonObjectIn,
  MAX_REPLY_CHARS,
  parseAnalyzerOutput,
  parseGeminiPlaces,
  resetGeminiModelFallback,
} from './gemini';
import { MAX_PLACES_PER_POST, type ExtractionBundle } from './types';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const baseBundle: ExtractionBundle = {
  caption: 'Hannam-dong Hanbang Tongdak — best chicken in Seoul',
  hashtags: [],
  mentions: [],
};

function mockFetch(handlers: Array<{ url: RegExp; response: () => Response }>) {
  return mock(async (input: string | URL | Request) => {
    const url = input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url;
    for (const h of handlers) {
      if (h.url.test(url)) return h.response();
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
}

describe('fetchGeminiModel', () => {
  const url = `${GEMINI_BASE}/models/${GEMINI_MODEL}:generateContent`;

  test('steps down to the previous model when the primary is unavailable, and stays there', async () => {
    resetGeminiModelFallback();
    const seen: string[] = [];
    const f = (async (input: string | URL | Request) => {
      const u = String(input);
      seen.push(u);
      return u.includes(`/models/${GEMINI_MODEL}:`)
        ? new Response(JSON.stringify({ error: { message: `models/${GEMINI_MODEL} is not found for API version v1beta` } }), { status: 404 })
        : new Response('{}', { status: 200 });
    }) as typeof fetch;
    try {
      expect((await fetchGeminiModel(f, url, {})).status).toBe(200);
      expect((await fetchGeminiModel(f, url, {})).status).toBe(200);
      expect(seen).toHaveLength(3);
      expect(seen[1]).toContain(`/models/${GEMINI_FALLBACK_MODEL}:`);
      expect(seen[2]).toContain(`/models/${GEMINI_FALLBACK_MODEL}:`);
    } finally {
      resetGeminiModelFallback();
    }
  });

  test('a bad request is not mistaken for a missing model', async () => {
    resetGeminiModelFallback();
    let calls = 0;
    const f = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: { message: 'Invalid JSON payload received.' } }), { status: 400 });
    }) as unknown as typeof fetch;
    expect((await fetchGeminiModel(f, url, {})).status).toBe(400);
    expect(calls).toBe(1);
  });
});

describe('geminiThinking', () => {
  test('uses minimal on flash-lite and helium models and remaps minimal → low on models that reject it', () => {
    expect(geminiThinking('minimal', 'gemini-3.5-flash-lite')).toEqual({ thinkingLevel: 'minimal' })
    expect(geminiThinking('minimal', 'gemini-4-helium')).toEqual({ thinkingLevel: 'minimal' })
    expect(geminiThinking('minimal', 'gemini-4-hydrogen')).toEqual({ thinkingLevel: 'low' })
    expect(geminiThinking('minimal', 'gemini-4-neon')).toEqual({ thinkingLevel: 'low' })
    expect(geminiThinking('low', 'gemini-3.5-flash-lite')).toEqual({ thinkingLevel: 'low' })
    expect(geminiThinking('medium', 'gemini-3.5-flash-lite')).toEqual({ thinkingLevel: 'medium' })
    expect(geminiThinking('high', 'gemini-3.5-flash-lite')).toEqual({ thinkingLevel: 'high' })
  })
})

describe('createGeminiExtractor', () => {
  test('parses JSON-fenced output into VotedPlace[]', async () => {
    const responseBody = {
      candidates: [{
        content: {
          parts: [{
            text: '```json\n{"places":[{"name":"Cafe Onion","name_romanized":"어니언","city":"Seoul","address":null,"category":"cafe","confidence":0.95,"is_subject":true,"supporting_quote":"Cafe Onion","signal_source":"caption"}]}\n```',
          }],
        },
      }],
    };
    const fetch = mockFetch([{
      url: /generateContent$/,
      response: () => new Response(JSON.stringify(responseBody), { status: 200 }),
    }]) as unknown as typeof globalThis.fetch;

    const extract = createGeminiExtractor({ apiKey: 'k', fetch });
    const out = await extract(baseBundle);
    expect(out.length).toBe(1);
    expect(out[0].name).toBe('Cafe Onion');
    expect(out[0].confidence_band).toBe('high');
    expect(out[0].vote_count).toBe(1);
    expect(out[0].category).toBe('cafe');
  });

  test('handles unfenced JSON output', async () => {
    const fetch = mockFetch([{
      url: /generateContent$/,
      response: () => new Response(JSON.stringify({
        candidates: [{
          content: { parts: [{ text: '{"places":[{"name":"X","confidence":0.7,"category":"bar","is_subject":false}]}' }] },
        }],
      }), { status: 200 }),
    }]) as unknown as typeof globalThis.fetch;
    const extract = createGeminiExtractor({ apiKey: 'k', fetch });
    const out = await extract(baseBundle);
    expect(out[0].name).toBe('X');
    expect(out[0].confidence_band).toBe('medium');
  });

  test('returns [] when Gemini returns non-JSON text', async () => {
    const fetch = mockFetch([{
      url: /generateContent$/,
      response: () => new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'No places found.' }] } }],
      }), { status: 200 }),
    }]) as unknown as typeof globalThis.fetch;
    const extract = createGeminiExtractor({ apiKey: 'k', fetch });
    const out = await extract(baseBundle);
    expect(out).toEqual([]);
  });

  test('cleans each place the model wrote, and one bad entry drops only itself', async () => {
    const places = [
      {
        name: 'X'.repeat(5000), city: { nested: true }, address: 12345, confidence: 95,
        supporting_quote: ['a'], name_romanized: 7, is_subject: 'false', category: 'bakery',
      },
      null, 'Cafe Onion', { name: '   ' }, { name: 42 }, { city: 'Seoul' },
      { name: '  Good Cafe ', confidence: 'high', signal_source: 'image' },
    ];
    const fetch = mockFetch([{
      url: /generateContent$/,
      response: () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ places }) }] } }] })),
    }]) as unknown as typeof globalThis.fetch;
    const out = await createGeminiExtractor({ apiKey: 'k', fetch })(baseBundle);
    expect(out.map((p) => p.name)).toEqual(['X'.repeat(200), 'Good Cafe']);
    expect(out[0]).toMatchObject({
      name_romanized: '7', city: null, address: '12345', category: 'cafe', confidence: 1,
      confidence_band: 'high', is_subject: false, supporting_quote: '', signal_source: 'caption', vote_count: 1,
    });
    expect(out[1]).toMatchObject({ confidence: 0.9, confidence_band: 'high', signal_source: 'ocr', city: null, address: null });
  });

  test('a places field that is not a list reads as no places', async () => {
    const fetch = mockFetch([{
      url: /generateContent$/,
      response: () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"places":{"name":"Cafe"}}' }] } }] })),
    }]) as unknown as typeof globalThis.fetch;
    expect(await createGeminiExtractor({ apiKey: 'k', fetch })(baseBundle)).toEqual([]);
  });

  test('429 throws RetryableError', async () => {
    const fetch = mockFetch([{
      url: /generateContent$/,
      response: () => new Response('rate limit', { status: 429 }),
    }]) as unknown as typeof globalThis.fetch;
    const extract = createGeminiExtractor({ apiKey: 'k', fetch });
    await expect(extract(baseBundle)).rejects.toThrow(/rate-limited/);
  });

  test('transient 500 → retries once and succeeds on the 2nd attempt', async () => {
    let calls = 0;
    const okResponse = {
      candidates: [{ content: { parts: [{ text: '{"places":[{"name":"X","confidence":0.9,"category":"cafe","is_subject":true}]}' }] } }],
    };
    const fetch = mock(async () => {
      calls++;
      if (calls === 1) return new Response(JSON.stringify({ error: { code: 500, message: 'Internal error encountered.' } }), { status: 500 });
      return new Response(JSON.stringify(okResponse), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const extract = createGeminiExtractor({ apiKey: 'k', fetch });
    const out = await extract(baseBundle);
    expect(calls).toBe(2);
    expect(out.length).toBe(1);
  });

  test('persistent 500 → throws after retry exhausts', async () => {
    let calls = 0;
    const fetch = mock(async () => {
      calls++;
      return new Response(JSON.stringify({ error: { code: 500 } }), { status: 500 });
    }) as unknown as typeof globalThis.fetch;
    const extract = createGeminiExtractor({ apiKey: 'k', fetch });
    await expect(extract(baseBundle)).rejects.toThrow(/gemini extract 500/);
    expect(calls).toBe(2);
  });

  test('uses google maps grounding tool in request', async () => {
    let captured: any = null;
    const fetch = mock(async (_input: string, init: RequestInit) => {
      captured = JSON.parse(init.body as string);
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: '{"places":[]}' }] } }],
      }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const extract = createGeminiExtractor({ apiKey: 'k', fetch });
    await extract(baseBundle);
    expect(captured.tools).toEqual([{ googleMaps: {} }]);
    expect(captured.generationConfig.thinkingConfig).toBeDefined();
  });
});

describe('createGeminiPlaceResolver', () => {
  function resolverAnswering(reply: Record<string, unknown>) {
    const prompts: string[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      prompts.push(JSON.parse(String(init.body)).contents[0].parts[0].text);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }));
    }) as unknown as typeof globalThis.fetch;
    return { resolve: createGeminiPlaceResolver({ apiKey: 'k', fetch }), prompts };
  }

  test('a place outside Korea is resolved where it is', async () => {
    const { resolve, prompts } = resolverAnswering({
      name: 'Time Out Market Lisboa', address: 'Av. 24 de Julho 49, Lisboa', lat: 38.7069, lng: -9.1459, confidence: 0.97, chose: 'google',
    });
    const out = await resolve({ name: 'Time Out Market', city: 'Lisbon' });
    expect(out).toMatchObject({ name: 'Time Out Market Lisboa', lat: 38.7069, lng: -9.1459, chose: 'google' });
    expect(prompts[0]).not.toContain('Korea');
  });

  test('a Korean place is described as one and must resolve inside Korea', async () => {
    const { resolve, prompts } = resolverAnswering({
      name: 'Onion', address: 'Shibuya, Tokyo', lat: 35.66, lng: 139.7, confidence: 0.9, chose: 'gemini-new',
    });
    expect(await resolve({ name: 'Cafe Onion', nameRomanized: '어니언', city: 'Seoul' })).toBeNull();
    expect(prompts[0]).toContain('South Korea');
  });

  test('coordinates must be numbers on the globe', async () => {
    for (const [lat, lng] of [[null, null], ['', ''], [true, false], [91, 10], [10, -181], ['38.7', 'west']]) {
      const { resolve } = resolverAnswering({ name: 'Somewhere', address: 'A street', lat, lng, confidence: 0.9, chose: 'gemini-new' });
      expect(await resolve({ name: 'Somewhere', city: 'Lisbon' })).toBeNull();
    }
    const { resolve } = resolverAnswering({ name: 'Somewhere', address: 'A street', lat: '38.7', lng: '-9.1', confidence: 0.9, chose: 'gemini-new' });
    expect(await resolve({ name: 'Somewhere', city: 'Lisbon' })).toMatchObject({ lat: 38.7, lng: -9.1 });
  });
});

describe('createGeminiVideoTranscriber', () => {
  test('uploads file → polls → transcribes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gemini-test-'));
    const path = join(dir, 'video.mp4');
    await writeFile(path, new Uint8Array(1024));

    try {
      let pollCount = 0;
      const fetch = mock(async (input: string, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : (input as Request).url;
        if (url.endsWith('/upload/v1beta/files') && init?.method === 'POST') {
          // init: resumable upload
          return new Response(null, {
            status: 200,
            headers: { 'x-goog-upload-url': 'https://upload.example/u1' },
          });
        }
        if (url === 'https://upload.example/u1') {
          // upload bytes
          return new Response(JSON.stringify({
            file: { name: 'files/abc', uri: 'gs://files/abc', state: 'PROCESSING' },
          }), { status: 200 });
        }
        if (url.endsWith('/files/abc')) {
          pollCount++;
          // First poll: still processing; second: ACTIVE
          return new Response(JSON.stringify({ state: pollCount > 1 ? 'ACTIVE' : 'PROCESSING' }), { status: 200 });
        }
        if (url.endsWith(':generateContent')) {
          return new Response(JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'spoken transcript here.' }] } }],
          }), { status: 200 });
        }
        throw new Error(`unexpected: ${url}`);
      }) as unknown as typeof globalThis.fetch;

      const transcriber = createGeminiVideoTranscriber({ apiKey: 'k', fetch });
      const result = await transcriber(path);
      expect(result).toBe('spoken transcript here.');
      expect(pollCount).toBeGreaterThanOrEqual(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('analyzer: returns transcript + ocrText + places in one call', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gemini-test-'));
    const path = join(dir, 'video.mp4');
    await writeFile(path, new Uint8Array(128));
    try {
      const analyzerResponse = {
        transcript: 'Hannam-dong Hanbang Tongdak — best chicken in Seoul.',
        ocrText: '한남동한방통닭\n12 Daesagwan-ro 34-gil',
        places: [{
          name: 'Hanbang Tongdak',
          name_romanized: '한남동한방통닭',
          city: 'Seoul',
          address: '12 Daesagwan-ro 34-gil, Yongsan District, Seoul',
          category: 'restaurant',
          confidence: 0.95,
          is_subject: true,
          supporting_quote: '한남동한방통닭',
          signal_source: 'caption',
        }],
      };
      let capturedBody: any = null;
      const fetch = mock(async (input: string, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : (input as Request).url;
        if (url.endsWith('/upload/v1beta/files') && init?.method === 'POST') {
          return new Response(null, { status: 200, headers: { 'x-goog-upload-url': 'https://upload.example/u3' } });
        }
        if (url === 'https://upload.example/u3') {
          return new Response(JSON.stringify({ file: { name: 'files/y', uri: 'gs://y', state: 'ACTIVE' } }), { status: 200 });
        }
        if (url.endsWith(':generateContent')) {
          if (init?.body) capturedBody = JSON.parse(init.body as string);
          return new Response(JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(analyzerResponse) }] } }],
          }), { status: 200 });
        }
        throw new Error(`unexpected: ${url}`);
      }) as unknown as typeof globalThis.fetch;

      const analyze = createGeminiVideoAnalyzer({ apiKey: 'k', fetch });
      const post = { shortcode: 'abc', url: 'https://x', caption: 'cap', mediaItems: [{ type: 'video' as const, url: 'x' }], source: 'bright-data' as const };
      const result = await analyze(post, path);
      expect(result.transcript).toContain('Hannam-dong');
      expect(result.ocrText).toContain('한남동한방통닭');
      expect(result.places.length).toBe(1);
      expect(result.places[0].confidence_band).toBe('high');
      // Maps grounding tool MUST be enabled
      expect(capturedBody.tools).toEqual([{ googleMaps: {} }]);
      expect(capturedBody.generationConfig.maxOutputTokens).toBe(IG_MAX_OUTPUT_TOKENS.analyzer);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('analyzer: cleans its places like the text extractor, keeping its own default source', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gemini-test-'));
    const path = join(dir, 'video.mp4');
    await writeFile(path, new Uint8Array(64));
    try {
      const reply = { transcript: 7, ocrText: 'menu', places: [null, { name: ' Tak ', confidence: -3, city: ['Seoul'] }] };
      const fetch = (async (input: string, init?: RequestInit) => {
        if (input.endsWith('/upload/v1beta/files') && init?.method === 'POST') {
          return new Response(null, { status: 200, headers: { 'x-goog-upload-url': 'https://upload.example/u5' } });
        }
        if (input === 'https://upload.example/u5') {
          return new Response(JSON.stringify({ file: { name: 'files/w', uri: 'gs://w', state: 'ACTIVE' } }), { status: 200 });
        }
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }));
      }) as unknown as typeof globalThis.fetch;
      const analyze = createGeminiVideoAnalyzer({ apiKey: 'k', fetch });
      const post = { shortcode: 'abc', url: 'https://x', caption: '', mediaItems: [{ type: 'video' as const, url: 'x' }], source: 'bright-data' as const, raw: {} };
      const result = await analyze(post, path);
      expect(result.transcript).toBe('');
      expect(result.places).toHaveLength(1);
      expect(result.places[0]).toMatchObject({
        name: 'Tak', city: null, confidence: 0, confidence_band: 'low', signal_source: 'transcript',
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('analyzer: a reply cut off at the output cap rejects, so the media fallback runs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gemini-test-'));
    const path = join(dir, 'video.mp4');
    await writeFile(path, new Uint8Array(64));
    try {
      const fetch = mock(async (input: string, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : (input as Request).url;
        if (url.endsWith('/upload/v1beta/files') && init?.method === 'POST') {
          return new Response(null, { status: 200, headers: { 'x-goog-upload-url': 'https://upload.example/u5' } });
        }
        if (url === 'https://upload.example/u5') {
          return new Response(JSON.stringify({ file: { name: 'files/c', uri: 'gs://c', state: 'ACTIVE' } }), { status: 200 });
        }
        if (url.endsWith(':generateContent')) {
          return new Response(JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"transcript": "so we went to' }] }, finishReason: 'MAX_TOKENS' }],
          }), { status: 200 });
        }
        throw new Error(`unexpected: ${url}`);
      }) as unknown as typeof globalThis.fetch;
      const post = { shortcode: 'abc', url: 'https://x', caption: '', mediaItems: [{ type: 'video' as const, url: 'x' }], source: 'bright-data' as const };
      await expect(createGeminiVideoAnalyzer({ apiKey: 'k', fetch })(post, path)).rejects.toThrow(/output cap/);
      await expect(createGeminiCarouselAnalyzer({ apiKey: 'k', fetch })(post, [path])).rejects.toThrow(/output cap/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('analyzer: returns empty result if Gemini output is non-JSON', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gemini-test-'));
    const path = join(dir, 'video.mp4');
    await writeFile(path, new Uint8Array(64));
    try {
      const fetch = mock(async (input: string, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : (input as Request).url;
        if (url.endsWith('/upload/v1beta/files') && init?.method === 'POST') {
          return new Response(null, { status: 200, headers: { 'x-goog-upload-url': 'https://upload.example/u4' } });
        }
        if (url === 'https://upload.example/u4') {
          return new Response(JSON.stringify({ file: { name: 'files/z', uri: 'gs://z', state: 'ACTIVE' } }), { status: 200 });
        }
        if (url.endsWith(':generateContent')) {
          return new Response(JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'no JSON here' }] } }],
          }), { status: 200 });
        }
        throw new Error(`unexpected: ${url}`);
      }) as unknown as typeof globalThis.fetch;
      const analyze = createGeminiVideoAnalyzer({ apiKey: 'k', fetch });
      const post = { shortcode: 'abc', url: 'https://x', caption: '', mediaItems: [{ type: 'video' as const, url: 'x' }], source: 'bright-data' as const };
      const result = await analyze(post, path);
      expect(result.places).toEqual([]);
      expect(result.transcript).toBe('');
      expect(result.ocrText).toBe('');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('429 on generation throws RetryableError', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gemini-test-'));
    const path = join(dir, 'video.mp4');
    await writeFile(path, new Uint8Array(64));
    try {
      const fetch = mock(async (input: string, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : (input as Request).url;
        if (url.endsWith('/upload/v1beta/files') && init?.method === 'POST') {
          return new Response(null, { status: 200, headers: { 'x-goog-upload-url': 'https://upload.example/u2' } });
        }
        if (url === 'https://upload.example/u2') {
          return new Response(JSON.stringify({ file: { name: 'files/x', uri: 'gs://x', state: 'ACTIVE' } }), { status: 200 });
        }
        if (url.endsWith(':generateContent')) {
          return new Response('rate limited', { status: 429 });
        }
        throw new Error(`unexpected: ${url}`);
      }) as unknown as typeof globalThis.fetch;
      const transcriber = createGeminiVideoTranscriber({ apiKey: 'k', fetch });
      await expect(transcriber(path)).rejects.toThrow(/rate-limited/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('a job canceled while a transient 5xx waits to retry stops at once, with no second call', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gemini-test-'));
    const path = join(dir, 'video.mp4');
    await writeFile(path, new Uint8Array(64));
    try {
      let generations = 0;
      const fetch = mock(async (input: string, init?: RequestInit) => {
        if (input.endsWith('/upload/v1beta/files') && init?.method === 'POST') {
          return new Response(null, { status: 200, headers: { 'x-goog-upload-url': 'https://upload.example/u6' } });
        }
        if (input === 'https://upload.example/u6') {
          return new Response(JSON.stringify({ file: { name: 'files/x', uri: 'gs://x', state: 'ACTIVE' } }), { status: 200 });
        }
        if (input.endsWith(':generateContent')) {
          generations++;
          return new Response('{"error":{"code":503}}', { status: 503 });
        }
        throw new Error(`unexpected: ${input}`);
      }) as unknown as typeof globalThis.fetch;
      const job = new AbortController();
      const started = performance.now();
      const running = createGeminiVideoTranscriber({ apiKey: 'k', fetch })(path, job.signal);
      setTimeout(() => job.abort(new Error('job timed out')), 30);
      await expect(running).rejects.toThrow(/timed out/);
      expect(performance.now() - started).toBeLessThan(500);
      expect(generations).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('Gemini answer text', () => {
  test('the model\'s thought parts are never read as its answer', async () => {
    const fetch = mockFetch([{
      url: /generateContent$/,
      response: () => new Response(JSON.stringify({
        candidates: [{ content: { parts: [
          { thought: true, text: 'Draft: {"places":[{"name":"Scratch Pad","confidence":0.9}]}' },
          { text: '{"places":[{"name":"Real Cafe","confidence":0.9,"category":"cafe"}]}' },
        ] } }],
      })),
    }]) as unknown as typeof globalThis.fetch;
    const out = await createGeminiExtractor({ apiKey: 'k', fetch })(baseBundle);
    expect(out.map((p) => p.name)).toEqual(['Real Cafe']);
  });
});

describe('the importer model', () => {
  const { fetchImporterModel, resetImporterModelFallback, IG_GEMINI_MODEL: IMPORTER, GEMINI_MODEL: APP } = require('./gemini') as typeof import('./gemini');
  const ok = () => Response.json({ candidates: [{ content: { parts: [{ text: 'fine' }] } }] });
  const modelOf = (url: unknown) => /models\/([\w.-]+):/.exec(String(url))?.[1];

  /** Answers the importer model with `refusal()` and the app model with 200; records who was asked. */
  function fake(refusal: () => Response) {
    const asked: Array<string | undefined> = [];
    const f = (async (url: unknown) => {
      asked.push(modelOf(url));
      return modelOf(url) === IMPORTER ? refusal() : ok();
    }) as unknown as typeof fetch;
    return { asked, f };
  }

  const FALLBACK = 'gemini-3.1-flash-lite';

  test('is Gemini 3.5 Flash Lite with a distinct fallback model', () => {
    expect(IMPORTER).toBe('gemini-3.5-flash-lite');
    expect(FALLBACK).not.toBe(IMPORTER);
  });

  test('every importer reader asks it first', async () => {
    resetImporterModelFallback();
    const { asked, f } = fake(ok);
    await createGeminiExtractor({ apiKey: 'k', fetch: f })({ caption: 'c', hashtags: [], mentions: [] });
    expect(asked).toEqual([IMPORTER]);
  });

  test('a tool it does not have sends this call and later ones to the fallback model', async () => {
    resetImporterModelFallback();
    const { asked, f } = fake(() => new Response('{"error":{"message":"Google Maps tool is not supported for this model"}}', { status: 400 }));
    expect((await fetchImporterModel(f, IMPORTER, { method: 'POST' })).status).toBe(200);
    expect((await fetchImporterModel(f, IMPORTER, { method: 'POST' })).status).toBe(200);
    expect(asked).toEqual([IMPORTER, FALLBACK, FALLBACK]);
    resetImporterModelFallback();
  });

  test('a request it rejects for another reason is retried on the fallback model once, and it is asked again next time', async () => {
    resetImporterModelFallback();
    const { asked, f } = fake(() => new Response('{"error":{"message":"The video is too long"}}', { status: 400 }));
    await fetchImporterModel(f, IMPORTER, { method: 'POST' });
    await fetchImporterModel(f, IMPORTER, { method: 'POST' });
    expect(asked).toEqual([IMPORTER, FALLBACK, IMPORTER, FALLBACK]);
  });

  test('a rate limit is the caller’s to handle, not a reason to pay for the app model', async () => {
    resetImporterModelFallback();
    const { asked, f } = fake(() => new Response('', { status: 429 }));
    expect((await fetchImporterModel(f, IMPORTER, { method: 'POST' })).status).toBe(429);
    expect(asked).toEqual([IMPORTER]);
  });
});

describe('untrusted reply size', () => {
  const manyPlaces = (n: number) => Array.from({ length: n }, (_, i) => ({
    name: `Place ${i}`, confidence: (i % 100) / 100, category: 'cafe',
  }));

  test('a long run of { with no } is not JSON, and finding that out is fast', () => {
    const reply = '{'.repeat(200_000);
    const started = performance.now();
    expect(jsonObjectIn(reply)).toBeNull();
    expect(parseGeminiPlaces(reply)).toEqual([]);
    expect(parseAnalyzerOutput(reply).places).toEqual([]);
    expect(performance.now() - started).toBeLessThan(50);
  });

  test('the object runs from the first { to the last }, and anything else is null', () => {
    expect(jsonObjectIn('```json\n{"a":{"b":1}}\n```')).toEqual({ a: { b: 1 } });
    expect(jsonObjectIn('} then {')).toBeNull();
    expect(jsonObjectIn('no braces')).toBeNull();
    expect(jsonObjectIn('{not json}')).toBeNull();
  });

  test('a reply over the size cap is not parsed', () => {
    const reply = JSON.stringify({ places: [{ name: 'Cafe', confidence: 0.9 }], pad: 'x'.repeat(MAX_REPLY_CHARS) });
    expect(jsonObjectIn(reply)).toBeNull();
    expect(parseGeminiPlaces(reply)).toEqual([]);
  });

  test('a reply listing 500 places keeps only the most confident, in their order', () => {
    const reply = JSON.stringify({ places: manyPlaces(500) });
    const extracted = parseGeminiPlaces(reply);
    const analyzed = parseAnalyzerOutput(reply).places;
    for (const out of [extracted, analyzed]) {
      expect(out.length).toBe(MAX_PLACES_PER_POST);
      expect(out.every((p) => p.confidence >= 0.95)).toBe(true);
      expect(out.map((p) => p.name)).toEqual(out.map((p) => p.name).sort((a, b) =>
        Number(a.split(' ')[1]) - Number(b.split(' ')[1])));
    }
  });

  test('the text extractor and the resolver cap the model\'s output', async () => {
    const bodies: any[] = [];
    const fetch = mock(async (_input: string, init?: RequestInit) => {
      bodies.push(JSON.parse(init!.body as string));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"places":[]}' }] } }] }));
    }) as unknown as typeof globalThis.fetch;
    await createGeminiExtractor({ apiKey: 'k', fetch })(baseBundle);
    await createGeminiPlaceResolver({ apiKey: 'k', fetch })({ name: 'Cafe' });
    expect(bodies.map((b) => b.generationConfig.maxOutputTokens))
      .toEqual([IG_MAX_OUTPUT_TOKENS.extract, IG_MAX_OUTPUT_TOKENS.resolver]);
  });
});
