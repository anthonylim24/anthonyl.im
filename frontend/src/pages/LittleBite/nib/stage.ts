import { TAP } from '../chapters'
import { ACT_LENGTH, IDLE, type ActName, type Mood, type Pose } from './acts'
import type { Morsel } from './coat'
import { compile, EYE_DISTANCE, type View } from './gl'
import { lightAt } from './light'
import { clamp, lerp, pick, Spring, unit, type Vec3 } from './math'
import { AIR, Motes, type Air } from './motes'
import { Minis, TABLE, type MiniArt } from './mini'
import { Nib, type Touch } from './nib'
import { CREATURE, HAIRS, Painter } from './painter'
import { Photo, type Found, type PhotoStep, type Room } from './photo'
import { GROUND, Piece, type Eater, type Phase } from './piece'
import { voice } from './voice'
import { CLOTHES, Wardrobe, type Garment } from './wear'
import { BLADES, MEADOW, spanOf, World } from './world'

/** Where the creature stands: its center and radius, in CSS pixels of the canvas. */
export interface Place {
  x: number
  y: number
  R: number
  /** The sky around it that has no words over it. A side at the screen's edge is open. */
  air?: Air
}

/** A food the stage can draw. */
export interface Dish {
  id: string
  picture: string
  relief: string
  crumbs: readonly string[]
}

/** A photo and the foods found in it. */
export interface Scan {
  photo: string
  found: readonly (Dish & { food: string; box: readonly [number, number, number, number] })[]
}

export interface StageEvents {
  /** The creature says something. `aside` lines are small talk, not worth interrupting a reader for. */
  say(line: string, aside: boolean): void
  /** The last of a food has gone. */
  eaten(ids: readonly string[]): void
  photo(step: PhotoStep): void
  /** The scene can no longer be drawn. */
  lost(): void
}

/** Shares of hair and grass, and the sharpest the picture gets, from best to lightest. */
const LEVELS: readonly (readonly [hair: number, grass: number, sharp: number])[] = [
  [1, 1, 2],
  [0.8, 0.8, 1.75],
  [0.6, 0.6, 1.5],
  [0.42, 0.42, 1.2],
]
/** Below this the fur's fine hairs break up into dots. A phone has few enough pixels to always afford it; a big window doesn't. */
const FINE = 1.75
/** The short side of a phone's screen is under this, whichever way up it is held. */
const PHONE = 500
/** A frame that takes longer than this is late, in seconds. */
const LATE = 0.0215

const EATING: readonly Phase[] = ['swell', 'fly', 'bite']
/** When a food can be picked up or served. */
const LOOSE: readonly Phase[] = ['stand', 'sprout', 'held', 'return']

const picture = async (src: string) => {
  const image = new Image()
  image.src = src
  await image.decode()
  return image
}

/** The live scene: the creature, its meadow, everything flying about, and how it answers a touch. */
export class Stage {
  readonly nib: Nib
  readonly calm: boolean
  private readonly gl: WebGL2RenderingContext
  private readonly canvas: HTMLCanvasElement
  private readonly on: StageEvents
  private readonly painter: Painter
  private readonly world: World
  private readonly minis: Minis
  private readonly motes: Motes
  private readonly wardrobe: Wardrobe
  private readonly eater: Eater
  private readonly arts = new Map<string, Promise<MiniArt>>()
  private readonly x = new Spring(0, 46, 13)
  private readonly y = new Spring(0, 46, 13)
  private readonly R = new Spring(1, 46, 13)
  private readonly hour: Spring
  private readonly gloom = new Spring(0, 6, 5)
  private readonly bloom = new Spring(0.35, 5, 4.5)
  private view: View = { x: 0, y: 0, R: 1, w: 1, h: 1 }
  private table: Piece[] = []
  private tossed: Piece[] = []
  private photo: Photo | null = null
  private room: Room = { x: 0, y: 1, w: 2, half: 1.5 }
  private level: number
  private slow: number[] = []
  private frame = 0
  private then = 0
  private shown = true
  private gone = false
  private placed = false
  private gaze = 0
  private idle = 3
  private snore = 0
  private stroked: { id: number; x: number; y: number; x0: number; y0: number; moved: number; began: number; last: number; on: Touch | null; joy: number; purred: number } | null = null
  /** The food in the visitor's hand. It has no piece until there is one to hold: it may still be loading, or growing back. */
  private carried: { food: string; piece: Piece | null; id: number; x: number; y: number; x0: number; y0: number; strayed: number; moved: boolean; began: number } | null = null
  private scans = 0
  private boops = 0
  private timers = new Set<number>()

  /** Null when this browser cannot draw it. */
  static async create(canvas: HTMLCanvasElement, on: StageEvents, { calm, hour, light }: { calm: boolean; hour: number; light?: boolean }) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true })
    if (!gl) return null
    const programs = await compile(gl, { ...CREATURE, ...MEADOW, ...TABLE, ...AIR, ...CLOTHES })
    return programs && new Stage(gl, canvas, programs, on, calm, hour, light ? 1 : 0)
  }

  private constructor(
    gl: WebGL2RenderingContext,
    canvas: HTMLCanvasElement,
    programs: NonNullable<Awaited<ReturnType<typeof compile<keyof (typeof CREATURE & typeof MEADOW & typeof TABLE & typeof AIR & typeof CLOTHES)>>>>,
    on: StageEvents,
    calm: boolean,
    hour: number,
    level: number,
  ) {
    this.gl = gl
    this.canvas = canvas
    this.on = on
    this.calm = calm
    this.level = level
    this.nib = new Nib(calm)
    this.painter = new Painter(gl, programs)
    this.world = new World(gl, programs)
    this.minis = new Minis(gl, programs)
    this.motes = new Motes(gl, programs.mote)
    this.wardrobe = new Wardrobe(gl, programs.wear)
    this.hour = new Spring(hour, 7, 5.4)
    this.eater = {
      calm,
      hold: (high) => {
        const m = this.at(this.nib.mouth())
        return this.into(m.x, m.y + (0.04 + high * 0.22) * this.view.R, 2.75)
      },
      look: (at) => {
        const p = this.at(at)
        this.look(p.x, p.y)
      },
      lookNear: () => this.look(this.view.x, this.view.y + this.view.R * 0.4),
      crunch: (bite, crumbs) => {
        const m = this.at(this.nib.mouth())
        this.nib.chewSide = bite % 2 ? 1 : -1
        this.nib.kick(-0.6, 1.4)
        this.motes.crumbs(m.x + this.nib.chewSide * 8, m.y + this.view.R * 0.12, 6, crumbs)
        voice.crunch()
      },
    }
    canvas.addEventListener('webglcontextlost', this.lost)
    document.addEventListener('visibilitychange', this.wake)
    this.tune()
  }

  /* ── The page's side ───────────────────────────────────────── */

  /** Fits the canvas to its box. `places` are everywhere the creature will stand, so the meadow reaches past all of them. */
  fit(w: number, h: number, places: readonly Place[]) {
    this.view.w = w
    this.view.h = h
    const sharp = Math.min(devicePixelRatio || 1, Math.max(LEVELS[this.level][2], Math.min(w, h) < PHONE ? FINE : 0))
    this.canvas.width = Math.round(w * sharp)
    this.canvas.height = Math.round(h * sharp)
    this.world.fit(spanOf(places.map((p) => ({ ...p, w, h }))), sharp)
    this.places = places
    this.draw()
  }
  private places: readonly Place[] = []
  private air: Air | null = null

  stand({ x, y, R, air }: Place, at?: 'once') {
    this.air = air ?? null
    this.x.to = x
    this.y.to = y
    this.R.to = R
    if (!this.placed || at || this.calm) {
      this.placed = true
      for (const s of [this.x, this.y, this.R]) s.settle()
    }
    this.draw()
  }

  light(hour: number, at?: 'once') {
    this.hour.to = hour
    if (at || this.calm) this.hour.settle()
    this.draw()
  }

  /** How it is. Unwell, it loses its shine and the sky clouds over. */
  feel({ health = 1, mood = 'well', fullness = 0.4, strength = 0 }: { health?: number; mood?: Mood; fullness?: number; strength?: number }) {
    this.nib.feel(health, fullness)
    this.nib.mood = mood
    this.nib.strength = strength
    this.gloom.to = this.nib.p.decay.to * 0.92
    this.bloom.to = clamp(0.1 + this.nib.plants * 0.075) * (1 - this.nib.p.decay.to * 0.9)
    this.idle = 2.5
    this.draw()
  }

  wear(food: readonly Morsel[], plants: number, growing = true) {
    this.nib.plants = plants
    this.nib.wear(food, growing)
    this.bloom.to = clamp(0.1 + plants * 0.075) * (1 - this.nib.p.decay.to * 0.9)
    this.draw()
  }

  /** 0 to 4 through its five ages. */
  grow(age: number) {
    if (age === this.nib.p.age.to) return
    this.nib.p.age.to = age
    this.nib.kick(3.2, 2.6)
    this.draw()
  }

  dress(garment: Garment) {
    if (!this.wardrobe.put(garment)) return
    this.nib.hatted = garment === 'hat'
    this.nib.wrapped = garment === 'scarf'
    if (garment !== 'none') this.nib.kick(1.8, 1.6)
    this.draw()
  }

  /** Every spring where it is going, for a first frame or a still picture. */
  settle() {
    for (const s of [this.x, this.y, this.R, this.hour, this.gloom, this.bloom]) s.settle()
    this.nib.still()
    this.draw()
  }

  act(name: ActName, len = ACT_LENGTH[name] ?? 1.6) {
    if (this.calm) return
    this.nib.do(name, len)
    if (name === 'yawn') voice.yawn()
    if (name === 'giggle') voice.giggle()
  }

  confetti() {
    if (!this.calm) this.motes.confetti(this.view.x, this.view.y - this.view.R * 0.6, 90, this.view.R * 3)
  }

  /** Sets foods out in the grass. Each stands where its `spot` is on screen, `wide` pixels across. */
  async lay(dishes: readonly { dish: Dish; x: number; y: number; wide: number }[]) {
    const arts = await Promise.all(dishes.map(({ dish }) => this.art(dish).catch(() => null)))
    if (this.gone) return
    const home: Place = { x: this.x.to, y: this.y.to, R: this.R.to }
    dishes.forEach(({ dish, x, y, wide }, i) => {
      const art = arts[i]
      if (!art) return this.lack(dish.id)
      this.missing.delete(dish.id)
      let piece = this.table.find((p) => p.id === dish.id)
      const isNew = !piece
      piece ??= new Piece(dish.id, art, dish.crumbs.map((c) => unit(c)), i)
      /* As near as the grass is at that height on the screen. */
      const w = clamp((-GROUND * home.R) / Math.max(1, y + wide * 0.4 - home.y), 0.36, 0.76)
      const z = (1 - w) * EYE_DISTANCE
      piece.size = ((wide * w) / home.R) * 0.96
      const at: Vec3 = [((x - home.x) * w) / home.R, (-(y - home.y) * w) / home.R, z]
      piece.home = [at[0], at[1] - piece.art.h * piece.size * 0.435, z]
      if (isNew) {
        piece.flat = true
        this.table.push(piece)
        this.after(this.calm ? 0 : i * 70, () => piece && this.regrow(piece))
      }
    })
    this.draw()
  }

  /** Foods in the grass come up while they can be fed, and go down when the page moves on. */
  setTable(out: boolean) {
    this.tableOut = out
    if (!out) this.waiting = []
    for (const p of this.table) {
      if (!out) p.sink()
      else if (p.phase === 'kept') p.sprout()
    }
    this.draw()
  }

  private regrow(piece: Piece) {
    if (!this.tableOut || piece.phase !== 'kept') return
    piece.sprout()
    this.draw()
  }

  /** A food whose pictures would not load. Whoever asked for it already is still fed. */
  private lack(id: string) {
    this.missing.add(id)
    if (!this.waiting.includes(id)) return
    this.waiting = this.waiting.filter((w) => w !== id)
    this.on.eaten([id])
  }
  private readonly missing = new Set<string>()

  /**
   * Feeds one of the foods in the grass: now, or as soon as the mouth is free and the food is there. A request is never
   * lost. False only when this scene has no such food to give.
   */
  serve(id: string) {
    if (this.missing.has(id)) return false
    this.rouse()
    if (!this.waiting.includes(id)) this.waiting.push(id)
    this.next()
    this.draw()
    return true
  }
  /** Foods asked for and not begun, oldest first. */
  private waiting: string[] = []

  private next() {
    if (!this.waiting.length || this.table.some((p) => EATING.includes(p.phase))) return
    for (const id of this.waiting) {
      const piece = this.table.find((p) => p.id === id)
      if (!piece || piece === this.carried?.piece || !LOOSE.includes(piece.phase)) continue
      this.waiting = this.waiting.filter((w) => w !== id)
      piece.serve()
      voice.whoosh()
      return
    }
  }
  private tableOut = true

  /** Throws a food from a point on screen. They are eaten one at a time, and a pile-up is dropped. */
  async toss(dish: Dish, x: number, y: number, wide: number) {
    const art = await this.art(dish)
    if (this.gone || this.tossed.length > 2) return
    const piece = new Piece(dish.id, art, dish.crumbs.map((c) => unit(c)), 0)
    piece.pace = 0.7
    piece.size = 0.62
    const z = 1.4
    piece.toss(this.into(x, y, z), (wide * (1 - z / EYE_DISTANCE)) / this.view.R)
    this.tossed.push(piece)
    voice.whoosh()
  }

  /** Foods still on their way to the mouth. */
  get flying() {
    return this.tossed.length
  }

  /** Puts a photo behind the creature and plays the scan. */
  async scan(scan: Scan, still = false): Promise<'playing' | 'dropped' | 'failed'> {
    this.endScan()
    const mine = this.scans
    const pictures = await Promise.all([scan.photo, ...scan.found.flatMap((f) => [f.picture, f.relief])].map(picture)).catch(() => null)
    if (this.gone || mine !== this.scans) return 'dropped'
    if (!pictures) return 'failed'
    const image = pictures.shift()
    if (!image) return 'failed'
    const found: Found[] = scan.found.map((f, i) => {
      const [face, relief] = [pictures[i * 2], pictures[i * 2 + 1]]
      return { id: f.food, box: f.box, image: face, piece: new Piece(f.id, this.artOf(face, relief), f.crumbs.map((c) => unit(c)), i) }
    })
    const photo = new Photo(this.minis, image, found, (step) => {
      if (step === 'serve') voice.whoosh()
      if (step === 'ready') this.nib.kick(3.4, 2.4)
      this.on.photo(step)
      if (step === 'done') this.endScan()
    })
    const left = new Map<string, number>()
    for (const f of found) left.set(f.id, (left.get(f.id) ?? 0) + 1)
    photo.onAte = (piece) => {
      const food = found.find((f) => f.piece === piece)?.id ?? piece.id
      left.set(food, (left.get(food) ?? 1) - 1)
      if (!left.get(food)) this.on.eaten([food])
    }
    this.photo = photo
    if (still || this.calm) photo.skip(this.room)
    this.on.photo(photo.step)
    this.draw()
    return 'playing'
  }

  /** Where the scan's photo stands, on screen. */
  setRoom(x: number, y: number, w: number, half: number, home: Place) {
    const k = 1 + 0.9 / EYE_DISTANCE
    this.room = { x: ((x - home.x) * k) / home.R, y: (-(y - home.y) * k) / home.R, w: (w * k) / home.R, half: (half * (1 - 2.2 / EYE_DISTANCE)) / home.R }
  }

  /** Eats what the photo served, or will as soon as it has. False when there is no photo here. */
  feedScan() {
    if (!this.photo) return false
    if (this.calm) {
      this.on.eaten([...new Set(this.photo.found.map((f) => f.id))])
      this.endScan()
      this.on.photo('done')
      return true
    }
    this.photo.feed()
    return true
  }

  /** Puts the photo away, and calls off one still loading. */
  endScan() {
    this.scans++
    this.photo?.close()
    this.photo = null
    this.world.mat = [0, 0, 0, 0]
    this.draw()
  }

  /** A stroke without a pointer. */
  pet() {
    this.rouse()
    this.act('bliss', 1.4)
    if (!this.calm) {
      this.motes.hearts(this.view.x, this.view.y - this.view.R * 0.9, this.view.R, 3, this.view.R * 1.2)
      this.nib.stroke([-0.4, 0.75, 0.6], [0.4, -0.1, 0])
      this.nib.stroke([0.35, 0.8, 0.6], [0.4, -0.1, 0])
    }
    voice.purr()
    this.say(['Right there. Yes.', 'Mmm.', 'Don’t stop.'])
  }

  /** Drawing stops while the canvas is off screen. */
  show(on: boolean) {
    this.shown = on
    this.wake()
  }

  destroy() {
    this.gone = true
    cancelAnimationFrame(this.frame)
    for (const t of this.timers) clearTimeout(t)
    this.canvas.removeEventListener('webglcontextlost', this.lost)
    document.removeEventListener('visibilitychange', this.wake)
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  /* ── Touch ─────────────────────────────────────────────────── */

  /** The food under a point, if any. */
  private under(x: number, y: number) {
    return this.table.find((p) => {
      if (p.phase !== 'stand') return false
      const at = this.at(p.at)
      const k = (this.view.R * p.scale) / (1 - p.at[2] / EYE_DISTANCE)
      return Math.abs(at.x - x) < Math.max(22, p.art.w * k * 0.5) && Math.abs(at.y - y) < Math.max(22, p.art.h * k * 0.5)
    })
  }

  /** Takes a food in hand by name. False only when this scene has no such food. */
  grab(id: number, food: string, x: number, y: number): boolean {
    if (this.missing.has(food)) return false
    this.rouse()
    this.carried?.piece?.begin('return')
    this.carried = { food, piece: null, id, x, y, x0: x, y0: y, strayed: 0, moved: false, began: performance.now() }
    return true
  }

  /** Brings the food in hand up off the grass once it is there to lift. */
  private lift() {
    const held = this.carried
    if (!held?.moved) return
    if (!held.piece) {
      const piece = this.table.find((p) => p.id === held.food)
      if (!piece || !LOOSE.includes(piece.phase)) return
      this.waiting = this.waiting.filter((w) => w !== held.food)
      held.piece = piece
      piece.begin('held')
      voice.boop()
    }
    held.piece.held = this.into(held.x, held.y - 18, 2.4)
  }

  /** True when the touch is the scene's to keep. */
  down(id: number, x: number, y: number): boolean {
    this.rouse()
    const piece = this.under(x, y)
    if (piece) return this.grab(id, piece.id, x, y)
    const fly = this.motes.butterfly
    if (fly && Math.hypot(x - fly.x, y - fly.y) < 44) {
      fly.scared = true
      return true
    }
    const now = performance.now()
    const on = this.touch(x, y)
    this.look(x, y)
    this.stroked = { id, x, y, x0: x, y0: y, moved: 0, began: now, last: now, on, joy: 0, purred: 0 }
    return on !== null
  }

  move(id: number, x: number, y: number, hovering: boolean) {
    const held = this.carried
    if (held?.id === id) {
      held.x = x
      held.y = y
      held.strayed = Math.max(held.strayed, Math.hypot(x - held.x0, y - held.y0))
      held.moved ||= held.strayed > 8
      this.lift()
      this.draw()
      return
    }
    const s = this.stroked
    if (!s || s.id !== id) {
      if (hovering && !this.busy) this.look(x, y)
      return
    }
    const dx = x - s.x
    const dy = y - s.y
    const now = performance.now()
    s.moved += Math.hypot(dx, dy)
    s.x = x
    s.y = y
    s.last = now
    this.look(x, y)
    const at = s.on && this.touch(x, y)
    if (!at) return
    const push = [dx, -dy, 0].map((k) => clamp(k / 26, -0.42, 0.42)) as Vec3
    const latest = this.nib.brush[0]
    if (Math.hypot(dx, dy) > 1.5) {
      if (latest && Math.hypot(...at.at.map((v, i) => v - latest.p[i])) < 0.16) {
        latest.p = at.at
        latest.v = latest.v.map((v, i) => lerp(v, push[i], 0.5)) as Vec3
        latest.w = 1
      } else {
        this.nib.stroke(at.at, push)
      }
    }
    s.joy += Math.hypot(dx, dy) / this.view.R
    if (s.joy > 1.1 && now - s.purred > 620) {
      if (!s.purred) this.say(this.unwell ? ['That helps.', 'Stay a minute?'] : ['Right there. Yes.', 'Mmm.', 'Don’t stop.'])
      s.purred = now
      voice.purr()
      this.act(this.unwell ? 'soothe' : s.joy > 9 ? 'love' : 'bliss', 1.1)
      if (!this.unwell || s.joy > 5) this.motes.hearts(x, y - 14, this.view.R)
    }
  }

  /** True when letting go fed it. */
  up(id: number, cancelled: boolean): boolean {
    const held = this.carried
    if (held?.id === id) {
      this.carried = null
      const mouth = this.at(this.nib.mouth())
      const tapped = !held.moved || (performance.now() - held.began < TAP.ms && held.strayed < TAP.px)
      /* Judged by the hand, not by the food trailing after it. Near the mouth will do, and so will anywhere on Nib. */
      const near = Math.hypot(held.x - mouth.x, held.y - 18 - mouth.y) < this.view.R * 1.1
      /* The foods wait at its feet, so one carried out and back to where it was picked up is being put back. */
      const home = held.strayed >= TAP.px && Math.hypot(held.x - held.x0, held.y - held.y0) < TAP.px
      const given = tapped || (!home && (near || !!this.touch(held.x, held.y)))
      const fed = !cancelled && given && this.serve(held.food)
      if (!fed) held.piece?.begin('return')
      this.draw()
      return fed
    }
    this.release(id, cancelled)
    return false
  }

  private release(id: number, cancelled: boolean) {
    const s = this.stroked
    if (!s || s.id !== id) return
    this.stroked = null
    if (cancelled || !s.on) return
    if (s.moved < 9) return this.poke(s.on, s.x, s.y)
    const run = s.x - s.x0
    const ms = performance.now() - s.began
    const flicked = ms < 420 && Math.abs(run) > this.view.R * 0.7 && Math.abs(run) > Math.abs(s.y - s.y0) * 1.5
    if (flicked && !this.calm) {
      this.nib.spinSpeed = Math.sign(run) * clamp((Math.abs(run) / ms) * 9, 7, 17)
      voice.whoosh()
      this.after(900, () => {
        this.act('wow', 0.9)
        this.say(['Again!'])
      })
    }
  }

  private get unwell() {
    return this.nib.mood === 'sad' || this.nib.mood === 'rotten'
  }

  /** A tap means something different depending on where it lands. */
  private poke({ d, knot }: Touch, x: number, y: number) {
    const { nib } = this
    nib.kick(1.2, 1.6)
    if (nib.mood === 'sleep') return this.say(['Mmf. Five more minutes.'])
    const top = this.at(nib.topknot())
    if (knot || Math.hypot(x - top.x, y - top.y) < this.view.R * 0.3) {
      nib.p.tip.speed += (x < top.x ? -1 : 1) * 16
      nib.p.perk.speed += 9
      voice.boop()
      return this.say(['Mind the topknot.', 'It’s tied. It’s fine.', 'Boing.'])
    }
    const mouth = this.at(nib.mouth())
    if (Math.hypot(x - mouth.x, y - mouth.y) < this.view.R * 0.17) {
      if (++this.boops % 3 === 0 && !this.unwell) {
        this.act('sneeze', 1.5)
        voice.sneeze()
        this.after(850, () => this.motes.seeds(mouth.x, mouth.y, 14))
        return this.say(['Achoo!'])
      }
      nib.blink = 1
      nib.p.pitch.speed -= 2
      voice.boop()
      return this.say(['Boop.', 'Right in the face.', 'Boop yourself.'])
    }
    if (d[2] > 0 && d[1] < -0.18 && Math.abs(d[0]) < 0.62) {
      if (this.unwell) {
        this.act('soothe', 1.6)
        return this.say(['My tummy hurts.'])
      }
      this.act('giggle', 1.5)
      return this.say(['That tickles!', 'Not the belly!', 'Ha! Stop. Don’t stop.'])
    }
    voice.boop()
    this.act('giggle', 0.9)
  }

  private say(lines: readonly string[]) {
    this.on.say(pick(lines), true)
  }

  /* ── Every frame ───────────────────────────────────────────── */

  private at(p: Vec3) {
    const { x, y, R } = this.view
    const w = 1 - p[2] / EYE_DISTANCE
    return { x: x + (p[0] * R) / w, y: y - (p[1] * R) / w }
  }
  /** The place in the scene under a point on screen, at a depth. */
  private into(x: number, y: number, z: number): Vec3 {
    const w = 1 - z / EYE_DISTANCE
    return [((x - this.view.x) * w) / this.view.R, (-(y - this.view.y) * w) / this.view.R, z]
  }
  private touch(x: number, y: number) {
    return this.nib.touch((x - this.view.x) / this.view.R, -(y - this.view.y) / this.view.R)
  }
  private look(x: number, y: number) {
    const eye = this.at([0, 0.2, 0.9])
    this.nib.lookX = clamp((x - eye.x) / (this.view.R * 1.5), -1, 1)
    this.nib.lookY = clamp((y - eye.y) / (this.view.R * 1.6), -1, 1)
    this.gaze = 2
  }
  private rouse() {
    this.idle = 3 + Math.random() * 3
  }
  private after(ms: number, run: () => void) {
    if (!ms) return run()
    const t = window.setTimeout(() => {
      this.timers.delete(t)
      if (!this.gone) run()
    }, ms)
    this.timers.add(t)
  }

  private art(dish: Dish) {
    let art = this.arts.get(dish.id)
    if (!art) {
      art = Promise.all([picture(dish.picture), picture(dish.relief)]).then(([face, relief]) => this.artOf(face, relief))
      this.arts.set(dish.id, art)
    }
    return art
  }
  private artOf(face: HTMLImageElement, relief: HTMLImageElement): MiniArt {
    const { naturalWidth: w, naturalHeight: h } = face
    const m = Math.sqrt(w * h)
    const k = Math.min(1, (1.35 * m) / Math.max(w, h))
    return { picture: this.minis.texture(face), relief: this.minis.texture(relief, true), w: (w / m) * k, h: (h / m) * k }
  }

  private get busy() {
    return this.photo !== null || this.carried !== null || this.tossed.length > 0 || this.waiting.length > 0 || this.table.some((p) => EATING.includes(p.phase))
  }

  private readonly lost = (event: Event) => {
    event.preventDefault()
    this.gone = true
    cancelAnimationFrame(this.frame)
    this.on.lost()
  }

  private readonly wake = () => {
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.slow = []
    if (!this.gone && this.shown && !document.hidden) {
      this.then = performance.now()
      this.frame = requestAnimationFrame(this.tick)
    }
  }

  /** Asks for a picture. A calm scene is drawn only when something in it changes. */
  private draw() {
    if (this.calm && !this.frame) this.wake()
  }

  private readonly tick = (now: number) => {
    const dt = clamp((now - this.then) / 1000, 0, 0.05)
    this.then = now
    this.step(this.calm ? 0.016 : dt)
    this.render(dt)
    this.frame = 0
    if (!this.calm || this.painter.dressing || this.busy) this.frame = requestAnimationFrame(this.tick)
    if (!this.calm) this.pace((now - (this.last || now)) / 1000)
    this.last = now
  }
  private last = 0

  private step(dt: number) {
    const { nib, view } = this
    for (const s of [this.x, this.y, this.R, this.hour, this.gloom, this.bloom]) {
      if (this.calm) s.settle()
      else s.step(dt)
    }
    view.x = this.x.v
    view.y = this.y.v
    view.R = this.R.v
    nib.over = null
    this.eat(dt)
    this.live(dt)
    nib.step(dt)
  }

  private eat(dt: number) {
    const { nib } = this
    const o: Pose = { wet: 0, tilt: 0, perk: 0.6, smile: 0.9, lid: 0, wince: 0 }
    if (this.photo) {
      const { photo } = this
      photo.update(dt, nib.t, this.room, this.eater, o)
      this.world.mat = this.photo ? photo.mat : [0, 0, 0, 0]
      nib.over = o
      nib.act = null
    }
    this.lift()
    this.next()
    const eating = (p: Piece) => EATING.includes(p.phase)
    for (const piece of this.table) {
      const was = eating(piece)
      piece.step(dt, nib.t, this.eater, o)
      if (piece.phase === 'swell') {
        this.eater.look(piece.at)
        Object.assign(o, { open: 0.3, smile: 0.4, pupil: 1.18, perk: 1.2, al: 0.7, ar: 0.7 })
      }
      if (eating(piece)) {
        nib.over = o
        nib.act = null
      }
      if (was && piece.eaten) {
        this.on.eaten([piece.id])
        piece.clear()
        this.after(900, () => this.regrow(piece))
      }
    }
    const [next] = this.tossed
    if (next) {
      next.step(dt, nib.t, this.eater, o)
      nib.over = o
      nib.act = null
      if (next.eaten) {
        this.tossed.shift()
        this.on.eaten([next.id])
      }
    }
    if (this.carried?.moved && this.carried.piece) {
      const at = this.at(this.carried.piece.at)
      const mouth = this.at(nib.mouth())
      const near = clamp(1.5 - (Math.hypot(at.x - mouth.x, at.y - mouth.y) / this.view.R) * 0.62, 0.18, 1)
      this.look(at.x, at.y)
      nib.over = { ...o, open: near * 0.85, smile: 1 - near, pupil: 1.16, perk: 0.5 + near, al: 0.5 + near * 0.4, ar: 0.5 + near * 0.4 }
      nib.act = null
    }
  }

  /** What it does when nobody is asking anything of it. */
  private live(dt: number) {
    const { nib, motes, view } = this
    const awake = nib.mood !== 'sleep'
    const night = this.hour.v > 18.8 || this.hour.v < 6.6
    if (!this.calm) motes.visit(dt, awake && !night && !this.unwell && !this.busy, view, this.air)
    if (!awake) {
      nib.lookX = nib.lookY = 0
      this.snore -= dt
      if (this.snore < 0 && !this.calm) {
        this.snore = 1.5
        const head = this.at([0.35, 0.8, 0.5])
        motes.snore(head.x, head.y, unit('#F6F1E4'))
      }
      return
    }
    if (this.busy || this.stroked?.on) return
    this.gaze -= dt
    if (this.gaze < 0) {
      this.gaze = 1.2 + Math.random() * 2.6
      nib.lookX = Math.random() < 0.4 ? 0 : (Math.random() - 0.5) * 1.3
      nib.lookY = (Math.random() - 0.5) * 0.7
    }
    this.idle -= dt
    if (this.idle < 0 && !nib.act) {
      this.idle = 5 + Math.random() * 6
      const list: ActName[] = [...IDLE[nib.mood]]
      if (nib.strength > 0.4) list.push('flex', 'flex')
      if (night) list.push('yawn', 'yawn')
      if (list.length) this.act(pick(list))
    }
  }

  private render(dt: number) {
    const { nib, view, minis, photo } = this
    const light = lightAt(this.hour.v, clamp(this.gloom.v))
    this.world.draw(nib, view, light, clamp(this.bloom.v))
    const print = photo?.print
    if (print && photo.behind) minis.print(print, view, light, nib.t)
    this.painter.draw(nib, view, light)
    this.wardrobe.draw(dt, nib, view, light)
    if (print && !photo.behind) minis.print(print, view, light, nib.t)
    const pieces = [...this.table, ...this.tossed, ...(photo?.found.map((f) => f.piece) ?? [])]
    minis.foods(pieces.flatMap((p) => p.drawn ?? []), nib, view, light)
    this.motes.draw(this.calm ? 0 : dt, this.calm ? 0 : nib.t, view, light.stars, clamp(this.gloom.v))
  }

  /** If a device can't keep up, thin the fur and grass a step rather than stutter. */
  private pace(dt: number) {
    if (dt <= 0 || dt > 0.2) return
    this.slow.push(dt)
    if (this.slow.length < 90) return
    const middle = this.slow.sort((a, b) => a - b)[45]
    this.slow = []
    if (middle > LATE && this.level < LEVELS.length - 1) {
      this.level++
      this.tune()
      this.fit(this.view.w, this.view.h, this.places)
    }
  }
  private tune() {
    const [hair, grass] = LEVELS[this.level]
    this.painter.show = Math.round(HAIRS * hair)
    this.world.show = Math.round(BLADES * grass)
  }
}

