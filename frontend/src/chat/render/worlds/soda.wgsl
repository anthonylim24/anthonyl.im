// 2. Soda: a clear blue ramune drop, all refraction and fizz, on wet poolside tile at noon.
const IOR = 1.36; const GEL_ROUGH = 0.0; const KIND = 1.0; const SUN_SIZE = 0.035; const CAUSTIC_MILK = 0.35; const GLOSS = 1.0;
const HORIZON = vec2f(9.0, 13.0); const PROP_TOP = 1.5; const BOUND = vec2f(0.95, 1.30);
const FACE_C = vec4f(0.0, 0.62, 0.0, 0.84); const EYE = vec4f(0.285, 0.035, 0.088, 0.122);
const MOUTH = vec4f(-0.055, 0.72, 0.0, 0.9); const CHEEK = vec4f(0.46, -0.085, 0.105, 0.068);
const EYE_D = vec3f(0.012, 0.030, 0.085); const EYE_L = vec3f(0.05, 0.42, 0.78);
const CHEEK_COL = vec3f(1.0, 0.30, 0.46); const GEL_COL = vec3f(0.22, 0.72, 1.0);
fn film(q: vec3f, nv: f32) -> vec3f { return vec3f(0.6, 0.95, 1.0) * 0.16; }
fn restBody(q: vec3f) -> f32 {
  let m = vec3f(abs(q.x), q.y, q.z);
  let sway = sin(U.time * 1.7) * 0.03;
  var d = egg(q, vec3f(0, 0.66, 0), vec3f(0.86, 0.68, 0.80));
  d = smin(d, stick(q, vec3f(0, 1.05, 0), vec3f(0.02, 1.50, 0), 0.40, 0.14), 0.36);
  let tip = q + vec3f(0, 0.5 * U.misc.y, 0);
  d = smin(d, stick(tip, vec3f(0.02, 1.50, 0), vec3f(0.17 + sway, 1.76, 0), 0.13, 0.065), 0.12);
  d = smin(d, ball(tip, vec3f(0.22 + sway, 1.80, 0), 0.075), 0.07);
  d = smax(d, -q.y + 0.005, 0.11);
  let a = U.misc.z;
  d = smin(d, stick(m, vec3f(0.74, 0.50, 0.26), vec3f(0.90 + 0.03 * a, 0.46 + 0.34 * a, 0.36), 0.105, 0.105), 0.08);
  return d;
}
fn restTop(q: vec3f) -> vec2f { return vec2f(1e3, 0); }
fn inner(q: vec3f) -> vec2f {
  var d = 1e3;
  // Fizz: beads rise in columns and wink out near the crown.
  for (var i = 0; i < 9; i++) {
    let k = f32(i); let h = fract(U.time * (0.10 + 0.05 * hash1(k)) + hash1(k + 3.0));
    let a = k * 2.4; let r = 0.50 * hash1(k + 7.0) * (1.0 - h * 0.6) + 0.10;
    d = min(d, ball(q, vec3f(cos(a) * r + 0.02 * sin(U.time * 3.0 + k), 0.12 + h * 1.12, sin(a) * r - 0.12), (0.022 + 0.030 * hash1(k + 1.0)) * smoothstep(0.0, 0.1, h) * smoothstep(1.0, 0.9, h)));
  }
  // Two sugar stars, sunk to one side.
  var s = vec2f(d, 60.0);
  for (var i = 0; i < 3; i++) {
    let k = f32(i); let c = vec3f(-0.44 + 0.46 * k, 0.24 + 0.10 * abs(k - 1.0) + 0.015 * sin(U.time * 0.9 + k * 2.0), -0.22 - 0.12 * abs(k - 1.0));
    let o = q - c; let l = length(o); let n = o / max(l, 1e-3);
    let bump = sin(n.x * 7.0 + k) * sin(n.y * 7.0 + k * 2.0) * sin(n.z * 7.0);
    s = near(s, vec2f((l - 0.115 - 0.028 * bump) * 0.7, 61.0 + k));
  }
  return s;
}
fn gel(q: vec3f) -> Gel {
  let h = sat(q.y / 1.7);
  return Gel(mix(vec3f(0.62, 0.115, 0.03), vec3f(0.98, 0.20, 0.03), h * 0.7) * 0.95, 0.40 + 0.30 * smoothstep(0.35, 0.0, q.y), mix(vec3f(0.42, 0.90, 1.0), vec3f(0.30, 0.76, 1.0), h), vec3f(0.0));
}
fn slice(p: vec3f, c: vec3f, yaw: f32, tip: f32, r: f32) -> f32 {
  var q = p - c; let a = rot2(q.xz, yaw); q = vec3f(a.x, q.y, a.y); let b = rot2(q.yz, tip); q = vec3f(q.x, b.x, b.y);
  return puck(q.xzy, r, 0.07, 0.03);
}
fn sliceUV(p: vec3f, c: vec3f, yaw: f32, tip: f32) -> vec2f { var q = p - c; let a = rot2(q.xz, yaw); q = vec3f(a.x, q.y, a.y); let b = rot2(q.yz, tip); return vec2f(q.x, b.x); }
const S1 = vec3f(-1.75, 0.44, -1.75); const S2 = vec3f(1.15, 0.085, -1.70);
fn ice(p: vec3f, c: vec3f, a: f32, s: f32) -> f32 { var q = p - c; let r = rot2(q.xz, a); q = vec3f(r.x, q.y, r.y); let t = rot2(q.xy, 0.12); return box(vec3f(t.x, t.y, q.z), vec3f(s), 0.075); }
fn props(p: vec3f) -> vec2f {
  var d = vec2f(slice(p, S1, 0.35, -0.22, 0.45), 10.0);
  d = near(d, vec2f(slice(p, S2, 0.5, 1.5708, 0.33), 11.0));
  d = near(d, vec2f(ice(p, vec3f(1.75, 0.29, -1.90), 0.6, 0.28), 12.0));
  d = near(d, vec2f(ice(p, vec3f(2.35, 0.24, -1.60), 0.1, 0.23), 12.0));
  d = near(d, vec2f(ball(p, vec3f(-1.12, 0.125, -1.52), 0.125), 13.0));
  d = near(d, vec2f(ball(p, vec3f(-0.90, 0.10, -1.75), 0.10), 14.0));
  d = near(d, vec2f(box(p - vec3f(0, 0.0, -4.1), vec3f(12.0, 0.09, 0.42), 0.06), 15.0));
  return d;
}
fn citrus(u: vec2f, r: f32, flesh: vec3f, rind: vec3f) -> vec4f {
  let l = length(u) / r; let a = atan2(u.y, u.x) / (2.0 * PI) * 9.0; let w = abs(fract(a) - 0.5);
  let seg = smoothstep(0.80, 0.77, l) * smoothstep(0.10, 0.14, l) * smoothstep(0.5, 0.46 - 0.02 / max(l, 0.1), w);
  let cell = 0.82 + 0.25 * noise2(vec2f(a * 9.0, l * 7.0));
  let c = mix(vec3f(1.0, 0.96, 0.82), flesh * cell, seg);
  return vec4f(mix(c, rind, smoothstep(0.90, 0.93, l)), seg);
}
fn matOf(id: f32, p: vec3f, n: vec3f) -> Mat {
  if (id > 59.5) {
    if (id < 60.5) { var m = mat(vec3f(0.80, 0.96, 1.0), n, 0.02, 2.2); m.emi = vec3f(0.10, 0.22, 0.28); return m; }
    var c = vec3f(1.0, 0.45, 0.62); if (id > 61.5) { c = vec3f(1.0, 0.86, 0.35); } if (id > 62.5) { c = vec3f(0.72, 1.0, 0.62); }
    var m = mat(c, n, 0.3, 0.8); m.emi = c * 0.10; return m;
  }
  if (id < 11.5) {
    let one = id < 10.5; var u = p.xz - S2.xz; if (one) { u = sliceUV(p, S1, 0.35, -0.22); }
    let c = citrus(u, select(0.33, 0.45, one), select(vec3f(0.72, 0.95, 0.22), vec3f(1.0, 0.70, 0.10), one), select(vec3f(0.30, 0.66, 0.12), vec3f(1.0, 0.60, 0.05), one));
    var m = mat(c.rgb, normalize(n + (noise3(p * 30.0) - 0.5) * 0.12 * c.a), 0.18, 1.2); m.sss = 0.7; m.emi = c.rgb * c.a * 0.10; return m;
  }
  if (id < 12.5) { var m = mat(vec3f(0.78, 0.92, 0.97), normalize(n + (noise3(p * 6.0) - 0.5) * 0.25), 0.03, 2.4); m.sss = 1.2; m.emi = vec3f(0.06, 0.12, 0.15) + 0.35 * smoothstep(0.72, 0.8, noise3(p * 9.0)); return m; }
  if (id < 13.5) { return mat(vec3f(1.0, 0.52, 0.62), n, 0.05, 1.6); }
  if (id < 14.5) { return mat(vec3f(1.0, 0.84, 0.36), n, 0.05, 1.6); }
  return mat(vec3f(0.95, 0.97, 0.96), n, 0.3, 1.0);
}
fn ground(p: vec3f, t: f32) -> Mat {
  let u = p.xz * 2.6; let i = floor(u); let f = abs(fract(u) - 0.5);
  let e = 0.47; let w = 0.015 + 0.012 * t * 0.3; let gap = max(smoothstep(e - w, e + w * 0.5, f.x), smoothstep(e - w, e + w * 0.5, f.y));
  let k = hash2(i); var c = mix(vec3f(0.36, 0.80, 0.84), vec3f(0.60, 0.92, 0.90), k);
  if (k > 0.86) { c = vec3f(0.97, 0.98, 0.94); }
  c = mix(c, vec3f(0.93, 0.98, 0.96), gap);
  // A skin of water over the glaze.
  let q = p.xz * 3.2; let s = U.time * 0.35; let h = 0.02;
  let a = noise2(q + s); let wet = vec2f(noise2(q + vec2f(h * 8.0, 0) + s) - a, noise2(q + vec2f(0, h * 8.0) + s) - a);
  return mat(c, normalize(vec3f(wet.x * 0.16, 1, wet.y * 0.16)), 0.03, 1.3);
}
fn backdrop(ro: vec3f, rd: vec3f) -> vec3f {
  let y = rd.y;
  if (y < -0.002) {
    // The pool, out to its far edge: turquoise over the near tiles, sky where the eye skims it, sun on the ripples.
    let t = (ro.y + 0.30) / -y; let x = ro.xz + rd.xz * t; let far = smoothstep(5.0, 45.0, t); let k = 1.0 / (1.0 + t * 0.06);
    let q = x * vec2f(0.8, 1.5) + vec2f(U.time * 0.12, U.time * 0.2);
    let a = noise2(q) - 0.5; let b = noise2(q * 2.3 + vec2f(-U.time * 0.35, 4.0)) - 0.5; let n = normalize(vec3f((a + b * 0.6) * 0.34 * k, 1.0, (b - a * 0.5) * 0.40 * k));
    let r = reflect(rd, n); let f = 0.03 + 0.97 * pow(1.0 - sat(dot(-rd, n)), 5.0);
    let web = pow(1.0 - abs(noise2(q * 1.7 + vec2f(b, a) * 1.6) * 2.0 - 1.0), 7.0) * (1.0 - far);
    var w = mix(vec3f(0.10, 0.66, 0.78), vec3f(0.03, 0.42, 0.66), far) * (U.skyTop.rgb * 0.55 + U.skyMid.rgb * 0.40) + vec3f(0.55, 0.95, 1.0) * web * U.sunCol.rgb * 0.10;
    w = mix(w, mix(U.skyMid.rgb, U.skyTop.rgb, sat(r.y * 2.0)), sat(f) * 0.42);
    return w + U.sunCol.rgb * smoothstep(0.30, 0.42, a + b * 0.8) * 0.35 * (1.0 - far) + U.sunCol.rgb * 0.10 * exp(y * 60.0);
  }
  var c = mix(U.skyMid.rgb * vec3f(1.05, 1.05, 1.0), U.skyTop.rgb * vec3f(0.55, 0.85, 1.15), pow(sat(y * 2.3), 0.65));
  // Tall summer clouds, lit from the sun's side.
  let u = vec2f(rd.x / 0.20 + U.time * 0.006, y / 0.13);
  let bump = fbm2(vec2f(u.x * 3.1, u.y * 2.6) + 3.0); let edge = 0.52 * noise2(vec2f(u.x * 1.7 + 2.0, 0.5)) + 0.45 * bump;
  let m = smoothstep(0.0, 0.10, edge - u.y * 0.50 - 0.16);
  let shade = sat(0.55 + 0.9 * (fbm2(vec2f(u.x * 3.1 - 0.12, u.y * 2.6 + 0.14) + 3.0) - bump) * -1.0 + u.y * 0.5);
  return mix(c, mix(U.skyMid.rgb * vec3f(0.80, 0.90, 1.0), U.sunCol.rgb * 0.30 + U.skyMid.rgb * 0.55, shade), m * 0.95);
}
fn cookie(p: vec3f) -> f32 { return 1.0; }
