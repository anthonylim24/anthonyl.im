/*
 * The app's places, and the one list its screenshots come from. A place with no `image` says so on the page. To add a
 * real capture, put a WebP under `public/littlebite/screens/` and fill in `image`. Never put anything here the app
 * did not draw.
 */
export interface AppScreen {
  id: string
  name: string
  /** What you do there, in one line. */
  about: string
  image: { file: string; darkFile?: string; width: number; height: number; alt: string } | null
}

export const SCREENS: readonly AppScreen[] = [
  { id: 'home', name: 'Home', about: 'Nib, today’s total, and your usual foods one tap away.', image: null },
  { id: 'days', name: 'Days', about: 'Everything you ate, by meal, laid out on the grass.', image: null },
  { id: 'trends', name: 'Trends', about: 'What your days add up to, one sentence at a time.', image: null },
  { id: 'nest', name: 'Nest', about: 'Nib’s level, quests, clothes and the album of old coats.', image: null },
]
