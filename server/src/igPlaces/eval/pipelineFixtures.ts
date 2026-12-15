import type { IgPlaceCategory, IgSignalSource } from '../types';

export interface Venue {
  name: string;
  aliases?: readonly string[];
  city: string;
  category: IgPlaceCategory;
  point: readonly [lat: number, lng: number];
}

const venues = {
  pine: { name: '솔빛 다방', aliases: ['Solbit Cafe'], city: 'Seoul', category: 'cafe', point: [37.54, 127.05] },
  harbor: { name: 'Harbor Pearl', city: 'Busan', category: 'restaurant', point: [35.15, 129.12] },
  arch: { name: 'Blue Arch Gallery', city: 'Lisbon', category: 'landmark', point: [38.71, -9.14] },
  mint: { name: 'Mint Ladder', city: 'Lisbon', category: 'cafe', point: [38.72, -9.15] },
} as const satisfies Record<string, Venue>;

export type VenueKey = keyof typeof venues;
export const venue: (key: VenueKey) => Venue = (key) => venues[key];

export interface Label {
  key: VenueKey;
  mention?: true;
  unverified?: true;
}

export interface Reply {
  key: VenueKey;
  quote: string;
  source?: IgSignalSource;
  alias?: true;
  address?: string;
  mention?: true;
}

export interface PipelineFixture {
  id: string;
  caption: string;
  media?: 'video' | 'carousel';
  quick?: true;
  tag?: VenueKey;
  cached?: true;
  speech?: string;
  overlay?: string;
  comment?: string;
  videoReply?: Reply[];
  carouselReply?: Reply[];
  text?: Reply[];
  groq?: Reply[];
  wrongCountryLookup?: true;
  wrongShortcode?: true;
  deadline?: 'gemini' | 'groq' | 'google' | 'busyness';
  expected: Label[];
  calls: Record<string, number>;
}

export const pipelineFixtures: PipelineFixture[] = [
  {
    id: 'tagged-caption', caption: 'Tea at Solbit Cafe in Seoul', quick: true, tag: 'pine',
    text: [{ key: 'pine', quote: 'Solbit Cafe' }], expected: [{ key: 'pine' }],
    calls: { scrape: 1, gemini: 1, busyness: 1 },
  },
  {
    id: 'untagged-international', caption: 'Visit Blue Arch Gallery in Lisbon',
    text: [{ key: 'arch', quote: 'Blue Arch Gallery' }], expected: [{ key: 'arch' }],
    calls: { scrape: 1, gemini: 1, google: 1, busyness: 1 },
  },
  {
    id: 'subject-versus-landmark-mention', caption: 'Have coffee at Mint Ladder, near Blue Arch Gallery',
    text: [{ key: 'mint', quote: 'Mint Ladder' }, { key: 'arch', quote: 'Blue Arch Gallery', mention: true }],
    expected: [{ key: 'mint' }, { key: 'arch', mention: true }],
    calls: { scrape: 1, gemini: 1, google: 2, busyness: 2 },
  },
  {
    id: 'multilingual-vote', caption: '서울 솔빛 다방 (Solbit Cafe) has excellent tea',
    groq: [{ key: 'pine', quote: '솔빛 다방' }, { key: 'pine', quote: 'Solbit Cafe', alias: true }],
    expected: [{ key: 'pine' }],
    calls: { scrape: 1, gemini: 1, groq: 3, google: 1, kakao: 1, busyness: 1 },
  },
  {
    id: 'bilingual-address', caption: '솔빛 다방 성수길 5 (Solbit Cafe, 5 Seongsu-gil)',
    groq: [
      { key: 'pine', quote: '솔빛 다방 성수길 5', address: '성수길 5', mention: true },
      { key: 'pine', quote: 'Solbit Cafe, 5 Seongsu-gil', address: '5 Seongsu-gil', alias: true },
    ],
    expected: [{ key: 'pine' }],
    calls: { scrape: 1, gemini: 1, groq: 3, google: 2, kakao: 2, busyness: 1 },
  },
  {
    id: 'comment-rescue', caption: 'Our favorite dinner stop!', comment: 'That was Harbor Pearl in Busan',
    groq: [{ key: 'harbor', quote: 'Harbor Pearl', source: 'comment' }],
    expected: [{ key: 'harbor' }],
    calls: { scrape: 1, gemini: 1, groq: 6, comments: 1, google: 1, kakao: 1, busyness: 1 },
  },
  {
    id: 'comment-grounding-rescue', caption: 'Our favorite gallery!', comment: 'This was Blue Arch Gallery',
    text: [{ key: 'arch', quote: 'Blue Arch Gallery', source: 'comment' }], expected: [{ key: 'arch' }],
    calls: { scrape: 1, gemini: 2, groq: 6, comments: 1, google: 1, busyness: 1 },
  },
  {
    id: 'legitimate-empty', caption: 'Rainy afternoons are my favorite', expected: [],
    calls: { scrape: 1, gemini: 1, groq: 3, comments: 1 },
  },
  {
    id: 'carousel-ocr', caption: 'A walk through Lisbon', media: 'carousel', overlay: 'Blue Arch Gallery',
    carouselReply: [{ key: 'arch', quote: 'Blue Arch Gallery', source: 'ocr' }], expected: [{ key: 'arch' }],
    calls: { scrape: 1, image: 2, carousel: 1, google: 1, busyness: 1 },
  },
  {
    id: 'audio-only-reel', caption: 'Dinner on this trip', media: 'video', speech: 'Dinner at Harbor Pearl',
    videoReply: [{ key: 'harbor', quote: 'Harbor Pearl', source: 'transcript' }], expected: [{ key: 'harbor' }],
    calls: { scrape: 1, video: 1, videoModel: 1, google: 1, kakao: 1, busyness: 1 },
  },
  {
    id: 'silent-overlay-fallback', caption: 'Morning in Lisbon', media: 'video', overlay: 'Mint Ladder',
    text: [{ key: 'mint', quote: 'Mint Ladder', source: 'ocr' }], expected: [{ key: 'mint' }],
    calls: { scrape: 1, video: 1, videoModel: 1, speech: 1, frames: 1, ocr: 1, gemini: 1, google: 1, busyness: 1 },
  },
  {
    id: 'quick-positive-does-not-download', caption: 'Coffee at Mint Ladder', media: 'video', quick: true,
    text: [{ key: 'mint', quote: 'Mint Ladder' }], expected: [{ key: 'mint' }],
    calls: { scrape: 1, gemini: 1, google: 1, busyness: 1 },
  },
  {
    id: 'wrong-country-pin-rejected', caption: 'Harbor Pearl in Busan', wrongCountryLookup: true,
    text: [{ key: 'harbor', quote: 'Harbor Pearl' }], expected: [{ key: 'harbor', unverified: true }],
    calls: { scrape: 1, gemini: 1, google: 1, kakao: 1, busyness: 1 },
  },
  {
    id: 'cache-reuses-scrape', caption: 'Visit Blue Arch Gallery', cached: true,
    text: [{ key: 'arch', quote: 'Blue Arch Gallery' }], expected: [{ key: 'arch' }],
    calls: { cache: 1, gemini: 1, google: 1, busyness: 1 },
  },
  {
    id: 'wrong-shortcode-fails', caption: 'Espresso at Mint Ladder', wrongShortcode: true, expected: [],
    calls: { scrape: 1 },
  },
  {
    id: 'deadline-stops-primary', caption: 'Visit Blue Arch Gallery', deadline: 'gemini', expected: [],
    calls: { scrape: 1, gemini: 1 },
  },
];
