// 3. Flan: a fluted custard under caramel, on its own plate, in a corner café after dark.
const IOR = 1.38; const GEL_ROUGH = 0.05; const KIND = 0.5; const SUN_SIZE = 0.09; const CAUSTIC_MILK = 0.35; const GLOSS = 0.35;
const HORIZON = vec2f(7.0, 9.5); const PROP_TOP = 1.7; const BOUND = vec2f(0.98, 1.38);
const FACE_C = vec4f(0.0, 0.62, 0.0, 0.92); const EYE = vec4f(0.31, 0.015, 0.108, 0.128);
const MOUTH = vec4f(-0.075, 0.82, 0.0, 1.0); const CHEEK = vec4f(0.51, -0.105, 0.125, 0.082);
const EYE_D = vec3f(0.070, 0.024, 0.010); const EYE_L = vec3f(0.62, 0.26, 0.06);
const CHEEK_COL = vec3f(0.98, 0.14, 0.09); const GEL_COL = vec3f(1.0, 0.70, 0.28);
fn film(q: vec3f, nv: f32) -> vec3f { return vec3f(1.0, 0.8, 0.5) * 0.08; }
fn drip(a: f32) -> f32 { return 1.00 - 0.10 * sin(a * 3.0 + 0.6) - 0.085 * sin(a * 5.0 + 2.0) - 0.04 * sin(a * 9.0); }
fn mold(q: vec3f, grow: f32) -> f32 {
  let a = atan2(q.x, q.z); let y = sat((q.y - 0.12) / 1.1);
  // Flutes run up the sides and fade where the face is.
  let front = smoothstep(0.95, 1.5, abs(a));
  let r = mix(0.99, 0.74, y * y * 0.55 + y * 0.45) + 0.035 * cos(a * 14.0) * mix(0.12, 1.0, front) * (1.0 - 0.4 * y);
  let d = vec2f(length(q.xz) - r + 0.20, abs(q.y - 0.62) - 0.60 + 0.20);
  return (length(max(d, vec2f(0))) + min(max(d.x, d.y), 0.0) - 0.20 - grow) * 0.86;
}
fn restBody(q: vec3f) -> f32 {
  let m = vec3f(abs(q.x), q.y, q.z);
  var d = mold(q, 0.0);
  let line = drip(atan2(q.x, q.z));
  d = smin(d, smax(mold(q, 0.036), line - q.y, 0.05), 0.02);
  let a = U.misc.z;
  d = smin(d, stick(m, vec3f(0.84, 0.48, 0.32), vec3f(0.99, 0.44 + 0.36 * a, 0.42), 0.115, 0.115), 0.08);
  d = smin(d, egg(m, vec3f(0.32, 0.09, 0.86), vec3f(0.16, 0.10, 0.17)), 0.08);
  return d;
}
fn restTop(q: vec3f) -> vec2f {
  // A swirl of cream and a cherry.
  let c = q - vec3f(0.0, 1.22, 0.0); let a = atan2(c.x, c.z); let l = length(c.xz);
  // Piped: three coils, each fluted by the nozzle.
  let fl = 0.014 * cos(a * 8.0 + c.y * 14.0);
  var cream = smin(ring(c - vec3f(0, 0.055, 0), 0.22, 0.115 + fl), ring(c - vec3f(0.01, 0.20, 0), 0.135, 0.100 + fl), 0.05);
  cream = smin(cream, ball(c, vec3f(0.0, 0.31, 0.0), 0.115 + fl), 0.05); cream = min(cream, puck(c - vec3f(0, 0.1, 0), 0.2, 0.12, 0.05)) * 0.8;
  var d = vec2f(cream, 40.0);
  // Under a hat the cherry sinks into the cream.
  let k = c - vec3f(0.0, 0.46 - 0.42 * U.misc.y, 0.0); let kd = length(k * vec3f(1.0, 1.05, 1.0)) - 0.155 + 0.045 * exp(-dot(k.xz, k.xz) * 90.0) * step(0.0, k.y);
  d = near(d, vec2f(kd, 41.0));
  let s = k - vec3f(0, 0.10, 0); let b = vec3f(s.x - s.y * s.y * 0.75, s.y, s.z);
  return near(d, vec2f(stick(b, vec3f(0), vec3f(0, 0.36 - 0.28 * U.misc.y, 0), 0.013, 0.020) * 0.8, 42.0));
}
fn inner(q: vec3f) -> vec2f { return vec2f(1e3, 0); }
fn gel(q: vec3f) -> Gel {
  let cap = smoothstep(-0.02, 0.02, q.y - drip(atan2(q.x, q.z))) * smoothstep(-0.055, -0.02, mold(q, 0.0));
  let thin = smoothstep(0.88, 0.98, abs(q.x)) + smoothstep(0.86, 0.98, q.z);
  let custard = Gel(vec3f(0.03, 0.22, 1.00) * (1.0 + 2.0 * thin), 3.6 + 9.0 * thin, vec3f(1.0, 0.83, 0.47), vec3f(0));
  let caramel = Gel(vec3f(3.0, 13.0, 30.0), 13.0, vec3f(0.27, 0.058, 0.008), vec3f(0));
  return Gel(mix(custard.sa, caramel.sa, cap), mix(custard.ss, caramel.ss, cap), mix(custard.alb, caramel.alb, cap), vec3f(0));
}
fn berry(p: vec3f, c: vec3f, a: f32) -> vec2f {
  let far = length(p - c) - 0.36; if (far > 0.2) { return vec2f(far, 11.0); }
  var q = p - c; let t = rot2(q.xy, a); q = vec3f(t.x, t.y, q.z);
  let d = smin(ball(q, vec3f(0, -0.05, 0), 0.205), ball(q, vec3f(0, 0.14, 0), 0.105), 0.20);
  let an = atan2(q.x, q.z); let ll = length(q.xz); let o = vec2f(max(ll - (0.12 + 0.06 * cos(an * 6.0)), 0.0), q.y + 0.245 - ll * 0.42);
  let leaf = (length(o) - 0.018) * 0.55;
  return near(vec2f(d, 11.0), vec2f(leaf, 12.0));
}
fn props(p: vec3f) -> vec2f {
  // The plate: a shallow scalloped dish.
  let l = length(p.xz); let a = atan2(p.z, p.x);
  let R = 1.62 + 0.035 * cos(a * 18.0) * smoothstep(1.2, 1.6, l);
  let rise = 0.004 + 0.030 * smoothstep(1.30, 1.66, l);
  let dish = max(abs(p.y - rise) - 0.022, l - R) * 0.7;
  var d = vec2f(select(max(p.y - 0.3, l - R), dish, p.y < 0.4 && l < 1.9), 10.0);
  if (p.y > 0.4 || l > 1.9) { d.x = max(length(vec2f(max(l - 1.66, 0.0), max(p.y - 0.2, 0.0))), 0.05); }
  d = near(d, berry(p, vec3f(1.45, 0.29, -1.75), 0.55)); d = near(d, berry(p, vec3f(1.98, 0.29, -1.60), -0.5));
  // Cup and saucer.
  let c = p - vec3f(-2.25, 0.0, -1.85); let cr = length(c.xz);
  let wall = abs(cr - (0.40 + 0.10 * smoothstep(0.0, 0.65, c.y))) - 0.022;
  var cup = max(max(wall, c.y - 0.68), 0.06 - c.y); cup = min(cup, puck(c - vec3f(0, 0.07, 0), 0.40, 0.03, 0.02));
  cup = min(cup, max(ring((c - vec3f(0.56, 0.38, 0.12)).xzy, 0.17, 0.042), 0.44 - cr));
  d = near(d, vec2f(min(cup * 0.9, puck(c - vec3f(0, 0.03, 0), 0.80, 0.025, 0.02)), 13.0));
  d = near(d, vec2f(max(cr - 0.46, abs(c.y - 0.56) - 0.012), 14.0));
  // A spoon at the plate's side.
  let s0 = p - vec3f(-1.35, 0.05, -1.55); let sr = rot2(s0.xz, 0.95); let s = vec3f(sr.x, s0.y, sr.y);
  let bowl = max(egg(s, vec3f(0, 0.05, 0), vec3f(0.26, 0.09, 0.17)), -egg(s, vec3f(0, 0.085, 0), vec3f(0.24, 0.085, 0.15)));
  d = near(d, vec2f(min(bowl, stick(s * vec3f(1, 1.4, 1), vec3f(0.24, 0.04, 0), vec3f(1.15, 0.05, 0), 0.028, 0.045) * 0.7) * 0.8, 15.0));
  return d;
}
fn matOf(id: f32, p: vec3f, n: vec3f) -> Mat {
  if (id > 39.5) {
    if (id < 40.5) { var m = mat(vec3f(1.0, 0.95, 0.87), n, 0.35, 0.6); m.sss = 0.8; m.emi = vec3f(0.05, 0.04, 0.03); return m; }
    if (id < 41.5) { var m = mat(vec3f(0.86, 0.035, 0.06), n, 0.05, 1.8); m.sss = 0.3; m.emi = vec3f(0.05, 0.0, 0.004); return m; }
    return mat(vec3f(0.35, 0.42, 0.12), n, 0.5, 0.5);
  }
  if (id < 10.5) {
    let l = length(p.xz); let a = atan2(p.z, p.x);
    var c = vec3f(0.96, 0.94, 0.90); c = mix(c, vec3f(0.20, 0.42, 0.50), smoothstep(0.012, 0.004, abs(l - 1.50)));
    let dot0 = length(vec2f((fract(a * 24.0 / (2.0 * PI)) - 0.5) * 0.36, l - 1.40)); c = mix(c, vec3f(0.92, 0.38, 0.34), smoothstep(0.030, 0.022, dot0));
    return mat(c, n, 0.08, 1.4);
  }
  if (id < 11.5) {
    let s = vec2f(atan2(p.x - select(1.45, 1.98, p.x > 1.72), p.z + 1.68) * 7.0, p.y * 22.0); let i = floor(s.y); let f = fract(vec2f(s.x + 0.5 * (i % 2.0), s.y)) - 0.5;
    let seed = smoothstep(0.17, 0.10, length(f * vec2f(1.0, 0.7)));
    var m = mat(mix(vec3f(0.90, 0.06, 0.07), vec3f(1.0, 0.78, 0.36), seed), normalize(n + vec3f(f.x, f.y, 0) * seed * 0.8), 0.12, 1.4); m.sss = 0.4; return m;
  }
  if (id < 12.5) { return mat(vec3f(0.28, 0.52, 0.14), n, 0.5, 0.5); }
  if (id < 13.5) { return mat(vec3f(0.28, 0.56, 0.60), n, 0.10, 1.4); }
  if (id < 14.5) { let u = p.xz - vec2f(-2.25, -1.85); return mat(mix(vec3f(0.30, 0.14, 0.06), vec3f(0.95, 0.82, 0.64), smoothstep(0.01, -0.01, heart(u * vec2f(4.2, -4.2)))), n, 0.12, 1.0); }
  return mat(vec3f(0.78, 0.66, 0.46), n, 0.12, 12.0);
}
fn ground(p: vec3f, t: f32) -> Mat {
  // Gingham linen: two sets of stripes, woven.
  let r = rot2(p.xz, 0.5) * 1.9; let w = 0.02 + t * 0.004;
  let a = smoothstep(0.25 - w, 0.25 + w, abs(fract(r.x) - 0.5)); let b = smoothstep(0.25 - w, 0.25 + w, abs(fract(r.y) - 0.5));
  var c = mix(vec3f(0.95, 0.90, 0.80), vec3f(0.80, 0.16, 0.13), (a + b) * 0.5);
  let weave = 0.86 + 0.14 * sin(r.x * 150.0) * sin(r.y * 150.0) * smoothstep(9.0, 4.0, t);
  let fold = noise2(p.xz * 0.9) * 0.12;
  return mat(c * weave, normalize(vec3f(fold - 0.06, 1, noise2(p.zx * 0.9) * 0.12 - 0.06)), 0.85, 0.35);
}
fn backdrop(ro: vec3f, rd: vec3f) -> vec3f {
  // A deep teal room, brass lamps and shop lights gone to discs.
  let u = vec2f(rd.x, rd.y) * 5.2;
  var c = mix(vec3f(0.075, 0.115, 0.115), vec3f(0.030, 0.070, 0.085), sat(u.y * 0.5 + 0.2)) * (0.6 + 1.2 * U.skyTop.a);
  c += vec3f(0.55, 0.24, 0.07) * exp(-dot(u - vec2f(-1.1, 0.95), u - vec2f(-1.1, 0.95)) * 0.9) * 0.7;
  c += vec3f(0.50, 0.20, 0.08) * exp(-dot(u - vec2f(1.5, 0.75), u - vec2f(1.5, 0.75)) * 0.8) * 0.55;
  for (var i = 0; i < 20; i++) {
    let k = f32(i); let q = vec2f(hash1(k + 1.3) * 4.6 - 2.3, 0.12 + pow(hash1(k + 4.7), 1.2) * 1.35); let r = 0.07 + 0.13 * hash1(k + 9.1);
    let d = length(u - q); let disc = smoothstep(r, r - 0.018, d) * (0.65 + 0.5 * smoothstep(r * 0.6, r, d));
    let hue = hash1(k + 2.9); var h = vec3f(1.0, 0.58, 0.20); if (hue > 0.62) { h = vec3f(1.0, 0.33, 0.24); } if (hue > 0.84) { h = vec3f(0.30, 0.78, 0.74); }
    c += h * disc * (0.35 + 0.65 * hash1(k + 6.6)) * (0.85 + 0.15 * sin(U.time * (0.5 + hue) + k)) * 0.72;
  }
  return c;
}
fn cookie(p: vec3f) -> f32 {
  // A pendant lamp's pool.
  let l = U.sunDir.xyz; let o = p.xz - l.xz * p.y / l.y; let d = length(o - vec2f(0.1, 0.1));
  return mix(0.10, 1.0, smoothstep(3.3, 1.5, d));
}
