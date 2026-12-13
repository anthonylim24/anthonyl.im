/**
 * The lit look's analytic light: every body on the stage (Lim, each toy) stands in as an ellipsoid,
 * refilled every frame from its particles, and the floor and the lit surfaces read the whole set in
 * closed form: the floor through a map of it worked out once a frame (`createFloorMap`), a surface
 * at its vertices. No ray, no screen buffer, no noise, and nothing off screen is forgotten:
 *
 *   key shadow  how much of the softbox each body hides, seen from the floor: sharp at a contact,
 *               softer the further the light travels past the body; tinted through a jelly
 *   caustic     the light a jelly focuses into the middle of its own shadow
 *   occlusion   the sky a nearby body hides, `(r / d)²` weighted by how the point faces it
 *   bounce      key and sky light thrown back off a body's side, in its colour
 *   lamp        a glowing toy's own light at night, warm, falling off as its solid angle does
 *
 * Each term is the sphere's closed form after squeezing the ellipsoid to a unit sphere, which keeps
 * a squashed Lim's shadow squashed. It is close, not exact; a toy's shadow is its box's ellipse.
 * Whatever is the same for every pixel (the squeeze, the key's direction in it) is worked out here
 * once a frame, not in the shaders.
 */
import * as THREE from 'three/webgpu'
import { color, exp, float, Fn, If, int, length, Loop, max, mix, mrt, saturate, smoothstep, struct, texture, uniform, uniformArray, uv, vec3, vec4 } from 'three/tsl'
import type { Node } from 'three/webgpu'

type F = Node<'float'>
type V3 = Node<'vec3'>
type V4 = Node<'vec4'>
type I = Node<'int'>

export const MAX_PROXIES = 16
/** The ellipsoid inside a box misses its corners: a little larger, so a body's edge still shades. */
export const MARGIN = 1.12
export const GEL_IOR = 1.29
/** Past this distance (in body radii) a body neither shades the floor nor lights it, unless its shadow falls there. */
const REACH = 4
/** How much of the key and sky a body's side throws back onto a lit surface (times the surface's albedo). */
const BOUNCE = 0.22
/**
 * A lamp's light at one body radius, against the key's 1: straight onto a surface facing it (times its
 * albedo, not thrown back as the bounce is), and on the floor. As a bounce, at 70 × 0.22, the lantern
 * left only a diluted glow on the duck beside it and Lim's near side, and a floor pool of 6 read mauve.
 */
const LAMP = 60
const FLOOR_LAMP = 12
/** Over what distance across the floor (world) a lamp's light there fades out. */
const LAMP_REACH = [2, 4.5] as const

/** Rolls `x` into a running stamp, to a ten-thousandth: a change smaller than that is not a change. */
const roll = (h: number, x: number) => (Math.imul(h ^ (Math.round(x * 1e4) | 0), 16777619) >>> 0) + 1

function createBodies() {
  const slots = () => Array.from({ length: MAX_PROXIES }, () => new THREE.Vector4())
  const place = slots()
  const inverse = slots()
  const beam = slots()
  const tone = slots()
  const count = uniform(0, 'int')
  const key = uniform(new THREE.Vector3(0, 1, 0))
  let stamp = 0
  return {
    count,
    /** The bodies as last filled, as one number: the same bodies in the same places stamp the same. */
    get stamp() {
      return stamp
    },
    /** Each slot's centre as last filled (world, CPU side): Lim's is slot 0. */
    centres: place as readonly THREE.Vector4[],
    /** Centre (world), and how much light the body lets through (0 solid, 1 clear). */
    place: uniformArray(place, 'vec4'),
    /** One over the half-axes (world, with the margin): world into the body's unit-sphere space. */
    inverse: uniformArray(inverse, 'vec4'),
    /** Towards the key in the body's unit-sphere space (unit). */
    beam: uniformArray(beam, 'vec4'),
    /** Colour (linear), and how brightly it glows (0 none). */
    tone: uniformArray(tone, 'vec4'),
    /** Towards the key (world, unit), and its colour times its strength. */
    key,
    keyColor: uniform(new THREE.Color(1, 1, 1)),
    /** The same for the rim behind the stage, which a jelly scatters forward. */
    rim: uniform(new THREE.Vector3(0, 0, -1)),
    rimColor: uniform(new THREE.Color(1, 1, 1)),
    /** The ambient the studio's environment gives a surface facing up. */
    sky: uniform(new THREE.Color(1, 1, 1)),
    /** The rig's light against the calm studio's, per channel (1 when calm): what the floor's pool takes on. */
    pool: uniform(new THREE.Color(1, 1, 1)),
    /** The glow on the stage behind Lim (colour times strength, black for none): a reveal's backlight. */
    back: uniform(new THREE.Color(0, 0, 0)),
    /**
     * The key's pool on the floor (`floorShade`): where it centres (world x, z), how much brighter it lifts the floor
     * there, and how tightly it gathers (0 a broad wash, 1 a follow spot with the floor round it a little darker).
     * Beside Lim on the key's side when calm, and over the action while the key follows it (`lighting.ts`).
     */
    spot: uniform(new THREE.Vector4(0, 0, 0, 0)),
    /** How far the rig is off its calm studio (`off` in `rig.ts`): at 0 the floor and the jelly skip `pool`, `back` and the edge light. */
    rigged: uniform(0),
    /** Fill the slots from the stage's bodies (world bounds); `put` returns false once the set is full. */
    refill(fill: (put: (lo: ArrayLike<number>, hi: ArrayLike<number>, color: THREE.Color, through: number, lamp?: number) => boolean) => void) {
      let n = 0
      let h = 2166136261
      const k = key.value
      fill((lo, hi, color, through, lamp = 0) => {
        if (n >= MAX_PROXIES) return false
        for (let i = 0; i < 3; i++) h = roll(roll(h, lo[i]), hi[i])
        h = roll(roll(h, through), lamp)
        h = roll(roll(roll(h, color.r), color.g), color.b)
        place[n].set((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2, through)
        const ax = 1 / Math.max(0.05, ((hi[0] - lo[0]) / 2) * MARGIN)
        const ay = 1 / Math.max(0.05, ((hi[1] - lo[1]) / 2) * MARGIN)
        const az = 1 / Math.max(0.05, ((hi[2] - lo[2]) / 2) * MARGIN)
        inverse[n].set(ax, ay, az, 0)
        beam[n].set(k.x * ax, k.y * ay, k.z * az, 0).normalize()
        tone[n].set(color.r, color.g, color.b, lamp)
        n++
        return true
      })
      count.value = n
      stamp = roll(h, n)
    },
  }
}
type Bodies = ReturnType<typeof createBodies>

/** The stage's bodies, and the light they leave on a floor at height `floorY` (`createFloorMap`). */
export function createProxies(floorY: number) {
  const bodies = createBodies()
  return Object.assign(bodies, { floor: createFloorMap(bodies, floorY) })
}
export type Proxies = ReturnType<typeof createProxies>

/** How the floor wears the light: the colour a shadow falls to, and how far each term goes. */
export type FloorLook = { shadow: V3; shade: F; occlusion: F; bounce: F; caustic: F; crease: F }

const slot = (array: Bodies['place'], i: I | number) => array.element(i) as unknown as V4

/** A body's own light reaching a surface that sees `share` of it: a lamp's warm light, whatever its colour (as `lampLight` in `limLook.ts` draws it), or none. */
const lampOf = (px: Bodies, i: I, share: F) => {
  const tone = slot(px.tone, i)
  return mix(tone.rgb, color('#FFC46B') as unknown as V3, 0.6).mul(tone.w.mul(share))
}

const FloorTerms = struct({ light: 'vec4', bounce: 'vec4', lamp: 'vec4' }, 'FloorTerms')

/**
 * The bodies' light at `p` (world, on the floor). `light`: the share of the key that gets through (rgb,
 * per channel, so a jelly's shadow is its colour) and the share of sky they hide (a). `bounce`: the
 * colour their sides throw onto it (rgb) and how much light a jelly focuses there (a).
 */
const floorTerms = (px: Bodies, p: V3) =>
  Fn(() => {
    const lit = vec3(1).toVar()
    const hidden = float(0).toVar()
    const caustic = float(0).toVar()
    const visibility = float(1).toVar()
    const bounce = vec3(0).toVar()
    const lamp = vec3(0).toVar()
    Loop({ start: int(0), end: px.count, type: 'int', condition: '<' }, ({ i }: { i: I }) => {
      const at = slot(px.place, i)
      const q = p.sub(at.xyz).mul(slot(px.inverse, i).xyz)
      const l = slot(px.beam, i).xyz
      // How far toward the light the ray from `p` passes the centre, and how close (unit space).
      const along = q.dot(l).negate()
      const miss = length(q.add(l.mul(along)))
      // The softbox's penumbra widens with the distance the light travels past the body; once it is
      // wider than the body, the body can no longer cover the whole window and the shadow fades.
      const pen = max(along, 0).mul(0.2).add(0.04)
      const d2 = q.dot(q)
      If(slot(px.tone, i).w.greaterThan(0), () => {
        const toward = at.xyz.sub(p)
        // Gone a few units out across the floor, well inside the map, whose edge cut it off in a hard band.
        // Judged by the square of that distance, which needs no root of its own: the fade's shape is a
        // shade tighter for it and no eye can tell the two apart.
        const reach = float(1).sub(smoothstep(LAMP_REACH[0] ** 2, LAMP_REACH[1] ** 2, toward.xz.dot(toward.xz)))
        lamp.addAssign(lampOf(px, i, saturate(toward.y.div(length(toward))).div(max(d2, 1)).mul(reach)))
      })
      If(d2.lessThan(REACH * REACH).or(miss.lessThan(pen.add(1)).and(along.greaterThan(-0.25))), () => {
        const tone = slot(px.tone, i).rgb
        const cover = float(1).div(max(pen.mul(pen), 1)).mul(smoothstep(-0.25, 0.25, along))
        const shade = float(1).sub(smoothstep(float(1).sub(pen), pen.add(1), miss)).mul(cover)
        lit.mulAssign(mix(vec3(1), tone.mul(at.w), shade))
        // Refracted sunlight bunches at the edge of the focus. The
        // second lobe spreads with height and follows the proxy squash.
        If(at.w.greaterThan(0), () => {
          // Paraxial ball-lens focus in proxy radii, measured down the key
          // beam. A finite emitter softens the cusp at the focal plane.
          const focus = GEL_IOR / (2 * (GEL_IOR - 1) * MARGIN)
          const offset = along.div(focus).sub(1)
          const width = offset.mul(offset).mul(0.31).add(0.058)
          const centre = exp(miss.mul(miss).negate().div(width)).mul(float(0.24).div(width))
          const edge = miss.sub(pen.mul(0.48).add(0.48)).add(offset.mul(0.13))
          const bow = exp(edge.mul(edge).mul(-48)).mul(0.85)
          caustic.addAssign(centre.add(bow).mul(cover).mul(at.w))
        }).Else(() => {
          // An opaque toy interrupts focused key light too. Apply the
          // product after the loop so drawing order cannot change it.
          visibility.mulAssign(float(1).sub(shade))
        })
        // The body's solid angle from `p`, weighted by how squarely the floor faces it, gone by `REACH`.
        const toward = at.xyz.sub(p)
        const unit = toward.div(length(toward))
        const share = saturate(unit.y).div(max(d2, 1)).mul(saturate(float(1).sub(d2.mul(1 / (REACH * REACH)))))
        hidden.addAssign(share)
        // Of the body's side facing `p`, how much the key lights.
        const litSide = saturate(unit.dot(px.key).mul(-0.5).add(0.5))
        bounce.addAssign(tone.mul(px.keyColor.mul(litSide).add(px.sky)).mul(share.mul(float(1).sub(at.w))))
      })
    })
    return FloorTerms(vec4(lit, hidden), vec4(bounce, caustic.mul(visibility)), vec4(lamp.mul(FLOOR_LAMP), 0))
  })()

/** Texels of the floor's light map: about 6 cm each over a desktop stage, finer over a phone's. Even a toy's penumbra is wider. */
const MAP = { w: 256, h: 128 }
/** The share of the map's width (and depth) over which its light fades out at the edges. */
const MAP_EDGE = 0.05
/** The same for a lamp's light, which is bright enough that a narrow fade still read as a band. */
const LAMP_EDGE = 0.2

/** How much of a term is left at `st` (map space), fading out over `w` of the map at every edge. */
const fadeIn = (st: Node<'vec2'>, w: number) => {
  const in1 = (x: F) => smoothstep(0, w, x).mul(smoothstep(0, w, float(1).sub(x)))
  return in1(st.x).mul(in1(st.y))
}

/**
 * The floor's light from the bodies changes slowly across the floor, so it is worked out once a frame
 * into a map over the stage (`bake`) instead of at every pixel of the floor and of the floor seen
 * through the jelly: a fraction of the pixels, and the same light for both.
 */
function createFloorMap(px: Bodies, floorY: number) {
  /** The floor the map covers (world): where it starts in x and z, its width and its depth. */
  const rect = uniform(new THREE.Vector4(-8, -3.5, 16, 7))
  const target = new THREE.RenderTarget(MAP.w, MAP.h, { count: 3, type: THREE.HalfFloatType, depthBuffer: false })
  target.textures[0].name = 'output'
  target.textures[1].name = 'bounce'
  target.textures[2].name = 'lamp'
  const mat = new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false })
  mat.name = 'FloorLight'
  let quad: THREE.QuadMesh | null = null
  /** The stamp of everything the map is worked out from, and the one it was last worked out for. */
  let baked = 0
  const inputs = () => {
    let h = roll(px.stamp, floorY)
    for (const v of [rect.value, px.spot.value]) h = roll(roll(roll(roll(h, v.x), v.y), v.z), v.w)
    for (const v of [px.key.value, px.rim.value]) h = roll(roll(roll(h, v.x), v.y), v.z)
    for (const c of [px.keyColor.value, px.rimColor.value, px.sky.value, px.pool.value, px.back.value]) h = roll(roll(roll(h, c.r), c.g), c.b)
    return roll(h, px.rigged.value as number)
  }
  const build = () => {
    const st = uv()
    const t = floorTerms(px, vec3(rect.x.add(st.x.mul(rect.z)), floorY, rect.y.add(st.y.mul(rect.w))))
    // A lamp's light needs a wider fade at the map's edges than the rest (`LAMP_EDGE`), and it is baked
    // in here, over the map's 32k texels, rather than worked out again at every pixel of the floor.
    const lamp = (t.get('lamp') as unknown as V4).mul(fadeIn(st, LAMP_EDGE))
    mat.mrtNode = mrt({ output: t.get('light'), bounce: t.get('bounce'), lamp })
    return new THREE.QuadMesh(mat)
  }
  return {
    /** Cover the floor from `x0` to `x1` and `z0` to `z1` (world): the stage, with room for its light to spill past the bodies. */
    cover(x0: number, x1: number, z0: number, z1: number) {
      rect.value.set(x0, z0, x1 - x0, z1 - z0)
    },
    /**
     * Work the map out for this frame's bodies: after `refill`, before the frame draws. Nothing the map
     * reads having changed since the last one, this frame keeps it: a stage nobody is moving (a reader who
     * asked for no motion, where the scene's clock is stopped) drew every frame through a fresh 32k-texel
     * bake of a map identical to the one it already had.
     */
    bake(renderer: THREE.Renderer) {
      const now = inputs()
      if (now === baked) return
      baked = now
      quad ??= build()
      const before = renderer.getRenderTarget()
      renderer.setRenderTarget(target)
      quad.render(renderer)
      renderer.setRenderTarget(before)
    },
    /** The light at `xz` on the floor (world), fading to none at the map's edges. */
    at(xz: Node<'vec2'>) {
      const st = xz.sub(rect.xy).div(rect.zw)
      const edge = fadeIn(st, MAP_EDGE)
      const light = texture(target.textures[0], st)
      const bounce = texture(target.textures[1], st)
      const lamp = texture(target.textures[2], st)
      // The lamp's own fade is baked into the map (`build`), and reaches zero well inside it.
      return { lit: mix(vec3(1), light.rgb, edge), hidden: light.a.mul(edge), bounce: bounce.rgb.mul(edge), caustic: bounce.a.mul(edge), lamp: lamp.rgb }
    },
    dispose() {
      target.dispose()
      mat.dispose()
    },
  }
}

/**
 * The floor's colour `c` at `xz` (world) under the stage's bodies: shaded toward `look.shadow` where
 * the key is hidden and where the sky is, brightened by bounce and caustics. Only a jelly lets light
 * through, and every jelly on the stage is Lim or one of the minis, all in Lim's colour (slot 0), so
 * the map keeps how much light the caustics bring and this gives it that colour.
 */
export function shadeFloor(px: Proxies, xz: Node<'vec2'>, c: V3, look: FloorLook): V3 {
  const t = px.floor.at(xz)
  const shaded = mix(c, look.shadow, vec3(1).sub(t.lit).mul(look.shade))
  // Right at a body's foot, where it hides most of the sky, a tight dark crease seats it on the floor,
  // and just past it a faint glow in the jelly's colour, the light it gathers into the floor at its hem.
  const dim = mix(shaded, look.shadow, saturate(t.hidden).mul(look.occlusion)).mul(float(1).sub(smoothstep(0.7, 1.2, t.hidden).mul(look.crease)))
  const hem = slot(px.tone, 0).rgb.mul(smoothstep(0.35, 0.65, t.hidden).mul(float(1).sub(smoothstep(0.7, 1.0, t.hidden)))).mul(look.crease.mul(0.12))
  const caustic = slot(px.tone, 0).rgb.mul(t.caustic).mul(px.keyColor)
  // A lamp's warm light falls on the floor as on a much paler one: on the night floor's own violet it turned mauve and read as no light at all.
  return dim.add(hem).add(caustic.mul(look.caustic)).add(t.bounce.mul(c).mul(look.bounce)).add(t.lamp.mul(mix(c, vec3(1), 0.85)))
}

/**
 * What the other bodies do to a lit surface at `p` facing `n` (world): the light they bounce onto it
 * and a lamp's own light on it (rgb, to multiply by its albedo) and the share of sky they hide (a). Slots before `from` are the
 * surface's own body (Lim's parts start past slot 0, which is Lim); any other body never shades
 * itself either, since its own surface faces away from its centre.
 */
export function surfaceLight(px: Proxies, p: V3, n: V3, from = 0): Node<'vec4'> {
  return Fn(() => {
    const hidden = float(0).toVar()
    const bounce = vec3(0).toVar()
    Loop({ start: int(from), end: px.count, type: 'int', condition: '<' }, ({ i }: { i: I }) => {
      const at = slot(px.place, i)
      const q = p.sub(at.xyz).mul(slot(px.inverse, i).xyz)
      const toward = at.xyz.sub(p)
      const unit = toward.div(length(toward))
      const share = saturate(n.dot(unit)).div(max(q.dot(q), 1))
      hidden.addAssign(share)
      const litSide = saturate(unit.dot(px.key).mul(-0.5).add(0.5))
      bounce.addAssign(slot(px.tone, i).rgb.mul(px.keyColor.mul(litSide).add(px.sky)).mul(share.mul(BOUNCE)).add(lampOf(px, i, share).mul(LAMP)))
    })
    return vec4(bounce, saturate(hidden))
  })() as unknown as Node<'vec4'>
}
