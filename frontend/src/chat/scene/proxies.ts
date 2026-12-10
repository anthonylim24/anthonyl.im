/**
 * The lit look's analytic light: every body on the stage (Lim, each toy) stands in as an ellipsoid,
 * refilled every frame from its particles, and the floor and the lit surfaces read the whole set in
 * closed form. No ray, no screen buffer, no noise, and nothing off screen is forgotten:
 *
 *   key shadow  how much of the softbox each body hides, seen from the floor: sharp at a contact,
 *               softer the further the light travels past the body; tinted through a jelly
 *   caustic     the light a jelly focuses into the middle of its own shadow
 *   occlusion   the sky a nearby body hides, `(r / d)²` weighted by how the point faces it
 *   bounce      key and sky light thrown back off a body's side, in its colour
 *
 * Each term is the sphere's closed form after squeezing the ellipsoid to a unit sphere, which keeps
 * a squashed Lim's shadow squashed. It is close, not exact; a toy's shadow is its box's ellipse.
 */
import * as THREE from 'three/webgpu'
import { exp, float, Fn, length, Loop, max, min, mix, normalize, saturate, smoothstep, uniform, uniformArray, vec3, vec4 } from 'three/tsl'
import type { Node } from 'three/webgpu'

type F = Node<'float'>
type V3 = Node<'vec3'>
type V4 = Node<'vec4'>

export const MAX_PROXIES = 16

export function createProxies() {
  const slots = () => Array.from({ length: MAX_PROXIES }, () => new THREE.Vector4())
  const place = slots()
  const size = slots()
  const tone = slots()
  const count = uniform(0, 'int')
  return {
    count,
    /** Centre (world), and how much light the body lets through (0 solid, 1 clear). */
    place: uniformArray(place, 'vec4'),
    /** Half-axes (world). */
    size: uniformArray(size, 'vec4'),
    /** Colour (linear). */
    tone: uniformArray(tone, 'vec4'),
    /** Towards the key (world, unit), and its colour times its strength. */
    key: uniform(new THREE.Vector3(0, 1, 0)),
    keyColor: uniform(new THREE.Color(1, 1, 1)),
    /** The same for the rim behind the stage, which a jelly scatters forward. */
    rim: uniform(new THREE.Vector3(0, 0, -1)),
    rimColor: uniform(new THREE.Color(1, 1, 1)),
    /** The ambient the studio's environment gives a surface facing up. */
    sky: uniform(new THREE.Color(1, 1, 1)),
    /** Fill the slots from the stage's bodies (world bounds); `put` returns false once the set is full. */
    refill(fill: (put: (lo: ArrayLike<number>, hi: ArrayLike<number>, color: THREE.Color, through: number) => boolean) => void) {
      let n = 0
      fill((lo, hi, color, through) => {
        if (n >= MAX_PROXIES) return false
        place[n].set((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2, through)
        // The ellipsoid inside a box misses its corners: a little larger, so a body's edge still shades.
        size[n].set(Math.max(0.05, (hi[0] - lo[0]) * 0.56), Math.max(0.05, (hi[1] - lo[1]) * 0.56), Math.max(0.05, (hi[2] - lo[2]) * 0.56), 0)
        tone[n].set(color.r, color.g, color.b, 1)
        n++
        return true
      })
      count.value = n
    },
  }
}
export type Proxies = ReturnType<typeof createProxies>

/** How the floor wears the light: the colour a shadow falls to, and how far each term goes. */
export type FloorLook = { shadow: V3; shade: F; occlusion: F; bounce: F; caustic: F }

/**
 * The floor's colour `c` at `p` (world, on the floor) under every body: shaded toward `look.shadow`
 * where the key is hidden (per channel, so a jelly's shadow is its colour) and where the sky is,
 * brightened by bounce and caustics.
 */
export function shadeFloor(px: Proxies, p: V3, c: V3, look: FloorLook): V3 {
  return Fn(() => {
    const lit = vec3(1).toVar()
    const hidden = float(0).toVar()
    const caustic = vec3(0).toVar()
    const bounce = vec3(0).toVar()
    Loop(px.count, ({ i }) => {
      const at = px.place.element(i) as unknown as V4
      const axes = (px.size.element(i) as unknown as V4).xyz
      const tone = (px.tone.element(i) as unknown as V4).rgb
      const q = p.sub(at.xyz).div(axes)
      const l = normalize(px.key.div(axes))
      // How far toward the light the ray from `p` passes the centre, and how close (unit space).
      const along = q.dot(l).negate()
      const miss = length(q.add(l.mul(along)))
      const ahead = smoothstep(-0.25, 0.25, along)
      // The softbox's penumbra widens with the distance the light travels past the body; once it is
      // wider than the body, the body can no longer cover the whole window and the shadow fades.
      const pen = max(along, 0).mul(0.2).add(0.04)
      const cover = min(pen.pow(-2), 1).mul(ahead)
      const shade = float(1).sub(smoothstep(float(1).sub(pen), pen.add(1), miss)).mul(cover)
      lit.mulAssign(mix(vec3(1), tone.mul(at.w), shade))
      caustic.addAssign(tone.mul(exp(miss.div(0.45).pow(2).negate()).mul(cover).mul(at.w)))
      // The body's solid angle from `p`, weighted by how squarely the floor faces it.
      const toward = at.xyz.sub(p)
      const d = length(q)
      const share = saturate(toward.y.div(length(toward))).div(max(d.mul(d), 1))
      hidden.addAssign(share)
      // Of the body's side facing `p`, how much the key lights.
      const litSide = saturate(normalize(toward).dot(px.key).negate().mul(0.5).add(0.5))
      bounce.addAssign(tone.mul(px.keyColor.mul(litSide).add(px.sky)).mul(share.mul(float(1).sub(at.w))))
    })
    const shaded = mix(c, look.shadow, vec3(1).sub(lit).mul(look.shade))
    const dim = mix(shaded, look.shadow, saturate(hidden).mul(look.occlusion))
    return dim.add(caustic.mul(px.keyColor).mul(look.caustic)).add(bounce.mul(c).mul(look.bounce))
  })() as unknown as V3
}

/**
 * What the other bodies do to a lit surface at `p` facing `n` (world): the light they bounce onto it
 * (rgb, to multiply by its albedo) and the share of sky they hide (a). A body never shades itself:
 * its own surface faces away from its centre.
 */
export function surfaceLight(px: Proxies, p: V3, n: V3): Node<'vec4'> {
  return Fn(() => {
    const hidden = float(0).toVar()
    const bounce = vec3(0).toVar()
    Loop(px.count, ({ i }) => {
      const at = px.place.element(i) as unknown as V4
      const axes = (px.size.element(i) as unknown as V4).xyz
      const tone = (px.tone.element(i) as unknown as V4).rgb
      const toward = at.xyz.sub(p)
      const d = length(p.sub(at.xyz).div(axes))
      const share = saturate(n.dot(normalize(toward))).div(max(d.mul(d), 1))
      hidden.addAssign(share)
      const litSide = saturate(normalize(toward).dot(px.key).negate().mul(0.5).add(0.5))
      bounce.addAssign(tone.mul(px.keyColor.mul(litSide).add(px.sky)).mul(share))
    })
    return vec4(bounce, saturate(hidden))
  })() as unknown as Node<'vec4'>
}
