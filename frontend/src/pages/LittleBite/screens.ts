/*
 * The app's places, and the one list its screenshots come from. They are WebPs of the
 * real app under `public/littlebite/screens/`. Never put anything here the app did not draw.
 */
export interface AppScreen {
  id: string
  name: string
  /** What you do there, in one line. */
  about: string
  image: { file: string; darkFile: string; width: number; height: number; alt: string }
}

export const SCREENS: readonly AppScreen[] = [
  { id: 'home', name: 'Home', about: 'Nib, today’s total, and your usual foods one tap away.', image: { file: 'home-light.webp', darkFile: 'home-dark.webp', width: 720, height: 1565, alt: 'Nib smiles in a green meadow, above usual foods and a box to say or type what you had.' } },
  { id: 'days', name: 'Days', about: 'Everything you ate, by meal, laid out on the grass.', image: { file: 'days-light.webp', darkFile: 'days-dark.webp', width: 720, height: 1565, alt: 'Today’s total and breakfast on the day page, with a pancake, scrambled eggs and bacon.' } },
  { id: 'trends', name: 'Trends', about: 'What your days add up to, one sentence at a time.', image: { file: 'trends-light.webp', darkFile: 'trends-dark.webp', width: 720, height: 1565, alt: 'A week of meals stacked by day against a goal line, under the words You’re landing close to your goal.' } },
  { id: 'nest', name: 'Nest', about: 'Nib’s level, quests, clothes and the album of old coats.', image: { file: 'nest-light.webp', darkFile: 'nest-dark.webp', width: 720, height: 1565, alt: 'Nib in the Nest, at level 14, seven days in a row, with today’s quests.' } },
]
