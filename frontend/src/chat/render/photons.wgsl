// Sunlight, one photon at a time: aimed at every texel of the floor, bent through the jelly on the
// way, tinted by the path it took, and counted where it lands. Shadow, colored transmission and
// caustic all come out of the same count.
@group(1) @binding(0) var<storage, read_write> bins: array<atomic<u32>>;
override SIDE: u32 = 384u;
@compute @workgroup_size(8, 8) fn photons(@builtin(global_invocation_id) id: vec3u) {
  let r = hash22(vec2f(id.xy) + fract(U.frame * 0.61803) * 311.0);
  let r2 = hash22(vec2f(id.yx) * 1.7 + fract(U.frame * 0.41421) * 173.0) - 0.5;
  let aim = (vec2f(id.xy) + r) / f32(SIDE);
  var g = vec3f((aim.x - 0.5) * FLOOR_SPAN + FLOOR_MID.x, 0.0, (aim.y - 0.5) * FLOOR_SPAN + FLOOR_MID.y);
  let l = normalize(U.sunDir.xyz + vec3f(r2.x, 0.0, r2.y) * SUN_SIZE);
  choose(r.y);
  var e = vec3f(sCookie(g));
  if (e.x < 0.004) { return; }
  let b = boundT(g, l);
  let far = max(b.y, 0.0) + 0.3;
  // The set's shadow.
  var t = 0.02;
  for (var i = 0; i < 22; i++) { let d = sProps(g + l * t).x; if (d < 0.002) { return; } t += max(d, 0.012); if (t > 5.0) { break; } }
  if (b.y > b.x) {
    let ro = g + l * far; let rd = -l;
    let h = traceJelly(ro, rd, 40);
    if (h.id > 1.5) { return; }
    if (h.id > 0.5) {
      var p = ro + rd * h.t; var d = refract(rd, bodyNFast(p), 1.0 / IOR);
      var s = 0.03;
      for (var i = 0; i < 24; i++) { let k = -body(p + d * s); if (k < 0.002) { break; } s += max(k, 0.008); }
      let m = gelAt(toRest(p + d * s * 0.5));
      e *= exp(-(m.sa + m.ss * CAUSTIC_MILK) * s * U.back0.w) * 0.95;
      p += d * s;
      let o = refract(d, -bodyNFast(p), IOR);
      if (dot(o, o) > 0.1) { d = o; }
      if (d.y > -0.03) { return; }
      g = p - d * (p.y / d.y);
    }
  }
  let uv = (vec2f(g.x - FLOOR_MID.x, g.z - FLOOR_MID.y) / FLOOR_SPAN + 0.5) * f32(SIDE) - 0.5;
  let i = vec2i(floor(uv)); let f = uv - floor(uv);
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1); let c = i + o;
    if (any(c < vec2i(0)) || any(c >= vec2i(i32(SIDE)))) { continue; }
    let w = mix(1.0 - f.x, f.x, f32(o.x)) * mix(1.0 - f.y, f.y, f32(o.y)) * 1024.0;
    let a = (u32(c.y) * SIDE + u32(c.x)) * 3u;
    atomicAdd(&bins[a], u32(e.x * w)); atomicAdd(&bins[a + 1u], u32(e.y * w)); atomicAdd(&bins[a + 2u], u32(e.z * w));
  }
}
