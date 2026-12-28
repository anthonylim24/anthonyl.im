// ── The picture ────────────────────────────────────────────────────

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
struct Out {
  @location(0) color: vec4f,
  /** Where this point was (uv, less where it is), its distance, and how fast it changes. */
  @location(1) motion: vec4f,
}
@fragment fn fs(@builtin(position) at: vec4f) -> Out {
  let uv = (at.xy + U.jitter) / U.res;
  let ndc = (uv * 2.0 - 1.0) * vec2f(U.res.x / U.res.y, -1.0);
  let ro = U.camP.xyz;
  let rd = normalize(U.camF.xyz + (U.camR.xyz * ndc.x + U.camU.xyz * ndc.y) * U.camF.w);
  let noise = ign(at.xy + 5.588238 * (U.frame % 64.0));
  let cone = U.camF.w * 2.0 / U.res.y;
  choose(ign(at.yx + 9.7 + 5.588238 * (U.frame % 59.0)));

  let px = vec2i(at.xy); let gt = textureLoad(gNrm, px, 0).z;
  let inFront = gt > 0.0 && textureLoad(gMat, px, 0).a > 0.5;
  var hj = Hit(1e3, 0.0); if (!inFront) { hj = traceJelly(ro, rd, 60); }
  var hs = Hit(FAR, 0.0); if (!inFront) { hs = traceSet(ro, rd, 72); }
  let thing = gt > 0.0 && (inFront || (gt < hs.t + 0.01 && (hj.id < 0.5 || gt < hj.t)));
  var c = vec3f(0); var t = hs.t; var flow = vec2f(0); var live = 0.0;
  if (thing) {
    t = gt; c = aerial(shadeThing(thingAt(px, ro + rd * t), rd, false, noise), rd, t);
    flow = textureLoad(gVel, px, 0).xy;
  } else {
    if (hj.id > 0.5 && hj.t < hs.t) {
      t = hj.t; live = 1.0;
      if (hj.id < 1.5) { c = shadeJelly(ro, rd, t, noise, cone * t * 0.75); } else { c = shadeTop(ro + rd * t, rd, hj.id); }
      let y = own(ro + rd * t);
      flow = uvThen(U.oldCen.xyz + vec3f(dot(U.was0.xyz, y), dot(U.was1.xyz, y), dot(U.was2.xyz, y))) - uv;
    } else {
      c = shadeSet(hs, ro, rd, false, noise);
      flow = uvThen(ro + rd * min(hs.t, 60.0)) - uv;
      if (hs.id > 0.5 && hs.id < 1.5) {
        // A glossy floor mirrors what stands on it, one jittered ray a pixel.
        let p = ro + rd * t; let m = sGround(p, t); let f = fresnel(dot(m.n, -rd), 0.05) * sGloss() * step(0.0, 0.8 - m.rough);
        if (FULL && f > 0.012 && t < 14.0) {
          let j = (vec2f(noise, ign(at.yx + 17.3 + 5.588238 * (U.frame % 61.0))) - 0.5) * m.rough * 0.5;
          let r = normalize(reflect(rd, m.n) + vec3f(j.x, 0.0, j.y)); let o = p + vec3f(0, 0.01, 0);
          let a = traceJelly(o, r, 26); let k0 = traceThings(o, r, 2.6, 12, noise);
          var k = vec3f(0);
          if (k0.z > 0.0 && (a.id < 0.5 || k0.z < a.t)) { k = shadeThing(thingAt(pixel(k0.xy), o + r * k0.z), r, true, noise); }
          else if (a.id > 0.5) { let x = o + r * a.t; if (a.id < 1.5) { k = shadeJellyFast(x, r, cone * t * 1.5); } else { k = shadeTop(x, r, a.id); } }
          else { k = shadeSet(traceSet(o, r, 24), o, r, true, noise); }
          c = mix(c, k, sat(f) * smoothstep(14.0, 9.0, t));
        }
      }
    }
  }
  // Air: light shafts where the window or the leaves let the sun through.
  if (FULL && U.fog.w > 0.0) {
    let end = min(t, 11.0); let a = 2.5; let n = 9; let ds = max(end - a, 0.0) / f32(n);
    var s = 0.0;
    for (var i = 0; i < n; i++) { let x = ro + rd * (a + ds * (f32(i) + noise)); s += sCookie(x); }
    let mu = dot(rd, U.sunDir.xyz); let k = 1.0 - exp(-U.fog.w * ds * f32(n));
    c = c * (1.0 - k * 0.6) + U.fog.rgb * k * (0.25 + 1.5 * s / f32(n) * (0.7 + 0.5 * mu * mu));
  }
  return Out(vec4f(min(max(c, vec3f(0)), vec3f(24)), 1.0), vec4f(flow, t, live));
}
