/**
 * What a toy sounds like, worked out from its spec: a catalog toy by its name, an invented one by the
 * words in its name, then its traits, then its shape. So "a brass bell" rings and a toy named in any
 * language still sounds like what it is made of. The set of sounds: docs/lim-sounds.md.
 */
import type { Cue } from '../sound'
import type { ItemSpec } from './spec'

export type ToyVoice = {
  /** It bounces, is kicked, or something runs into it. */
  hit: Cue
  /** What it says when tapped, if that is more than a knock. */
  say?: Cue
  /** Grabbed or hugged. Without one, a faint touch of `hit`. */
  squeeze?: Cue
  /** The first bites. Without one, Lim's own munching. */
  chew?: Cue
  /** Pitch: bigger things sound lower. */
  rate: number
  gain: number
  /** It plays its own notes, so it needs no kalimba. */
  instrument: boolean
}

type Kind = Pick<ToyVoice, 'hit' | 'say' | 'squeeze' | 'chew'> & { rate?: number; gain?: number; instrument?: true }

const RUBBER: Kind = { hit: 'rubber' }
const PLUSH: Kind = { hit: 'plush', squeeze: 'plush', gain: 0.8 }
const DOUGH: Kind = { hit: 'dough', squeeze: 'dough', gain: 0.8 }
const FRUIT: Kind = { hit: 'fruit' }
const CRISP: Kind = { hit: 'fruit', chew: 'crunch', rate: 1.1 }
const PAPER: Kind = { hit: 'paper', squeeze: 'paper', gain: 0.55 }
const PLASTIC: Kind = { hit: 'plastic' }
const METAL: Kind = { hit: 'metal' }
const GLASS: Kind = { hit: 'clink', gain: 0.4 }
const CLAY: Kind = { hit: 'clay' }
const STONE: Kind = { hit: 'clay', rate: 0.7 }
const WOOD: Kind = { hit: 'bonk' }
const ICE: Kind = { hit: 'ice', chew: 'crunch', gain: 0.6 }
const BALLOON: Kind = { hit: 'balloon', squeeze: 'balloonrub', gain: 0.8 }
const LEATHER: Kind = { hit: 'leather' }
const DUCK: Kind = { hit: 'rubber', say: 'duck', squeeze: 'duck', gain: 0.7 }
const GHOST: Kind = { hit: 'plush', say: 'ghost', gain: 0.5 }
const DRUM: Kind = { hit: 'drum', say: 'drum', instrument: true }
const ROAR: Kind = { hit: 'rubber', say: 'roar' }

const CATALOG = new Map<string, Kind>(Object.entries<Kind>({
  'jelly bean': { ...DOUGH, rate: 1.3 },
  gumball: { ...RUBBER, rate: 1.1 },
  ball: { hit: 'beachball' },
  apple: CRISP,
  donut: DOUGH,
  cupcake: DOUGH,
  chili: { ...CRISP, rate: 1.35 },
  'party hat': PAPER,
  crown: { ...METAL, rate: 1.25 },
  sunglasses: { ...PLASTIC, rate: 1.2 },
  teddy: PLUSH,
  pillow: { ...PLUSH, rate: 0.85 },
  drum: DRUM,
  balloon: BALLOON,
  'rubber duck': DUCK,
  cactus: CLAY,
  ghost: GHOST,
  'ice cube': ICE,
  star: { ...RUBBER, rate: 1.25 },
  heart: PLUSH,
  basketball: { hit: 'basketball' },
  'soccer ball': LEATHER,
  rocket: METAL,
  'bubble wand': PLASTIC,
  'snow globe': { ...GLASS, rate: 0.8 },
  'lava lamp': { ...GLASS, rate: 0.7 },
  'disco ball': { ...GLASS, rate: 0.9 },
  'jack-in-the-box': WOOD,
  'rubber chicken': RUBBER,
  magnet: { ...METAL, rate: 0.75 },
  sparkler: { ...PLASTIC, rate: 1.3 },
  umbrella: { ...PAPER, rate: 0.8 },
  kite: PAPER,
  'music box': { ...WOOD, rate: 1.2 },
  crystal: { ...GLASS, rate: 1.2 },
  lantern: PAPER,
  watermelon: { ...FRUIT, rate: 0.75 },
  'ice cream': { ...DOUGH, rate: 1.1 },
  robot: { ...METAL, rate: 0.8 },
  'whoopee cushion': RUBBER,
  'spinning top': { ...WOOD, rate: 1.3 },
  mushroom: { ...DOUGH, rate: 0.9 },
}))

/** Whole words, singular or plural; the first row that matches wins, so food goes before what it is named after. */
const words = (list: string) => new RegExp(`\\b(?:${list})(?:s|es)?\\b`)
const NAMED: readonly (readonly [RegExp, Kind])[] = [
  [words('hot ?dog|ice cream|bread|bun|cake|pancake|dumpling|marshmallow|mochi|pudding|pizza|burger|sandwich|taco|sushi'), DOUGH],
  [words('bell pepper|pepper|carrot|celery|pear|cucumber|pickle|radish|cookie|cracker|chip|pretzel|nut|peanut|acorn|popcorn'), CRISP],
  [words('drumstick'), WOOD],
  [words('drum|bongo|conga|djembe|tambourine|timpani'), DRUM],
  [words('guitar|ukulele|banjo|harp|violin|cello|lute|mandolin'), { ...WOOD, say: 'strum', instrument: true }],
  [words('piano|synth|synthesizer|xylophone|accordion'), { ...WOOD, say: 'piano', instrument: true }],
  [words('bell|doorbell|cowbell|cymbal|gong|triangle'), { ...METAL, say: 'bell', instrument: true }],
  [words('trumpet|horn|tuba|trombone|sax|saxophone|bugle|flute|clarinet|whistle|kazoo'), { ...METAL, say: 'horn', instrument: true }],
  [words('duck|ducky|duckling'), DUCK],
  [words('teddy|teddy bear|plushie|plush|pillow|cushion|blanket|towel|sock|scarf|sweater|doll|bunny|rabbit|sheep|yarn'), PLUSH],
  [words('cat|kitten|kitty'), { ...PLUSH, say: 'meow' }],
  [words('dog|puppy|corgi|wolf|fox'), { ...PLUSH, say: 'woof' }],
  [words('dinosaur|dino|t-rex|dragon|monster|godzilla|lion|tiger'), ROAR],
  [words('ghost|spirit|phantom'), GHOST],
  [words('car|truck|bus|van|taxi|tractor|train|scooter|motorcycle|bike'), { ...PLASTIC, say: 'honk' }],
  [words('balloon'), BALLOON],
  [words('basketball'), { hit: 'basketball' }],
  [words('beach ?ball'), { hit: 'beachball' }],
  [words('soccer|football|volleyball|baseball|softball|rugby|punching bag'), LEATHER],
  [words('bowling'), STONE],
  [words('tennis|golf|bouncy ball|rubber'), RUBBER],
  [words('ping ?pong'), { ...PLASTIC, rate: 1.3 }],
  [words('ice cube|icicle|iceberg'), ICE],
  [words('glass|bottle|vase|bulb|lamp|crystal|gem|diamond|ruby|emerald|jewel|marble|snow ?globe'), GLASS],
  [words('robot|sword|key|coin|spoon|fork|pan|can|anchor|wrench|hammer|medal|trophy|rocket|tin|metal|steel|iron|gold|silver|ring|ufo'), METAL],
  [words('rock|stone|brick|boulder|meteor|asteroid|moon|statue'), STONE],
  [words('mug|cup|teacup|teapot|pot|plate|bowl|clay'), CLAY],
  [words('book|letter|map|paper|envelope|newspaper|card|kite|lantern|origami'), PAPER],
  [words('wood|wooden|block|chair|table|log|box|crate|chest|skateboard|barrel'), WOOD],
]

function byTraits({ traits, parts }: ItemSpec): Kind {
  const has = (trait: ItemSpec['traits'][number]) => traits.includes(trait)
  if (has('edible')) return has('cold') ? ICE : has('soft') ? DOUGH : FRUIT
  if (has('floaty') && has('bouncy')) return BALLOON
  if (has('soft') || has('cozy')) return PLUSH
  if (has('scary')) return { ...RUBBER, say: has('floaty') ? 'ghost' : 'roar' }
  if (has('bouncy')) return RUBBER
  if (has('cold')) return ICE
  if (has('heavy')) return STONE
  if (has('floaty')) return PAPER
  if (has('glasses')) return PLASTIC
  if (has('hat')) return PLUSH
  if (has('glowing')) return GLASS
  return parts[0]?.shape === 'box' || parts[0]?.shape === 'cylinder' ? WOOD : PLASTIC
}

export function toyVoice(spec: ItemSpec): ToyVoice {
  const known = CATALOG.get(spec.name) ?? NAMED.find(([pattern]) => pattern.test(spec.name))?.[1]
  const { rate = 1, gain = 1, instrument = false, ...cues } = known ?? byTraits(spec)
  return { ...cues, gain, instrument, rate: rate * Math.min(1.3, Math.max(0.75, Math.sqrt(1.1 / spec.size))) }
}
