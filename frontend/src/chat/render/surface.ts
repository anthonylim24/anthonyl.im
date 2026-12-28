/**
 * What a mesh in Lim's scene is made of. The scene is built from plain three.js meshes; the painters
 * (`painter.ts` on WebGPU, `fallback.ts` on WebGL2) read these and draw them their own way.
 */
import * as THREE from 'three'
import type { Paint } from '../world/spec'

/** See-through kinds are the case numbers of `fsClear` in `things.wgsl`. */
export const KIND = {
  thing: 0, net: 1, scene: 2, mini: 3,
  glass: 10, glow: 11, mist: 12, beam: 13, dust: 14, ripple: 15, halo: 16, bubble: 17, weather: 18, pool: 19, flat: 20,
} as const
export type Kind = keyof typeof KIND
/** A toy's painted second color, by the numbers in `painted`. */
export const PAINT: Record<Paint, number> = { plain: 0, seams: 1, stripes: 2, patches: 3, spots: 4 }

export type Value<T> = { value: T }
export type SurfaceOptions = {
  kind?: Kind
  color?: THREE.ColorRepresentation
  second?: THREE.ColorRepresentation
  paint?: number
  rough?: number
  /** Strength of its highlight, how far light wraps round it, how much it is gel, how much it shines by itself. */
  gloss?: number
  wrap?: number
  gummy?: number
  glow?: number
  /** Lights up as the room goes dark. */
  lamp?: number
  /** The kind's own numbers. Shared by reference, so a holder can animate them. */
  more?: THREE.Vector4
  /** Scenery: how far it has arrived and left, the clock, and how its vertices move. */
  wind?: { k: Value<number>; out: Value<number>; time: Value<number>; look: number }
  alpha?: Value<number>
  double?: boolean
  casts?: boolean
}

const FULL: Value<number> = { value: 1 }

export class Surface extends THREE.Material {
  readonly isSurface = true
  readonly kind: Kind
  readonly color: THREE.Color
  readonly second: THREE.Color
  readonly paint: number
  rough: number
  gloss: number
  wrap: number
  gummy: number
  glow: number
  lamp: number
  readonly more: THREE.Vector4
  readonly wind: SurfaceOptions['wind']
  alpha: Value<number>
  readonly casts: boolean

  constructor(o: SurfaceOptions = {}) {
    super()
    this.kind = o.kind ?? 'thing'
    this.color = new THREE.Color(o.color ?? '#ffffff')
    this.second = new THREE.Color(o.second ?? '#ffffff')
    this.paint = o.paint ?? 0
    this.rough = o.rough ?? 0.3
    this.gloss = o.gloss ?? 1
    this.wrap = o.wrap ?? 0.35
    this.gummy = o.gummy ?? 0
    this.glow = o.glow ?? 0
    this.lamp = o.lamp ?? 0
    this.more = o.more ?? new THREE.Vector4()
    this.wind = o.wind
    this.alpha = o.alpha ?? FULL
    this.transparent = KIND[this.kind] >= 10
    this.side = o.double || this.transparent ? THREE.DoubleSide : THREE.FrontSide
    this.casts = o.casts ?? !this.transparent
    if (this.transparent) this.depthWrite = false
  }
  /** Adds light instead of covering what is behind. */
  get adds() {
    return this.kind === 'glow' || this.kind === 'beam' || this.kind === 'halo' || this.kind === 'pool'
  }
}
export const isSurface = (m: unknown): m is Surface => (m as Surface | undefined)?.isSurface === true
