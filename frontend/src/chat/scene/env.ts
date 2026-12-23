/**
 * Places for Lim's world: the values a place is drawn from, which the painters read every frame, so moving
 * between places is a crossfade; and a pool of weather particles. The place itself (sky, horizon, orb, sea,
 * ground) is drawn in the jelly's own shader (`render/jelly.wgsl`), so it shows through the gel and lights it.
 */
import * as THREE from 'three'
import { HORIZONS, PATTERNS, type PlaceSpec } from '../world/spec'
import { Surface } from '../render/surface'

const uniform = <T>(value: T) => ({ value })

export function createPlaceUniforms() {
  return {
    /** 0 in the studio, 1 anywhere else. */
    amount: uniform(0),
    skyTop: uniform(new THREE.Color('#FFF6EC')),
    skyBottom: uniform(new THREE.Color('#FFF6EC')),
    floor: uniform(new THREE.Color('#FCE5D8')),
    dots: uniform(new THREE.Color('#F7CDBF')),
    rug: uniform(new THREE.Color('#C8F0E0')),
    horizonColor: uniform(new THREE.Color('#FCE5D8')),
    orbColor: uniform(new THREE.Color('#FFE9A8')),
    /** One weight per pattern / horizon / orb kind; the active one eases to 1. */
    pattern: PATTERNS.map(() => uniform(0)),
    horizon: HORIZONS.map(() => uniform(0)),
    sun: uniform(0),
    moon: uniform(0),
    planet: uniform(0),
    stars: uniform(0),
    /** Under water: light falls in shafts from above. */
    deep: uniform(0),
  }
}
export type PlaceUniforms = ReturnType<typeof createPlaceUniforms>

const COLORS = ['skyTop', 'skyBottom', 'floor', 'dots', 'rug', 'horizonColor', 'orbColor'] as const
const scratch = new THREE.Color()

/** Ease every uniform toward a place (or the studio). `k` is the blend for this frame, 1 to snap. */
export function easePlace(u: PlaceUniforms, spec: PlaceSpec | null, k: number) {
  const to = (node: { value: number }, target: number) => {
    node.value += (target - node.value) * k
  }
  // Arriving from the studio there is nothing to blend from: take the place's look at once and let the
  // share alone fade it in. Tested after the first step, the share had already passed 0.02, so the sky
  // faded in from the studio's cream and its sun from nothing, which over a night page read as a gray
  // veil with a brown disc in it.
  const snap = u.amount.value < 0.02 ? 1 : k
  to(u.amount, spec ? 1 : 0)
  if (!spec) {
    to(u.stars, 0)
    to(u.deep, 0)
    return
  }
  const targets: Record<(typeof COLORS)[number], string> = {
    skyTop: spec.sky[0], skyBottom: spec.sky[1], floor: spec.floor, dots: spec.dots, rug: spec.rug,
    horizonColor: spec.horizonColor, orbColor: spec.orbColor,
  }
  for (const name of COLORS) u[name].value.lerp(scratch.set(targets[name]), snap)
  const look = (node: { value: number }, target: number) => {
    node.value += (target - node.value) * snap
  }
  PATTERNS.forEach((name, i) => look(u.pattern[i], spec.pattern === name ? 1 : 0))
  HORIZONS.forEach((name, i) => look(u.horizon[i], spec.horizon === name ? 1 : 0))
  look(u.sun, spec.orb === 'sun' ? 1 : 0)
  look(u.moon, spec.orb === 'moon' ? 1 : 0)
  look(u.planet, spec.orb === 'planet' ? 1 : 0)
  look(u.stars, spec.stars ? 1 : 0)
  look(u.deep, spec.scenery?.some((kind) => kind === 'coral' || kind === 'seaweed' || kind === 'fish') ? 1 : 0)
}

/* ── Weather ─────────────────────────────────────────────────────── */

type Kind = PlaceSpec['weather']

/**
 * The z-rotation that lays a vertical streak along a particle moving at
 * (vx, vy), its tail trailing: a streak drawn at any other angle reads as
 * rain blowing against its own wind.
 */
export function streakTilt(vx: number, vy: number): number {
  return Math.atan2(vx, Math.abs(vy))
}
const STYLE: Record<Exclude<Kind, 'none'>, { count: number; size: [number, number]; fall: number; drift: number; sway: number; spin: number; ring?: boolean; pulse?: boolean; alpha: number }> = {
  snow: { count: 70, size: [0.05, 0.05], fall: -0.75, drift: 0.15, sway: 0.5, spin: 0, alpha: 0.95 },
  rain: { count: 90, size: [0.014, 0.2], fall: -9, drift: -0.8, sway: 0, spin: 0, alpha: 0.5 },
  bubbles: { count: 36, size: [0.09, 0.09], fall: 0.6, drift: 0, sway: 0.35, spin: 0, ring: true, alpha: 0.85 },
  leaves: { count: 30, size: [0.1, 0.055], fall: -0.9, drift: 0.7, sway: 1, spin: 3, alpha: 0.95 },
  petals: { count: 34, size: [0.075, 0.05], fall: -0.55, drift: 0.4, sway: 0.8, spin: 2.2, alpha: 0.95 },
  fireflies: { count: 26, size: [0.05, 0.05], fall: 0, drift: 0, sway: 0.5, spin: 0, pulse: true, alpha: 0.9 },
  embers: { count: 40, size: [0.035, 0.035], fall: 1.1, drift: 0.2, sway: 0.6, spin: 0, pulse: true, alpha: 0.9 },
}
const MAX = 90
const dummy = new THREE.Object3D()

/** Snow, rain, bubbles and the rest: one instanced pool that wraps around the stage. */
export class Weather {
  readonly mesh: THREE.InstancedMesh
  private readonly alpha = uniform(0)
  private readonly mat = new Surface({ kind: 'weather', alpha: this.alpha })
  private readonly p = new Float32Array(MAX * 3)
  private readonly seed = new Float32Array(MAX)
  private kind: Kind = 'none'
  private next: Kind = 'none'
  private nextColor = '#ffffff'
  private shown = 0

  constructor() {
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this.mat, MAX)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.renderOrder = 4
    for (let i = 0; i < MAX; i++) this.seed[i] = Math.random()
  }

  set(kind: Kind, color: string) {
    this.next = kind
    this.nextColor = color
  }

  /** `box` is the stage volume: half-width and height. `dt` 0 draws a still frame. */
  step(dt: number, t: number, box: { w: number; h: number }, camera: THREE.Camera, wind: number) {
    // Fade the old weather out before the new kind comes in.
    const changing = this.next !== this.kind
    this.shown += ((changing ? 0 : 1) - this.shown) * (dt > 0 ? Math.min(1, dt * 4) : 1)
    if (changing && this.shown < 0.04) {
      this.kind = this.next
      this.mat.color.set(this.nextColor)
      for (let i = 0; i < MAX; i++) {
        this.p[i * 3] = (Math.random() * 2 - 1) * (box.w + 1)
        this.p[i * 3 + 1] = Math.random() * (box.h + 0.6)
        this.p[i * 3 + 2] = -2.6 + Math.random() * 4
      }
      // A still frame has no fade to come: the new weather is there at once.
      if (dt <= 0) this.shown = 1
    }
    if (this.kind === 'none') {
      this.mesh.visible = false
      return
    }
    const s = STYLE[this.kind]
    this.mesh.visible = true
    this.mesh.count = s.count
    this.mat.more.set(s.ring ? 1 : 0, s.pulse ? 1 : 0, 0, 0)
    this.alpha.value = s.alpha * this.shown
    // Rain does not sway, so every drop moves at the same angle.
    const tilt = this.kind === 'rain' ? streakTilt(s.drift + wind, s.fall) : 0
    for (let i = 0; i < s.count; i++) {
      const j = i * 3
      const k = this.seed[i]
      const speed = 0.6 + k * 0.8
      this.p[j] += (s.drift + wind + Math.sin(t * (0.8 + k) + k * 40) * s.sway) * speed * dt
      this.p[j + 1] += (s.fall + (s.fall === 0 ? Math.cos(t * (0.6 + k) + k * 17) * 0.3 : 0)) * speed * dt
      if (this.p[j + 1] < 0.02) this.p[j + 1] += box.h + 0.6
      if (this.p[j + 1] > box.h + 0.6) this.p[j + 1] -= box.h + 0.6
      if (this.p[j] > box.w + 1) this.p[j] -= 2 * (box.w + 1)
      if (this.p[j] < -box.w - 1) this.p[j] += 2 * (box.w + 1)
      dummy.position.set(this.p[j], this.p[j + 1], this.p[j + 2])
      dummy.quaternion.copy(camera.quaternion)
      if (s.spin) dummy.rotateZ(t * s.spin * (k - 0.5) * 2 + k * 6)
      else if (tilt) dummy.rotateZ(tilt)
      const size = (0.6 + k * 0.8) * (s.pulse ? 0.55 + 0.45 * Math.sin(t * (2 + k * 3) + k * 30) : 1)
      dummy.scale.set(s.size[0] * size, s.size[1] * size, 1)
      dummy.updateMatrix()
      this.mesh.setMatrixAt(i, dummy.matrix)
    }
    this.mesh.instanceMatrix.needsUpdate = true
  }
}
