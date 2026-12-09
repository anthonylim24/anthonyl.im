import type { FoodId, Meal } from './stickers'

/*
 * Every word on the page, the sample day and the wall's spots. Copy is word for word from the
 * direction (section 3), which quotes the store listing; edit claims here and nowhere else.
 */

/** Null until the app is on the App Store. Non-null switches the hero status, the top bar pill and the closing. */
export const APP_STORE_URL: string | null = null

/* ── The sample data ─────────────────────────────────────────── */

export interface Food {
  id: FoodId
  name: string
  kcal: number
  protein: number
  carbs: number
  fat: number
  meal: Meal
  /** Its lean on a day page's meal rows, degrees. Neighbours alternate. */
  pageTilt: number
}

export const FOODS: Record<FoodId, Food> = {
  croissant: { id: 'croissant', name: 'Croissant', kcal: 457, protein: 9, carbs: 52, fat: 24, meal: 'Breakfast', pageTilt: -6 },
  latte: { id: 'latte', name: 'Latte', kcal: 60, protein: 4, carbs: 6, fat: 2, meal: 'Breakfast', pageTilt: 5 },
  pancake: { id: 'pancake', name: 'Pancake', kcal: 243, protein: 6, carbs: 30, fat: 10, meal: 'Breakfast', pageTilt: -5 },
  'scrambled-eggs': { id: 'scrambled-eggs', name: 'Scrambled eggs', kcal: 105, protein: 7, carbs: 1, fat: 8, meal: 'Breakfast', pageTilt: 4 },
  bacon: { id: 'bacon', name: 'Bacon', kcal: 278, protein: 21, carbs: 1, fat: 21, meal: 'Breakfast', pageTilt: -3 },
  'chicken-curry': { id: 'chicken-curry', name: 'Chicken curry', kcal: 118, protein: 7, carbs: 7, fat: 7, meal: 'Lunch', pageTilt: 6 },
  rice: { id: 'rice', name: 'Rice', kcal: 410, protein: 8, carbs: 89, fat: 1, meal: 'Lunch', pageTilt: -4 },
  'beef-noodle-soup': { id: 'beef-noodle-soup', name: 'Beef noodle soup', kcal: 423, protein: 26, carbs: 47, fat: 14, meal: 'Dinner', pageTilt: 5 },
  cupcake: { id: 'cupcake', name: 'Cupcake', kcal: 275, protein: 2, carbs: 42, fat: 12, meal: 'Snack', pageTilt: -6 },
}

/** The nine foods in the order they are eaten. */
export const FOOD_ORDER: readonly FoodId[] = [
  'croissant',
  'latte',
  'pancake',
  'scrambled-eggs',
  'bacon',
  'chicken-curry',
  'rice',
  'beef-noodle-soup',
  'cupcake',
]

export interface Goals {
  kcal: number
  protein: number
  carbs: number
  fat: number
}
export const GOALS: Goals = { kcal: 2000, protein: 100, carbs: 250, fat: 65 }

/** Same shape as `DayData` in DayPage.tsx (kept here so content has no component imports). */
export interface DayContent {
  key: string
  tone: 'tomato' | 'ink'
  eyebrow: string
  weekday: string
  goal: number
  meals: { name: Meal; foods: FoodId[] }[]
}

/** The foods already on today's page when Stick it on comes into view: 517. */
export const TODAY_START: readonly FoodId[] = ['croissant', 'latte']

const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'long' })

function daysBefore(now: Date, days: number): Date {
  const date = new Date(now)
  date.setDate(date.getDate() - days)
  return date
}

/** The weekday name `daysAgo` days before `now`, from the visitor's own clock. */
export function weekdayName(now: Date = new Date(), daysAgo = 0): string {
  return WEEKDAY.format(daysBefore(now, daysAgo))
}

export interface SampleDays {
  /** Today as Scan and the page turn show it: one meal, croissant and latte. 517 when both are down. */
  today: DayContent
  /** Today as Stick it on plays it: all nine foods have a place. 2,369 when all are down. */
  todayFull: DayContent
  /** 1,577, printed in ink. */
  yesterday: DayContent
  /** 1,743, printed in ink. */
  twoDaysAgo: DayContent
}

/** The three days of the page, with real weekday names. Pure for a given `now`. */
export function sampleDays(now: Date = new Date()): SampleDays {
  return {
    today: {
      key: 'today',
      tone: 'tomato',
      eyebrow: 'Today',
      weekday: weekdayName(now, 0),
      goal: GOALS.kcal,
      meals: [{ name: 'Breakfast', foods: ['croissant', 'latte'] }],
    },
    todayFull: {
      key: 'today-full',
      tone: 'tomato',
      eyebrow: 'Today',
      weekday: weekdayName(now, 0),
      goal: GOALS.kcal,
      meals: [
        { name: 'Breakfast', foods: ['croissant', 'latte', 'pancake', 'scrambled-eggs', 'bacon'] },
        { name: 'Lunch', foods: ['chicken-curry', 'rice'] },
        { name: 'Dinner', foods: ['beef-noodle-soup'] },
        { name: 'Snack', foods: ['cupcake'] },
      ],
    },
    yesterday: {
      key: 'yesterday',
      tone: 'ink',
      eyebrow: 'Yesterday',
      weekday: weekdayName(now, 1),
      goal: GOALS.kcal,
      meals: [
        { name: 'Breakfast', foods: ['pancake', 'scrambled-eggs', 'bacon'] },
        { name: 'Lunch', foods: ['chicken-curry', 'rice'] },
        { name: 'Dinner', foods: ['beef-noodle-soup'] },
      ],
    },
    twoDaysAgo: {
      key: 'two-days-ago',
      tone: 'ink',
      eyebrow: '2 days ago',
      weekday: weekdayName(now, 2),
      goal: GOALS.kcal,
      meals: [
        { name: 'Breakfast', foods: ['croissant', 'latte'] },
        { name: 'Lunch', foods: ['chicken-curry', 'rice'] },
        { name: 'Dinner', foods: ['beef-noodle-soup'] },
        { name: 'Snack', foods: ['cupcake'] },
      ],
    },
  }
}

export interface WeekDay {
  key: string
  numeral: string
  top?: FoodId
  current?: boolean
}

/** Each day's largest food, oldest first, ending on today. The three newest match the three sample days. */
const WEEK_TOPS: readonly (FoodId | undefined)[] = ['pancake', 'rice', undefined, 'cupcake', 'croissant', 'beef-noodle-soup', 'croissant']
const WEEK_KEYS = ['6-days-ago', '5-days-ago', '4-days-ago', '3-days-ago', 'two-days-ago', 'yesterday', 'today'] as const

/** The week strip of a day page: seven days ending today, the day `currentKey` on its cream disc. */
export function sampleWeek(now: Date = new Date(), currentKey: string = 'today'): WeekDay[] {
  return WEEK_KEYS.map((key, index) => ({
    key,
    numeral: String(daysBefore(now, 6 - index).getDate()),
    top: WEEK_TOPS[index],
    current: key === currentKey,
  }))
}

/* ── Stick it on: the wall ───────────────────────────────────── */

export interface WallSpot {
  id: FoodId
  /** Centre of the die-cut, as fractions of the wall box. */
  x: number
  y: number
  /** Degrees. The same at both breakpoints. */
  tilt: number
}

/**
 * The wall box and the unit its stickers are sized from, per breakpoint. A sticker's width is
 * `base * stickerScale(id)`, with `base` a share of the wall's width (so the wall scales as one).
 * Under 900px: a 390 by 300 box, base 26vw. From 900px: 760 by 420, base 150px.
 */
export const WALL = {
  small: { aspect: 390 / 300, base: 0.26 },
  large: { aspect: 760 / 420, base: 150 / 760 },
} as const

/** Nine hand-composed spots: three loose rows, each food lapping its neighbours by about a fifth. */
export const WALL_SPOTS: { small: readonly WallSpot[]; large: readonly WallSpot[] } = {
  small: [
    { id: 'croissant', x: 0.215, y: 0.2, tilt: -6 },
    { id: 'pancake', x: 0.53, y: 0.17, tilt: 5 },
    { id: 'latte', x: 0.815, y: 0.2, tilt: -4 },
    { id: 'bacon', x: 0.2, y: 0.53, tilt: 4 },
    { id: 'rice', x: 0.5, y: 0.53, tilt: -5 },
    { id: 'beef-noodle-soup', x: 0.795, y: 0.52, tilt: 6 },
    { id: 'scrambled-eggs', x: 0.2, y: 0.84, tilt: -5 },
    { id: 'cupcake', x: 0.5, y: 0.86, tilt: 4 },
    { id: 'chicken-curry', x: 0.79, y: 0.84, tilt: -6 },
  ],
  large: [
    { id: 'croissant', x: 0.2, y: 0.2, tilt: -6 },
    { id: 'pancake', x: 0.5, y: 0.17, tilt: 5 },
    { id: 'latte', x: 0.86, y: 0.5, tilt: -4 },
    { id: 'bacon', x: 0.79, y: 0.19, tilt: 4 },
    { id: 'rice', x: 0.33, y: 0.52, tilt: -5 },
    { id: 'beef-noodle-soup', x: 0.6, y: 0.5, tilt: 6 },
    { id: 'scrambled-eggs', x: 0.2, y: 0.83, tilt: -5 },
    { id: 'cupcake', x: 0.47, y: 0.84, tilt: 4 },
    { id: 'chicken-curry', x: 0.74, y: 0.82, tilt: -6 },
  ],
}

/* ── Copy, by section ────────────────────────────────────────── */

export const WORDMARK = 'little bite'
export const APP_NAME = 'Little Bite'

export const TOP_BAR = {
  name: 'little bite',
  pill: 'Coming soon',
  pillHref: '#soon',
  /** With APP_STORE_URL set. */
  pillLive: 'Get the app',
} as const

export const HERO = {
  eyebrow: 'An iPhone food journal',
  wordmark: 'little bite',
  wordmarkLabel: 'Little Bite',
  subtitle: 'Your meals, cut into stickers.',
  body: 'Photograph a meal. Little Bite cuts each food into a sticker, names it, and estimates its calories and macros. Scans run on your iPhone.',
  button: 'See it cut a meal',
  buttonHref: '#scan',
  status: 'Coming soon to iPhone',
  /** With APP_STORE_URL set. */
  statusLive: 'Get Little Bite on the App Store',
} as const

export const SCAN = {
  title: 'Snap a meal. It peels into stickers.',
  steps: [
    { title: 'Photograph a meal.', body: 'Take a photo, or pick one you already have.' },
    {
      title: 'Each food is cut out and named.',
      body: 'Little Bite cuts each food into a sticker, names it, and estimates its calories, protein, carbs and fat from the USDA’s food tables.',
    },
    {
      title: 'The stickers land on today’s page.',
      body: 'Check the names and portions, tap Add, and the day adds up as one big number.',
    },
  ],
  note: 'Numbers are estimates, not medical advice.',
  labels: { croissant: 'Croissant', latte: 'Latte' },
  status: { looking: 'Looking', found: 'Found 2 foods' },
  srSummary:
    'A photo of a croissant and a latte. Little Bite outlines each food, cuts it into a sticker, and adds it to today’s page. The croissant is 457 kilocalories and the latte is 60, so the day reads 517.',
} as const

export const FEATURES = {
  title: 'A food journal you fill with stickers.',
  rows: [
    { title: 'Type it instead.', detail: 'Type a food by name when there is no photo.' },
    { title: 'Log it again.', detail: 'Log a favourite again in a tap.' },
    { title: 'Daily goals.', detail: 'Set goals for calories, protein, carbs and fat.' },
    { title: 'Take it with you.', detail: 'Export your journal to a file, and restore it on any iPhone.' },
  ],
  /** The marks beside row 3. */
  macros: ['Protein', 'Carbs', 'Fat'],
} as const

export const STICK_IT_ON = {
  eyebrow: 'Today',
  title: 'One big number.',
  body: 'One page per day, with the day’s calories as one big number. Tap a sticker to stick it on.',
  sheetEyebrow: 'Still on the sheet',
  sheetEmpty: 'All on the page. Tap a sticker to take it off.',
  reset: 'Start the day over',
  /** Button labels: `Pancake, 243 kilocalories. Add to today.` */
  addLabel: (name: string, kcal: number) => `${name}, ${kcal.toLocaleString('en-US')} kilocalories. Add to today.`,
  removeLabel: (name: string, kcal: number) => `${name}, ${kcal.toLocaleString('en-US')} kilocalories. Remove from today.`,
  /** Live region: `Pancake added. Today is 760 kilocalories, 1,240 left of 2,000.` */
  announce: (name: string, added: boolean, total: number, line: string) =>
    `${name} ${added ? 'added' : 'removed'}. Today is ${total.toLocaleString('en-US')} kilocalories, ${line}.`,
} as const

export const PRIVACY = {
  eyebrow: 'Private by design',
  figure: 0,
  line: 'accounts, ads or trackers.',
  rows: [
    {
      title: 'Scans run on your iPhone.',
      detail:
        'The sticker cutter comes with the app. Naming food needs a one-time 1.7 GB download of an on-device model, on Wi-Fi unless you say otherwise. After that, scanning works offline.',
    },
    {
      title: 'Your journal stays on your iPhone.',
      detail: 'We receive nothing from the app. We cannot see your photos or your journal.',
    },
    {
      title: 'Cloud AI is optional, and off unless you turn it on.',
      detail:
        'Prefer Google’s Gemini to read your photos? Add your own Gemini API key in Settings. No photo is sent unless you turn it on. Not offered in the EEA, Switzerland or the UK.',
    },
    {
      title: 'Apple Health is optional.',
      detail:
        'Turn it on to add the foods you log to Health as nutrition. Little Bite only writes to Health and never reads it.',
    },
  ],
} as const

export const PAGE_TURN = {
  title: 'A page for every day.',
  body: 'Today is tomato. A day gone by is ink. Turn the page to see what you ate.',
  earlier: 'Earlier',
  later: 'Later',
  hint: 'Drag the corner, or use the buttons.',
  /** Live region: `Yesterday, Tuesday. 1,577 kilocalories.` */
  announce: (eyebrow: string, weekday: string, kcal: number) =>
    `${eyebrow}, ${weekday}. ${kcal.toLocaleString('en-US')} kilocalories.`,
} as const

export const WIDGETS = {
  title: 'On your Home Screen.',
  body: 'Four widgets: today, the last seven days, add food, and your last bite.',
  captions: { today: 'Today', week: 'Seven days', add: 'Add food', last: 'Last bite' },
  todayEyebrow: 'Today',
  addFood: 'Add food',
  lastBite: 'Latte',
} as const

export const STREAK = {
  title: 'A sticker for showing up.',
  figure: '14 days',
  body: 'Keep a streak going and it earns a sticker at 3, 7, 14, 30, 100 and 365 days.',
  days: [3, 7, 14, 30, 100, 365],
  earned: 3,
  tilts: [-4, 3, -5],
} as const

export const CLOSING = {
  eyebrow: 'Coming soon to iPhone',
  word: 'Soon.',
  /** With APP_STORE_URL set. */
  wordLive: 'Out now.',
  body: 'Little Bite is not on the App Store yet. When it is, the link will be here.',
  button: 'Share this page',
  toast: 'Link copied.',
} as const

export const FOOTER = {
  disclaimer: 'Calories and nutrients in Little Bite are estimates from photos. They are not medical or dietary advice.',
  madeBy: 'Made by Anthony Lim.',
  madeByHref: '/',
  credits: 'Sample photos from Wikimedia Commons, CC0: Andy Li, Gabriel Gurrola, Billjones94, Jess Watters.',
  /** Shown only once those pages are published. */
  privacyPolicy: 'Privacy policy',
  support: 'Support',
} as const

/** Section ids, for anchors and `aria-labelledby` (`${id}-title`). */
export const SECTION_IDS = {
  hero: 'top',
  scan: 'scan',
  features: 'features',
  stickItOn: 'stick',
  privacy: 'private',
  pageTurn: 'pages',
  widgets: 'widgets',
  streak: 'streak',
  closing: 'soon',
} as const
