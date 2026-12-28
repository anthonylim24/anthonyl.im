// The litter: when Lim pops, six small ones hop about. They are meshes, so they jostle toys and each
// other like toys do, but they wear their maker's gel and face (`jelly.wgsl` and the character's file come first).
struct Buffers {
  @location(0) alb: vec4f, @location(1) nrm: vec4f, @location(2) made: vec4f, @location(3) vel: vec2f,
}
struct Flow { @builtin(position) clip: vec4f, @location(0) world: vec3f, @location(1) was: vec3f, @location(2) n: vec3f, @location(3) rest: vec4f }
fn project(x: vec3f) -> vec4f {
  let v = x - U.camP.xyz; let f = dot(v, U.camF.xyz); let near = 0.1;
  var c = vec4f(dot(v, U.camR.xyz) / (U.camF.w * U.res.x / U.res.y), dot(v, U.camU.xyz) / U.camF.w, (f - near) * FAR / (FAR - near), f);
  c.x -= 2.0 * U.jitter.x / U.res.x * f; c.y += 2.0 * U.jitter.y / U.res.y * f; return c;
}
@vertex fn vsMini(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) rest: vec4f, @location(3) old: vec3f) -> Flow {
  return Flow(project(p), p, old, n, rest);
}
@vertex fn vsCastMini(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) rest: vec4f, @location(3) old: vec3f) -> @builtin(position) vec4f {
  let s = U.sunView * vec4f(p, 1.0); return vec4f(s.x * 2.0 - 1.0, 1.0 - s.y * 2.0, s.z, 1.0);
}
@fragment fn fsMini(v: Flow) -> Buffers {
  let n = normalize(v.n); let q = v.rest.xyz; let own = sin(v.rest.w * 2.4 + 0.9);
  let g = gelAt(q); let k = restTop(q);
  // No light is traced through one this small: the glow stands for what would come through it.
  var alb = mix(g.alb * g.alb, vec3f(1), 0.04) * (1.0 + vec3f(0.06, -0.02, -0.06) * own); var glow = 0.34 * luma(U.skyMid.rgb + U.sunCol.rgb * 0.3) + luma(g.emi) * 0.6; var gum = 1.0; var rough = 0.12;
  if (k.x < 0.012) { let m = matOf(k.y, q, n); alb = m.alb; gum = 0.0; rough = m.rough; }
  // A face each: how far apart its eyes sit, and how tall they are (`miniLook`).
  let shape = vec3f(1.0 + 0.16 * cos(v.rest.w * 1.7), 1.0 + 0.14 * cos(v.rest.w * 1.9 + 0.4), 1.0);
  let f = face(FACE_C.xyz + (q - FACE_C.xyz) / shape, vec3f(0, 0, 1), length(fwidth(q)) * 0.8);
  alb = mix(alb, sat3(f.col + f.emi), f.a); gum *= 1.0 - f.a; glow = glow * (1.0 - f.a) + f.wet * 0.12;
  return Buffers(vec4f(sqrt(sat3(alb)), rough), vec4f(octIn(n), distance(v.world, U.camP.xyz), glow), vec4f(1.3 / 4.0, 0.5, gum, 0.0), uvThen(v.was) - uvNow(v.world));
}
fn sat3(c: vec3f) -> vec3f { return clamp(c, vec3f(0), vec3f(1)); }
