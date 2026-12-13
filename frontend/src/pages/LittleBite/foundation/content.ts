import type { FoodId, Meal } from './stickers'

/*
 * Every word on the page, the sample day and the wall's spots. Copy is word for word from the
 * direction (section 3), which quotes the store listing; edit claims here and nowhere else.
 */

/** Null until the app is on the App Store. Non-null switches the top bar pill and the closing. */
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
  croissant: { id: 'croissant', name: 'Croissant', kcal: 457, protein: 9.234206, carbs: 51.576419, fat: 23.648576, meal: 'Breakfast', pageTilt: -6 },
  latte: { id: 'latte', name: 'Latte', kcal: 60, protein: 3.935452, carbs: 6.092248, fat: 2.254832, meal: 'Breakfast', pageTilt: 5 },
  pancake: { id: 'pancake', name: 'Pancake', kcal: 243, protein: 6.37285, carbs: 30.359192, fat: 10.406409, meal: 'Breakfast', pageTilt: -5 },
  'scrambled-eggs': { id: 'scrambled-eggs', name: 'Scrambled eggs', kcal: 105, protein: 7.061835, carbs: 1.138093, fat: 7.775794, meal: 'Breakfast', pageTilt: 4 },
  bacon: { id: 'bacon', name: 'Bacon', kcal: 278, protein: 21.481594, carbs: 1.091311, fat: 20.562595, meal: 'Breakfast', pageTilt: -3 },
  'chicken-curry': { id: 'chicken-curry', name: 'Chicken curry', kcal: 118, protein: 7.157836, carbs: 7.224112, fat: 7.157836, meal: 'Dinner', pageTilt: 6 },
  rice: { id: 'rice', name: 'Rice', kcal: 410, protein: 8.49546, carbs: 89.090962, fat: 0.89091, meal: 'Dinner', pageTilt: -4 },
  'beef-noodle-soup': { id: 'beef-noodle-soup', name: 'Beef noodle soup', kcal: 423, protein: 25.735356, carbs: 47.431951, fat: 14.041736, meal: 'Lunch', pageTilt: 5 },
  cupcake: { id: 'cupcake', name: 'Cupcake', kcal: 275, protein: 2.222652, carbs: 41.948635, fat: 11.582832, meal: 'Snack', pageTilt: -6 },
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
  tone: 'accent' | 'ink'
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
  /** 1,154, printed in ink. */
  yesterday: DayContent
  /** 1,743, printed in ink. */
  twoDaysAgo: DayContent
}

/** The three days of the page, with real weekday names. Pure for a given `now`. */
export function sampleDays(now: Date = new Date()): SampleDays {
  return {
    today: {
      key: 'today',
      tone: 'accent',
      eyebrow: 'Today',
      weekday: weekdayName(now, 0),
      goal: GOALS.kcal,
      meals: [{ name: 'Breakfast', foods: ['croissant', 'latte'] }],
    },
    todayFull: {
      key: 'today-full',
      tone: 'accent',
      eyebrow: 'Today',
      weekday: weekdayName(now, 0),
      goal: GOALS.kcal,
      meals: [
        { name: 'Breakfast', foods: ['croissant', 'latte', 'pancake', 'scrambled-eggs', 'bacon'] },
        { name: 'Lunch', foods: ['beef-noodle-soup'] },
        { name: 'Dinner', foods: ['chicken-curry', 'rice'] },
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
        { name: 'Dinner', foods: ['chicken-curry', 'rice'] },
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
        { name: 'Lunch', foods: ['beef-noodle-soup'] },
        { name: 'Dinner', foods: ['chicken-curry', 'rice'] },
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
const WEEK_TOPS: readonly (FoodId | undefined)[] = ['pancake', 'rice', undefined, 'cupcake', 'croissant', 'rice', 'croissant']
const WEEK_KEYS = ['6-days-ago', '5-days-ago', '4-days-ago', '3-days-ago', 'two-days-ago', 'yesterday', 'today'] as const

/** The largest food of a day, as its place in the week strip shows it. */
function topFood(foods: readonly FoodId[]): FoodId | undefined {
  return foods.reduce<FoodId | undefined>((top, id) => (top === undefined || FOODS[id].kcal > FOODS[top].kcal ? id : top), undefined)
}

/**
 * The week strip of a day page: seven days ending today, the day `currentKey` on its cream disc.
 * `today`: the foods on today's page, whose largest is today's place; the sample's without it.
 */
export function sampleWeek(now: Date = new Date(), currentKey: string = 'today', today?: readonly FoodId[]): WeekDay[] {
  return WEEK_KEYS.map((key, index) => ({
    key,
    numeral: String(daysBefore(now, 6 - index).getDate()),
    top: key === 'today' && today ? topFood(today) : WEEK_TOPS[index],
    current: key === currentKey,
  }))
}

/** The meals of a day page, in the app's order. */
const MEAL_ORDER: readonly Meal[] = ['Breakfast', 'Lunch', 'Dinner', 'Snack']

/** Today as the page turn prints it: the visitor's foods under their meals, each meal in landing order. */
export function visitorToday(now: Date, foods: readonly FoodId[]): DayContent {
  const meals = MEAL_ORDER.map((name) => ({ name, foods: foods.filter((id) => FOODS[id].meal === name) }))
  return { ...sampleDays(now).today, meals: meals.filter((meal) => meal.foods.length > 0) }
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
 * The wall box and the unit its stickers are sized from, per arrangement of the stage. A
 * sticker's width is `base * cellScale(id)`, with `base` a share of the wall's width (so the wall
 * scales as one). `small`: under the words, under 900px wide. `large`: down the stage's right half.
 */
export const WALL = {
  small: { aspect: 1.29, base: 0.28 },
  large: { aspect: 1.15, base: 0.27 },
} as const

/** Nine hand-composed spots: three loose rows, each food lapping its neighbours by about a fifth. */
export const WALL_SPOTS: { small: readonly WallSpot[]; large: readonly WallSpot[] } = {
  // The two carried over from Scan lie across the field's edge, in the middle row.
  small: [
    { id: 'pancake', x: 0.15, y: 0.2, tilt: 5 },
    { id: 'bacon', x: 0.47, y: 0.18, tilt: -4 },
    { id: 'beef-noodle-soup', x: 0.81, y: 0.24, tilt: 6 },
    { id: 'croissant', x: 0.25, y: 0.5, tilt: -6 },
    { id: 'cupcake', x: 0.56, y: 0.53, tilt: -5 },
    { id: 'latte', x: 0.85, y: 0.6, tilt: -4 },
    { id: 'scrambled-eggs', x: 0.12, y: 0.81, tilt: 4 },
    { id: 'rice', x: 0.42, y: 0.765, tilt: 5 },
    { id: 'chicken-curry', x: 0.74, y: 0.82, tilt: 6 },
  ],
  large: [
    { id: 'pancake', x: 0.17, y: 0.2, tilt: 5 },
    { id: 'bacon', x: 0.45, y: 0.155, tilt: -4 },
    { id: 'beef-noodle-soup', x: 0.77, y: 0.21, tilt: 6 },
    { id: 'croissant', x: 0.24, y: 0.48, tilt: -6 },
    { id: 'rice', x: 0.55, y: 0.5, tilt: 5 },
    { id: 'latte', x: 0.85, y: 0.53, tilt: -4 },
    { id: 'scrambled-eggs', x: 0.17, y: 0.81, tilt: 4 },
    { id: 'cupcake', x: 0.44, y: 0.8, tilt: -5 },
    { id: 'chicken-curry', x: 0.72, y: 0.82, tilt: 6 },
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
  wordmarkLabel: 'Little Bite',
  title: 'Your meals,',
  middle: 'cut into',
  end: 'stickers.',
  subtitle: 'Snap a photo and Little Bite turns each food into a sticker for your iPhone journal.',
  button: 'See it cut a meal',
  buttonHref: '#scan',
  screen: 'Little Bite on iPhone showing 1,154 kcal for the day, with 626 at breakfast and 528 at dinner.',
  /** With APP_STORE_URL set. */
  statusLive: 'Get Little Bite on the App Store',
} as const

export const SCAN = {
  /** The section's name for assistive tech; on screen the step is the headline. */
  title: 'Snap a meal. It peels into stickers.',
  steps: ['Photograph a meal.', 'Each food is cut and named.', 'They land on today’s page.'],
  note: 'Estimated from USDA food tables.',
  labels: { croissant: 'Croissant', latte: 'Latte' },
  status: { looking: 'Looking', found: 'Found 2 foods' },
  srSummary:
    'A photo of a croissant and a latte. Little Bite outlines each food, cuts it into a sticker, and adds it to today’s page. The croissant is 457 kilocalories and the latte is 60, so the day reads 517.',
} as const

export const FEATURES = {
  title: 'Also in the app.',
  /** One line under each object. */
  rows: ['Type a food by name.', 'Log a favourite again.', 'Set daily goals.', 'Export your journal. Restore it on any iPhone.'],
  /** The printed object over each row. */
  typed: 'Miso soup',
  again: 'Again',
  macros: ['Protein', 'Carbs', 'Fat'],
  fileLabel: 'Little Bite journal',
} as const

export const STICK_IT_ON = {
  /** The section's name for assistive tech; on screen the figure is the heading. */
  title: 'One big number.',
  /** The backing sheet's line, and its line once every sticker is on the page. */
  hint: 'Tap to stick.',
  sheetEmpty: 'All on. Tap to peel.',
  reset: 'Start over',
  /** Button labels: `Pancake, 243 kilocalories. Add to today.` */
  addLabel: (name: string, kcal: number) => `${name}, ${kcal.toLocaleString('en-US')} kilocalories. Add to today.`,
  removeLabel: (name: string, kcal: number) => `${name}, ${kcal.toLocaleString('en-US')} kilocalories. Remove from today.`,
  /**
   * Live region, once the page is still: `Pancake added. Today is 760 kilocalories, 1,240 left of 2,000.`
   * A burst is one sentence: `Pancake, bacon and rice added, cupcake removed.`, `Day started over.`
   */
  announce: (change: { reset: boolean; added: readonly string[]; removed: readonly string[] }, total: number, line: string) => {
    const list = (names: readonly string[]) => {
      const lower = names.map((name) => name.toLowerCase())
      return lower.length < 2 ? lower.join('') : `${lower.slice(0, -1).join(', ')} and ${lower[lower.length - 1]}`
    }
    const parts: string[] = []
    if (change.reset) parts.push('day started over')
    if (change.added.length > 0) parts.push(`${list(change.added)} added`)
    if (change.removed.length > 0) parts.push(`${list(change.removed)} removed`)
    const what = parts.join(', ')
    return `${what.charAt(0).toUpperCase()}${what.slice(1)}. Today is ${total.toLocaleString('en-US')} kilocalories, ${line}.`
  },
} as const

export const PRIVACY = {
  figure: 0,
  line: 'accounts, ads or trackers.',
  /** The ledger: what stays where, a name and its value. */
  rows: [
    { name: 'Scans', value: 'On your iPhone' },
    { name: 'Journal', value: 'On your iPhone' },
    { name: 'Model download', value: '1.7 GB, once' },
    { name: 'Cloud AI', value: 'Off by default' },
    { name: 'Apple Health', value: 'Optional, write-only' },
  ],
  note: 'We receive nothing from the app. Scanning works offline after the download. Cloud AI uses your own Gemini key and is not offered in the EEA, Switzerland or the UK.',
} as const

export const PAGE_TURN = {
  title: 'A page for every day.',
  earlier: 'Earlier',
  later: 'Later',
  /** The line that ends a page cut on a whole row: `and 4 more`. */
  more: (count: number) => `and ${count} more`,
  /** A day in the week strip: `Yesterday, Tuesday 8`. */
  dayLabel: (eyebrow: string, weekday: string, numeral: string) => `${eyebrow}, ${weekday} ${numeral}`,
  /** Live region: `Yesterday, Tuesday. 1,154 kilocalories.` */
  announce: (eyebrow: string, weekday: string, kcal: number) =>
    `${eyebrow}, ${weekday}. ${kcal.toLocaleString('en-US')} kilocalories.`,
} as const

export const WIDGETS = {
  /** `Home Screen` is one name: it never breaks. */
  title: 'On your Home\u00a0Screen.',
  /** Each widget's name, as it prints it (and as assistive tech reads it). */
  names: { today: 'Today', week: 'Seven days', add: 'Add food', last: 'Last bite' },
  todayEyebrow: 'Today',
  addFood: 'Add food',
  /** Last bite, on a day with nothing on it. */
  lastNone: 'Nothing yet.',
} as const

export const STREAK = {
  title: 'A sticker for showing up.',
  /** The head's figure is the streak at the last sticker earned, after this word: `Day 14`. */
  figureWord: 'Day',
  days: [3, 7, 14, 30, 100, 365],
  earned: 3,
  tilts: [-4, 3, -5],
} as const

export const CLOSING = {
  word: 'Soon.',
  /** With APP_STORE_URL set. */
  wordLive: 'Out now.',
  button: 'Share this page',
  toast: 'Link copied.',
  /** The stamp under the mark's corner: the visitor's figure over this line. */
  stamp: 'kcal today',
  /** The stamp, for assistive tech: `2,369 kilocalories today.` */
  stampSpoken: (figure: string) => `${figure} kilocalories today.`,
} as const

export const FOOTER = {
  disclaimer: 'Calories and nutrients are estimates from photos, not medical or dietary advice.',
  madeBy: 'Made by Anthony Lim.',
  madeByHref: '/',
  credits: 'Meal photo by Andy Li (Wikimedia Commons, CC0), retouched. Plate and demo stickers made for this page. iPhone screen from Little Bite.',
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
