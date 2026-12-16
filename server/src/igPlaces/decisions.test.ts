import { describe, expect, mock, test } from 'bun:test';
import { createDecisionDisputeResolver, createVenuePresenceGate } from './decisions';
import type { DisputeResolver } from './geocode';

const disputeInput = {
  name: 'Cafe Onion Seongsu',
  nameRomanized: '어니언 성수',
  city: 'Seoul',
  addressHint: '8 Achasan-ro 9-gil',
  category: 'cafe',
  google: { source: 'google' as const, name: 'Cafe Onion Seongsu', address: '8 Achasan-ro 9-gil, Seoul', lat: 37.5447, lng: 127.0581 },
  kakao: { source: 'kakao' as const, name: '어니언 안국', address: '서울 종로구 계동길 5', lat: 37.5779, lng: 126.9866 },
};

function decisionResponse(id: string, choice: string, probabilities: Record<string, number>) {
  return new Response(JSON.stringify({
    answers: { [id]: { type: 'choice', choice, probabilities } },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('createDecisionDisputeResolver', () => {
  test('resolves google directly at >= 0.90 confidence without calling fallback', async () => {
    const fallback = mock(async () => null) as unknown as DisputeResolver;
    const fetchImpl = mock(async () =>
      decisionResponse('pick', 'google', { google: 0.96, kakao: 0.02, neither: 0.02 }),
    ) as unknown as typeof fetch;

    const resolve = createDecisionDisputeResolver('key', fallback, fetchImpl);
    const out = await resolve(disputeInput);

    expect(out).toEqual({
      name: disputeInput.google.name,
      address: disputeInput.google.address,
      lat: disputeInput.google.lat,
      lng: disputeInput.google.lng,
      confidence: 0.96,
      chose: 'google',
    });
    expect(fallback).not.toHaveBeenCalled();
  });

  test('resolves kakao directly at >= 0.90 confidence without calling fallback', async () => {
    const fallback = mock(async () => null) as unknown as DisputeResolver;
    const fetchImpl = mock(async () =>
      decisionResponse('pick', 'kakao', { google: 0.03, kakao: 0.94, neither: 0.03 }),
    ) as unknown as typeof fetch;

    const resolve = createDecisionDisputeResolver('key', fallback, fetchImpl);
    const out = await resolve(disputeInput);

    expect(out).toEqual({
      name: disputeInput.kakao.name,
      address: disputeInput.kakao.address,
      lat: disputeInput.kakao.lat,
      lng: disputeInput.kakao.lng,
      confidence: 0.94,
      chose: 'kakao',
    });
    expect(fallback).not.toHaveBeenCalled();
  });

  test('defers to fallback when Decision 2 chooses neither or probability < 0.90', async () => {
    const mapsAnswer = { name: 'Cafe Onion', address: '8 Achasan-ro', lat: 37.54, lng: 127.05, confidence: 0.95, chose: 'gemini-new' as const };
    const fallback = mock(async () => mapsAnswer);

    const neitherFetch = mock(async () =>
      decisionResponse('pick', 'neither', { google: 0.05, kakao: 0.05, neither: 0.90 }),
    ) as unknown as typeof fetch;
    expect(await createDecisionDisputeResolver('key', fallback, neitherFetch)(disputeInput)).toEqual(mapsAnswer);

    const lowConfFetch = mock(async () =>
      decisionResponse('pick', 'google', { google: 0.82, kakao: 0.10, neither: 0.08 }),
    ) as unknown as typeof fetch;
    expect(await createDecisionDisputeResolver('key', fallback, lowConfFetch)(disputeInput)).toEqual(mapsAnswer);
    expect(fallback).toHaveBeenCalledTimes(2);
  });

  test('defers to fallback on Decision 2 failure and when one candidate is missing', async () => {
    const mapsAnswer = { name: 'Cafe Onion', address: '8 Achasan-ro', lat: 37.54, lng: 127.05, confidence: 0.9, chose: 'google' as const };
    const fallback = mock(async () => mapsAnswer);
    const failingFetch = mock(async () => new Response('err', { status: 503 })) as unknown as typeof fetch;

    expect(await createDecisionDisputeResolver('key', fallback, failingFetch)(disputeInput)).toEqual(mapsAnswer);

    const unusedFetch = mock(async () => { throw new Error('should not call'); }) as unknown as typeof fetch;
    expect(await createDecisionDisputeResolver('key', fallback, unusedFetch)({ ...disputeInput, kakao: undefined })).toEqual(mapsAnswer);
    expect(unusedFetch).not.toHaveBeenCalled();
  });

  test('respects caller AbortSignal', async () => {
    const fallback = mock(async () => null);
    const fetchImpl = mock(async () => new Response('err', { status: 500 })) as unknown as typeof fetch;
    const ctrl = new AbortController();
    ctrl.abort(new Error('cancelled'));

    await expect(createDecisionDisputeResolver('key', fallback, fetchImpl)(disputeInput, ctrl.signal))
      .rejects.toThrow('cancelled');
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe('createVenuePresenceGate', () => {
  const baseBundle = { caption: 'Wait till the end for my favorite spot!', hashtags: [], mentions: [] };

  test('returns false without an API call when the bundle has no text', async () => {
    const fetchImpl = mock(async () => { throw new Error('should not call'); }) as unknown as typeof fetch;
    const gate = createVenuePresenceGate('key', fetchImpl);

    expect(await gate({ caption: '   ', hashtags: [], mentions: [] })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('fails open (true) without an API call when any field exceeds the gate cap', async () => {
    const fetchImpl = mock(async () => { throw new Error('should not call'); }) as unknown as typeof fetch;
    const gate = createVenuePresenceGate('key', fetchImpl);

    expect(await gate({ caption: 'vlog', transcript: 'a'.repeat(4_001), hashtags: [], mentions: [] })).toBe(true);
    expect(await gate({ caption: 'vlog', ocr: 'b'.repeat(2_001), hashtags: [], mentions: [] })).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('returns false when Decision 2 says no_place with probability >= 0.90', async () => {
    const fetchImpl = mock(async () =>
      decisionResponse('venue', 'no_place', { has_place: 0.02, no_place: 0.98 }),
    ) as unknown as typeof fetch;

    expect(await createVenuePresenceGate('key', fetchImpl)(baseBundle)).toBe(false);
  });

  test('returns true when Decision 2 says has_place or no_place below 0.90', async () => {
    const hasPlace = mock(async () =>
      decisionResponse('venue', 'has_place', { has_place: 0.97, no_place: 0.03 }),
    ) as unknown as typeof fetch;
    expect(await createVenuePresenceGate('key', hasPlace)(baseBundle)).toBe(true);

    const lowConf = mock(async () =>
      decisionResponse('venue', 'no_place', { has_place: 0.15, no_place: 0.85 }),
    ) as unknown as typeof fetch;
    expect(await createVenuePresenceGate('key', lowConf)(baseBundle)).toBe(true);
  });

  test('fails open (true) on API errors and rethrows on caller abort', async () => {
    const failing = mock(async () => new Response('err', { status: 500 })) as unknown as typeof fetch;
    expect(await createVenuePresenceGate('key', failing)(baseBundle)).toBe(true);

    const ctrl = new AbortController();
    ctrl.abort(new Error('stopped'));
    await expect(createVenuePresenceGate('key', failing)(baseBundle, ctrl.signal)).rejects.toThrow('stopped');
  });
});
