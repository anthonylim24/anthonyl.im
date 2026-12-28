// From lit pixels to the screen: resolve over time, lens, bloom, film.
@group(0) @binding(0) var<uniform> U: Uniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var a: texture_2d<f32>;
@group(0) @binding(3) var b: texture_2d<f32>;
@group(0) @binding(6) var motion: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
fn squeeze(c: vec3f) -> vec3f { return c / (1.0 + luma(c)); }
fn unsqueeze(c: vec3f) -> vec3f { return c / max(1.0 - luma(c), 0.02); }
fn ycc(c: vec3f) -> vec3f { return vec3f(dot(c, vec3f(0.25, 0.5, 0.25)), dot(c, vec3f(0.5, 0, -0.5)), dot(c, vec3f(-0.25, 0.5, -0.25))); }
fn rgb(c: vec3f) -> vec3f { return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }

/** Temporal resolve and upscale. a: this frame at render size, b: history at output size. */
@fragment fn taa(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let uv = at.xy / U.outRes;
  let s = uv * U.res - U.jitter;           // where this pixel falls in the jittered frame
  let base = floor(s);
  var m1 = vec3f(0); var m2 = vec3f(0); var sum = vec3f(0); var wt = 0.0; var near = 1e4; var mv = vec4f(0); var peak = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(vec2i(base) + vec2i(x, y), vec2i(0), vec2i(U.res) - 1);
    let k = textureLoad(a, q, 0); let c = ycc(squeeze(max(k.rgb, vec3f(0))));
    m1 += c; m2 += c * c;
    let d = s - (vec2f(q) + 0.5); let w = exp(-dot(d, d) * 2.4);
    sum += c * w; wt += w; peak = max(peak, w);
    let m = textureLoad(motion, q, 0); if (m.z < near) { near = m.z; mv = m; }
  } }
  m1 /= 9.0; let sd = sqrt(max(m2 / 9.0 - m1 * m1, vec3f(0)));
  let cur = sum / wt;
  let was = uv + mv.xy;
  let raw = textureSampleLevel(b, samp, was, 0.0);
  var h = ycc(squeeze(max(raw.rgb, vec3f(0))));
  let spread = sd * 1.35 + 0.002;
  h = clamp(h, m1 - spread, m1 + spread);
  let off = any(was < vec2f(0)) || any(was > vec2f(1)) || U.frame < 1.0;
  let speed = length((was - uv) * U.outRes);
  var k = mix(0.05, 0.10, peak) + min(speed * 0.02, 0.15);
  if (mv.w > 0.5) { k = max(k, 0.12); }
  if (off) { k = 1.0; }
  return vec4f(unsqueeze(max(rgb(mix(h, cur, k)), vec3f(0))), near);
}

/** Depth of field: a golden-angle gather whose disc grows away from the jelly. a: resolved. */
@fragment fn dof(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let uv = at.xy / U.outRes; let c = textureSampleLevel(a, samp, uv, 0.0);
  let focus = max(distance(U.camP.xyz, U.cen.xyz) - 0.6, 1.0);
  let z = abs(c.a);
  let mine = coc(z, focus);
  var sum = c.rgb; var w = 1.0;
  let big = 0.013 * U.look.z;
  let spin = fract(52.98 * fract(dot(at.xy, vec2f(0.0671, 0.00584)))) * 6.283;
  if (mine < 0.03) { return c; }
  for (var i = 1; i < 34; i++) {
    let r = sqrt(f32(i) / 34.0); let g = f32(i) * 2.399963 + spin * 0.12;
    let o = vec2f(cos(g), sin(g)) * r * big * mine * vec2f(U.res.y / U.res.x, 1.0);
    let k = textureSampleLevel(a, samp, uv + o, 0.0);
    let kc = coc(abs(k.a), focus);
    // A sharp thing in front must not bleed into the blur behind it.
    var ww = select(smoothstep(0.0, 1.0, kc / max(mine * r, 1e-3)), 1.0, abs(k.a) >= z);
    ww *= 1.0 + luma(k.rgb) * 0.35;
    sum += k.rgb * ww; w += ww;
  }
  return vec4f(sum / w, c.a);
}
fn coc(z: f32, focus: f32) -> f32 { let d = z - focus; return clamp(select(-d * 0.30, (d - 1.3) * 0.22, d > 0.0), 0.0, 1.0); }

@fragment fn down(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let d = vec2f(textureDimensions(a)); let uv = at.xy * 2.0 / d; let e = 1.0 / d;
  var c = textureSampleLevel(a, samp, uv, 0.0).rgb * 4.0;
  c += textureSampleLevel(a, samp, uv + e * vec2f(1.5, 1.5), 0.0).rgb + textureSampleLevel(a, samp, uv + e * vec2f(-1.5, 1.5), 0.0).rgb;
  c += textureSampleLevel(a, samp, uv + e * vec2f(1.5, -1.5), 0.0).rgb + textureSampleLevel(a, samp, uv + e * vec2f(-1.5, -1.5), 0.0).rgb;
  return vec4f(min(c / 8.0, vec3f(12)), 1.0);
}
@fragment fn up(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let d = vec2f(textureDimensions(a)); let e = 1.0 / d; let uv = at.xy * 0.5 * e;
  var c = vec3f(0);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    c += textureSampleLevel(a, samp, uv + vec2f(f32(x), f32(y)) * e, 0.0).rgb * f32((2 - abs(x)) * (2 - abs(y))) / 16.0;
  } }
  return vec4f(c, 0.72);
}
/** Khronos PBR Neutral: candy colors stay candy colored until they are truly bright. */
fn neutral(c0: vec3f) -> vec3f {
  var c = c0; let x = min(c.r, min(c.g, c.b)); let o = select(0.04, x - 6.25 * x * x, x < 0.08); c -= o;
  let p = max(c.r, max(c.g, c.b)); if (p < 0.74) { return c; }
  let d = 0.26; let n = 1.0 - d * d / (p + d - 0.74); c *= n / p;
  return mix(c, vec3f(n), 1.0 - 1.0 / (0.15 * (p - n) + 1.0));
}
@fragment fn show(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let uv = at.xy / U.outRes; let r = uv - 0.5;
  let ca = r * dot(r, r) * 0.006;
  var c = vec3f(textureSampleLevel(a, samp, uv + ca, 0.0).r, textureSampleLevel(a, samp, uv, 0.0).g, textureSampleLevel(a, samp, uv - ca, 0.0).b);
  let glow = textureSampleLevel(b, samp, uv, 0.0).rgb * 0.28;
  c = mix(c, glow, U.look.y * 0.6) + max(glow - 0.9, vec3f(0)) * U.look.y;
  c *= U.look.x;
  c *= 1.0 - U.look.w * smoothstep(0.25, 0.95, length(r * vec2f(1.15, 1.0)) * 1.25);
  c = neutral(c);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.34);
  c = mix(vec3f(luma(c)), c, 1.08);
  let g = fract(sin(dot(at.xy + fract(U.time) * 61.0, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5;
  c = pow(max(c, vec3f(0)), vec3f(1.0 / 2.2)) + g * 0.012;
  return vec4f(c, 1.0);
}
@group(0) @binding(4) var<storage, read_write> bins: array<atomic<u32>>;
@group(0) @binding(5) var outTex: texture_storage_2d<rgba16float, write>;
override SIDE: u32 = 384u;
/** Photon counts to light, eased over a few frames, bins cleared for the next. */
@compute @workgroup_size(8, 8) fn settle(@builtin(global_invocation_id) id: vec3u) {
  let k = (id.y * SIDE + id.x) * 3u;
  let c = vec3f(f32(atomicExchange(&bins[k], 0u)), f32(atomicExchange(&bins[k + 1u], 0u)), f32(atomicExchange(&bins[k + 2u], 0u))) / 1024.0;
  var old = vec3f(0);
  let p = vec2i(id.xy); let m = i32(SIDE) - 1;
  old += textureLoad(a, p, 0).rgb * 0.6;
  old += (textureLoad(a, clamp(p + vec2i(1, 0), vec2i(0), vec2i(m)), 0).rgb + textureLoad(a, clamp(p - vec2i(1, 0), vec2i(0), vec2i(m)), 0).rgb
    + textureLoad(a, clamp(p + vec2i(0, 1), vec2i(0), vec2i(m)), 0).rgb + textureLoad(a, clamp(p - vec2i(0, 1), vec2i(0), vec2i(m)), 0).rgb) * 0.1;
  textureStore(outTex, p, vec4f(mix(old, min(c, vec3f(9)), select(0.13, 1.0, U.frame < 1.0)), 1.0));
}
