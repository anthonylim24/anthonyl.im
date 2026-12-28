import { afterEach, describe, expect, it } from 'vitest'
import { CHARACTERS } from '../body/ids'
import { CHARACTER_INFO, readCharacter, saveCharacter } from '../character'

afterEach(() => localStorage.clear())

describe('which character Lim is', () => {
  it('is Mochi until someone chooses, and whoever they chose after that', () => {
    expect(readCharacter()).toBe('mochi')
    for (const id of CHARACTERS) {
      saveCharacter(id)
      expect(readCharacter()).toBe(id)
    }
  })

  it('is Mochi when what was saved is no character', () => {
    localStorage.setItem('lim-character', 'gumdrop')
    expect(readCharacter()).toBe('mochi')
  })

  it('has a name and a line about every one', () => {
    for (const id of CHARACTERS) expect(CHARACTER_INFO[id]).toEqual({ name: expect.stringMatching(/./), note: expect.stringMatching(/./) })
  })
})
