// 4. Cub: a melon gummy with ears, paws and a muzzle, sitting in moss under tall trees.
const IOR = 1.36; const GEL_ROUGH = 0.04; const KIND = 0.72; const SUN_SIZE = 0.06; const CAUSTIC_MILK = 0.18; const GLOSS = 0.0;
const HORIZON = vec2f(7.5, 12.0); const PROP_TOP = 1.7; const BOUND = vec2f(0.90, 1.24);
const FACE_C = vec4f(0.0, 1.00, 0.0, 0.70); const EYE = vec4f(0.285, 0.045, 0.082, 0.102);
const MOUTH = vec4f(-0.125, 0.78, 1.0, 0.85); const CHEEK = vec4f(0.44, -0.105, 0.105, 0.072);
const EYE_D = vec3f(0.018, 0.034, 0.016); const EYE_L = vec3f(0.18, 0.40, 0.10);
const CHEEK_COL = vec3f(1.0, 0.20, 0.34); const GEL_COL = vec3f(0.52, 0.86, 0.40);
fn film(q: vec3f, nv: f32) -> vec3f { return vec3f(0.85, 1.0, 0.6) * 0.12; }
fn restBody(q: vec3f) -> f32 {
  let m = vec3f(abs(q.x), q.y, q.z); let a = U.misc.z;
  var d = egg(q, vec3f(0, 0.99, 0), vec3f(0.74, 0.585, 0.64));
  d = smin(d, egg(m, vec3f(0.30, 0.86, 0.14), vec3f(0.40, 0.36, 0.46)), 0.20);
  var b = egg(q, vec3f(0, 0.36, 0.0), vec3f(0.56, 0.42, 0.52));
  b = smin(b, egg(q, vec3f(0, 0.32, 0.20), vec3f(0.42, 0.33, 0.40)), 0.12);
  d = smin(d, b, 0.15);
  // Ears, dished like a thumbprint in sugar.
  let e = m - vec3f(0.50, 1.49, -0.03);
  var ear = egg(e, vec3f(0), vec3f(0.225, 0.225, 0.13));
  ear = smax(ear, -egg(e, vec3f(0.0, 0.01, 0.17), vec3f(0.135, 0.135, 0.12)), 0.05);
  d = smin(d, ear, 0.09);
  // Paws: legs stuck straight out, arms on the belly or up.
  d = smin(d, stick(m, vec3f(0.33, 0.17, 0.25), vec3f(0.43, 0.165, 0.68), 0.17, 0.165), 0.09);
  let hand = mix(vec3f(0.50, 0.42, 0.50), vec3f(0.86, 0.90, 0.30), a);
  d = smin(d, stick(m, vec3f(0.44, 0.58, 0.12), hand, 0.135, 0.125), 0.08);
  d = smin(d, ball(q, vec3f(0, 0.30, -0.56), 0.16), 0.08);
  d = smin(d, egg(q, vec3f(0, 0.865, 0.57), vec3f(0.215, 0.145, 0.13)), 0.11);
  return smax(d, -q.y + 0.01, 0.08);
}
fn restTop(q: vec3f) -> vec2f {
  // A candied nose and a clover behind one ear.
  var d = vec2f(egg(q, vec3f(0, 0.952, 0.690), vec3f(0.066, 0.046, 0.042)), 40.0);
  // Cherry blossom: five petals folded to one, a gold middle.
  let c = q - vec3f(-0.36, 1.50, 0.33); let l = length(c.xy); let f = abs(fract(atan2(c.x, c.y) / (0.4 * PI) + 0.5) - 0.5) * 0.4 * PI;
  let o = vec3f(sin(f) * l, cos(f) * l, c.z - l * 0.32);
  var petal = egg(o, vec3f(0, 0.115, 0), vec3f(0.076, 0.092, 0.030)); petal = smax(petal, -(length(o.xy - vec2f(0, 0.222)) - 0.030), 0.012);
  d = near(d, vec2f(petal * 0.8, 41.0));
  return near(d, vec2f(ball(c, vec3f(0, 0, 0.025), 0.036), 42.0));
}
fn inner(q: vec3f) -> vec2f {
  var d = 1e3;
  for (var i = 0; i < 6; i++) { let k = f32(i); d = min(d, ball(q, vec3f((hash1(k) - 0.5) * 0.8, 0.32 + hash1(k + 5.0) * 0.98 + 0.01 * sin(U.time + k), -0.18 - 0.22 * hash1(k + 8.0)), 0.022 + 0.03 * hash1(k + 2.0))); }
  return vec2f(d, 60.0);
}
fn gel(q: vec3f) -> Gel {
  let h = sat(q.y / 1.5);
  let belly = exp(-dot((q - vec3f(0, 0.34, 0.5)) * vec3f(2.6, 3.0, 2.4), (q - vec3f(0, 0.34, 0.5)) * vec3f(2.6, 3.0, 2.4)));
  let muzzle = exp(-dot((q - vec3f(0, 0.86, 0.66)) * vec3f(4.0, 5.6, 5.0), (q - vec3f(0, 0.86, 0.66)) * vec3f(4.0, 5.6, 5.0)));
  let pale = max(belly * 0.8, muzzle);
  let sa = mix(vec3f(0.55, 0.15, 0.72), vec3f(0.74, 0.14, 0.70), h);
  return Gel(sa * (1.0 - 0.7 * pale), 1.0 + 2.2 * pale, mix(vec3f(0.60, 0.84, 0.46), vec3f(0.98, 0.96, 0.78), pale), vec3f(0.0));
}
fn shroom(p: vec3f, c: vec3f, s: f32) -> vec2f {
  let far = length(p - c - vec3f(0, 0.5, 0) * s) - 0.68 * s; if (far > 0.25) { return vec2f(far, 10.0); }
  let q = (p - c) / s;
  let stem = stick(q, vec3f(0, 0.05, 0), vec3f(0.04, 0.62, 0), 0.17, 0.11);
  var cap = egg(q, vec3f(0.04, 0.62, 0), vec3f(0.46, 0.36, 0.46)); cap = smax(cap, 0.58 - q.y + 0.25 * dot(q.xz, q.xz), 0.07);
  return near(vec2f(stem * s, 11.0), vec2f(cap * s * 0.9, 10.0));
}
fn daisy(p: vec3f, c: vec3f, s: f32) -> vec2f {
  let far = length(p - c + vec3f(0, 0.35, 0) * s) - 0.65 * s; if (far > 0.2) { return vec2f(far, 12.0); }
  let q = (p - c) / s; let a = atan2(q.x, q.z); let l = length(q.xz);
  let pet = (length(vec2f(l * 0.0 + max(l - 0.42 * (0.72 + 0.28 * abs(cos(a * 5.0))), 0.0), (q.y - l * 0.16) * 1.0)) - 0.030) * 0.7;
  return near(vec2f(pet * s, 12.0), near(vec2f(egg(q, vec3f(0, 0.05, 0), vec3f(0.14, 0.09, 0.14)) * s, 13.0), vec2f(stick(q, vec3f(0, -0.9, 0), vec3f(0), 0.03, 0.03) * s, 14.0)));
}
fn lump(p: vec2f) -> f32 { return 0.20 * noise2(p * 0.8 + 3.0) * smoothstep(1.0, 3.0, length(p)) ; }
fn props(p: vec3f) -> vec2f {
  var d = shroom(p, vec3f(-1.95, 0.02, -1.80), 1.12);
  d = near(d, shroom(p, vec3f(-1.20, 0.0, -2.10), 0.70)); d = near(d, shroom(p, vec3f(1.95, 0.0, -2.10), 0.86));
  d = near(d, daisy(p, vec3f(1.20, 0.34, -1.65), 0.40)); d = near(d, daisy(p, vec3f(1.55, 0.24, -1.50), 0.32)); d = near(d, daisy(p, vec3f(-0.85, 0.22, -1.60), 0.32));
  d = near(d, vec2f(egg(p, vec3f(2.60, 0.06, -1.55), vec3f(0.46, 0.27, 0.38)) + 0.02 * noise3(p * 7.0), 15.0));
  d = near(d, vec2f(egg(p, vec3f(-2.75, 0.02, -1.45), vec3f(0.36, 0.20, 0.30)) + 0.02 * noise3(p * 7.0), 15.0));
  // Moss, piled: the floor itself is lumpy.
  if (p.y > 0.42) { d = near(d, vec2f(p.y - 0.30, 16.0)); } else { d = near(d, vec2f((p.y - lump(p.xz) - 0.05 * noise2(p.xz * 5.0) - 0.022 * noise2(p.xz * 19.0)) * 0.55, 16.0)); }
  return d;
}
fn matOf(id: f32, p: vec3f, n: vec3f) -> Mat {
  if (id > 39.5) {
    if (id < 40.5) { return mat(vec3f(0.075, 0.040, 0.030), n, 0.06, 1.6); }
    if (id < 41.5) { var m = mat(vec3f(1.0, 0.66, 0.76), n, 0.5, 0.4); m.sss = 0.8; return m; }
    if (id < 42.5) { return mat(vec3f(1.0, 0.72, 0.18), n, 0.5, 0.5); }
    var m = mat(vec3f(0.85, 1.0, 0.75), n, 0.02, 2.0); m.emi = vec3f(0.12, 0.2, 0.06); return m;
  }
  if (id < 10.5) {
    let u = p.xz * 5.2; let i = floor(u); let o = hash22(i) * 0.4 + 0.3; let s = smoothstep(0.24, 0.20, length(fract(u) - o) - 0.05 * hash2(i + 3.0));
    var m = mat(mix(vec3f(0.93, 0.20, 0.16), vec3f(1.0, 0.94, 0.84), s), n, 0.22, 1.1); m.sss = 0.5; return m;
  }
  if (id < 11.5) { var m = mat(vec3f(0.98, 0.90, 0.76), n, 0.6, 0.4); m.sss = 0.6; return m; }
  if (id < 12.5) { var m = mat(vec3f(1.0, 0.98, 0.95), n, 0.7, 0.3); m.sss = 0.7; return m; }
  if (id < 13.5) { return mat(vec3f(1.0, 0.70, 0.10), n, 0.7, 0.3); }
  if (id < 14.5) { return mat(vec3f(0.28, 0.50, 0.14), n, 0.6, 0.4); }
  if (id < 15.5) { let moss = smoothstep(0.35, 0.8, n.y + 0.4 * noise3(p * 6.0) - 0.2); return mat(mix(vec3f(0.42, 0.40, 0.38), vec3f(0.30, 0.46, 0.12), moss), normalize(n + (noise3(p * 22.0) - 0.5) * 0.4), 0.8, 0.4); }
  let k = fbm2(p.xz * 3.0); let fine = noise2(p.xz * 60.0); let tip = noise2(p.xz * 24.0 + 7.0);
  var c = mix(vec3f(0.07, 0.17, 0.06), vec3f(0.27, 0.42, 0.13), sat(k * 0.7 + tip * 0.55 - 0.12)) * (0.55 + 0.75 * fine);
  // Fallen petals.
  for (var i = 0; i < 2; i++) { let u = p.xz * (4.5 + f32(i) * 2.3) + f32(i) * 7.7; let o = hash22(floor(u)); let e = rot2(fract(u) - 0.25 - 0.5 * o, o.x * 6.28);
    if (o.y > 0.45) { c = mix(c, mix(vec3f(1.0, 0.70, 0.78), vec3f(1.0, 0.86, 0.88), o.x), smoothstep(0.16, 0.13, length(e * vec2f(1.0, 1.7)))); } }
  var m = mat(c, normalize(n + vec3f(noise2(p.xz * 50.0) - 0.5, 0.0, noise2(p.zx * 50.0 + 3.0) - 0.5) * 1.1), 1.0, 0.25); m.sss = 0.6; return m;
}
fn ground(p: vec3f, t: f32) -> Mat { return mat(vec3f(0.18, 0.34, 0.08), vec3f(0, 1, 0), 1.0, 0.2); }
fn backdrop(ro: vec3f, rd: vec3f) -> vec3f {
  let u = vec2f(rd.x * 5.0, rd.y * 5.0);
  var c = mix(vec3f(0.90, 0.50, 0.62), vec3f(1.0, 0.88, 0.74), exp(-dot(u - vec2f(0.9, 0.9), u - vec2f(0.9, 0.9)) * 0.55)) * (U.skyMid.rgb * 0.75 + U.sunCol.rgb * 0.12);
  // Three ranks of trunks, paler the further they stand.
  for (var k = 0; k < 3; k++) {
    let f = f32(k); let s = 1.0 + f * 0.55; let x = u.x * s * 0.95 + f * 1.7 + 0.05 * sin(u.y * 1.5 + f); let i = floor(x); let w = 0.13 + 0.11 * hash1(i + f * 9.0);
    let e = 0.05 + 0.03 * f; let d = abs(fract(x) - 0.5 - 0.2 * (hash1(i * 3.0 + f) - 0.5)) - w * (1.0 + 0.4 * exp(-(u.y + 0.1) * 3.0));
    let tone = mix(vec3f(0.24, 0.12, 0.15), c, 0.66 - 0.20 * f);
    if (hash1(i + 20.0 * f) > 0.35) { c = mix(tone, c, smoothstep(-e, e, d)); }
  }
  // Leaf light, out of focus.
  for (var i = 0; i < 12; i++) {
    let k = f32(i); let q = vec2f(hash1(k + 0.7) * 4.4 - 2.2, 0.35 + hash1(k + 3.9) * 1.3 + 0.02 * sin(U.time * 0.5 + k)); let r = 0.05 + 0.10 * hash1(k + 6.1);
    c += (U.sunCol.rgb * 0.10 + U.skyMid.rgb * 0.06) * vec3f(1.0, 0.62, 0.72) * smoothstep(r, r - 0.03, length(u - q)) * (0.4 + 0.6 * hash1(k + 8.8));
  }
  let under = 1.0 / (1.0 + exp((u.y - 0.12) * 7.0)); c = mix(c, vec3f(0.34, 0.32, 0.18) * (U.skyMid.rgb + 0.1), under * 0.7);
  return c;
}
fn cookie(p: vec3f) -> f32 {
  let l = U.sunDir.xyz; let o = p - l * p.y / l.y; let q = vec2f(o.x, o.z) * 0.95 + vec2f(sin(U.time * 0.35) * 0.05, cos(U.time * 0.27) * 0.05);
  let leaf = noise2(q * 1.5 + 8.3) * 0.65 + noise2(q * 3.7) * 0.35;
  let open = exp(-dot(o.xz - vec2f(0.1, 0.1), o.xz - vec2f(0.1, 0.1)) * 0.55);
  return mix(0.05, 1.0, smoothstep(0.40, 0.60, leaf + open * 0.42));
}
