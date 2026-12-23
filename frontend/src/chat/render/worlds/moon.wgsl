// 5. Moon: a floating bell with a frilled hem and a lit clover heart, in a lagoon at night.
const IOR = 1.22; const GEL_ROUGH = 0.02; const KIND = 0.6; const SUN_SIZE = 0.05; const CAUSTIC_MILK = 0.2; const GLOSS = 0.0;
const HORIZON = vec2f(7.0, 13.0); const PROP_TOP = 2.2; const BOUND = vec2f(0.98, 1.36);
const FACE_C = vec4f(0.0, 1.22, 0.0, 0.88); const EYE = vec4f(0.315, -0.02, 0.112, 0.150);
const MOUTH = vec4f(-0.115, 0.80, 0.0, 0.9); const CHEEK = vec4f(0.52, -0.155, 0.115, 0.070);
const EYE_D = vec3f(0.030, 0.014, 0.085); const EYE_L = vec3f(0.40, 0.34, 1.0);
const CHEEK_COL = vec3f(1.0, 0.24, 0.55); const GEL_COL = vec3f(0.72, 0.50, 1.0);
fn film(q: vec3f, nv: f32) -> vec3f {
  // Thin-film color: the path through a soap-thin skin, three wavelengths at once.
  let t = 380.0 + 150.0 * sin(q.y * 4.0 + q.x * 1.5 + U.time * 0.3); let d = 4.0 * PI * 1.35 * t * sqrt(1.0 - (1.0 - nv * nv) / 1.82);
  return (0.5 + 0.5 * cos(vec3f(d / 650.0, d / 532.0, d / 450.0))) * vec3f(0.85, 0.75, 1.0) * 0.75;
}
fn beat() -> f32 { return sin(U.time * 1.9); }
fn restBody(q: vec3f) -> f32 {
  let a = atan2(q.x, q.z); let l = length(q.xz); let b = beat();
  let flare = 1.0 + 0.05 * b * smoothstep(1.3, 0.8, q.y);
  let k = vec3f(q.x / flare, q.y, q.z / flare);
  var d = egg(k, vec3f(0, 1.12, 0), vec3f(0.95, 0.72, 0.92));
  // The hem: gathered into scallops, open underneath.
  let hem = 0.86 - 0.075 * abs(cos(a * 5.0)) + 0.02 * b;
  d = smax(d, hem - q.y, 0.10);
  d = smax(d, -egg(k, vec3f(0, 0.76, 0), vec3f(0.70, 0.27, 0.68)), 0.10);
  // Four plump arms with ruffled edges, trailing on the current.
  for (var i = 0; i < 5; i++) {
    let f = f32(i); let g = f * 1.2566 + 0.63; let r = 0.40;
    let sway = vec2f(sin(U.time * 1.5 + f * 1.7 - q.y * 3.2), cos(U.time * 1.2 + f * 2.3 - q.y * 2.6)) * 0.10 * sat(1.0 - q.y);
    let c = vec2f(sin(g), cos(g)) * r * (1.0 + 0.25 * sat(0.7 - q.y)) + sway;
    let o = q - vec3f(c.x, 0.0, c.y); let w = mix(0.070, 0.115, sat((q.y - 0.12) / 0.75)) * (1.0 + 0.10 * sin(q.y * 11.0 + f * 2.0 - U.time * 2.0));
    let len = max(max(0.20 + 0.10 * sin(f * 2.6) - q.y, q.y - 0.95), 0.0);
    d = smin(d, (length(vec2f(length(o.xz), len)) - w) * 0.62, 0.12);
  }
  let m = vec3f(abs(q.x), q.y, q.z); let h = U.misc.z;
  d = smin(d, stick(m, vec3f(0.82, 1.00, 0.36), vec3f(0.98, 0.95 + 0.34 * h, 0.46), 0.095, 0.095), 0.07);
  return d;
}
fn restTop(q: vec3f) -> vec2f { return vec2f(1e3, 0); }
fn inner(q: vec3f) -> vec2f {
  // Its own moon, lit, turning slowly in the crown.
  var c = q - vec3f(0.0, 1.50 + 0.012 * beat(), 0.10); let r = rot2(c.xy, -0.45 + 0.10 * sin(U.time * 0.7)); c = vec3f(r, c.z);
  return vec2f(smax(egg(c, vec3f(0), vec3f(0.165, 0.165, 0.080)), -ball(c, vec3f(0.095, 0.035, 0.0), 0.130), 0.025) * 0.8, 60.0);
}
fn gel(q: vec3f) -> Gel {
  let low = smoothstep(1.0, 0.2, q.y); let c = q - vec3f(0, 1.50, 0.10);
  let core = exp(-dot(c, c) * 9.0) * (0.8 + 0.2 * beat());
  let a = atan2(q.x, q.z); let hem = smoothstep(0.12, 0.0, abs(q.y - 0.86)) * smoothstep(0.55, 0.8, length(q.xz));
  let lines = pow(0.5 + 0.5 * cos(a * 20.0), 12.0) * smoothstep(0.55, 0.85, length(q.xz)) * 0.6;
  let emi = vec3f(1.0, 0.60, 0.34) * core * 1.3 + vec3f(0.35, 0.75, 1.0) * (hem * 0.9 + lines * 0.25) + vec3f(0.62, 0.22, 0.80) * low * 0.40;
  return Gel(mix(vec3f(0.26, 0.62, 0.10), vec3f(0.20, 0.55, 0.12), low), 0.62 + 0.7 * low, mix(vec3f(1.0, 0.60, 0.92), vec3f(1.0, 0.56, 0.82), low), emi);
}
fn coral(p: vec3f, c: vec3f, s: f32, k: f32) -> vec2f {
  // Far off, its bounding ball will do.
  let far = length(p - c - vec3f(0, 0.5, 0) * s) - 0.80 * s; if (far > 0.25) { return vec2f(far, 10.0); }
  let q = (p - c) / s; var d = 1e3;
  for (var i = 0; i < 4; i++) { let f = f32(i); let a = f * 1.7 + k; let e = vec3f(cos(a) * 0.36, 0.62 + 0.42 * hash1(f + k), sin(a) * 0.26);
    let mid = e * vec3f(0.75, 0.5, 0.75);
    d = smin(d, min(stick(q, vec3f(0), mid, 0.13, 0.10), stick(q, mid, e, 0.10, 0.115)), 0.08); }
  return vec2f(d * s * 0.9, 10.0 + step(3.0, k));
}
fn dune(p: vec2f) -> f32 { return 0.16 * noise2(p * 0.7 + 1.0) * smoothstep(0.9, 2.6, length(p)) + 0.024 + 0.014 * sin(p.y * 13.0 + 2.6 * noise2(p * 1.4)); }
fn props(p: vec3f) -> vec2f {
  var d = coral(p, vec3f(-2.05, 0.0, -1.80), 1.15, 1.0); d = near(d, coral(p, vec3f(2.05, 0.0, -1.95), 1.35, 4.0)); d = near(d, coral(p, vec3f(1.20, 0.0, -1.55), 0.52, 1.6));
  let s = p - vec3f(-1.15, 0.07, -1.45); let a = atan2(s.x, s.z); let l = length(s.xz);
  d = near(d, vec2f((length(vec2f(max(l - 0.15 * (1.0 + 0.55 * cos(a * 5.0)), 0.0), s.y * 1.2)) - 0.055) * 0.6, 12.0));
  d = near(d, vec2f(ball(p, vec3f(0.80, 0.09, -1.50), 0.09), 13.0)); d = near(d, vec2f(ball(p, vec3f(-0.80, 0.07, -1.60), 0.065), 13.0));
  var rock = min(egg(p, vec3f(-2.9, 0.1, -2.0), vec3f(0.9, 1.0, 0.7)), egg(p, vec3f(3.2, 0.1, -2.3), vec3f(1.0, 1.25, 0.8)));
  if (rock < 0.2) { rock += 0.07 * noise3(p * 3.0); }
  d = near(d, vec2f(rock, 14.0));
  if (p.y > 0.30) { d = near(d, vec2f(p.y - 0.20, 16.0)); } else { d = near(d, vec2f((p.y - dune(p.xz)) * 0.85, 16.0)); }
  return d;
}
fn ripple(p: vec2f) -> f32 {
  // Surface caustics: the bright seams of a warped lattice.
  var q = p * 1.5; let t = U.time * 0.45; var s = 0.0;
  for (var i = 0; i < 3; i++) { q += vec2f(sin(q.y * 1.7 + t + f32(i)), cos(q.x * 1.5 - t * 0.8 + f32(i) * 2.0)) * 0.55; s += pow(1.0 - abs(sin(q.x + q.y * 0.4)), 5.0) * pow(1.0 - abs(cos(q.y * 0.9)), 1.5); }
  return s;
}
fn matOf(id: f32, p: vec3f, n: vec3f) -> Mat {
  if (id > 59.5) { var m = mat(vec3f(1.0, 0.80, 0.45), n, 0.3, 0.6); m.emi = vec3f(2.3, 2.5, 0.75) * (0.88 + 0.12 * beat()); return m; }
  if (id < 11.5) {
    let t = sat(p.y / 1.1); let one = id < 10.5; let c = select(vec3f(0.20, 0.62, 0.86), vec3f(1.0, 0.36, 0.50), one);
    var m = mat(c, normalize(n + (noise3(p * 26.0) - 0.5) * 0.5), 0.6, 0.6); m.sss = 0.6; m.emi = select(vec3f(0.05, 0.62, 0.95), vec3f(1.0, 0.22, 0.42), one) * (0.04 + 0.85 * smoothstep(0.55, 1.05, t)); return m;
  }
  if (id < 12.5) { var m = mat(vec3f(1.0, 0.62, 0.32), normalize(n + (noise3(p * 34.0) - 0.5) * 0.6), 0.6, 0.6); m.sss = 0.4; return m; }
  if (id < 13.5) { return mat(vec3f(0.96, 0.92, 1.0), n, 0.08, 3.0); }
  if (id < 14.5) { return mat(vec3f(0.12, 0.14, 0.26) * (0.6 + 0.8 * noise3(p * 5.0)), normalize(n + (noise3(p * 13.0) - 0.5) * 0.5), 0.7, 0.6); }
  let g = noise2(p.xz * 70.0); let k = ripple(p.xz);
  var m = mat(vec3f(0.62, 0.60, 0.80) * (0.72 + 0.35 * g), normalize(n + vec3f(g - 0.5, 0, noise2(p.zx * 70.0) - 0.5) * 0.35), 0.8, 0.4);
  m.emi = U.sunCol.rgb * k * 0.10 + vec3f(0.7, 0.9, 1.0) * smoothstep(0.985, 1.0, hash2(floor(p.xz * 60.0))) * 0.6; return m;
}
fn ground(p: vec3f, t: f32) -> Mat { return mat(vec3f(0.30, 0.30, 0.45), vec3f(0, 1, 0), 0.9, 0.3); }
fn backdrop(ro: vec3f, rd: vec3f) -> vec3f {
  let y = sat(rd.y * 3.4 + 0.12);
  var c = mix(U.skyLow.rgb * 1.1, U.skyTop.rgb * 0.75, y);
  let u = vec2f(rd.x * 5.0, rd.y * 5.0);
  // Shafts from the surface, and far reef in silhouette.
  let a = (u.x - 0.7) / (3.2 - u.y); let s = noise2(vec2f(a * 14.0, U.time * 0.16)) * noise2(vec2f(a * 33.0 + 4.0, U.time * 0.23));
  c += U.sunCol.rgb * pow(s, 1.6) * sat(u.y * 0.55 + 0.25) * 0.55;
  let reef = 0.30 + 0.42 * noise2(vec2f(u.x * 1.3 + 9.0, 1.0)) + 0.10 * noise2(vec2f(u.x * 5.0, 3.0)) - 0.28;
  c = mix(c, U.skyLow.rgb * 0.45, smoothstep(0.05, -0.03, u.y - reef) * 0.75);
  for (var i = 0; i < 12; i++) { let k = f32(i); let q = vec2f(hash1(k) * 4.4 - 2.2 + 0.05 * sin(U.time * 0.4 + k), fract(hash1(k + 3.0) + U.time * 0.012) * 1.7 - 0.1); let r = 0.02 + 0.055 * hash1(k + 5.0);
    c += mix(vec3f(0.20, 0.70, 1.0), vec3f(1.0, 0.40, 0.80), step(0.65, hash1(k + 7.0))) * smoothstep(r, r * 0.6, length(u - q)) * 0.20; }
  return c;
}
fn cookie(p: vec3f) -> f32 {
  let l = U.sunDir.xyz; let o = p.xz - l.xz * p.y / l.y; let w = noise2(o * 1.6 + U.time * 0.12) * 0.7 + noise2(o * 3.4 - U.time * 0.17) * 0.4;
  return mix(0.22, 1.0, max(smoothstep(0.42, 0.75, w), exp(-dot(o, o) * 0.8) * 0.8));
}
