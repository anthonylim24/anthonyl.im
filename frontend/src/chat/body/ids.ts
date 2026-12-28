/** The five jellies. On their own, so the page can name them without the scene's code. */
export const CHARACTERS = ['mochi', 'soda', 'flan', 'cub', 'moon'] as const
export type CharacterId = (typeof CHARACTERS)[number]
