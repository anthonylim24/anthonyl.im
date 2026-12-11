import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import Groq from 'groq-sdk';
import { createExtractor } from '../extractPlaces';
import { createGeminiExtractor, createGeminiPlaceResolver, IG_GEMINI_MODEL } from '../gemini';
import { createGeocoder, realGoogleLookup, realKakaoLookup } from '../geocode';
import { mostConfident, type ExtractionBundle, type LocationTag } from '../types';
import { scoreFixture, type ExpectedPlace } from './score';

interface Evidence {
  caption: string;
  locationTag?: LocationTag;
  transcript?: string;
  ocr?: string;
  comments?: string;
}

const flags = process.argv.slice(2);
const flag = (name: string) => flags.find((value) => value.startsWith(`${name}=`))?.slice(name.length + 1);

function requiredKey(name: string) {
  const key = process.env[name]?.trim();
  if (!key) throw new Error(`${name} required`);
  return key;
}

async function main() {
  if (!flags.includes('--live')) throw new Error('Opt in to paid API calls with --live');
  const pipeline = flag('--pipeline') ?? 'gemini';
  if (pipeline !== 'gemini' && pipeline !== 'groq') throw new Error('--pipeline must be gemini or groq');
  const samples = Number(flag('--samples') ?? '1');
  if (!Number.isSafeInteger(samples) || samples < 1 || samples > 3) throw new Error('--samples must be 1..3');
  const key = requiredKey(pipeline === 'gemini' ? 'GEMINI_API_KEY' : 'GROQ_API_KEY');
  const maps = requiredKey('GOOGLE_MAPS_API_KEY');
  const kakao = process.env.KAKAO_REST_API_KEY?.trim();
  const dir = flag('--fixtures') ?? join(import.meta.dir, 'fixtures');
  const names = (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  if (names.length < 1 || names.length > 20) throw new Error('Supply 1..20 labeled fixtures');
  const fixtures = await Promise.all(names.map(async (fixture) => ({
    fixture,
    evidence: JSON.parse(await readFile(join(dir, fixture, 'input.json'), 'utf8')) as Evidence,
    labels: (JSON.parse(await readFile(join(dir, fixture, 'expected.json'), 'utf8')) as { places: ExpectedPlace[] }).places,
  })));

  const gemini = pipeline === 'gemini' ? createGeminiExtractor({ apiKey: key }) : null;
  const groq = pipeline === 'groq' ? createExtractor({ groq: new Groq({ apiKey: key, maxRetries: 0 }) }) : null;
  const geocode = createGeocoder({
    googleLookup: realGoogleLookup(maps),
    kakaoLookup: kakao ? realKakaoLookup(kakao) : async () => null,
    resolveDispute: gemini ? createGeminiPlaceResolver({ apiKey: key }) : undefined,
  });
  const rows: Array<ReturnType<typeof scoreFixture> & { fixture: string; sample: number; extractionMs: number; totalMs: number }> = [];
  for (const { fixture, evidence, labels } of fixtures) {
    const { caption, transcript, ocr, comments, locationTag } = evidence;
    if (typeof caption !== 'string' || !Array.isArray(labels)) throw new Error('Invalid labeled fixture');
    const bundle: ExtractionBundle = {
      caption, transcript, ocr, comments, locationTagName: locationTag?.name,
      hashtags: [...caption.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]!),
      mentions: [...caption.matchAll(/@([a-zA-Z0-9_.]+)/g)].map((m) => m[1]!),
    };
    for (let sample = 1; sample <= samples; sample++) {
      const signal = AbortSignal.timeout(120_000);
      const start = performance.now();
      const places = mostConfident(gemini ? await gemini(bundle, signal) : await groq!(bundle, { signal }));
      const extractionMs = Math.round(performance.now() - start);
      const enriched = [];
      for (const place of places) enriched.push(await geocode(place, locationTag, { signal }));
      rows.push({ fixture, sample, extractionMs, totalMs: Math.round(performance.now() - start), ...scoreFixture(enriched, labels) });
    }
  }
  const summary = (metric: 'totalMs' | 'extractionMs') => {
    const times = rows.map((row) => row[metric]).sort((a, b) => a - b);
    const percentile = (p: number) => times[Math.ceil(times.length * p) - 1];
    return { n: times.length, p50: percentile(0.5), p95: percentile(0.95) };
  };
  const mean = (metric: 'extPrecision' | 'extRecall' | 'catAccuracy' | 'geoAccuracy') =>
    rows.reduce((total, row) => total + row[metric], 0) / rows.length;
  console.log(JSON.stringify({
    schemaVersion: 1,
    suite: 'instagram-captured-evidence',
    pipeline,
    requestedModel: gemini ? IG_GEMINI_MODEL : 'openai/gpt-oss-120b',
    fixtureRevision: createHash('sha256').update(JSON.stringify(fixtures)).digest('hex'),
    fixtureCount: fixtures.length, samples, kakao: Boolean(kakao),
    quality: { precision: mean('extPrecision'), recall: mean('extRecall'), category: mean('catAccuracy'), geo100m: mean('geoAccuracy') },
    latencyMs: { extraction: summary('extractionMs'), total: summary('totalMs') },
    rows,
  }, null, 2));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : 'Live eval failed');
  process.exitCode = 1;
});
