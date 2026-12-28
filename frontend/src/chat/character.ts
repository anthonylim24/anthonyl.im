/** Which of the five jellies Lim is: their names on the page, and the visitor's choice, kept on this device. */
import { createContext, useContext } from 'react'
import { CHARACTERS, type CharacterId } from './body/ids'

export { CHARACTERS, type CharacterId }

export const CHARACTER_INFO: Record<CharacterId, { name: string; note: string }> = {
  mochi: { name: 'Mochi', note: 'Soft, milky and round' },
  soda: { name: 'Soda', note: 'A clear, fizzy drop' },
  flan: { name: 'Flan', note: 'Custard with a cherry' },
  cub: { name: 'Cub', note: 'A melon gummy bear' },
  moon: { name: 'Moon', note: 'A floating jellyfish' },
}

const KEY = 'lim-character'

export function readCharacter(): CharacterId {
  try {
    const kept = localStorage.getItem(KEY)
    return CHARACTERS.find((id) => id === kept) ?? 'mochi'
  } catch {
    return 'mochi'
  }
}

export function saveCharacter(id: CharacterId) {
  try {
    if (id === 'mochi') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, id)
  } catch {
    /* private mode */
  }
}

/** The jelly every drawing of Lim on the page is of. */
export const CharacterContext = createContext<CharacterId>('mochi')
export const useCharacter = () => useContext(CharacterContext)
