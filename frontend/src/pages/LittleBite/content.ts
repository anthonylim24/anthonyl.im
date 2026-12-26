import type { Age } from './nib/nib'
import type { FoodId } from './foods'

/*
 * Every word on the page and the sample weeks. Claims follow the app's own docs and privacy policy: edit them here and
 * nowhere else. First-person lines are Nib talking; the page itself never says "I".
 */

/** Null until the app is on the App Store. Non-null switches the closing's button to the store. */
export const APP_STORE_URL: string | null = null

export const SECTION_IDS = {
  hero: 'top',
  photo: 'photo',
  week: 'week',
  trends: 'trends',
  grow: 'grow',
  app: 'app',
  privacy: 'private',
  closing: 'soon',
} as const
export type ChapterId = keyof typeof SECTION_IDS

export const NAME = 'Little Bite'

export const HERO = {
  title: 'Nib is made of what you eat.',
  body: 'Little Bite is a food journal for iPhone with a creature living in it. Log a meal, Nib eats it, and the food grows in as fur.',
  status: 'Coming soon to iPhone',
  statusLive: 'Get Little Bite',
  scene: 'Nib, a round furry creature, sitting in a meadow',
  pet: 'Pet Nib',
  feed: (name: string) => `Feed Nib: ${name}`,
  table: 'Food for Nib',
  soundOn: 'Turn sound on',
  soundOff: 'Turn sound off',
} as const

/** Set out in the grass. The line is what Nib says once it has eaten one. */
export const MENU: readonly { id: FoodId; line: string }[] = [
  { id: 'strawberry', line: 'Strawberry. Straight to my fur.' },
  { id: 'avocado', line: 'Avocado. I’m turning green.' },
  { id: 'salmon', line: 'Salmon. Look how silky.' },
  { id: 'blueberries', line: 'Blueberries. This is my color.' },
  { id: 'donut', line: 'A donut. Yes, with sprinkles.' },
]

export const GREETINGS = {
  morning: 'Morning. I’m Nib. What’s for breakfast?',
  day: 'Hi, I’m Nib. Feed me something.',
  evening: 'Evening. I’m Nib. What’s for dinner?',
  night: 'Up late too? I’m Nib. Got a snack?',
} as const

/** What Nib says as the page comes to a chapter. */
export const CHAPTER_LINES: Partial<Record<ChapterId, string>> = {
  hero: 'Back for seconds?',
  week: 'New week, new coat.',
  trends: 'Try a week on me.',
  grow: 'Watch me grow.',
  privacy: 'Zzz.',
  closing: 'Is it time yet?',
}

export const PHOTO = {
  title: 'A photo turns into food. The food turns into fur.',
  steps: ['Take one photo of your meal.', 'Each food is cut out and named.', 'Nib eats it, and the colors grow in.'],
  alt: 'A full English breakfast on a white plate, seen from above.',
  found: 'Found in the photo',
  total: (kcal: number) => `About ${kcal.toLocaleString('en-US')} kcal`,
  note: 'Estimates. You can fix any name or amount before feeding.',
  feed: 'Feed Nib',
  soon: 'Coming up',
  eating: 'Eating',
  again: 'Play it again',
  lines: { look: 'Let me look.', lift: 'Look at them go.', serve: 'Careful, careful.', ready: 'All this for me?', feed: 'Bring it in.', done: 'That was breakfast.' },
} as const

/** What the app read in the photo, from its own scan. */
export const PHOTO_FOODS: readonly { id: string; name: string; kcal: number }[] = [
  { id: 'eggs', name: '2 fried eggs', kcal: 179 },
  { id: 'toast', name: 'Sourdough toast', kcal: 233 },
  { id: 'mushrooms', name: 'Mushrooms', kcal: 55 },
  { id: 'tomato', name: 'Grilled tomato', kcal: 43 },
  { id: 'sausage', name: 'Pork sausage', kcal: 179 },
  { id: 'bacon', name: 'Back bacon', kcal: 162 },
  { id: 'hash-brown', name: 'Hash brown', kcal: 146 },
]

export const WEEK = {
  title: 'A week of meals grows a coat.',
  body: 'Every Monday Nib starts over. The coat you grew goes in an album, so you can see what May tasted like.',
  days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  spoken: 'A sample week. Each day adds three foods, and each food adds its own color to the coat.',
} as const

export const WEEK_FOODS: readonly (readonly FoodId[])[] = [
  ['fried-egg', 'strawberry', 'salmon'],
  ['croissant', 'beets', 'chicken-curry'],
  ['blueberries', 'taco', 'avocado'],
  ['pancake', 'watermelon', 'rice'],
  ['scrambled-eggs', 'beets', 'donut'],
  ['orange', 'salmon', 'blueberries'],
  ['matcha', 'beets', 'cupcake'],
]

export interface SampleWeek {
  id: 'plants' | 'protein' | 'treats'
  name: string
  /** One finding, in one sentence, with the days behind it lit in the chart. */
  finding: string
  lit: readonly number[]
  kcal: readonly number[]
  line: string
  foods: readonly FoodId[]
}
export const GOAL = 2000
export const TRENDS = {
  title: 'See how the week went, and why.',
  body: 'Nib shows it with its whole body. Trends say what was behind it, one sentence at a time. Try a week on:',
  choose: 'Sample weeks',
  goal: `Goal ${GOAL.toLocaleString('en-US')}`,
  chart: (week: SampleWeek) => `Calories by day, Monday to Sunday: ${week.kcal.map((k) => k.toLocaleString('en-US')).join(', ')}. The goal is ${GOAL.toLocaleString('en-US')}.`,
  promise: 'One dessert does nothing. After a rough stretch, one ordinary day starts the mending.',
} as const
export const SAMPLE_WEEKS: readonly SampleWeek[] = [
  {
    id: 'plants', name: 'Plants', finding: '13 different plants this week, and most of them came at lunch.', lit: [0, 1, 2, 3, 4, 5, 6],
    kcal: [1870, 1960, 1890, 2050, 1940, 2080, 1990], line: 'I’m basically a hedge.',
    foods: ['avocado', 'broccoli', 'strawberry', 'orange', 'blueberries', 'beets', 'watermelon', 'matcha', 'salmon', 'fried-egg'],
  },
  {
    id: 'protein', name: 'Protein', finding: 'Past your protein goal on 6 of 7 days. Eggs did most of the work.', lit: [0, 1, 2, 4, 5, 6],
    kcal: [2010, 1950, 2080, 1840, 2060, 1980, 2040], line: 'Go on. Feel that arm.',
    foods: ['salmon', 'fried-egg', 'scrambled-eggs', 'chicken-curry', 'beef-noodle-soup', 'bacon', 'rice', 'avocado'],
  },
  {
    id: 'treats', name: 'Treats', finding: 'Past your calorie goal on 5 of 7 days, and most of the extra came after dinner.', lit: [1, 2, 3, 4, 5],
    kcal: [2060, 2590, 2440, 2830, 2910, 2650, 2120], line: 'I need a nap and something green.',
    foods: ['donut', 'bacon', 'cupcake', 'pancake', 'latte', 'beef-noodle-soup', 'croissant', 'taco'],
  },
]

export const GROW = {
  title: 'One Nib, for good.',
  body: 'It grows through five ages and never goes back. Meals, new foods, quests and a daily streak all count. Eating less never does.',
  ages: 'Age',
  names: { pip: 'Pip', cub: 'Cub', scamp: 'Scamp', grown: 'Grown', elder: 'Elder' } satisfies Record<Age, string>,
  wear: 'Try something on',
  streak: 'Miss a day and the streak ends. Your best one is kept, and so is everything you earned.',
} as const

export const WEARABLES = [
  { id: 'none', name: 'Just fur' },
  { id: 'scarf', name: 'Scarf' },
  { id: 'hat', name: 'Straw hat' },
  { id: 'glasses', name: 'Glasses' },
] as const
export type Wearable = (typeof WEARABLES)[number]['id']

export const APP = {
  title: 'The rest of the meadow.',
  body: 'The app is still being built, so there are no pictures of it here yet. These are the places in it.',
  places: 'Places in the app',
  waiting: 'Screenshot to come',
} as const

export const PRIVACY = {
  title: 'What you eat stays on your iPhone.',
  body: 'Scanning runs on the phone. There is no account to make, and there are no ads or trackers.',
  rows: [
    { name: 'Photos and journal', value: 'Kept on your iPhone, and in its own backups' },
    { name: 'Scanning', value: 'On the phone, after one 2.4 GB download' },
    { name: 'Packaged foods', value: 'A search or barcode goes to our service to be looked up' },
    { name: 'Apple Health', value: 'Optional. The app adds to it and never reads it' },
    { name: 'Cloud AI', value: 'Not in the TestFlight version. Later, only if you turn it on' },
  ],
  policy: 'Read the privacy policy',
} as const

export const CLOSING = {
  title: 'Nib isn’t hatched yet.',
  body: 'Little Bite is coming soon to iPhone. Until then, send Nib to someone who’d feed it well.',
  titleLive: 'Nib is ready to hatch.',
  bodyLive: 'Little Bite is on the App Store for iPhone.',
  button: 'Share this page',
  copied: 'Link copied.',
  failed: 'Couldn’t copy. The address is in your browser’s bar.',
  store: 'Get Little Bite on the App Store',
} as const

export const FOOTER = {
  disclaimer: 'Calories and nutrients are estimates, not medical or dietary advice.',
  credits: 'Nib and its meadow are drawn live in your browser. Breakfast photo by Andy Li (Wikimedia Commons, CC0). The other foods were generated for this page.',
  madeBy: 'Made by Anthony Lim',
  privacy: 'Privacy policy',
  support: 'Support',
} as const
