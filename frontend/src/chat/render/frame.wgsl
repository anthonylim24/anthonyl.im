// What every pass knows about the frame, and the small math they share.
struct Uniforms {
  res: vec2f, outRes: vec2f,
  jitter: vec2f, time: f32, frame: f32,
  camP: vec4f, camR: vec4f, camU: vec4f, camF: vec4f,   // camF.w is tan(fov / 2)
  oldP: vec4f, oldR: vec4f, oldU: vec4f, oldF: vec4f,
  cen: vec4f,      // the jelly's middle; 1 while it is hidden
  oldCen: vec4f,   // where that was; world length a unit of rest distance is worth (`lipschitz`)
  back0: vec4f, back1: vec4f, back2: vec4f,   // world to the body's own frame, by rows; .w is unused
  was0: vec4f, was1: vec4f, was2: vec4f,      // the own frame to last frame's world, by rows
  home: vec4f,     // rest centroid with the feet at y = 0; radius that holds the whole body
  fieldLo: vec4f, fieldSize: vec4f,
  eyes: vec4f,     // open left, right; how much a shut eye smiles, left, right
  gaze: vec4f,     // look x, y; pupil; dizzy
  mouth: vec4f,    // width, curve, open, o
  cheek: vec4f,    // blush, mouth shift x, heart, lid tilt
  brows: vec4f,    // turn and lift, left then right
  skin: vec4f,     // brows shown, puffed cheek (signed side), base rounding, sad
  tint: vec4f,     // what Lim ate, how much of it shows
  belly: vec4f,    // how far the tint has spread, disco, rug spread, objects on stage
  air: array<vec4f, 5>,
  misc: vec4f,     // night, a hat on, arms, volume steps
  sunDir: vec4f, sunCol: vec4f,
  skyTop: vec4f, skyMid: vec4f, skyLow: vec4f,
  fog: vec4f, box: vec4f, rim: vec4f,
  look: vec4f,     // exposure, bloom, depth of field, vignette
  glow: vec4f,     // light behind Lim: color, strength
  place: vec4f,    // how much of the picture is a place, its gloss, stars, under water
  ground: vec4f, dots: vec4f, horizon: vec4f, orb: vec4f,   // .w: dots, stripes, checks, waves
  zenith: vec4f, haze: vec4f,                               // the sky's two colors; .w: sun, moon
  rug: vec4f,
  lines: vec4f,    // the skyline: hills, dunes, sea, mountains
  walls: vec4f,    // city, trees, wall, planet
  sunView: mat4x4f, // world to the shadow map's uv and depth
}
const PI = 3.14159265;
const FAR = 200.0;
fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn rot2(p: vec2f, a: f32) -> vec2f { let c = cos(a); let s = sin(a); return vec2f(c * p.x - s * p.y, s * p.x + c * p.y); }
fn hash1(n: f32) -> f32 { return fract(sin(n * 127.1) * 43758.5453); }
fn hash2(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn hash22(p: vec2f) -> vec2f { var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
fn hash3(p: vec3f) -> f32 { var q = fract(p * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
fn noise2(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2f(1, 0)), u.x), mix(hash2(i + vec2f(0, 1)), hash2(i + vec2f(1, 1)), u.x), u.y);
}
fn fbm2(p0: vec2f) -> f32 { var p = p0; var a = 0.5; var s = 0.0; for (var i = 0; i < 4; i++) { s += a * noise2(p); p = rot2(p, 0.6) * 2.03; a *= 0.5; } return s; }
fn noise3(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3f(1, 0, 0)), u.x), mix(hash3(i + vec3f(0, 1, 0)), hash3(i + vec3f(1, 1, 0)), u.x), u.y),
    mix(mix(hash3(i + vec3f(0, 0, 1)), hash3(i + vec3f(1, 0, 1)), u.x), mix(hash3(i + vec3f(0, 1, 1)), hash3(i + vec3f(1, 1, 1)), u.x), u.y), u.z);
}
fn ign(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }
fn fresnel(nv: f32, f0: f32) -> f32 { return f0 + (1.0 - f0) * pow(1.0 - sat(nv), 5.0); }
/** Unit vector to two numbers and back (Cigolle et al. 2014). */
fn octWrap(v: vec2f) -> vec2f { return (1.0 - abs(v.yx)) * select(vec2f(-1.0), vec2f(1.0), v >= vec2f(0.0)); }
fn octIn(n: vec3f) -> vec2f { let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z)); return select(octWrap(p), p, n.z >= 0.0); }
fn octOut(e: vec2f) -> vec3f { let z = 1.0 - abs(e.x) - abs(e.y); let p = select(octWrap(e), e, z >= 0.0); return normalize(vec3f(p, z)); }
/** A world point on screen: uv with y down. `P` is a camera: its eye, right, up and front. */
fn onScreen(x: vec3f, P: vec3f, R: vec3f, V: vec3f, F: vec4f) -> vec2f {
  let v = x - P; let f = max(dot(v, F.xyz), 1e-3);
  return vec2f(dot(v, R), dot(v, V)) / (f * F.w) * vec2f(U.res.y / U.res.x, -1.0) * 0.5 + 0.5;
}
fn uvNow(x: vec3f) -> vec2f { return onScreen(x, U.camP.xyz, U.camR.xyz, U.camU.xyz, U.camF); }
fn uvThen(x: vec3f) -> vec2f { return onScreen(x, U.oldP.xyz, U.oldR.xyz, U.oldU.xyz, U.oldF); }
