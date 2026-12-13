/*
 * Raw WebGL2 for lit vinyl stickers. One canvas, one program per material, two meshes: a quad
 * for a sticker lying flat and a subdivided grid for one that is curling.
 *
 * A sticker is drawn from the same two baked images the DOM uses (direction 2.4): `face` (food,
 * die-cut edge, hairline and contact shadow) and `lift` (the soft shadow alone). Away from the
 * light the face prints exactly as the DOM sticker does. The light is a long soft lamp over the
 * page: laminated vinyl shows its reflection as a warm band, seen from an eye over the heap, that
 * travels as the lamp moves, and the die-cut edge rolls, a bevel taken from the face's own alpha:
 * its side toward the lamp catches it and its far side falls into a soft shade. A curl lifts part of the sheet
 * onto a cylinder (`geometry.ts`, `curlPoint`): what has turned past a quarter of the way shows
 * the paper backing, and the lifted part's shadow is the lift image, moved by its height.
 *
 * Order, per frame: the stickers in the order given, bottom to top, each whole before the next:
 * its resting shadow, its flat part, then, when it curls, the lifted part's shadow, the front of
 * the curl and its back. The order is the heap's (`machine.ts`), which puts a sticker in the hand
 * on top, so nothing is depth-sorted here.
 */

export interface VinylTextures {
  face: WebGLTexture
  /** Texels across and down. */
  faceSize: readonly [number, number]
  lift: WebGLTexture | null
}

export interface DrawSticker {
  textures: VinylTextures
  /** Centre, scene px. */
  cx: number
  cy: number
  /** Radians. */
  angle: number
  /** The face's scale (press-on, held). */
  scale: number
  /** 0 on the page, 1 in the hand. */
  lift: number
  /** Half the die-cut box, px at scale 1. */
  halfW: number
  halfH: number
  /** The padded file overflows the die-cut box by this fraction of it on each side. */
  bleed: number
  /** The lift image's baked drop, px in the sticker's frame (down). */
  drop: number
  /** The fold, in the sticker's frame; `radius` 0 when it lies flat. */
  curl: { nx: number; ny: number; d: number; radius: number; reach: number }
}

export interface Light {
  /** The lamp, scene px. */
  x: number
  y: number
  z: number
  /** Where the eye looks down from (`PERSPECTIVE` over the page), scene px. */
  eyeX: number
  eyeY: number
  /** The band's soft half-widths across and along the lamp, px at the lamp's height. */
  across: number
  along: number
}

export interface Renderer {
  resize(width: number, height: number, dpr: number): void
  upload(face: TexImageSource, lift: TexImageSource | null, into?: VinylTextures): VinylTextures
  draw(stickers: readonly DrawSticker[], light: Light, backing: Backing): void
  release(textures: VinylTextures): void
  dispose(): void
}

/** Grid cells across each side of a curling sticker. */
const GRID = 72
/** Eye height over the page, px: a curl's lifted edge grows a few percent. */
const PERSPECTIVE = 1800
/** How high a sticker in the hand stands over the page, px: its shadow falls this far below it. */
const HELD_HEIGHT = 18
/** The backing paper, the Closing mark's (`--mark-back`): warm white, a little lower on the night page. */
export const BACKING = { day: [0.984, 0.973, 0.949], night: [0.894, 0.867, 0.82] } as const
export type Backing = (typeof BACKING)[keyof typeof BACKING]

const VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_uv;
uniform vec2 u_view;
uniform vec2 u_center;
uniform vec2 u_half;
uniform vec2 u_rot;
uniform float u_scale;
uniform float u_height;
uniform vec4 u_curl;
uniform float u_shadow;
uniform vec2 u_cast;
uniform vec2 u_sample;
uniform vec3 u_light;
out vec2 v_uv;
out vec2 v_local;
out float v_s;
out float v_theta;
out float v_z;
out float v_fade;
out vec3 v_normal;
out vec3 v_pos;
const float PI = 3.14159265;
vec2 turn(vec2 v) { return vec2(v.x * u_rot.x - v.y * u_rot.y, v.x * u_rot.y + v.y * u_rot.x); }
void main() {
  vec2 p = (a_uv * 2.0 - 1.0) * u_half;
  vec2 n = u_curl.xy;
  float d = u_curl.z;
  float R = u_curl.w;
  float s = dot(p - u_cast, n) - d;
  vec2 q = p;
  float z = 0.0;
  float theta = 0.0;
  if (R > 0.0 && s > 0.0) {
    if (s < PI * R) {
      theta = s / R;
      q = p + n * (d + R * sin(theta) - dot(p, n));
      z = R * (1.0 - cos(theta));
    } else {
      theta = PI;
      q = p + n * (d - (s - PI * R) - dot(p, n));
      z = 2.0 * R;
    }
  }
  vec3 normal = vec3(-n * sin(theta), cos(theta));
  float height = z * u_scale + u_height;
  vec2 world;
  float fade = 1.0;
  if (u_shadow > 0.5) {
    // A shadow lies on the page, dropped by the height of what casts it. u_sample moves a lifted
    // part's shadow by the lift image's baked drop, so the drop follows the part, not the file.
    // It falls mostly straight down, and away from the key light by as much again.
    vec2 base = u_center + turn((q + u_sample * 2.0 * u_half) * u_scale);
    vec3 toLight = u_light - vec3(base, height);
    vec2 push = vec2(0.0, 0.7) - toLight.xy / max(toLight.z, 60.0) * 0.6;
    world = base + push * height;
    if (R > 0.0 && s > 0.0) {
      // The roll's shadow folds over itself at its far side, where the mesh ends: fade it out
      // there over a penumbra that widens with height, so the shadow has no cut edge.
      float c = dot(turn(n), push);
      float top = atan(1.0, -c);
      float far = R * (sin(top) + c * (1.0 - cos(top)));
      float here = s < PI * R ? R * (sin(theta) + c * (1.0 - cos(theta))) : 2.0 * c * R - (s - PI * R);
      fade = smoothstep(0.0, 1.0 + 0.2 * height, (far - here) * u_scale);
    }
  } else {
    float k = ${PERSPECTIVE.toFixed(1)} / (${PERSPECTIVE.toFixed(1)} - height);
    world = u_center + turn(q * u_scale) * k;
  }
  v_uv = a_uv + u_sample;
  v_local = p;
  v_s = s;
  v_theta = theta;
  v_z = height;
  v_fade = fade;
  v_normal = vec3(turn(normal.xy), normal.z);
  v_pos = vec3(world, height);
  vec2 clip = world / u_view * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}
`

const FACE = `#version 300 es
precision highp float;
uniform sampler2D u_face;
uniform vec2 u_faceSize;
uniform vec2 u_half;
uniform vec2 u_rot;
uniform vec4 u_curl;
uniform float u_scale;
uniform float u_layer;
uniform float u_contact;
uniform float u_crease;
uniform vec3 u_light;
uniform float u_dpr;
in vec2 v_uv;
in vec2 v_local;
in float v_s;
in float v_theta;
in float v_z;
in vec3 v_normal;
in vec3 v_pos;
out vec4 o;
uniform vec3 u_back;
uniform vec2 u_eye;
uniform vec2 u_band;
const float HALF_PI = 1.5707963;
/** The lamp's light: a warm white, so the band never cools or greys the food under it. */
const vec3 WARM = vec3(1.0, 0.95, 0.86);
/** The lamp's long axis on the page, rising to the right. */
const vec2 TUBE = vec2(0.766, -0.643);
/** The laminate's mirror of the lamp: its soft halo and its spine, as light added at the middle. */
const float HALO = 0.07;
const float SPINE = 0.58;
/** How wide the die-cut edge rolls, in css px: wide enough to read as a rim the lamp catches. */
const float ROLL = 2.6;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
// Use the same four bevel samples to emboss the print under the
// laminate. Mask the shadow out of the relief at the die-cut edge.
float heightAt(vec2 p, float lod) {
  vec4 ink = textureLod(u_face, p, lod);
  float sheet = smoothstep(0.34, 0.92, ink.a);
  float value = dot(ink.rgb, vec3(0.24, 0.65, 0.11));
  return sheet * (0.94 + 0.06 * value);
}
float sheetOf(float a) { return smoothstep(0.34, 0.92, a); }

/**
 * How much of the lamp the eye sees mirrored at this point, as a soft halo (x) and the brighter
 * spine inside it (y), each 1 at the band's middle and soft to 0 either side.
 */
vec2 bandAt(vec3 n) {
  vec3 view = normalize(vec3(u_eye, ${PERSPECTIVE.toFixed(1)}) - v_pos);
  vec3 r = reflect(-view, n);
  if (r.z < 0.02) return vec2(0.0);
  vec2 hit = v_pos.xy + r.xy * (u_light.z - v_pos.z) / r.z - u_light.xy;
  vec2 k = vec2(dot(hit, vec2(-TUBE.y, TUBE.x)), dot(hit, TUBE)) / u_band;
  float q = dot(k, k);
  // Two long warm strips behind a common diffuser. The embossing
  // bends them independently over the raised ink when the lamp moves.
  float strip = abs(abs(k.x) - 0.215);
  float spine = exp(-26.0 * strip * strip - 5.5 * k.y * k.y);
  return vec2(exp(-0.5 * q), spine) * smoothstep(0.02, 0.3, r.z);
}

/**
 * Adds the lamp's light without clipping: the less headroom a channel has, the less it takes.
 * No channel gains more than red does, for its share of the lamp, so a near white is warmed and
 * never cooled.
 */
vec3 brighten(vec3 c, vec3 add) {
  vec3 room = max(1.0 - c, 1e-3);
  vec3 gain = room * (1.0 - exp(-add / room));
  return c + min(gain, gain.r * WARM);
}

void main() {
  // Take derivatives before the curl separates into nonuniform layers.
  // Scale both axes by exp2(-0.35) for the print's existing mip bias.
  vec2 dx = dFdx(v_uv) * 0.784584;
  vec2 dy = dFdy(v_uv) * 0.784584;
  vec2 span = fwidth(v_local);
  float detail = 1.0 - smoothstep(1.0, 2.4, max(span.x, span.y));
  // 0: lying flat; 1: the front of the curl; 2: past a quarter turn, its back up; 3: all of an uncurled sticker.
  if (u_layer < 0.5) { if (v_s > 0.0) discard; }
  else if (u_layer < 1.5) { if (v_s <= 0.0 || v_theta > HALF_PI) discard; }
  else if (u_layer < 2.5) { if (v_theta <= HALF_PI) discard; }

  vec4 face = textureGrad(u_face, v_uv, dx, dy);
  float a = face.a;
  if (a < 0.002) discard;
  vec3 base = face.rgb / max(a, 0.002);
  float sheet = sheetOf(a);
  bool back = v_theta > HALF_PI;

  vec3 n = normalize(v_normal);
  if (back) {
    n = -n;
  } else if (v_theta < 0.5) {
    // The bevel: the die-cut edge rolls a little, read from the slope of the face's softened alpha.
    vec2 px = 1.0 / (u_half * 2.0);
    vec2 stepUv = ROLL * px;
    float lod = log2(max(1.0, ROLL * u_faceSize.x * px.x)) + 1.0;
    float ax = heightAt(v_uv + vec2(stepUv.x, 0.0), lod) - heightAt(v_uv - vec2(stepUv.x, 0.0), lod);
    float ay = heightAt(v_uv + vec2(0.0, stepUv.y), lod) - heightAt(v_uv - vec2(0.0, stepUv.y), lod);
    vec2 slope = vec2(ax, ay) / 2.0;
    vec2 tilt = vec2(slope.x * u_rot.x - slope.y * u_rot.y, slope.x * u_rot.y + slope.y * u_rot.x);
    n = normalize(n + vec3(-tilt, 0.0) * (1.0 - smoothstep(0.0, 0.5, v_theta)));
  }
  vec3 L = normalize(u_light - v_pos);
  float flatLit = max(L.z, 0.05);
  float lit = clamp(dot(n, L) / flatLit, 0.0, 1.3);
  // Vinyl grain, a css pixel fine: it breaks the sheen up a little, never the print.
  float grain = 1.0 + detail * 0.16 * (hash(floor(v_local * 0.9)) - 0.5);

  // The curl's silhouette: fade the last device pixel before the sheet turns edge-on.
  float rim = 1.0;
  if (u_curl.w > 0.0 && v_theta > 0.0 && v_theta < 3.14159) {
    rim = clamp(u_curl.w * u_scale * (1.0 - sin(v_theta)) * u_dpr + 0.35, 0.0, 1.0);
  }

  vec3 color;
  float alpha;
  if (back) {
    // Paper backing: matte, shaded by how it curves away from the light, as the Closing mark's is.
    float shade = 0.8 + 0.2 * clamp(lit, 0.0, 1.0);
    // Short paper fibres stay attached to the sheet while it turns.
    float fibre = detail * (hash(floor(v_local * vec2(0.34, 1.15))) - 0.5);
    // The adhesive side picks up a little of the reversed print,
    // especially along the thin sunlit edge of a fold.
    float grazing = 1.0 - clamp(n.z, 0.0, 1.0);
    float through = (0.055 + 0.105 * grazing) * sheet;
    color = mix(u_back, base, through) * (shade + 0.046 * fibre);
    color += WARM * (0.085 * grazing * grazing);
    alpha = sheet;
  } else {
    // On the page the face is the baked image, contact shadow and all; lifted, only the sheet.
    float onPage = u_contact * (1.0 - smoothstep(0.0, 1.5, v_z));
    alpha = mix(sheet, a, onPage);
    // A curl seen from above is turning away: the further round, the darker.
    // Lying flat, only the bevel turns from the lamp: its far side dims a little, never to a grey outline.
    bool curling = v_theta > 0.001;
    float shade = (curling ? mix(1.0, lit, 0.6) * (0.6 + 0.4 * sqrt(max(cos(v_theta), 0.0))) : max(mix(1.0, lit, 0.6), 0.87));
    // The crevice at the fold: the page beside it and the curl's own face just past it, darkest
    // at the fold itself, so the two meet there without a step.
    if (u_crease > 0.0) shade *= 1.0 - 0.22 * pow(clamp(1.0 - abs(v_s) / u_crease, 0.0, 1.0), 2.0);
    // Printed vinyl under the lamp: where the eye sees the lamp mirrored, the print takes more
    // warm light and the laminate adds its reflection. The rolled die-cut edge catches it a little
    // more. Outside the band the print keeps its own colour.
    float bend = smoothstep(0.01, 0.12, 1.0 - n.z);
    vec2 band = bandAt(n) * grain * sheet * (1.0 + 0.5 * bend);
    color = base * shade;
    // The print takes a little more of the lamp in the halo; the laminate mirrors it, softly in
    // the halo and brightly on the spine, as a glossy sheet does.
    color = brighten(color, (color * 0.12 * band.x + HALO * band.x + SPINE * band.y) * WARM);
  }
  alpha *= rim;
  // A step of dither, so the long soft gradients of shade and sheen never band.
  color += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  o = vec4(clamp(color, 0.0, 1.0) * alpha, alpha);
}
`

const SHADOW = `#version 300 es
precision highp float;
uniform sampler2D u_lift;
uniform float u_part;
uniform float u_opacity;
uniform float u_rise;
in vec2 v_uv;
in float v_s;
in float v_z;
in float v_fade;
out vec4 o;
const vec3 INK = vec3(0.090, 0.075, 0.059);
void main() {
  if (u_part < 0.5 ? v_s > 0.0 : v_s <= 0.0) discard;
  float h = clamp(v_z / 40.0, 0.0, 1.0);
  float a = texture(u_lift, v_uv, h * 2.5).a * (u_opacity + u_rise * h) * v_fade;
  o = vec4(INK * a, a);
}
`

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('vinyl: no shader')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(`vinyl: shader did not compile: ${log}`)
  }
  return shader
}

interface Program {
  program: WebGLProgram
  at: Record<string, WebGLUniformLocation | null>
}

function link(gl: WebGL2RenderingContext, fragment: string, names: readonly string[]): Program {
  const program = gl.createProgram()
  if (!program) throw new Error('vinyl: no program')
  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX)
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment)
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.bindAttribLocation(program, 0, 'a_uv')
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`vinyl: program did not link: ${gl.getProgramInfoLog(program)}`)
  }
  const at: Program['at'] = {}
  for (const name of names) at[name] = gl.getUniformLocation(program, name)
  return { program, at }
}

const SHARED = ['u_view', 'u_center', 'u_half', 'u_rot', 'u_scale', 'u_height', 'u_curl', 'u_shadow', 'u_cast', 'u_sample', 'u_light'] as const

interface Mesh {
  vao: WebGLVertexArrayObject
  buffers: WebGLBuffer[]
  count: number
}

function mesh(gl: WebGL2RenderingContext, cells: number): Mesh {
  const side = cells + 1
  const uv = new Float32Array(side * side * 2)
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      uv[(j * side + i) * 2] = i / cells
      uv[(j * side + i) * 2 + 1] = j / cells
    }
  }
  const index = new Uint16Array(cells * cells * 6)
  let k = 0
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * side + i
      index.set([a, a + 1, a + side, a + 1, a + side + 1, a + side], k)
      k += 6
    }
  }
  const vao = gl.createVertexArray()
  const vbo = gl.createBuffer()
  const ibo = gl.createBuffer()
  if (!vao || !vbo || !ibo) throw new Error('vinyl: no buffers')
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW)
  gl.bindVertexArray(null)
  return { vao, buffers: [vbo, ibo], count: index.length }
}

/** A WebGL2 renderer on `canvas`, or null when the browser has none. Throws only on a driver bug. */
export function createRenderer(canvas: HTMLCanvasElement): Renderer | null {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
  })
  if (!gl) return null

  const face = link(gl, FACE, [...SHARED, 'u_face', 'u_faceSize', 'u_layer', 'u_contact', 'u_crease', 'u_dpr', 'u_back', 'u_eye', 'u_band'])
  const shadow = link(gl, SHADOW, [...SHARED, 'u_lift', 'u_part', 'u_opacity', 'u_rise'])
  const quad = mesh(gl, 1)
  const grid = mesh(gl, GRID)
  let view: [number, number] = [1, 1]
  let dpr = 1

  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.disable(gl.DEPTH_TEST)

  const texture = (source: TexImageSource, existing?: WebGLTexture | null): WebGLTexture => {
    const tex = existing ?? gl.createTexture()
    if (!tex) throw new Error('vinyl: no texture')
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return tex
  }

  const sizeOf = (source: TexImageSource): [number, number] => {
    if (source instanceof HTMLImageElement) return [source.naturalWidth, source.naturalHeight]
    if ('displayWidth' in source) return [source.displayWidth, source.displayHeight]
    return [source.width, source.height]
  }

  const place = (program: Program, s: DrawSticker, curled: boolean) => {
    const { at } = program
    gl.uniform2f(at.u_view, view[0], view[1])
    gl.uniform2f(at.u_center, s.cx, s.cy)
    gl.uniform2f(at.u_half, s.halfW * (1 + 2 * s.bleed), s.halfH * (1 + 2 * s.bleed))
    gl.uniform2f(at.u_rot, Math.cos(s.angle), Math.sin(s.angle))
    gl.uniform4f(at.u_curl, s.curl.nx, s.curl.ny, curled ? s.curl.d : 1e6, curled ? s.curl.radius : 0)
  }

  const drawShadow = (s: DrawSticker, part: 'rest' | 'lifted') => {
    if (!s.textures.lift) return
    const curled = s.curl.radius > 0
    gl.useProgram(shadow.program)
    place(shadow, s, part === 'lifted' && curled)
    const { at } = shadow
    // At rest the shadow is the lift image where it lies; a lifted part casts its own, so the baked drop is undone and redone from where the part now is.
    const fileH = 2 * s.halfH * (1 + 2 * s.bleed)
    if (part === 'rest') {
      gl.uniform4f(at.u_curl, s.curl.nx, s.curl.ny, curled ? s.curl.d : 1e6, 0)
      gl.uniform2f(at.u_cast, 0, s.drop)
      gl.uniform2f(at.u_sample, 0, 0)
      gl.uniform1f(at.u_scale, 1 + 0.07 * s.lift)
      gl.uniform1f(at.u_height, HELD_HEIGHT * s.lift)
      gl.uniform1f(at.u_opacity, 0.1 + 0.3 * s.lift)
      gl.uniform1f(at.u_rise, 0)
      gl.uniform1f(at.u_part, 0)
    } else {
      gl.uniform2f(at.u_cast, 0, 0)
      gl.uniform2f(at.u_sample, 0, s.drop / fileH)
      gl.uniform1f(at.u_scale, s.scale)
      gl.uniform1f(at.u_height, 0)
      gl.uniform1f(at.u_opacity, 0.16)
      gl.uniform1f(at.u_rise, 0.34)
      gl.uniform1f(at.u_part, 1)
    }
    gl.uniform1f(at.u_shadow, 1)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, s.textures.lift)
    gl.uniform1i(at.u_lift, 0)
    const m = part === 'lifted' ? grid : quad
    gl.bindVertexArray(m.vao)
    gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0)
  }

  const drawFace = (s: DrawSticker, layer: 0 | 1 | 2 | 3) => {
    gl.useProgram(face.program)
    const curled = layer === 1 || layer === 2
    place(face, s, curled)
    const { at } = face
    if (layer === 0) gl.uniform4f(at.u_curl, s.curl.nx, s.curl.ny, s.curl.d, 0)
    gl.uniform2f(at.u_cast, 0, 0)
    gl.uniform2f(at.u_sample, 0, 0)
    gl.uniform1f(at.u_scale, s.scale)
    gl.uniform1f(at.u_height, HELD_HEIGHT * s.lift)
    gl.uniform1f(at.u_shadow, 0)
    gl.uniform1f(at.u_layer, layer)
    // The crevice's length each side of the fold: 14 px plus a quarter of the reach, at most 64.
    gl.uniform1f(at.u_crease, layer === 0 || layer === 1 ? Math.min(14 + 0.25 * s.curl.reach, 64) : 0)
    gl.uniform1f(at.u_contact, 1 - Math.min(1, s.lift * 4))
    gl.uniform1f(at.u_dpr, dpr)
    gl.uniform2f(at.u_faceSize, s.textures.faceSize[0], s.textures.faceSize[1])
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, s.textures.face)
    gl.uniform1i(at.u_face, 0)
    const m = curled ? grid : quad
    gl.bindVertexArray(m.vao)
    gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0)
  }

  return {
    resize(width, height, ratio) {
      dpr = ratio
      view = [width, height]
      const w = Math.max(1, Math.round(width * ratio))
      const h = Math.max(1, Math.round(height * ratio))
      if (canvas.width !== w) canvas.width = w
      if (canvas.height !== h) canvas.height = h
    },
    upload(faceSource, liftSource, into) {
      const faceTex = texture(faceSource, into?.face)
      const liftTex = liftSource ? texture(liftSource, into?.lift) : null
      return { face: faceTex, faceSize: sizeOf(faceSource), lift: liftTex }
    },
    draw(stickers, light, backing) {
      if (gl.isContextLost()) return
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      for (const program of [face, shadow]) {
        gl.useProgram(program.program)
        gl.uniform3f(program.at.u_light, light.x, light.y, light.z)
      }
      gl.useProgram(face.program)
      gl.uniform3f(face.at.u_back, backing[0], backing[1], backing[2])
      gl.uniform2f(face.at.u_eye, light.eyeX, light.eyeY)
      gl.uniform2f(face.at.u_band, light.across, light.along)
      for (const s of stickers) {
        const curled = s.curl.radius > 0
        drawShadow(s, 'rest')
        drawFace(s, curled ? 0 : 3)
        if (!curled) continue
        drawShadow(s, 'lifted')
        drawFace(s, 1)
        // Before a quarter turn even the far corner faces the viewer.
        // Bound the entire padded mesh, including translucent edge texels.
        const { nx, ny, d, radius } = s.curl
        const far = (Math.abs(nx) * s.halfW + Math.abs(ny) * s.halfH) * (1 + 2 * s.bleed)
        if (far - d >= radius * Math.PI / 2) drawFace(s, 2)
      }
      gl.bindVertexArray(null)
    },
    release(textures) {
      gl.deleteTexture(textures.face)
      if (textures.lift) gl.deleteTexture(textures.lift)
    },
    dispose() {
      for (const m of [quad, grid]) {
        gl.deleteVertexArray(m.vao)
        for (const buffer of m.buffers) gl.deleteBuffer(buffer)
      }
      gl.deleteProgram(face.program)
      gl.deleteProgram(shadow.program)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
