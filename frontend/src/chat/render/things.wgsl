// Everything with triangles: toys, the ball pit, the landscape, and the see-through pieces over them.
// Opaque things leave what they are made of in three buffers and `picture.wgsl` lights them with the rest.
struct Draw {
  model: mat4x4f, old: mat4x4f,
  base: vec4f,    // color, alpha
  shade: vec4f,   // second color (paint, net cord), roughness
  body: vec4f,    // gloss, wrap, gummy, glow
  kind: vec4f,    // what it is, in front of Lim, paint pattern, lamp
  more: vec4f,    // by kind
  wind: vec4f,    // scenery: arrived, leaving, time, look
}
@group(0) @binding(0) var<uniform> U: Uniforms;
@group(1) @binding(0) var<uniform> D: Draw;
@group(2) @binding(0) var depthTex: texture_2d<f32>;   // the picture's motion target: distance in z

struct Buffers {
  @location(0) alb: vec4f, @location(1) nrm: vec4f, @location(2) made: vec4f, @location(3) vel: vec2f,
}
struct Flow {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f, @location(1) was: vec3f, @location(2) n: vec3f, @location(3) uv: vec2f,
  @location(4) at: vec3f, @location(5) tint: vec3f, @location(6) extra: vec4f,
}
fn project(x: vec3f, front: f32) -> vec4f {
  let v = x - U.camP.xyz; let f = dot(v, U.camF.xyz); let near = 0.1;
  var c = vec4f(dot(v, U.camR.xyz) / (U.camF.w * U.res.x / U.res.y), dot(v, U.camU.xyz) / U.camF.w, (f - near) * FAR / (FAR - near), f);
  c.x -= 2.0 * U.jitter.x / U.res.x * f; c.y += 2.0 * U.jitter.y / U.res.y * f;
  if (front > 0.5) { c.z *= 0.02; }
  return c;
}
fn turn(m: mat4x4f, n: vec3f) -> vec3f {
  return n.x * cross(m[1].xyz, m[2].xyz) + n.y * cross(m[2].xyz, m[0].xyz) + n.z * cross(m[0].xyz, m[1].xyz);
}
struct In {
  @location(0) pos: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
  @location(3) i0: vec4f, @location(4) i1: vec4f, @location(5) i2: vec4f, @location(6) i3: vec4f, @location(7) tint: vec3f,
  @location(8) old: vec3f, @location(9) o0: vec4f, @location(10) o1: vec4f, @location(11) o2: vec4f, @location(12) o3: vec4f,
  @location(13) at: vec3f,
}
@vertex fn vsThing(v: In) -> Flow {
  let m = D.model * mat4x4f(v.i0, v.i1, v.i2, v.i3); let w = m * vec4f(v.pos, 1.0);
  var o: Flow; o.world = w.xyz; o.was = (D.old * mat4x4f(v.o0, v.o1, v.o2, v.o3) * vec4f(v.old, 1.0)).xyz;
  o.n = turn(m, v.n); o.uv = v.uv; o.at = v.at; o.tint = v.tint; o.extra = vec4f(0);
  o.clip = project(w.xyz, D.kind.y); return o;
}
@vertex fn vsCast(v: In) -> @builtin(position) vec4f {
  let s = U.sunView * D.model * mat4x4f(v.i0, v.i1, v.i2, v.i3) * vec4f(v.pos, 1.0);
  return vec4f(s.x * 2.0 - 1.0, 1.0 - s.y * 2.0, s.z, 1.0);
}

/** 1 where a toy's second color is painted, by direction from its middle. */
fn painted(d: vec3f, kind: f32, w: f32) -> f32 {
  if (kind < 1.5) { let k = min(min(abs(d.x), abs(d.y)), abs(abs(d.x) - (d.y * d.y * 0.2 + 0.6))); return smoothstep(0.034 + w, 0.034 - w, k); }
  if (kind < 2.5) { return smoothstep(0.25 + w * 2.0, 0.25 - w * 2.0, abs(fract(d.y * 2.2 + 0.25) - 0.5)); }
  const G = 0.8506508; const H = 0.5257311;
  var e = array<f32, 6>(dot(d, vec3f(0, H, G)), dot(d, vec3f(0, -H, G)), dot(d, vec3f(H, G, 0)), dot(d, vec3f(-H, G, 0)), dot(d, vec3f(G, 0, H)), dot(d, vec3f(G, 0, -H)));
  var best = 0.0; var next = 0.0;
  for (var i = 0; i < 6; i++) { let k = abs(e[i]); if (k > best) { next = best; best = k; } else if (k > next) { next = k; } }
  if (kind < 3.5) { return smoothstep(0.30 - w, 0.30 + w, best - next); }
  return smoothstep(0.90 - w, 0.90 + w, best);
}
fn leave(alb: vec3f, rough: f32, n: vec3f, x: vec3f, glow: f32, made: vec3f, front: f32, was: vec3f) -> Buffers {
  return Buffers(vec4f(sqrt(sat3(alb)), rough), vec4f(octIn(n), distance(x, U.camP.xyz), glow), vec4f(made.x / 4.0, made.y, made.z, front), uvThen(was) - uvNow(x));
}
fn sat3(c: vec3f) -> vec3f { return clamp(c, vec3f(0), vec3f(1)); }
struct Look { alb: vec3f, rough: f32, glow: f32, made: vec3f }
fn lookOf(v: Flow) -> Look {
  var c = D.base.rgb * v.tint; var glow = D.body.w; var made = D.body.xyz; var rough = D.shade.w;
  if (D.kind.z > 0.5) {
    let d = normalize(v.at + 1e-5); let w = clamp(length(fwidth(d)) * 0.7, 0.002, 0.2);
    let k = painted(d, D.kind.z, w); c = mix(c, D.shade.rgb, k);
    if (D.kind.z < 1.5) { rough = mix(rough, 0.6, k); made.x *= 1.0 - 0.6 * k; }
  }
  // A lamp comes on as the room goes dark.
  let lamp = D.kind.w * mix(0.15, 1.0, U.misc.x);
  if (lamp > 0.0) { c = mix(c, vec3f(1.0, 0.56, 0.15), 0.35 * lamp); glow += 1.7 * lamp; }
  return Look(c, rough, glow, made);
}
@fragment fn fsThing(v: Flow, @builtin(front_facing) front: bool) -> Buffers {
  var n = normalize(v.n); if (!front) { n = -n; }
  let k = lookOf(v);
  return leave(k.alb, k.rough, n, v.world, k.glow, k.made, D.kind.y, v.was);
}
/** A net: cord in a diamond lattice, the rest cut away. */
@fragment fn fsNet(v: Flow, @builtin(front_facing) front: bool) -> Buffers {
  let p = v.uv * D.more.xy; let a = abs(fract(p.x + p.y) - 0.5); let b = abs(fract(p.x - p.y) - 0.5);
  if (min(a, b) > 0.10) { discard; }
  var n = normalize(v.n); if (!front) { n = -n; }
  n = normalize(n + vec3f(0, 0.5 - 5.0 * min(a, b), 0));
  return leave(D.base.rgb, 0.8, n, v.world, 0.0, vec3f(0.3, 0.5, 0.0), D.kind.y, v.was);
}

// ── The landscape ──────────────────────────────────────────────────

struct SceneIn {
  @location(0) pos: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
  @location(3) col: vec3f, @location(4) tone: vec3f, @location(5) fx: vec4f,
  @location(6) i0: vec4f, @location(7) i1: vec4f, @location(8) i2: vec4f, @location(9) i3: vec4f,
  @location(10) foot: vec4f, @location(11) moves: vec4f, @location(12) phase: f32, @location(13) tint: vec3f,
}
/** Popped up from its foot after a delay, swayed, drifted, risen, and sunk again when the place is left. */
@vertex fn vsScene(v: SceneIn) -> Flow {
  let m = mat4x4f(v.i0, v.i1, v.i2, v.i3); let x0 = (m * vec4f(v.pos, 1.0)).xyz; let time = D.wind.z; let look = D.wind.w;
  let a = sat((D.wind.x - v.foot.w) / 0.5) - 1.0; let pop = 1.0 + a * a * a * 2.4 + a * a * 1.4;
  let rising = step(0.0001, v.moves.w); let age = fract(time * v.moves.z + v.phase);
  let puff = mix(1.0, (age * 0.75 + 0.35) * smoothstep(1.0, 0.72, age) * smoothstep(0.0, 0.08, age), rising);
  let s = pop * (1.0 - D.wind.y) * puff; let foot = v.foot.xyz; let span = max(v.moves.y, 0.001);
  let drift = (fract((foot.x + span * 0.5 + time * v.moves.x) / span) * span - span * 0.5 - foot.x) * step(0.001, v.moves.y);
  let rel = x0 - foot; var b = rel * s;
  if (look == 1.0 || look == 2.0) { b = vec3f(rel.x, rel.y * s, rel.z); }
  if (look == 3.0) { let g = sin(time * 0.55 + v.phase * 6.2832) * 0.42; b = vec3f(rel.x * cos(g) - rel.y * sin(g), rel.x * sin(g) + rel.y * cos(g), rel.z) * s; }
  let sway = v.fx.y * sin(time * 1.7 + v.phase * 6.2832 + rel.y * 0.9) * s; let lift = age * v.moves.w * rising;
  let x = foot + b + vec3f(drift + sway + lift * 0.3, lift - D.wind.y * 1.4, 0.0);
  var o: Flow; o.world = x; o.was = x; o.n = turn(m, v.n); o.uv = v.uv; o.at = vec3f(v.phase, s, 0.0);
  o.tint = mix(v.col, v.tint, v.fx.w); o.extra = v.fx; if (look >= 2.0) { o.tint = v.tint; }
  o.clip = project(x, 0.0); return o;
}
@fragment fn fsScene(v: Flow) -> Buffers {
  let n = normalize(v.n); var c = v.tint; let time = D.wind.z; let x = v.world; var glow = v.extra.x;
  let grain = noise3(x * vec3f(3.1, 4.3, 3.1)); let fine = noise3(x * 17.0);
  if (v.extra.z > 0.5 && v.extra.z < 1.5) {
    let flow = sin(x.y * 2.4 + time * 1.5 + sin(x.x * 1.7 + x.z) * 1.4 + grain * 2.0) * 0.5 + 0.5;
    c = mix(c, mix(vec3f(0.54, 0.03, 0.012), vec3f(1.0, 0.56, 0.09), smoothstep(0.2, 0.8, flow)), glow); glow *= 1.6 + 1.4 * flow;
  } else if (v.extra.z > 1.5) {
    let u = vec2f(x.x + x.z, x.y) * vec2f(2.3, 1.9); let i = floor(u); let g = fract(u); let id = hash2(i);
    let pane = step(0.22, g.x) * step(g.x, 0.78) * step(0.26, g.y) * step(g.y, 0.8) * step(abs(n.y), 0.6);
    let on = step(0.48, fract(id * 7.3 + floor(time * 0.7 + id * 5.0) * 0.37)); let k = glow * pane * on;
    c = mix(c, mix(vec3f(1.0, 0.80, 0.38), cos((vec3f(0, 0.33, 0.67) + id) * 6.2832) * 0.3 + 0.7, 0.55), k); glow = k * mix(0.5, 1.8, U.misc.x);
  } else { glow *= mix(0.6, 1.8, U.misc.x); c *= 0.80 + 0.30 * grain + 0.08 * fine; }
  let bump = vec3f(fine - 0.5, noise3(x * 15.0 + 7.0) - 0.5, grain - 0.5) * 0.30;
  // Leaves, sails and coral let the light through a little.
  return leave(c, 0.72, normalize(n + bump), x, glow, vec3f(0.35, 0.45, 0.0), 0.0, v.was);
}

// ── See-through ────────────────────────────────────────────────────

fn room() -> vec3f { return U.skyMid.rgb * 0.75 + U.sunCol.rgb * 0.22; }
/** How much of a see-through point shows past what is already drawn, eased in over `soft`. */
fn clear(v: Flow, soft: f32) -> f32 {
  if (D.kind.y > 0.5) { return 1.0; }
  let t = textureLoad(depthTex, vec2i(v.clip.xy), 0).z; return sat((t - distance(v.world, U.camP.xyz)) / soft + 0.02);
}
fn over(c: vec3f, a: f32) -> vec4f { return vec4f(c * a, a); }
fn add(c: vec3f, a: f32) -> vec4f { return vec4f(c * a, 0.0); }
@fragment fn fsClear(v: Flow) -> @location(0) vec4f {
  let kind = i32(D.kind.x + 0.5); let d = length(v.uv - 0.5) * 2.0; let c = D.base.rgb * v.tint; let a = D.base.a; let time = D.wind.z;
  let view = normalize(U.camP.xyz - v.world);
  switch (kind) {
    case 10: {   // glass, tinted, with the window on it
      var n = normalize(v.n); if (dot(n, view) < 0.0) { n = -n; }
      let f = fresnel(dot(n, view), 0.06); let r = reflect(-view, n);
      let win = smoothstep(0.90, 0.955, dot(r, normalize(U.box.xyz))) * U.box.w * 0.6;
      let sky = mix(U.skyMid.rgb, U.skyTop.rgb, sat(r.y));
      return vec4f(c * room() * 0.30 + (sky + win) * (f + 0.05), sat(0.28 + f)) * clear(v, 0.02);
    }
    case 11: { let r = sat(1.0 - d); return add(c, pow(r, 1.8) * (0.62 + 0.18 * sin(time * 1.3)) * a * 1.6 * clear(v, 0.4)); }
    case 12: {   // ground mist
      let q = v.uv; let g = vec2f(q.x * 9.0 + time * 0.05 + v.at.x * 17.0, q.y * 1.6 + v.at.x * 5.0);
      let w = noise2(g) * 0.65 + noise2(g * 2.3 + 3.0) * 0.35;
      let k = smoothstep(0.25, 0.8, w) * smoothstep(0.0, 0.35, q.y) * (1.0 - smoothstep(0.45, 1.0, q.y)) * smoothstep(0.0, 0.08, q.x) * (1.0 - smoothstep(0.92, 1.0, q.x));
      return over(mix(vec3f(1), U.haze.rgb, 0.5) * room(), k * min(v.at.y, 1.0) * 0.6 * clear(v, 0.9));
    }
    case 13: {   // a beam, with dust turning in it
      let k = pow(1.0 - abs(v.uv.x - 0.5) * 2.0, 1.6) * pow(1.0 - v.uv.y, 1.3); let dust = 0.65 + 0.5 * noise2(v.world.xy * 3.0 + time * 0.2);
      return add(c, k * min(v.at.y, 1.0) * 0.9 * dust * clear(v, 0.5));
    }
    case 14: { let puff = noise2(v.uv * 5.0 + v.world.xz * 2.0); return over(D.base.rgb * room() * 1.1, smoothstep(1.0, 0.25, d + puff * 0.35) * 0.5 * a * clear(v, 0.12)); }
    case 15: {   // a ring running out over the floor
      let k = D.more.x; let w = mix(0.16, 0.05, k); let b = smoothstep(1.0 - w * 2.0, 1.0 - w, d) * (1.0 - smoothstep(1.0 - w * 0.6, 1.0, d));
      return over(room() * 1.25, b * (1.0 - k) * 0.6 * clear(v, 0.05));
    }
    case 16: { return add(c, pow(sat(1.0 - d), 2.2) * U.misc.x * 0.20 * clear(v, 0.5)); }
    case 17: {   // a bubble: thin film over nothing
      let n = normalize(v.n); let nv = sat(dot(n, view)); let f = pow(1.0 - nv, 2.2);
      let th = 420.0 + 160.0 * noise3(n * 2.4 + time * 0.25) + 120.0 * n.y; let ph = 16.7 * th * sqrt(1.0 - (1.0 - nv * nv) / 1.77);
      let film = 0.5 + 0.5 * cos(vec3f(ph / 650.0, ph / 532.0, ph / 450.0));
      let gl = smoothstep(0.955, 0.985, dot(reflect(-view, n), normalize(U.box.xyz)));
      return vec4f(film * room() * (0.10 + f) * 1.5 + gl * 1.6, sat(f * 0.45 + 0.05 + gl)) * clear(v, 0.02);
    }
    case 18: {   // weather: a soft fleck, or a hollow bubble
      let soft = 1.0 - smoothstep(0.45, 1.0, d); let q = v.uv - vec2f(0.34, 0.68);
      let hollow = smoothstep(0.62, 0.8, d) * (1.0 - smoothstep(0.86, 1.0, d)) + (1.0 - smoothstep(0.0, 0.5, length(q) * 4.0)) * 0.8;
      let k = mix(soft, max(hollow, soft * 0.12), D.more.x) * a;
      return vec4f(c * mix(room() * 1.1, vec3f(2.4), D.more.y) * k, k * (1.0 - 0.8 * D.more.y)) * clear(v, 0.15);
    }
    case 19: { let r2 = d * d; return add(c, exp(-5.0 * r2) * max(1.0 - r2, 0.0) * 0.8 * clear(v, 0.1)); }
    default: { return over(c * room(), a * clear(v, 0.02)); }
  }
}

// ── The toy box's pictures ─────────────────────────────────────────

/** One pass and one light: a toy on nothing, for a card. */
@fragment fn fsCard(v: Flow, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  if (D.kind.x == 1.0) { let p = v.uv * D.more.xy; if (min(abs(fract(p.x + p.y) - 0.5), abs(fract(p.x - p.y) - 0.5)) > 0.13) { discard; } }
  var n = normalize(v.n); if (!front) { n = -n; }
  let k = lookOf(v); let view = normalize(U.camP.xyz - v.world); let l = normalize(vec3f(-0.5, 0.75, 0.55));
  let wrap = 0.25 + 0.35 * k.made.z; let nl = sat((dot(n, l) + wrap) / (1.0 + wrap)); let e = 1.0 - sat(dot(n, view));
  var c = k.alb * (vec3f(1.55, 1.42, 1.28) * nl + mix(vec3f(0.42, 0.30, 0.30), vec3f(0.55, 0.60, 0.72), n.y * 0.5 + 0.5)) + k.alb * k.glow;
  c = mix(c, pow(k.alb, vec3f(0.65)) * (0.75 + 0.6 * e), k.made.z * 0.5);
  let r = reflect(-view, n); let spec = smoothstep(0.86 - k.rough * 0.3, 0.97, dot(r, normalize(vec3f(-0.45, 0.7, 0.55)))) * (1.0 - k.rough);
  c += (spec * 1.1 + pow(e, 4.0) * 0.35) * min(k.made.x, 1.5); let a = D.base.a;
  let peak = max(c.r, max(c.g, c.b)); if (peak > 0.8) { c *= (1.0 - 0.04 / (peak - 0.6)) / peak; }
  return vec4f(pow(max(c, vec3f(0)), vec3f(1.0 / 2.2)) * a, a);
}
