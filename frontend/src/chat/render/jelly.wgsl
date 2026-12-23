// The world a frame is drawn in: the jelly as a bent distance field, its set, and the light on both.
// A character's file (`worlds/*.wgsl`) supplies, by these names:
//   IOR, GEL_ROUGH, KIND, SUN_SIZE, CAUSTIC_MILK, GLOSS, HORIZON, PROP_TOP
//   FACE_C (face center, radius), EYE (spacing, y, half-width, half-height), MOUTH (y, scale, cat, stroke),
//   CHEEK (x, y, rx, ry), EYE_D / EYE_L (dark and glowing iris), CHEEK_COL, GEL_COL (its average color)
//   restBody(q), restTop(q), inner(q)   the body, what sits on it, what hangs in it (feet at y = 0)
//   gel(q)                              what it is made of there
//   props(p), matOf(id, p, n), ground(p, t), backdrop(ro, rd), cookie(p)   its home
@group(0) @binding(0) var<uniform> U: Uniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var floorTex: texture_2d<f32>;
@group(0) @binding(3) var bend: texture_3d<f32>;
@group(0) @binding(4) var gAlb: texture_2d<f32>;    // things: sqrt(color), roughness
@group(0) @binding(5) var gNrm: texture_2d<f32>;    // normal (octahedral), distance (0: nothing), glow
@group(0) @binding(6) var gMat: texture_2d<f32>;    // gloss / 4, wrap, gummy, in front of Lim
@group(0) @binding(7) var gVel: texture_2d<f32>;    // where it was, less where it is (uv)
@group(0) @binding(8) var shadeMap: texture_depth_2d;
@group(0) @binding(9) var shadeSamp: sampler_comparison;

/** 0: at home, 1: at a place, 2: on the way between them. */
override WHERE: u32 = 2u;
/** Bounced light, shafts and floor mirrors. */
override FULL: bool = true;

struct Mat { alb: vec3f, n: vec3f, rough: f32, spec: f32, emi: vec3f, sss: f32 }
struct Gel { sa: vec3f, ss: f32, alb: vec3f, emi: vec3f }
struct Hit { t: f32, id: f32 }

const FLOOR_SPAN = 8.0;
const FLOOR_MID = vec2f(0.0, -0.4);
/** This pixel looks at the place, not at home. On the way, pixels take turns and the resolve blends them. */
var<private> away: bool = false;
fn choose(noise: f32) { away = WHERE == 1u || (WHERE == 2u && noise < U.place.x); }

fn mat(alb: vec3f, n: vec3f, rough: f32, spec: f32) -> Mat { return Mat(alb, n, rough, spec, vec3f(0), 0.0); }
fn smin(a: f32, b: f32, k: f32) -> f32 { let h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
fn smax(a: f32, b: f32, k: f32) -> f32 { return -smin(-a, -b, k); }
fn ball(p: vec3f, c: vec3f, r: f32) -> f32 { return length(p - c) - r; }
fn egg(p: vec3f, c: vec3f, r: vec3f) -> f32 { let q = p - c; let a = length(q / r); let b = length(q / (r * r)); return a * (a - 1.0) / max(b, 1e-4); }
fn stick(p: vec3f, a: vec3f, b: vec3f, ra: f32, rb: f32) -> f32 { let ab = b - a; let h = sat(dot(p - a, ab) / dot(ab, ab)); return length(p - a - ab * h) - mix(ra, rb, h); }
fn box(p: vec3f, b: vec3f, r: f32) -> f32 { let q = abs(p) - b + r; return length(max(q, vec3f(0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
fn puck(p: vec3f, r: f32, h: f32, e: f32) -> f32 { let d = vec2f(length(p.xz) - r + e, abs(p.y) - h + e); return length(max(d, vec2f(0))) + min(max(d.x, d.y), 0.0) - e; }
fn ring(p: vec3f, r: f32, w: f32) -> f32 { return length(vec2f(length(p.xz) - r, p.y)) - w; }
fn near(a: vec2f, b: vec2f) -> vec2f { return select(b, a, a.x < b.x); }


// ── The body in the world ──────────────────────────────────────────

fn own(p: vec3f) -> vec3f { let d = p - U.cen.xyz; return vec3f(dot(U.back0.xyz, d), dot(U.back1.xyz, d), dot(U.back2.xyz, d)); }
fn bendAt(y: vec3f) -> vec3f { return textureSampleLevel(bend, samp, (y - U.fieldLo.xyz) / U.fieldSize.xyz, 0.0).xyz; }
/** The same field through a cubic B-spline (Sigg and Hadwiger 2005): smooth enough to shade by. */
fn bendSmooth(y: vec3f) -> vec3f {
  let x = (y - U.fieldLo.xyz) / U.fieldSize.xyz * 16.0 - 0.5; let i = floor(x); let f = x - i; let g = 1.0 - f;
  let w0 = g * g * g / 6.0; let w1 = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f); let w3 = f * f * f / 6.0; let w2 = 1.0 - w0 - w1 - w3;
  let a = w0 + w1; let b = w2 + w3;
  let lo = (i - 0.5 + w1 / a) / 16.0; let hi = (i + 1.5 + w3 / b) / 16.0;
  var s = vec3f(0);
  for (var k = 0u; k < 8u; k++) {
    let o = vec3<bool>((k & 1u) == 1u, (k & 2u) == 2u, (k & 4u) == 4u); let w = select(a, b, o);
    s += textureSampleLevel(bend, samp, select(lo, hi, o), 0.0).xyz * w.x * w.y * w.z;
  }
  return s;
}
fn toRest(p: vec3f) -> vec3f { let y = own(p); return y + bendAt(y) + U.home.xyz; }
fn toRestSmooth(p: vec3f) -> vec3f { let y = own(p); return y + bendSmooth(y) + U.home.xyz; }
fn dirToRest(d: vec3f) -> vec3f { return normalize(vec3f(dot(U.back0.xyz, d), dot(U.back1.xyz, d), dot(U.back2.xyz, d))); }
fn dirToWorld(d: vec3f) -> vec3f { return d.x * U.back0.xyz + d.y * U.back1.xyz + d.z * U.back2.xyz; }
/** World length one unit of rest distance is worth at least. */
fn stretchK() -> f32 { return U.oldCen.w; }
/** The body with a mouthful in one cheek. */
fn skinAt(q: vec3f) -> f32 {
  let k = U.skin.y; var d = restBody(q);
  if (abs(k) > 0.01) { let c = q - vec3f(sign(k) * CHEEK.x * 0.92, FACE_C.y + CHEEK.y, FACE_C.w * 0.72); d -= abs(k) * 0.10 * exp(-dot(c, c) * 14.0); }
  return d;
}
fn body(p: vec3f) -> f32 { return skinAt(toRest(p)) * stretchK(); }
fn top(p: vec3f) -> vec2f { let r = restTop(toRest(p)); return vec2f(r.x * stretchK(), r.y); }
fn bodyN(p: vec3f) -> vec3f {
  let e = vec2f(1, -1) * 0.003;
  return normalize(e.xyy * skinAt(toRestSmooth(p + e.xyy)) + e.yyx * skinAt(toRestSmooth(p + e.yyx)) + e.yxy * skinAt(toRestSmooth(p + e.yxy)) + e.xxx * skinAt(toRestSmooth(p + e.xxx)));
}
/** For light bent on its way to the floor, where a facet more or less is lost in the blur. */
fn bodyNFast(p: vec3f) -> vec3f {
  let e = vec2f(1, -1) * 0.006;
  return normalize(e.xyy * body(p + e.xyy) + e.yyx * body(p + e.yyx) + e.yxy * body(p + e.yxy) + e.xxx * body(p + e.xxx));
}
fn topN(p: vec3f) -> vec3f {
  let e = vec2f(1, -1) * 0.002;
  return normalize(e.xyy * top(p + e.xyy).x + e.yyx * top(p + e.yyx).x + e.yxy * top(p + e.yxy).x + e.xxx * top(p + e.xxx).x);
}
fn boundT(ro: vec3f, rd: vec3f) -> vec2f {
  if (U.cen.w > 0.5) { return vec2f(1.0, -1.0); }
  let o = ro - U.cen.xyz; let b = dot(o, rd); let h = b * b - dot(o, o) + U.home.w * U.home.w;
  if (h < 0.0) { return vec2f(1.0, -1.0); }
  let s = sqrt(h); return vec2f(max(-b - s, 0.0), -b + s);
}
/** id 1 the jelly, over 1 its trim, 0 a miss. */
fn traceJelly(ro: vec3f, rd: vec3f, steps: i32) -> Hit {
  let b = boundT(ro, rd);
  if (b.y < b.x) { return Hit(1e3, 0.0); }
  var t = b.x;
  for (var i = 0; i < steps; i++) {
    let q = toRest(ro + rd * t);
    let d = skinAt(q); let k = restTop(q);
    let m = min(d, k.x) * stretchK();
    if (m < 0.0009 * max(t * 0.4, 1.0)) { return Hit(t, select(1.0, k.y, k.x < d)); }
    t += m;
    if (t > b.y) { break; }
  }
  return Hit(1e3, 0.0);
}

// ── Where Lim is: home, or a place ─────────────────────────────────

const PLACE_HORIZON = vec2f(15.0, 34.0);
fn sProps(p: vec3f) -> vec2f { if (away) { return vec2f(1e3, 0.0); } return props(p); }
fn sGround(p: vec3f, t: f32) -> Mat { if (away) { return placeGround(p, t); } return ground(p, t); }
fn sBackdrop(ro: vec3f, rd: vec3f) -> vec3f { if (away) { return placeSky(rd); } return backdrop(ro, rd); }
fn sCookie(p: vec3f) -> f32 { if (away) { return placeCookie(p); } return cookie(p); }
/** How far a thing `t` along a ray has gone into the backdrop. A camera that has pulled back (a wide window, a
 * hoop on stage) takes the horizon back with it, or the floor would fade out under Lim. */
fn gone(ro: vec3f, t: f32) -> f32 {
  let h = select(HORIZON, PLACE_HORIZON, away);
  return smoothstep(h.x, h.y, t - max(length(ro) - 9.2, 0.0));
}
fn sGloss() -> f32 { return select(GLOSS, U.place.y, away); }

fn caustics(p: vec2f) -> f32 {
  var q = p * 1.4; let t = U.time * 0.45; var s = 0.0;
  for (var i = 0; i < 3; i++) { q += vec2f(sin(q.y * 1.7 + t + f32(i)), cos(q.x * 1.5 - t * 0.8 + f32(i) * 2.0)) * 0.55; s += pow(1.0 - abs(sin(q.x + q.y * 0.4)), 5.0) * pow(1.0 - abs(cos(q.y * 0.9)), 1.5); }
  return s;
}
fn placeCookie(p: vec3f) -> f32 {
  let l = U.sunDir.xyz; let o = p.xz - l.xz * p.y / max(l.y, 0.2);
  let cloud = mix(0.62, 1.0, smoothstep(0.30, 0.55, noise2(o * 0.22 + U.time * 0.03) + 0.45 * exp(-dot(o, o) * 0.12)));
  return mix(cloud, 0.45 + 0.75 * caustics(o), U.place.w);
}
fn placeGround(p: vec3f, t: f32) -> Mat {
  let w = 0.012 + t * 0.006;
  let far = smoothstep(18.0, 7.0, t);
  let grain = noise2(p.xz * 34.0) * far; let lump = fbm2(p.xz * 0.9);
  var mark = 0.0;
  let c0 = abs(fract(p.xz / 1.5) - 0.5) * 1.5;
  mark = max(mark, U.ground.w * smoothstep(0.085 + w, 0.085 - w, length(c0)));
  mark = max(mark, U.dots.w * smoothstep(0.25 + w, 0.25 - w, abs(fract(p.x * 0.9) - 0.5)));
  let ck = fract(p.xz * 0.5) - 0.5; let sq = smoothstep(-w, w, ck.x) * 2.0 - 1.0; let sz = smoothstep(-w, w, ck.y) * 2.0 - 1.0;
  mark = max(mark, U.horizon.w * (0.5 - 0.5 * sq * sz));
  let wv = sin(p.z * 5.0 + sin(p.x * 2.2) * 1.2 + lump);
  mark = max(mark, U.orb.w * smoothstep(0.55 - w * 4.0, 0.75 + w * 4.0, wv));
  mark *= mix(0.25, 0.85, far);
  var c = pow(mix(U.ground.rgb, U.dots.rgb, mark), vec3f(1.35)) * (0.86 + 0.20 * lump + 0.10 * (grain - 0.5));
  // Under a mirror ball every cell of the floor takes its own color, four times a second.
  if (U.belly.y > 0.01) {
    let i = floor(p.xz * 1.25); let h = hash2(i + floor(U.time * 4.0) * 7.3) * 6.283;
    let e = abs(fract(p.xz * 1.25) - 0.5); let tile = smoothstep(0.49, 0.45, max(e.x, e.y));
    c = mix(c, (0.5 + 0.5 * cos(vec3f(h, h + 2.1, h + 4.2))) * tile, U.belly.y * 0.7);
  }
  let g = vec2f(noise2(p.xz * 22.0) - 0.5, noise2(p.zx * 22.0 + 5.0) - 0.5) * far;
  let wet = vec2f(noise2(p.xz * 3.0 + U.time * 0.3) - 0.5, noise2(p.zx * 3.0 - U.time * 0.25) - 0.5) * 0.10;
  let n = normalize(vec3f(mix(g * 0.30 + U.orb.w * vec2f(0.0, cos(wv) * 0.12), wet, U.place.y), 1.0).xzy);
  var m = mat(c, n, mix(0.92, 0.06, U.place.y), mix(0.3, 1.2, U.place.y)); m.sss = 0.25 * (1.0 - U.place.y);
  m.emi = c * U.sunCol.rgb * caustics(p.xz) * 0.06 * U.place.w + c * U.belly.y * 0.35;
  // The rug: a scalloped round of tufted wool, spread under Lim.
  let grow = max(U.belly.z, 0.001); let r = length(p.xz) / grow; let a = atan2(p.z, p.x);
  let edge = 1.50 + 0.045 * abs(cos(a * 14.0));
  let on = smoothstep(edge + w, edge - w, r) * step(0.02, U.belly.z);
  if (on > 0.0) {
    let tuft = noise2(p.xz * 46.0);
    let band = smoothstep(1.17 - w, 1.17 + w, r) * smoothstep(1.27 + w, 1.27 - w, r);
    let stitch = smoothstep(1.40 - w, 1.40, r) * smoothstep(1.43 + w, 1.43, r) * step(0.5, fract(a * 9.0));
    let c1 = mix(U.rug.rgb, vec3f(1.0, 0.97, 0.92), max(band, stitch) * 0.55) * (0.74 + 0.30 * tuft);
    m.alb = mix(m.alb, c1, on); m.rough = mix(m.rough, 1.0, on); m.spec = mix(m.spec, 0.1, on); m.emi *= 1.0 - on;
    m.n = normalize(mix(m.n, normalize(vec3f(noise2(p.xz * 40.0) - 0.5, 1.4, noise2(p.zx * 40.0 + 9.0) - 0.5)), on));
  }
  return m;
}
fn ridge(x: f32, s: f32) -> f32 { return noise2(vec2f(x * s, 0.5)) + 0.5 * noise2(vec2f(x * s * 2.3 + 4.0, 1.5)); }
const ORB = vec2f(0.13, 0.175);
fn placeSky(rd: vec3f) -> vec3f {
  let z = max(-rd.z, 0.05); let x = rd.x / z; let y = rd.y / z;
  let up = sat(y * 4.2);
  // Deeper than the swatch overhead: the sun's glow and the grade both wash it out.
  var c = mix(U.haze.rgb, pow(U.zenith.rgb, vec3f(1.7)) * 1.2, pow(up, 0.42));
  c += 0.5 * up * (1.0 - up) * U.zenith.w * vec3f(0.75, 0.95, 1.0);
  let night = 1.0 - U.zenith.w;
  // Stars, and a pale river of more of them.
  if (U.place.z > 0.01) {
    let river = fbm2(vec2f(x * 1.6 + y * 1.1, y * 2.8 - x * 0.7) + 3.0);
    c += mix(U.orb.rgb, vec3f(0.55, 0.45, 1.0), river) * pow(river, 3.0) * 0.55 * U.place.z * up;
    for (var k = 0; k < 2; k++) {
      let s = 34.0 + 30.0 * f32(k); let u = vec2f(x, y) * s; let i = floor(u); let h = hash22(i + f32(k) * 31.0);
      let d = length(fract(u) - 0.2 - 0.6 * h); let on = step(0.72, hash2(i + 9.0));
      c += vec3f(1.0, 0.95, 0.88) * on * smoothstep(0.10, 0.0, d) * (0.6 + 0.4 * sin(U.time * (1.0 + 2.0 * h.x) + h.y * 6.3)) * 1.6 * U.place.z * smoothstep(0.0, 0.2, y);
    }
  }
  // Clouds, by day and above water.
  let cl = fbm2(vec2f(x * 1.5 + U.time * 0.008, y * 3.6) + 1.7);
  let puffs = smoothstep(0.50, 0.72, cl + 0.10 * noise2(vec2f(x, y) * 9.0)) * smoothstep(0.03, 0.22, y) * (1.0 - U.place.w) * (1.0 - U.place.z * 0.8);
  c = mix(c, U.haze.rgb * 0.55 + U.sunCol.rgb * 0.20 + 0.12, puffs * 0.55);
  // The orb: a sun with its glow, a cratered moon, or a ringed planet.
  let o = vec2f(x - ORB.x, y - ORB.y); let r = length(o);
  c += U.orb.rgb * (U.zenith.w * (0.55 * exp(-r * 6.5) + 0.05 * exp(-r * 2.6)) + U.haze.w * (0.45 * exp(-r * 6.0) + 0.10 * exp(-r * 2.0)));
  let disc = smoothstep(0.098, 0.092, r);
  let ball3 = vec3f(o / 0.095, sqrt(max(1.0 - r * r / 0.009, 0.0)));
  c = mix(c, U.orb.rgb * 3.2, disc * U.zenith.w);
  let seas = smoothstep(0.45, 0.62, fbm2(o * 26.0 + 5.0));
  c = mix(c, U.orb.rgb * (1.5 - 0.45 * seas) * (0.55 + 0.45 * sat(dot(ball3, vec3f(-0.5, 0.5, 0.7)))), disc * U.haze.w);
  if (U.walls.w > 0.01) {
    let q = rot2(o, 0.35); let big = smoothstep(0.155, 0.150, r); let sh = sat(dot(vec3f(o / 0.155, sqrt(max(1.0 - r * r / 0.024, 0.0))), vec3f(-0.6, 0.45, 0.65)));
    let band = 0.75 + 0.25 * sin(q.y * 70.0 + 2.0 * noise2(q * 20.0));
    let rr = length(q * vec2f(1.0, 4.2)); let hoop = smoothstep(0.205, 0.215, rr) * smoothstep(0.29, 0.28, rr) * (0.7 + 0.3 * sin(rr * 160.0));
    c = mix(c, U.orb.rgb * band * (0.15 + 1.2 * sh), big * U.walls.w);
    c = mix(c, U.orb.rgb * 1.1, hoop * U.walls.w * 0.8 * (1.0 - big * step(0.0, q.y)));
  }
  // Light through deep water.
  if (U.place.w > 0.01) {
    let a = (x - 0.3) / (2.2 - y); let s = noise2(vec2f(a * 11.0, U.time * 0.16)) * noise2(vec2f(a * 27.0 + 4.0, U.time * 0.23));
    c += U.sunCol.rgb * pow(s, 1.5) * sat(y * 0.9 + 0.25) * 0.45 * U.place.w;
  }
  // Skylines, near ones darker, each in its own air.
  let hc = U.horizon.rgb; let e = 0.004;
  for (var k = 0; k < 2; k++) {
    let f = f32(1 - k); let tone = mix(hc, c, 0.18 + 0.40 * f) * (0.86 + 0.14 * noise2(vec2f(x * 12.0, y * 26.0))); let px = x + f * 3.7;
    var h = -1.0;
    h = max(h, mix(-1.0, 0.02 + 0.03 * f + 0.06 * ridge(px * 1.6, 1.5), step(0.01, U.lines.x)) );
    h = max(h, mix(-1.0, 0.015 + 0.03 * f + 0.055 * abs(sin(px * 2.2 + 0.7 * sin(px * 1.3))), step(0.01, U.lines.y)));
    let peak = 1.0 - abs(fract(px * 1.7) * 2.0 - 1.0); let jag = 0.05 * f + 0.19 * peak * (0.55 + 0.45 * hash1(floor(px * 1.7))) + 0.03 * noise2(vec2f(px * 18.0, 0.0));
    h = max(h, mix(-1.0, jag, step(0.01, U.lines.w)));
    let bx = floor(px * 7.0); h = max(h, mix(-1.0, 0.05 + 0.05 * f + 0.20 * hash1(bx) * hash1(bx + 9.0), step(0.01, U.walls.x)));
    let tx = px * 6.0; let trunk = abs(fract(tx) - 0.5); let th = 0.10 + 0.09 * hash1(floor(tx) + 40.0 * f);
    h = max(h, mix(-1.0, 0.03 + 0.03 * f + th * (1.0 - trunk * 1.7) * (0.85 + 0.15 * noise2(vec2f(tx * 6.0, y * 60.0))), step(0.01, U.walls.y)));
    let lv = max(max(max(U.lines.x, U.lines.y), U.lines.w), max(U.walls.x, U.walls.y));
    var col = tone; if (U.lines.w > 0.01) { col = mix(tone, U.haze.rgb * 0.6 + 0.35, smoothstep(0.11, 0.15, y - 0.04 * noise2(vec2f(px * 22.0, 1.0)))); }
    if (U.walls.x > 0.01) { let wu = vec2f(px * 42.0, y * 60.0); let wi = floor(wu); let wf = abs(fract(wu) - 0.5); let lamp = step(0.62, hash2(wi + 3.0)) * step(max(wf.x, wf.y), 0.28); col += vec3f(1.0, 0.72, 0.36) * lamp * (0.15 + 0.9 * night); }
    c = mix(c, col, smoothstep(e, -e, y - h) * lv);
  }
  // The sea: it runs from the floor's far edge to the sky, with the orb's path on it.
  if (U.lines.z > 0.01) {
    let sea = smoothstep(0.004, -0.004, y - 0.045); let d = 1.0 / max(0.05 - y, 0.004); let wv = noise2(vec2f(x * d * 2.0, d * 1.3 + U.time * 0.6));
    let path = exp(-pow((x - ORB.x) * 3.0, 2.0)) * smoothstep(0.55, 0.9, wv);
    c = mix(c, mix(hc, U.haze.rgb, 0.25 + 0.35 * wv) + U.orb.rgb * path * 1.3, sea * U.lines.z);
  }
  // Indoors: a plain wall with a rail, instead of a sky.
  if (U.walls.z > 0.01) {
    let panel = smoothstep(0.02, 0.0, abs(abs(fract(x * 1.6) - 0.5) - 0.40) - 0.008) * smoothstep(0.10, 0.12, y);
    var w = hc * (0.80 + 0.25 * exp(-dot(vec2f(x + 0.3, y - 0.4), vec2f(x + 0.3, y - 0.4)) * 1.2)) * (1.0 - 0.10 * panel);
    w = mix(w, hc * 0.72 + 0.18, smoothstep(0.105, 0.100, y) * smoothstep(-0.02, 0.0, y));
    c = mix(c, w, U.walls.z);
  }
  return c;
}
fn propN(p: vec3f) -> vec3f {
  let e = vec2f(1, -1) * 0.002;
  return normalize(e.xyy * sProps(p + e.xyy).x + e.yyx * sProps(p + e.yyx).x + e.yxy * sProps(p + e.yxy).x + e.xxx * sProps(p + e.xxx).x);
}
// ── Light ──────────────────────────────────────────────────────────

fn ambient(n: vec3f) -> vec3f {
  let u = n.y;
  return mix(mix(U.skyMid.rgb, U.skyLow.rgb, sat(-u)), U.skyTop.rgb, sat(u));
}
/** What a glossy surface mirrors: the sky's gradient, a paned softbox window and a rim strip. */
fn env(d: vec3f, rough: f32) -> vec3f {
  var c = ambient(d) * 0.75;
  let k = normalize(U.box.xyz);
  let r = normalize(cross(vec3f(0, 1, 0), k)); let u = cross(k, r);
  let z = dot(d, k);
  if (z > 0.0) {
    let q = vec2f(dot(d, r), dot(d, u)) / z;
    let e = 0.03 + rough * 0.5;
    let w = smoothstep(0.42 + e, 0.42 - e, abs(q.x)) * smoothstep(0.34 + e, 0.34 - e, abs(q.y));
    let pane = 1.0 - (1.0 - smoothstep(0.012, 0.03 + rough, abs(q.x))) * 0.75;
    let bar = 1.0 - (1.0 - smoothstep(0.012, 0.03 + rough, abs(q.y - 0.04))) * 0.75;
    c += U.box.w * w * pane * bar * mix(vec3f(1), normalize(U.sunCol.rgb + 0.01) * 1.6, 0.35) / (1.0 + rough * 3.0);
  }
  let back = normalize(vec3f(-k.x * 1.3, 0.35, -0.75));
  c += U.rim.rgb * U.rim.w * smoothstep(0.80 - rough * 0.3, 0.97, dot(d, back));
  return c;
}
fn floorLight(p: vec3f) -> vec3f {
  let uv = (p.xz - FLOOR_MID) / FLOOR_SPAN + 0.5;
  let e = abs(uv - 0.5) * 2.0;
  let m = textureSampleLevel(floorTex, samp, uv, 0.0).rgb;
  return mix(m, vec3f(sCookie(p)), smoothstep(0.86, 0.98, max(e.x, e.y)));
}
fn nearJelly(p: vec3f) -> f32 { let q = toRest(p); return min(skinAt(q), restTop(q).x) * stretchK(); }
/** Sunlight left after the jelly: 1 in the open, the gel's color through its middle. */
fn throughJelly(p: vec3f) -> vec3f {
  let l = U.sunDir.xyz; let b = boundT(p, l);
  if (b.y < b.x) { return vec3f(1); }
  var t = b.x + 0.02; var s = 1.0;
  for (var i = 0; i < 12; i++) {
    let d = nearJelly(p + l * t);
    s = min(s, 0.5 + 0.5 * d / (0.035 * t + 0.01));
    if (s < 0.0 || t > b.y) { break; }
    t += clamp(d, 0.05, 0.4);
  }
  s = sat(s);
  let g = mix(GEL_COL, U.tint.rgb, U.tint.w);
  return mix(g * g * 0.7, vec3f(1), s * s * (3.0 - 2.0 * s));
}
fn propShadow(p: vec3f) -> f32 {
  let l = U.sunDir.xyz; var t = 0.04; var s = 1.0;
  for (var i = 0; i < 20; i++) {
    let d = sProps(p + l * t).x;
    s = min(s, 0.5 + 0.5 * d / (0.04 * t + 0.004));
    if (s < 0.0 || t > 5.0) { break; }
    t += clamp(d, 0.03, 0.5);
  }
  s = sat(s); return s * s * (3.0 - 2.0 * s);
}
fn everything(p: vec3f) -> f32 { var d = min(sProps(p).x, p.y + 0.012); if (distance(p, U.cen.xyz) < U.home.w + 0.8 && U.cen.w < 0.5) { d = min(d, nearJelly(p)); } return d; }
fn occlusion(p: vec3f, n: vec3f) -> f32 {
  var o = 0.0; var w = 1.0;
  for (var i = 1; i <= 4; i++) {
    let h = 0.06 * f32(i * i) * 0.7 + 0.02;
    o += w * max(h - everything(p + n * h), 0.0) / h; w *= 0.62;
  }
  return exp(-o * 0.95);
}
/** The gel's color thrown back on what is near it. */
fn jellyBounce(p: vec3f, n: vec3f) -> vec3f {
  let c = U.cen.xyz - p; let d2 = dot(c, c);
  return (1.0 - U.cen.w) * mix(GEL_COL, U.tint.rgb, U.tint.w) * (U.sunCol.rgb * 0.12 + U.skyMid.rgb * 0.3) * sat(dot(n, normalize(c)) * 0.7 + 0.3) / (0.55 + d2 * d2 * 0.6);
}
fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32) -> f32 {
  let h = normalize(v + l); let a = max(rough * rough, 0.002); let a2 = a * a;
  let nh = sat(dot(n, h)); let nl = sat(dot(n, l)); let lh = sat(dot(l, h));
  let d = nh * nh * (a2 - 1.0) + 1.0;
  return nl * a2 / (4.0 * PI * d * d * max(lh * lh, 0.1) * (rough + 0.5)) * 3.0;
}

/** Opaque things: diffuse sun with a warm wrap, sky under occlusion, the jelly's bounce, coat. */
fn lit(m: Mat, p: vec3f, rd: vec3f, sun: vec3f, ao: f32) -> vec3f {
  let l = U.sunDir.xyz; let v = -rd; let nv = dot(m.n, v);
  let nl = dot(m.n, l);
  let wrap = vec3f(m.sss) * vec3f(1.0, 0.6, 0.5);
  let diff = clamp((nl + wrap) / (1.0 + wrap), vec3f(0), vec3f(1));
  let ao3 = pow(vec3f(ao), 1.0 - 0.55 * m.alb);
  var c = m.alb * (U.sunCol.rgb * diff * sun + ambient(m.n) * ao3 + jellyBounce(p, m.n));
  c += m.alb * U.skyLow.rgb * ao3 * sat(0.5 - 0.5 * m.n.y) * 0.4;
  let f = fresnel(nv, 0.04) * m.spec;
  c += env(reflect(rd, m.n), m.rough) * f * ao;
  c += U.sunCol.rgb * sun * ggx(m.n, v, l, max(m.rough, 0.12)) * m.spec * 0.25;
  c += U.rim.rgb * U.rim.w * 0.05 * pow(1.0 - sat(nv), 3.0) * ao;
  return c + m.emi;
}


// ── The set ────────────────────────────────────────────────────────

fn traceSet(ro: vec3f, rd: vec3f, steps: i32) -> Hit {
  var h = Hit(FAR, 0.0);
  if (rd.y < -1e-4) { let t = -ro.y / rd.y; if (t > 0.0 && t < 60.0) { h = Hit(t, 1.0); } }
  if (away) { return h; }
  // The set stands in a slab: skip the air above it.
  // Its far wall is some 8 units behind Lim, however far the camera has pulled back.
  var a = max(length(ro) - 9.0, 0.0); var b = min(h.t, max(length(ro) + 8.0, 16.0));
  if (abs(rd.y) > 1e-4) {
    let u = (PROP_TOP - ro.y) / rd.y;
    if (ro.y > PROP_TOP) { if (rd.y > 0.0) { return h; } a = max(a, u); } else if (rd.y > 0.0) { b = min(b, u); }
  } else if (ro.y > PROP_TOP) { return h; }
  var t = a + 0.01;
  for (var i = 0; i < steps; i++) {
    let d = props(ro + rd * t);
    if (d.x < 0.0012 * max(t * 0.35, 1.0)) { return Hit(t, d.y); }
    t += d.x * 0.92;
    if (t > b) { break; }
  }
  return h;
}

// ── Things: what the meshes left in the buffers ────────────────────

struct Thing { p: vec3f, n: vec3f, alb: vec3f, rough: f32, spec: f32, sss: f32, gum: f32, glow: f32 }
fn thingAt(px: vec2i, p: vec3f) -> Thing {
  let a = textureLoad(gAlb, px, 0); let n = textureLoad(gNrm, px, 0); let m = textureLoad(gMat, px, 0);
  return Thing(p, octOut(n.xy), a.rgb * a.rgb, a.a, m.x * 4.0, m.y, m.z, n.w);
}
fn pixel(uv: vec2f) -> vec2i { return clamp(vec2i(uv * U.res - U.jitter), vec2i(0), vec2i(U.res) - 1); }
fn propsCast(p: vec3f, n: vec3f) -> f32 {
  if (U.belly.w < 0.5) { return 1.0; }
  let q = p + n * 0.02 + U.sunDir.xyz * 0.015; let s = U.sunView * vec4f(q, 1.0);
  if (any(s.xy < vec2f(0.002)) || any(s.xy > vec2f(0.998)) || s.z > 1.0) { return 1.0; }
  let a = ign(vec2f(s.x, s.y) * 4096.0 + U.frame * 5.6) * 6.283; let r = (0.0011 + SUN_SIZE * 0.008);
  var k = 0.0;
  for (var i = 0; i < 6; i++) { let g = f32(i) * 2.39996 + a; k += textureSampleCompareLevel(shadeMap, shadeSamp, s.xy + vec2f(cos(g), sin(g)) * r * sqrt((f32(i) + 0.5) / 6.0), s.z); }
  return k / 6.0;
}
/** Walk a ray across the screen and stop at a thing it passes behind. 0 when it meets none. */
fn traceThings(o: vec3f, d: vec3f, far: f32, steps: i32, noise: f32) -> vec3f {
  if (U.belly.w < 0.5) { return vec3f(0); }
  let ds = far / f32(steps);
  for (var i = 0; i < steps; i++) {
    let s = ds * (f32(i) + noise); let x = o + d * s; let uv = uvNow(x);
    if (any(uv < vec2f(0)) || any(uv > vec2f(1))) { return vec3f(0); }
    let z = textureLoad(gNrm, pixel(uv), 0).z; let mine = distance(x, U.camP.xyz);
    if (z > 0.0 && mine > z && mine - z < max(ds * 1.3, 0.16)) { return vec3f(uv, max(s, 0.001)); }
  }
  return vec3f(0);
}
/** What nearby things take from the sky's light, and the color they throw back. */
fn nearThings(p: vec3f, n: vec3f, noise: f32) -> vec4f {
  if (U.belly.w < 0.5) { return vec4f(0, 0, 0, 1); }
  let view = distance(p, U.camP.xyz); let r = min(0.42 / (view * U.camF.w * 2.0), 0.09);
  var dark = 0.0; var c = vec3f(0); let uv0 = uvNow(p); let count = select(5, 9, FULL);
  for (var i = 0; i < count; i++) {
    let a = (f32(i) + noise) * 2.39996; let q = uv0 + vec2f(cos(a) * U.res.y / U.res.x, sin(a)) * r * sqrt((f32(i) + 0.4) / f32(count));
    if (any(q < vec2f(0)) || any(q > vec2f(1))) { continue; }
    let px = pixel(q); let z = textureLoad(gNrm, px, 0).z; if (z <= 0.0) { continue; }
    let ndc = (q * 2.0 - 1.0) * vec2f(U.res.x / U.res.y, -1.0);
    let x = U.camP.xyz + normalize(U.camF.xyz + (U.camR.xyz * ndc.x + U.camU.xyz * ndc.y) * U.camF.w) * z;
    let v = x - p; let d = length(v); if (d < 0.004) { continue; }
    let k = sat(dot(n, v) / d - 0.08) * smoothstep(0.55, 0.05, d);
    dark += k; let al = textureLoad(gAlb, px, 0).rgb; c += al * al * k;
  }
  let f = f32(count);
  return vec4f(c / f * 1.5, exp(-dark / f * 2.6));
}
fn shadeThing(g: Thing, rd: vec3f, cheap: bool, noise: f32) -> vec3f {
  var m = mat(g.alb, g.n, g.rough, g.spec); m.sss = g.sss; m.emi = g.alb * g.glow;
  let l = U.sunDir.xyz; let v = -rd; let q = g.p + g.n * 0.02;
  if (cheap) { var c = lit(m, g.p, rd, vec3f(sCookie(g.p)), 0.8); return c + g.alb * g.gum * U.sunCol.rgb * 0.15; }
  let sunny = propsCast(g.p, g.n) * propShadow(q);
  let sun = sCookie(g.p) * sunny * throughJelly(q);
  let near = nearThings(g.p, g.n, noise);
  let ao = occlusion(g.p, g.n) * near.a;
  var c = lit(m, g.p, rd, sun, ao);
  c += near.rgb * g.alb * (U.sunCol.rgb * 0.30 + U.skyMid.rgb * 0.6);
  if (g.gum > 0.0) {
    // Gummy: light that went in on the far side comes out on this one, more where it is thin.
    let edge = pow(1.0 - sat(dot(g.n, v)), 2.0); let back = pow(sat(dot(rd, l) * 0.5 + 0.5), 2.0);
    let through = pow(g.alb, vec3f(0.65));
    c = mix(c, through * (U.sunCol.rgb * mix(vec3f(0.35), sun, 0.7) * (0.20 + 0.55 * back + 0.35 * edge) + U.skyMid.rgb * (0.45 + 0.4 * edge) * ao) + env(reflect(rd, g.n), g.rough) * fresnel(dot(g.n, v), 0.05), g.gum * 0.72);
    c += U.sunCol.rgb * sun * ggx(g.n, v, l, 0.16) * 0.18 * g.gum;
  }
  return c;
}
/** Air between here and there. */
fn aerial(c: vec3f, rd: vec3f, t: f32) -> vec3f {
  if (!away) { return c; }
  let k = (1.0 - exp(-max(t - 9.0, 0.0) * 0.045)) * 0.85;
  return mix(c, mix(U.haze.rgb, U.horizon.rgb, 0.3), k * 0.8);
}

/** What the floor fades into: the backdrop, which is painted on below the horizon. */
fn farOff(ro: vec3f, rd: vec3f) -> vec3f { return sBackdrop(ro, rd); }

fn shadeSet(h: Hit, ro: vec3f, rd: vec3f, cheap: bool, noise: f32) -> vec3f {
  if (h.id < 0.5) { return sBackdrop(ro, rd); }
  let p = ro + rd * h.t;
  if (h.id < 1.5) {
    let m = sGround(p, h.t); let up = vec3f(0, 1, 0);
    if (cheap) { let near = distance(p, U.cen.xyz); return mix(lit(m, p, rd, floorLight(p), 0.45 + 0.55 * smoothstep(0.5, 1.6, near)), farOff(ro, rd), gone(ro, h.t)); }
    let near = nearThings(p, up, noise);
    var c = lit(m, p, rd, floorLight(p) * propsCast(p, up), occlusion(p, up) * near.a);
    c += near.rgb * m.alb * (U.sunCol.rgb * 0.30 + U.skyMid.rgb * 0.6);
    return mix(c, farOff(ro, rd), gone(ro, h.t));
  }
  let n = propN(p); let m = matOf(h.id, p, n);
  if (cheap) { return lit(m, p, rd, vec3f(sCookie(p)), 0.8); }
  let q = p + n * 0.01; let near = nearThings(p, m.n, noise);
  let c = lit(m, p, rd, sCookie(p) * propShadow(q) * propsCast(p, n) * throughJelly(q), occlusion(p, m.n) * near.a) + near.rgb * m.alb * U.skyMid.rgb * 0.6;
  return mix(c, farOff(ro, rd), gone(ro, h.t));
}

// ── The face ───────────────────────────────────────────────────────

struct Face { col: vec3f, a: f32, emi: vec3f, dome: vec3f, wet: f32 }
fn heart(p0: vec2f) -> f32 { let p = vec2f(abs(p0.x), p0.y + 0.55); if (p.y + p.x > 1.0) { return length(p - vec2f(0.25, 0.75)) - 0.35355; }
  let a = p - vec2f(0, 1); let m = 0.5 * max(p.x + p.y, 0.0); let b = p - vec2f(m); return sqrt(min(dot(a, a), dot(b, b))) * sign(p.x - p.y); }
fn paint(f: ptr<function, Face>, c: vec3f, a: f32) { (*f).col = mix((*f).col, c, a); (*f).a = max((*f).a, a); (*f).emi *= 1.0 - a; }
fn face(q: vec3f, v: vec3f, px: f32) -> Face {
  var f = Face(vec3f(0), 0.0, vec3f(0), vec3f(0), 0.0);
  let r = q - FACE_C.xyz;
  if (r.z < 0.0) { return f; }
  let u = vec2f(atan2(r.x, r.z) * FACE_C.w, r.y);
  let e = max(px, 0.0015); let look = U.gaze.xy; let love = sat(U.cheek.z);
  for (var i = 0; i < 2; i++) {
    let s = f32(i) * 2.0 - 1.0;
    let b = (u - vec2f(s * CHEEK.x, CHEEK.y)) / CHEEK.zw;
    let g = exp(-dot(b, b) * 1.6) * U.cheek.x;
    f.col = mix(f.col, CHEEK_COL, g / max(g + f.a * (1.0 - g), 1e-3)); f.a = f.a + sat(g) * 0.85 * (1.0 - f.a);
  }
  for (var i = 0; i < 2; i++) {
    let s = f32(i) * 2.0 - 1.0; let open = U.eyes[i]; let smile = sat(U.eyes[i + 2]);
    let c = vec2f(s * EYE.x, EYE.y);
    let w = EYE.z * (1.0 + 0.10 * max(open - 1.0, 0.0)); let h = EYE.w * (1.0 + 0.16 * max(open - 1.0, 0.0)) * mix(0.86, 1.0, sat(open));
    let o = u - c - look * vec2f(0.045, 0.035);
    let g = o / vec2f(w, h);
    let sd = (pow(pow(abs(g.x), 2.25) + pow(abs(g.y), 2.25), 0.4444) - 1.0) * min(w, h);
    let shut = max(smoothstep(0.45, 0.8, smile), smoothstep(0.22, 0.10, open));
    // The upper lid comes down over the eye, tilted by the mood; a cheek pushes up from below.
    let lid = mix(-1.0, 1.25, sat(open)) - s * g.x * U.cheek.w * 0.42 - 0.18 * g.x * g.x * (1.0 - sat(open));
    let low = -1.2 + 0.95 * smile * (1.0 - 0.5 * g.x * g.x);
    let seen = smoothstep(e / h, -e / h, g.y - lid) * smoothstep(-e / h, e / h, g.y - low);
    let eye = smoothstep(e, -e, sd) * seen * (1.0 - shut) * (1.0 - love);
    if (eye > 0.0) {
      let k = o / vec2f(w, h);
      let deep = k - v.xy * 0.22 + look * 0.12;   // the iris sits below the cornea
      let R = length(k); let an = atan2(deep.y, deep.x);
      var c0 = mix(EYE_D, EYE_L, smoothstep(0.15, -0.95, deep.y) * smoothstep(1.08, 0.55, R));
      c0 *= mix(1.0, 0.88 + 0.12 * sin(an * 22.0 + 3.0 * sin(an * 5.0)), smoothstep(0.35, 0.8, R));
      c0 = mix(c0, EYE_D * 0.35, smoothstep(0.56, 0.42, length((deep - vec2f(0, 0.06)) * vec2f(1.0, 0.92)) / max(U.gaze.z, 0.2)));
      c0 = mix(c0, EYE_D * 0.4, smoothstep(0.80, 1.0, R));
      if (U.gaze.w > 0.01) { let sp = sin(an * 1.0 + s * (length(k) * 11.0 - U.time * 7.0)); c0 = mix(c0, mix(EYE_D * 0.6, vec3f(0.98), smoothstep(-0.25, 0.25, sp)), U.gaze.w * smoothstep(1.0, 0.92, R)); }
      let e2 = e / w; let calm = 1.0 - U.gaze.w;
      let a = smoothstep(1.0 + e2 * 3.0, 1.0 - e2 * 3.0, length((k - vec2f(-0.30, 0.42) + look * 0.10) / vec2f(0.34, 0.31)));
      let b = smoothstep(1.0 + e2 * 5.0, 1.0 - e2 * 5.0, length((k - vec2f(0.38, -0.36) + look * 0.16) / vec2f(0.17, 0.155)));
      let d = smoothstep(1.0 + e2 * 8.0, 1.0 - e2 * 8.0, length((k - vec2f(0.36, 0.30) + look * 0.12) / vec2f(0.085)));
      // Welling up, the lower lights swim.
      let swim = U.skin.w * smoothstep(0.30, 0.10, abs(k.y + 0.62 + 0.05 * sin(k.x * 7.0 + U.time * 3.0))) * smoothstep(0.95, 0.75, R);
      let shine = max(max(a, max(b * 0.85, d * 0.9)), swim * 0.7) * calm;
      c0 = mix(c0, vec3f(0.98), shine);
      f.emi = mix(f.emi, vec3f(0.75) * shine + EYE_L * 0.22 * smoothstep(0.0, -0.8, k.y) * smoothstep(1.0, 0.7, R), eye);
      f.col = mix(f.col, c0, eye); f.a = max(f.a, eye); f.wet = max(f.wet, eye);
      f.dome += vec3f(k * 0.55, 0.0) * eye * smoothstep(1.1, 0.6, R);
    }
    // The lid's lash line, once it is down far enough to be a lid.
    let lash = smoothstep(e, -e, abs(o.y - lid * h) - 0.011) * smoothstep(e, -e, sd - 0.012) * smoothstep(0.94, 0.80, open) * (1.0 - shut) * (1.0 - love);
    paint(&f, EYE_D * 0.6, lash);
    // Shut: a happy arch, or a sleeping lash line.
    let x = o.x / w; let bend1 = mix(-0.55, 0.85, smoothstep(0.35, 0.75, smile));
    let y = EYE.w * bend1 * (0.42 - x * x * 0.85); let slope = EYE.w * bend1 * 1.7 * x / w;
    let line = max(abs(o.y - y) / sqrt(1.0 + slope * slope) - 0.021 * MOUTH.w * (1.0 - 0.45 * x * x), (abs(x) - 0.98) * w);
    paint(&f, EYE_D * 0.6, smoothstep(e, -e, line) * shut * (1.0 - love));
    if (love > 0.01) {
      let hs = 0.62 / (w * 1.25 * love * (1.0 + 0.08 * sin(U.time * 7.0)));
      let hd = heart(o * hs) / hs; let ha = smoothstep(e, -e, hd);
      paint(&f, vec3f(1.0, 0.13, 0.30), ha);
      f.emi += vec3f(0.6) * smoothstep(0.05, 0.03, length(o - vec2f(-0.35, 0.3) * w)) * ha;
    }
    // Brows only come out to act.
    let bt = U.brows[i * 2]; let bl = U.brows[i * 2 + 1];
    let bo = rot2(u - c - vec2f(-s * 0.01, EYE.w + 0.080 + 0.05 * bl), s * bt);
    let bd = length(vec2f(max(abs(bo.x) - w * 0.42, 0.0), bo.y + bo.x * bo.x * 1.4)) - 0.019;
    paint(&f, EYE_D, smoothstep(e, -e, bd) * sat(U.skin.x) * 0.85);
  }
  // The mouth: one stroke, or a lens with a tongue in it.
  let m = u - vec2f(look.x * 0.03 + U.cheek.y, MOUTH.x + look.y * 0.02);
  let W = max(U.mouth.x * MOUTH.y, 0.012); let op = U.mouth.z * MOUTH.y;
  var mx = m.x; var ww = W;
  let cat = MOUTH.z * smoothstep(0.05, 0.01, op) * step(0.0, U.mouth.y);
  if (cat > 0.5) { mx = abs(m.x) - W * 0.5; ww = W * 0.5; }
  let nx = clamp(mx / ww, -1.0, 1.0);
  let hang = U.mouth.y * ww * 0.55;
  let ty = hang * (nx * nx - 0.5) + op * U.mouth.w * 0.4 * sqrt(max(1.0 - nx * nx, 0.0));
  let by = ty - op * sqrt(max(1.0 - nx * nx, 0.0)) * (1.0 + U.mouth.w * 0.8);
  let edge = length(vec2f(max(abs(mx) - ww, 0.0), m.y - clamp(m.y, by, ty))) - 0.0165 * MOUTH.w;
  let ma = smoothstep(e, -e, edge);
  var mc = mix(vec3f(0.23, 0.045, 0.085), EYE_D * 0.7, 0.35);
  let tongue = smoothstep(0.0, -0.02, length((m - vec2f(0, by + op * 0.12)) / vec2f(1.0, 0.8)) - op * 0.55) * smoothstep(0.03, 0.08, op);
  mc = mix(mc, vec3f(0.95, 0.33, 0.40), tongue);
  paint(&f, mc, ma); f.wet = max(f.wet, ma);
  let fade = smoothstep(0.0, 0.12, r.z);
  f.a *= fade; f.emi *= fade;
  return f;
}
/** Where the eyes and mouth are: the sun's glint keeps off them. */
fn faceZone(q: vec3f) -> f32 {
  let r = q - FACE_C.xyz; let u = vec2f(atan2(r.x, r.z) * FACE_C.w, r.y - EYE.y + 0.03);
  return smoothstep(1.35, 0.75, length(u / vec2f(EYE.x + EYE.z * 2.0, EYE.w * 2.1)));
}

// ── The jelly ──────────────────────────────────────────────────────

/** The gel, stained from the belly up by what Lim ate. */
fn gelAt(q: vec3f) -> Gel {
  var g = gel(q); let k = U.tint.w * smoothstep(0.35, -0.35, q.y / 1.7 - U.belly.x * 1.35 + 0.35 + 0.10 * sin(q.x * 5.0 + q.z * 4.0));
  if (k > 0.002) {
    let c = max(U.tint.rgb, vec3f(0.03)); g.sa = mix(g.sa, -log(c) * 0.85 + 0.04, k * 0.85); g.alb = mix(g.alb, mix(c, vec3f(1), 0.18), k * 0.85);
  }
  return g;
}
/** What hangs in it: the character's own, and air. */
fn insideAt(q: vec3f) -> vec2f {
  var d = inner(q);
  for (var i = 0; i < 5; i++) { let b = U.air[i]; if (b.w > 0.004) { d = near(d, vec2f(ball(q, b.xyz, b.w), 59.0)); } }
  return d;
}
fn sunThrough(p: vec3f, sigma: vec3f) -> vec3f {
  // Three stretched steps toward the sun: the distance field is the gel's own thickness gauge.
  let l = U.sunDir.xyz; var s = 0.0;
  for (var i = 0; i < 3; i++) { let d = -body(p + l * s); if (d < 0.004) { break; } s += d * 1.25; }
  return exp(-sigma * s * U.back0.w);
}
fn glowOf(n: vec3f, rd: vec3f) -> vec3f { return U.rim.rgb * U.rim.w * pow(1.0 - sat(dot(n, -rd)), 3.0); }

fn shadeTop(p: vec3f, rd: vec3f, id: f32) -> vec3f {
  let n = topN(p); var m = matOf(id, toRest(p), dirToRest(n)); m.n = n;
  return lit(m, p, rd, vec3f(mix(sCookie(p), 1.0, KIND)) * propShadow(p + n * 0.02) * propsCast(p, n), 0.55 + 0.45 * smoothstep(0.0, 0.25, body(p + n * 0.12)));
}
/** For mirrors: the same gel without the walk through it. */
fn shadeJellyFast(p: vec3f, rd: vec3f, px: f32) -> vec3f {
  let n = bodyNFast(p); let q = toRest(p); let g = gelAt(q);
  var c = g.alb * (U.sunCol.rgb * sCookie(p) * (0.35 + 0.45 * sat(dot(n, U.sunDir.xyz) * 0.6 + 0.4)) + ambient(n) * 0.8) + g.emi;
  let f = face(q, dirToRest(-rd), px);
  c = mix(c, f.col * (U.sunCol.rgb * 0.35 + ambient(n)), f.a) + f.emi;
  return c + env(reflect(rd, n), 0.1) * fresnel(dot(n, -rd), 0.04) + glowOf(n, rd) * 0.3;
}
fn shadeJelly(ro: vec3f, rd: vec3f, t: f32, noise: f32, px: f32) -> vec3f {
  let p = ro + rd * t; let n = bodyN(p); let q = toRestSmooth(p);
  let v = -rd; let nv = sat(dot(n, v)); let unit = U.back0.w;
  let fc = face(q, dirToRest(v), px);

  // Coat: a wet film over everything, domed over the eyes.
  let cn = normalize(n + dirToWorld(vec3f(fc.dome.xy, 0.0)) * 0.55);
  let F = fresnel(dot(cn, v), 0.045);
  let rdir = reflect(rd, cn);
  var mirror = env(rdir, GEL_ROUGH);
  if (rdir.y < 0.0) { let gt = -p.y / rdir.y; if (gt < 3.0) { let gp = p + rdir * gt; mirror = mix(sGround(gp, 8.0).alb * floorLight(gp) * (U.sunCol.rgb * 0.8 + U.skyMid.rgb * 0.5), mirror, smoothstep(1.0, 3.0, gt)); } }
  let sun = mix(sCookie(p), 1.0, KIND) * propShadow(p + n * 0.03) * propsCast(p, n);
  let hot = U.sunCol.rgb * sun * ggx(cn, v, U.sunDir.xyz, 0.13 + GEL_ROUGH) * 0.35 * (1.0 - 0.92 * faceZone(q));

  // In: refract, walk to the far side or to something suspended in it.
  let ri = refract(rd, n, 1.0 / IOR);
  var s = 0.02; var got = 0.0;
  for (var i = 0; i < 26; i++) {
    let x = toRest(p + ri * s); let d = -skinAt(x) * stretchK();
    if (d < 0.0015 && s > 0.05) { break; }
    let k = insideAt(x); let kd = k.x * stretchK();
    if (kd < 0.002) { got = k.y; break; }
    s += max(min(d, kd * 0.8), 0.008);
    if (s > U.home.w * 2.2) { break; }
  }
  // A toy it swallowed, or one it is half around.
  let in0 = traceThings(p, ri, s, 9, noise);
  if (in0.z > 0.0) { s = min(s, in0.z); got = -1.0; }
  // Light gathered on the way.
  let steps = i32(U.misc.w); let ds = s / f32(steps);
  var tr = vec3f(1); var glow = vec3f(0);
  let mu = dot(ri, U.sunDir.xyz);
  let hg = 0.62 + 0.38 * (1.0 - 0.3) / pow(1.09 - 0.6 * mu, 1.5) * 1.4;
  for (var i = 0; i < steps; i++) {
    let x = p + ri * ds * (f32(i) + noise);
    let qx = toRest(x); let g = gelAt(qx); let st = g.sa + g.ss;
    let dep = max(-skinAt(qx), 0.0);
    // Multiple scattering keeps the gel bright: light dims by absorption and only a part of the scatter.
    let sunIn = U.sunCol.rgb * sun * sunThrough(x, g.sa + g.ss * 0.16) * hg;
    let skyIn = (ambient(vec3f(0, 1, 0)) * 0.6 + ambient(n) * 0.7 + U.skyLow.rgb * 0.35) * exp(-(g.sa + g.ss * 0.10) * dep * 1.3);
    // A lamp set behind Lim, for when the studio wants it lit from within.
    let backlight = U.glow.rgb * U.glow.w * exp(-g.sa * (0.6 + qx.z) * 0.7);
    let seg = exp(-st * ds * unit);
    glow += tr * (g.alb * g.ss * (sunIn * 0.62 + skyIn + backlight) + g.emi) * (1.0 - seg) / max(st, vec3f(1e-3));
    tr *= seg;
  }
  // Out the far side.
  let x = p + ri * s; var far = vec3f(0);
  if (got < -0.5) {
    far = shadeThing(thingAt(pixel(in0.xy), x), ri, true, noise) * 1.15;
  } else if (got > 0.5) {
    let e = vec2f(1, -1) * 0.003; let a = toRest(x);
    let nr = normalize(e.xyy * insideAt(a + e.xyy).x + e.yyx * insideAt(a + e.yyx).x + e.yxy * insideAt(a + e.yxy).x + e.xxx * insideAt(a + e.xxx).x);
    let nn = normalize(dirToWorld(nr)); var m = mat(vec3f(1.0, 0.98, 0.95), nr, 0.02, 2.0);
    if (got > 59.5 || got < 58.5) { m = matOf(got, a, nr); } else { m.alb = mix(GEL_COL, vec3f(1), 0.65); m.emi = m.alb * 0.10; }
    let f2 = fresnel(-dot(ri, nn), 0.05);
    far = m.alb * (U.sunCol.rgb * sun * 0.55 * (0.45 + 0.55 * sat(dot(nn, U.sunDir.xyz))) + ambient(nn)) + m.emi + env(reflect(ri, nn), 0.1) * f2 * m.spec;
  } else {
    let n2 = bodyNFast(x);
    var ro2 = refract(ri, -n2, IOR);
    if (dot(ro2, ro2) < 0.1) { ro2 = normalize(mix(reflect(ri, -n2), ri, 0.45)); }
    let o2 = x + ro2 * 0.03;
    let hit = traceThings(o2, ro2, 2.4, 10, noise);
    if (hit.z > 0.0) { far = shadeThing(thingAt(pixel(hit.xy), o2 + ro2 * hit.z), ro2, true, noise); }
    else { far = shadeSet(traceSet(o2, ro2, 14), o2, ro2, true, noise); }
    far += env(ro2, 0.25) * 0.10 + U.sunCol.rgb * sun * pow(sat(dot(ro2, U.sunDir.xyz)), 24.0) * 0.8;
  }
  var c = glow + far * tr;
  // Thin edges carry the light.
  let tone = mix(GEL_COL, U.tint.rgb, U.tint.w);
  c += tone * glowOf(n, rd) * 0.45 * (1.0 - fc.wet);
  c += film(q, dot(cn, v)) * pow(1.0 - nv, 1.5) * (0.4 + ambient(n));
  // Paint under the film.
  let skin = fc.col * (U.sunCol.rgb * sun * sat(dot(n, U.sunDir.xyz) * 0.5 + 0.5) * 0.42 + ambient(n) * 0.75 + 0.06) + fc.emi * (0.55 + 0.45 * luma(U.skyMid.rgb + U.sunCol.rgb * 0.2));
  c = mix(c, skin, fc.a * mix(0.80, 1.0, fc.wet));
  // Where it stands, a soft crease; where a toy leans on it, a little of its shade.
  c *= mix(vec3f(0.62) + 0.3 * tone, vec3f(1), smoothstep(0.0, 0.10, p.y));
  let by = nearThings(p, n, noise); c = c * mix(1.0, by.a, 0.5) + by.rgb * tone * 0.25;
  return c * (1.0 - F) + mirror * F + hot;
}
