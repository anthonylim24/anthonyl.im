import { describe, expect, it } from 'vitest'
import { ITEMS, cleanItem, type ItemSpec, type Trait } from '../world/spec'
import { toyVoice } from '../world/toyVoice'

const toy = (name: string, traits: Trait[] = [], shape: ItemSpec['parts'][number]['shape'] = 'ball', size = 1.1): ItemSpec => ({
  ...ITEMS.gumball.spec, name, traits, size, parts: [{ ...ITEMS.gumball.spec.parts[0], shape }],
})

describe('toy voices', () => {
  it('give the toys people know their own sound', () => {
    expect(toyVoice(ITEMS.basketball.spec).hit).toBe('basketball')
    expect(toyVoice(ITEMS['soccer ball'].spec).hit).toBe('leather')
    expect(toyVoice(ITEMS.balloon.spec)).toMatchObject({ hit: 'balloon', squeeze: 'balloonrub' })
    expect(toyVoice(ITEMS.drum.spec)).toMatchObject({ hit: 'drum', say: 'drum', instrument: true })
    expect(toyVoice(ITEMS.duck.spec).say).toBe('duck')
    expect(toyVoice(ITEMS.apple.spec).chew).toBe('crunch')
  })

  it('know a recolored catalog toy, whose spec no longer matches the catalog', () => {
    const spec = cleanItem({ ...ITEMS.basketball.spec, parts: [{ ...ITEMS.basketball.spec.parts[0], color: '#00FF00' }] })!
    expect(toyVoice(spec).hit).toBe('basketball')
  })

  it.each([
    ['electric guitar', 'strum'], ['grand piano', 'piano'], ['brass bells', 'bell'], ['tiny trumpet', 'horn'], ['red race car', 'honk'],
    ['black cat', 'meow'], ['puppy', 'woof'], ['baby dinosaur', 'roar'], ['bongo drums', 'drum'], ['bath duck', 'duck'],
  ])('lets an invented %s say %s', (name, say) => expect(toyVoice(toy(name)).say).toBe(say))

  it.each([
    ['hot dog', 'dough'], ['bell pepper', 'fruit'], ['unicorn', 'plastic'], ['cupcake tower', 'plastic'], ['water balloon', 'balloon'],
    ['beach ball', 'beachball'], ['gold coin', 'metal'], ['space rock', 'clay'], ['constructor', 'plastic'],
  ])('is not fooled by part of a word: %s', (name, hit) => {
    expect(toyVoice(toy(name))).toMatchObject({ hit })
    expect(toyVoice(toy(name)).say).toBeUndefined()
  })

  it('goes by traits, then shape, when the name says nothing', () => {
    expect(toyVoice(toy('풍선', ['floaty', 'bouncy'])).hit).toBe('balloon')
    expect(toyVoice(toy('곰 인형', ['soft'])).hit).toBe('plush')
    expect(toyVoice(toy('thing', ['bouncy'])).hit).toBe('rubber')
    expect(toyVoice(toy('thing', [], 'box')).hit).toBe('bonk')
    expect(toyVoice(toy('thing')).hit).toBe('plastic')
  })

  it('makes a bigger one lower', () => {
    expect(toyVoice(toy('robot', [], 'box', 1.7)).rate).toBeLessThan(toyVoice(toy('robot', [], 'box', 0.8)).rate)
  })
})
