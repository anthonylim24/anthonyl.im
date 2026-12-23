/**
 * How Lim and its things look, as data: palette, expressions, the values the painters read every frame,
 * and the materials (`surface.ts`) everything but Lim itself is made of.
 */
import * as THREE from 'three'
import type { Paint } from '../world/spec'
import { BUBBLES } from '../scene/gel'
import { PAINT, Surface, type Value } from './surface'

export const PAL = {
  top: '#FF8B6E',
  bottom: '#FF6F7D',
  belly: '#FFC9B2',
  shade: '#D9476C',
  light: '#FFC7AE',
  glow: '#FFB07A',
  rim: '#FFE6F2',
  nightRim: '#B7A4FF',
  ink: '#4A2F5C',
  nightInk: '#140E28',
  mouth: '#3A1838',
  tongue: '#FF8FA8',
  blush: '#FF4F86',
  brow: '#3A2350',
  pupil: '#2B2140',
  iris: '#6B3F86',
  irisLight: '#F79A6B',
  eyeShade: '#DCD4EE',
  shadow: '#5B2D55',
  heart: '#FF4F86',
}
export const CONFETTI = ['#FF7E6B', '#9EE6C8', '#C7B6FF', '#FFD978', '#9FD3FF', '#FF9FC5']

/* ── Expressions ─────────────────────────────────────────────────── */

export type Face = {
  /** Mouth half-width, curvature (+ smile), opening, and roundness (0 lens → 1 "o"). */
  w: number
  curve: number
  open: number
  o: number
  blush: number
  /** Lids: how far the top and bottom lids are open (0 shut → 1 wide). */
  lidTop: number
  lidBot: number
  /** Where the lids meet, and the seam's bend (+ is a happy arch). */
  seam: number
  smile: number
  /** Outer corners of the top lid: + droops (sad), − frowns (focused). */
  tilt: number
  brow: number
  browL: [number, number]
  browR: [number, number]
  sad: number
  droop: number
  pupil: number
  heart: number
  dizzy: number
}
const face = (f: Partial<Face>): Face => ({
  w: 0.16, curve: 2.4, open: 0, o: 0, blush: 0.5, lidTop: 0.92, lidBot: 1, seam: -0.3, smile: -0.35, tilt: 0,
  brow: 0, browL: [0, 0], browR: [0, 0], sad: 0, droop: 0, pupil: 1, heart: 0, dizzy: 0, ...f,
})
const HAPPY_EYES = { lidTop: 0, lidBot: 0, seam: 0.05, smile: 1 }
export const FACES = {
  idle: face({}),
  typing: face({ w: 0.11, curve: 1.6, open: 0.03, blush: 0.55, lidTop: 1, tilt: -0.06, brow: 0.9, browL: [-0.14, 0.03], browR: [0.14, 0.03], pupil: 1.08 }),
  thinking: face({ w: 0.1, curve: 0, open: 0.1, o: 0.6, blush: 0.4, lidTop: 0.78, brow: 1, browL: [-0.22, 0.07], browR: [0.1, -0.01] }),
  talking: face({ w: 0.15, curve: 1.8, open: 0.02, blush: 0.6 }),
  happy: face({ w: 0.19, curve: 2.6, open: 0.1, blush: 0.95, ...HAPPY_EYES }),
  sad: face({ w: 0.12, curve: -2.4, blush: 0.2, lidTop: 0.7, tilt: 0.3, brow: 1, browL: [0.4, 0.01], browR: [-0.4, 0.01], sad: 1, droop: 0.09, pupil: 0.9 }),
  grabbed: face({ w: 0.075, curve: 0, open: 0.12, o: 1, blush: 0.6, lidTop: 1.05, brow: 1, browL: [-0.16, 0.09], browR: [0.16, 0.09], pupil: 0.72 }),
  whee: face({ w: 0.17, curve: 2.2, open: 0.17, blush: 0.8, lidTop: 1.05, brow: 1, browL: [-0.1, 0.1], browR: [0.1, 0.1], pupil: 0.85 }),
  poked: face({ w: 0.18, curve: 2.4, open: 0.09, blush: 1, ...HAPPY_EYES }),
  worried: face({ w: 0.09, curve: -1.2, open: 0.02, blush: 0.75, lidTop: 1.05, brow: 1, browL: [0.34, 0.06], browR: [-0.34, 0.06], pupil: 0.7 }),
  sleepy: face({ w: 0.1, curve: 1, blush: 0.45, lidTop: 0.42, lidBot: 0.9 }),
  yawn: face({ w: 0.1, curve: 0, open: 0.2, o: 1, blush: 0.5, lidTop: 0.04, lidBot: 0.2, seam: -0.1, brow: 1, browL: [0.12, 0.08], browR: [-0.12, 0.08] }),
  asleep: face({ w: 0.07, curve: 1.4, open: 0.015, blush: 0.6, lidTop: 0, lidBot: 0, seam: -0.25, smile: -0.8 }),
  aah: face({ w: 0.27, curve: 0.6, open: 0.36, o: 1, blush: 0.7, lidTop: 1.05, brow: 1, browL: [-0.12, 0.1], browR: [0.12, 0.1], pupil: 1.15 }),
  flying: face({ w: 0.17, curve: 2.4, open: 0.14, blush: 0.85, lidTop: 1.05, pupil: 0.9 }),
  munch: face({ w: 0.13, curve: 2.2, open: 0, blush: 0.9, lidTop: 0.95, lidBot: 1, brow: 1, browL: [-0.1, 0.06], browR: [0.1, 0.06] }),
  chew: face({ w: 0.13, curve: 2.2, open: 0, blush: 0.95, ...HAPPY_EYES }),
  hit: face({ w: 0.11, curve: -1.6, open: 0.02, blush: 0.6, lidTop: 0, lidBot: 0, seam: -0.1, smile: -1, brow: 1, browL: [-0.45, -0.02], browR: [0.45, -0.02] }),
  dizzy: face({ w: 0.15, curve: 0, open: 0.03, blush: 0.7, lidTop: 1, dizzy: 1, brow: 1, browL: [0.2, 0.08], browR: [0.2, 0.02] }),
  love: face({ w: 0.17, curve: 2.6, open: 0.12, blush: 1, lidTop: 1.05, heart: 1 }),
  shock: face({ w: 0.06, curve: 0, open: 0.1, o: 1, blush: 0.3, lidTop: 1.1, brow: 1, browL: [0.1, 0.12], browR: [-0.1, 0.12], pupil: 0.55 }),
  squint: face({ w: 0.13, curve: -0.8, blush: 0.5, lidTop: 0.22, lidBot: 0.3, seam: 0, brow: 1, browL: [-0.3, -0.02], browR: [0.3, -0.02] }),
  ooh: face({ w: 0.06, curve: 0, open: 0.08, o: 1, blush: 0.6, lidTop: 1.08, brow: 1, browL: [-0.1, 0.1], browR: [0.1, 0.1], pupil: 1.2 }),
  smug: face({ w: 0.17, curve: 2.7, blush: 0.85, lidTop: 0.62, brow: 1, browL: [0.04, -0.01], browR: [-0.2, 0.09] }),
} satisfies Record<string, Face>
export type FaceName = keyof typeof FACES

/* ── What the painters read ──────────────────────────────────────── */

const value = <T>(v: T): Value<T> => ({ value: v })
/** Lim this frame: the face, the gel and what is in it. Written by the scene, read by the painter. */
export function createLimUniforms(night: boolean) {
  return {
    night: value(night ? 1 : 0),
    time: value(0),
    /** Air in the gel: rest place from the body's middle, and one over its radius. */
    air: BUBBLES.map(() => value(new THREE.Vector4(0, 0, 0, 0))),
    sad: value(0),
    mouthW: value(0.16),
    mouthCurve: value(2.4),
    mouthOpen: value(0),
    mouthO: value(0),
    /** Sideways shift of the mouth (chewing, pursing while thinking). */
    mouthX: value(0),
    blush: value(0.5),
    brow: value(0),
    browL: value(new THREE.Vector2()),
    browR: value(new THREE.Vector2()),
    /** Eyes: how far each is open, how far each smiles, where they look, the pupil, and the lids' tilt. */
    open: value(new THREE.Vector2(1, 1)),
    smile: value(new THREE.Vector2()),
    look: value(new THREE.Vector2()),
    pupil: value(1),
    tilt: value(0),
    heart: value(0),
    dizzy: value(0),
    /** A mouthful: how far a cheek puffs, signed by its side. */
    puff: value(0),
    /** Something is on Lim's head (a curl makes room under it), and how far the arms lift. */
    hat: value(0),
    arms: value(0),
    /** A bean Lim just ate shows through for a while, spreading from the belly. */
    tint: value(new THREE.Color('#9EE6C8')),
    tintAmt: value(0),
    tintLevel: value(1),
    /** How far the place's rug has spread, 0 to 1. */
    rugGrow: value(1),
    disco: value(0),
  }
}
export type LimUniforms = ReturnType<typeof createLimUniforms>

/**
 * Which of the litter a mini Lim is. The six are one model, one mesh and one draw (`limJelly`), and left at
 * that they read as a model copied six times rather than as six little characters. Each carries its own
 * number instead -- `cast`, about -1 to 1 -- and everything about it follows from that one number: how big
 * it is, how wide its mouth sits and which way it curves, how warm its jelly is, and (its own, since its
 * eyes are its own meshes) how big its eyes are, how far apart they sit and how far its lids come down.
 *
 * The material works the same number out from the slot each mini carries in its vertices, so the scene and
 * the shader agree about which mini is which: `miniCastNode` is `cast` in TSL.
 */
const MINI_CAST = 2.4
const MINI_CAST0 = 0.9
export const miniLook = (i: number) => {
  const cast = Math.sin(i * MINI_CAST + MINI_CAST0)
  return {
    cast,
    /** Times `MINI`: the smallest of the six is about four fifths of the biggest. */
    build: 1 + 0.22 * cast,
    /** Times the height of Lim's face. */
    tall: 1 + 0.14 * Math.cos(i * 1.9 + 0.4),
    /** Times the gap between Lim's own eyes. */
    apart: 1 + 0.16 * Math.cos(i * 1.7),
  }
}

/* ── Materials ───────────────────────────────────────────────────── */

/** A toy's skin: satin plastic, or a gummy's deeper, softer gel. */
export const toyFill = (o: { color: string; paint?: Paint; ink?: string; lamp?: boolean; gummy?: boolean }) =>
  new Surface({
    color: o.color, paint: PAINT[o.paint ?? 'plain'], second: o.ink ?? '#2B2140', lamp: o.lamp ? 1 : 0,
    rough: o.gummy ? 0.16 : 0.27, gloss: o.gummy ? 1.4 : 1.05, wrap: o.gummy ? 0.6 : 0.3, gummy: o.gummy ? 1 : 0,
  })
/** Lenses, a toy's eyes: near black and wet. */
export const inkFill = () => new Surface({ color: '#241733', rough: 0.08, gloss: 1.7, wrap: 0.1 })
export const glassFill = (hex: string) => new Surface({ kind: 'glass', color: hex })
export const netMaterial = (hex: string, cells: [number, number]) =>
  new Surface({ kind: 'net', color: hex, double: true, casts: false, more: new THREE.Vector4(cells[0], cells[1], 0, 0) })
/** Every ball of the pit: molded plastic, its color per instance. */
export const pitMaterial = () => new Surface({ rough: 0.2, gloss: 1.15, wrap: 0.4 })
/** The litter: drawn in their maker's gel and face (`mini.wgsl`). */
export const miniMaterial = () => new Surface({ kind: 'mini', rough: 0.12, gummy: 1, gloss: 1.3 })
/** A ring that spreads across the floor (landings, taps). */
export function rippleMaterial() {
  const more = new THREE.Vector4(1, 0, 0, 0)
  return { mat: new Surface({ kind: 'ripple', more }), k: { get value() { return more.x }, set value(v: number) { more.x = v } } }
}
export const dustMaterial = () => new Surface({ kind: 'dust', color: '#FFE9D8' })
export const bubbleMaterial = () => new Surface({ kind: 'bubble' })
/** The pool of light a glowing toy throws on the floor; each instance's color carries its tint and strength. */
export const floorGlowMaterial = () => new Surface({ kind: 'pool' })
export const haloMaterial = () => new Surface({ kind: 'halo', color: '#C77FCF' })
/** Stars, hearts and confetti: bright paper. */
export const paperMaterial = () => new Surface({ kind: 'thing', rough: 0.5, gloss: 0.6, wrap: 0.7, glow: 0.25, double: true, casts: false })
