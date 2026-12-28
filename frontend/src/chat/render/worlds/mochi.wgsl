// 1. Mochi: today's coral Lim, grown rounder and softer, in a nursery at golden hour.
const IOR = 1.33; const GEL_ROUGH = 0.06; const KIND = 0.75; const SUN_SIZE = 0.10; const CAUSTIC_MILK = 0.10; const GLOSS = 0.55;
const HORIZON = vec2f(40.0, 50.0); const PROP_TOP = 3.4; const BOUND = vec2f(0.82, 1.38);
const FACE_C = vec4f(0.0, 0.56, 0.0, 0.98); const EYE = vec4f(0.375, 0.075, 0.118, 0.158);
const MOUTH = vec4f(-0.055, 0.92, 0.0, 1.0); const CHEEK = vec4f(0.60, -0.10, 0.15, 0.10);
const EYE_D = vec3f(0.085, 0.022, 0.030); const EYE_L = vec3f(0.72, 0.20, 0.13);
const CHEEK_COL = vec3f(0.95, 0.045, 0.10); const GEL_COL = vec3f(1.0, 0.33, 0.25);
fn film(q: vec3f, nv: f32) -> vec3f { return vec3f(1.0, 0.55, 0.45) * 0.10; }
fn restBody(q: vec3f) -> f32 {
  let m = vec3f(abs(q.x), q.y, q.z);
  var d = egg(q, vec3f(0, 0.70, 0), vec3f(0.90, 0.68, 0.86));
  d = smin(d, egg(m, vec3f(0.42, 0.42, 0.16), vec3f(0.55, 0.42, 0.62)), 0.30);
  // The peak: a soft-serve curl.
  let c = q - vec3f(-0.02, 1.32 - 0.34 * U.misc.y, 0);
  d = smin(d, stick(c, vec3f(0, -0.04, 0), vec3f(0.0, 0.14, 0), 0.17, 0.12), 0.20);
  d = smin(d, stick(c, vec3f(0.0, 0.14, 0), vec3f(0.10, 0.27, 0.0), 0.12, 0.10), 0.06);
  d = smin(d, stick(c, vec3f(0.10, 0.27, 0.0), vec3f(0.24, 0.27, 0.02), 0.10, 0.075), 0.06);
  d = smax(d, -q.y + 0.02, 0.22);
  d = smin(d, egg(m, vec3f(0.34, 0.10, 0.70), vec3f(0.19, 0.115, 0.22)), 0.09);
  let a = U.misc.z;
  d = smin(d, stick(m, vec3f(0.84, 0.46, 0.36), vec3f(0.99 + 0.04 * a, 0.43 + 0.36 * a, 0.50), 0.13, 0.13), 0.08);
  return d;
}
fn restTop(q: vec3f) -> vec2f { return vec2f(1e3, 0); }
fn inner(q: vec3f) -> vec2f { return vec2f(1e3, 0); }
fn gel(q: vec3f) -> Gel {
  let h = sat(q.y / 1.5);
  let alb = mix(vec3f(1.0, 0.44, 0.40), vec3f(1.0, 0.53, 0.36), h);
  let belly = exp(-dot((q - vec3f(0, 0.28, 0.75)) * vec3f(1.5, 2.4, 1.4), (q - vec3f(0, 0.28, 0.75)) * vec3f(1.5, 2.4, 1.4)));
  let thin = smoothstep(1.28, 1.44, q.y) + smoothstep(0.90, 1.02, abs(q.x));
  return Gel(vec3f(0.06, 0.92, 1.12) * (1.0 - 0.55 * belly) * (1.0 + 1.6 * thin), 1.45 + 1.4 * belly + 4.0 * thin, mix(alb, vec3f(1.0, 0.80, 0.66), belly * 0.7), vec3f(0));
}
fn block(p: vec3f, c: vec3f, a: f32, s: f32) -> f32 { let q = p - c; let r = rot2(q.xz, a); return box(vec3f(r.x, q.y, r.y), vec3f(s), 0.05); }
fn arch(p: vec3f, r: f32, w: f32) -> f32 {
  let d = vec2f(abs(length(vec2f(p.x, max(p.y, 0.0))) - r) - w, abs(p.z) - 0.17);
  let q = vec2f(max(d.x, 0.0), max(d.y, 0.0));
  return max(length(q) + min(max(d.x, d.y), 0.0) - 0.02, -p.y - 0.0);
}
fn props(p: vec3f) -> vec2f {
  // A rainbow stacker, blocks, a felt ball, a low shelf of the room's skirting.
  var r = p - vec3f(-2.35, 0.0, -1.95); let t = rot2(r.xz, -0.35); r = vec3f(t.x, r.y, t.y);
  var d = vec2f(arch(r, 0.82, 0.10), 10.0);
  d = near(d, vec2f(arch(r, 0.58, 0.10), 11.0)); d = near(d, vec2f(arch(r, 0.34, 0.10), 12.0));
  d = near(d, vec2f(block(p, vec3f(2.00, 0.27, -1.85), 0.5, 0.27), 13.0));
  d = near(d, vec2f(block(p, vec3f(2.62, 0.27, -2.10), -0.2, 0.27), 14.0));
  d = near(d, vec2f(block(p, vec3f(2.28, 0.80, -1.96), 0.15, 0.25), 15.0));
  d = near(d, vec2f(ball(p, vec3f(1.30, 0.25, -1.75), 0.25), 16.0));
  let s = p - vec3f(-1.15, 0.12, -1.72); let sr = rot2(s.xz, 0.5);
  // A stuffed star: five arms folded to one.
  let sa = atan2(sr.x, sr.y); let sf = abs(fract(sa / (0.4 * PI) + 0.5) - 0.5) * 0.4 * PI; let sl = length(sr);
  let sq = vec3f(sin(sf) * sl, s.y - 0.02, cos(sf) * sl);
  d = near(d, vec2f(smin(stick(sq, vec3f(0), vec3f(0, 0, 0.23), 0.125, 0.060), 1.0, 0.05), 17.0));
  // Rug: a scalloped round of tufted wool.
  let ra = atan2(p.z, p.x); let rl = length(p.xz);
  if (p.y < 0.4) { d = near(d, vec2f((length(max(vec2f(rl - 1.66 - 0.045 * abs(cos(ra * 14.0)), abs(p.y) - 0.0), vec2f(0))) - 0.035) * 0.8, 18.0)); }
  d = near(d, vec2f(p.z + 3.3, 20.0));
  d = near(d, vec2f(box(p - vec3f(0, 0.14, -3.28), vec3f(9.0, 0.16, 0.07), 0.03), 21.0));
  return d;
}
fn matOf(id: f32, p: vec3f, n: vec3f) -> Mat {
  if (id < 10.5) { return mat(vec3f(0.95, 0.42, 0.33), n, 0.42, 0.7); }
  if (id < 11.5) { return mat(vec3f(1.0, 0.72, 0.36), n, 0.42, 0.7); }
  if (id < 12.5) { return mat(vec3f(0.42, 0.70, 0.62), n, 0.42, 0.7); }
  if (id < 15.5) {
    var c = vec3f(0.55, 0.72, 0.88); if (id > 13.5) { c = vec3f(1.0, 0.78, 0.45); } if (id > 14.5) { c = vec3f(0.98, 0.60, 0.62); }
    return mat(c * (0.93 + 0.07 * noise2(p.xy * vec2f(4.0, 40.0))), n, 0.45, 0.6);
  }
  if (id < 16.5) { let s = sin(atan2(p.x - 1.30, p.y - 0.25) * 6.0); return mat(mix(vec3f(1.0, 0.95, 0.86), vec3f(0.40, 0.66, 0.74), smoothstep(-0.1, 0.1, s)), n, 0.3, 1.0); }
  if (id < 17.5) { var m = mat(vec3f(1.0, 0.76, 0.32), n, 0.7, 0.3); m.sss = 0.3; return m; }
  if (id < 18.5) {
    let r = length(p.xz); let a = atan2(p.z, p.x);
    let tuft = noise2(p.xz * 46.0); let ringy = smoothstep(0.02, 0.0, abs(fract(r * 3.0) - 0.5) - 0.42);
    var c = mix(vec3f(0.98, 0.92, 0.83), vec3f(0.98, 0.78, 0.66), smoothstep(1.36, 1.38, r) * smoothstep(1.52, 1.50, r));
    c = mix(c, vec3f(0.62, 0.80, 0.72), smoothstep(0.03, 0.0, length(vec2f((fract(a * 14.0 / (2.0 * PI)) - 0.5) * 0.65, r - 1.21)) - 0.04));
    var m = mat(c * (0.74 + 0.30 * tuft) * (0.93 + 0.07 * ringy), normalize(n + vec3f(noise2(p.xz * 40.0) - 0.5, 0, noise2(p.zx * 40.0 + 9.0) - 0.5) * 0.7), 1.0, 0.1); m.sss = 0.35; return m;
  }
  if (id < 20.5) {
    let stripe = smoothstep(0.47, 0.49, abs(fract(p.x * 1.1) - 0.5));
    let low = smoothstep(1.30, 1.28, p.y);
    var c = mix(vec3f(1.0, 0.82, 0.70), vec3f(1.0, 0.95, 0.87), low); c *= 1.0 - 0.10 * stripe * low;
    c = mix(c, vec3f(0.98, 0.93, 0.84), smoothstep(0.05, 0.04, abs(p.y - 1.31)));
    // A paper garland and a round print.
    let sag = 2.10 - 0.20 * cos(p.x * 1.05); let k = floor(p.x * 2.6); let f = fract(p.x * 2.6) - 0.5; let drop = sag - p.y;
    if (abs(p.x) < 3.4) {
      let tri = smoothstep(0.02, 0.0, abs(f) * 0.38 + drop * 0.42 - 0.155) * step(0.0, drop); let hue = fract(k * 0.3334 + 0.01);
      var flag = vec3f(0.94, 0.45, 0.38); if (hue > 0.3) { flag = vec3f(0.46, 0.70, 0.66); } if (hue > 0.6) { flag = vec3f(1.0, 0.78, 0.42); }
      c = mix(c, flag, tri); c = mix(c, vec3f(0.55, 0.36, 0.28), smoothstep(0.012, 0.006, abs(drop)));
    }
    return mat(c * (0.97 + 0.03 * noise2(p.xy * 60.0)), n, 0.9, 0.15);
  }
  return mat(vec3f(0.97, 0.91, 0.82), n, 0.5, 0.5);
}
fn ground(p: vec3f, t: f32) -> Mat {
  let row = floor(p.z * 2.2); let x = p.x * 0.55 + hash1(row) * 5.0; let id = floor(x);
  let e = min(abs(fract(p.z * 2.2) - 0.5), 1.0); let gap = smoothstep(0.478, 0.495, e) + smoothstep(0.492, 0.497, abs(fract(x) - 0.5));
  let grain = fbm2(vec2f(p.x * 1.2 + id * 7.0, p.z * 16.0 + row * 3.0));
  let tone = hash2(vec2f(id, row));
  var c = mix(vec3f(0.74, 0.46, 0.28), vec3f(0.90, 0.63, 0.41), 0.35 * tone + 0.65 * grain); c *= 1.0 - 0.45 * sat(gap);
  return mat(c, normalize(vec3f((grain - 0.5) * 0.02, 1, 0)), 0.32, 0.9);
}
fn backdrop(ro: vec3f, rd: vec3f) -> vec3f { return vec3f(0.95, 0.72, 0.55); }
fn cookie(p: vec3f) -> f32 {
  // A four-pane window out of frame, with a plant on its sill.
  let l = U.sunDir.xyz; let q = p + l * ((4.6 - p.x * l.x - p.z * l.z) / max(l.x * l.x + l.z * l.z, 0.05));
  let r = normalize(vec2f(-l.z, l.x)); let u = vec2f(dot(q.xz, r), q.y) - vec2f(0.05, 3.55);
  let s = 0.07;
  var w = smoothstep(1.75 + s, 1.75 - s, abs(u.x)) * smoothstep(1.85 + s, 1.85 - s, abs(u.y));
  w *= smoothstep(0.05, 0.05 + s, abs(u.x)) * smoothstep(0.05, 0.05 + s, abs(u.y + 0.2));
  let sway = vec2f(sin(U.time * 0.6 + u.y) * 0.04, 0.0);
  let leaf = noise2((u + sway) * vec2f(2.2, 2.6) + 4.0) + 0.45 * noise2((u + sway * 2.0) * 5.5);
  w *= mix(1.0, smoothstep(0.98, 0.72, leaf), smoothstep(0.6, -1.4, u.y + u.x * 0.5) * 0.85);
  return mix(0.06, 1.0, w);
}
