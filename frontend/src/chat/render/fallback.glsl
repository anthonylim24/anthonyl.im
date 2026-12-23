// Lim's stage for a browser without WebGPU: the same scene and the same numbers (`U`, laid out by `frame.ts`),
// lit in one forward pass. `fallback.ts` puts a stage's defines and its half of this file together.
precision highp float;
uniform vec4 U[BLOCK];
uniform sampler2D shade;

float sat(float x) { return clamp(x, 0.0, 1.0); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}

#ifdef VERT
uniform float front;
vec4 project(vec3 x) {
  vec4 c = projectionMatrix * viewMatrix * vec4(x, 1.0);
  if (front > 0.5) c.z = mix(-c.w, c.z, 0.02);
  return c;
}
#endif

#ifdef FRAG
out vec4 color;
/** Exposure, the film's shoulder and the screen's curve: the last thing every shader here does. */
vec3 film(vec3 c) {
  c *= U_look.x; float x = min(c.r, min(c.g, c.b)); c -= x < 0.08 ? x - 6.25 * x * x : 0.04;
  float peak = max(c.r, max(c.g, c.b));
  if (peak > 0.76) { float d = 0.24, p = 1.0 - d * d / (peak + d - 0.76); c *= p / peak; c = mix(vec3(p), c, 1.0 / (0.15 * (peak - p) + 1.0)); }
  vec2 q = gl_FragCoord.xy / U_res.zw - 0.5;
  return pow(max(c, vec3(0)), vec3(1.0 / 2.2)) * (1.0 - U_look.w * smoothstep(0.35, 0.85, length(q)));
}
float sunlit(vec3 x, vec3 n) {
  mat4 m = mat4(U_sunView, U_sunView1, U_sunView2, U_sunView3);
  vec3 s = (m * vec4(x + n * 0.03, 1.0)).xyz; s.y = 1.0 - s.y; float lit = 0.0;
  if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) return 1.0;
  for (int i = 0; i < 9; i++) {
    vec2 o = vec2(float(i % 3) - 1.0, float(i / 3) - 1.0) * 0.0035;
    lit += step(s.z - 0.003, texture(shade, s.xy + o).r);
  }
  return lit / 9.0;
}
vec3 room(vec3 n) { return mix(mix(U_skyLow.rgb, U_skyMid.rgb, smoothstep(-0.8, 0.1, n.y)), U_skyTop.rgb, smoothstep(0.0, 0.9, n.y)); }
/** Sun, room, the softbox on its coat, and what glows by itself. `made`: gloss, wrap, how much is gel. */
vec3 lit(vec3 alb, float rough, vec3 n, vec3 x, vec3 made, float glow) {
  vec3 v = normalize(cameraPosition - x); vec3 l = U_sunDir.xyz; float nv = sat(dot(n, v));
  float sun = sat((dot(n, l) + made.y) / (1.0 + made.y)) * mix(1.0, sunlit(x, n), sat(dot(n, l) * 4.0 + 0.4));
  float ao = 0.55 + 0.45 * smoothstep(0.0, 0.5, x.y);
  vec3 c = alb * (U_sunCol.rgb * sun * 0.42 + room(n) * ao);
  float thin = pow(1.0 - nv, 1.6);
  c += made.z * alb * (U_sunCol.rgb * 0.24 * (0.4 + thin) + room(-n) * 0.35);
  vec3 r = reflect(-v, n); float f = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
  float win = smoothstep(0.90 - rough * 0.5, 0.955, dot(r, normalize(U_box.xyz)));
  return c + made.x * (1.0 - rough) * (win * U_box.w * 0.16 + f * room(r) * 0.8) + alb * glow * 1.6 + U_rim.rgb * U_rim.w * pow(1.0 - nv, 4.0) * 0.16;
}
#endif

// ── Sky and floor ──────────────────────────────────────────────────
#ifdef S_BACK
#ifdef VERT
out vec2 at;
void main() { at = position.xy; gl_Position = vec4(position.xy, 0.9999, 1.0); }
#else
in vec2 at;
vec3 sky(vec3 d) {
  float y = d.y / max(length(d.xz), 1e-3), a = atan(d.x, -d.z);
  vec3 home = mix(U_skyMid.rgb, U_skyTop.rgb, smoothstep(0.0, 0.8, y)) * 1.15 + U_glow.rgb * U_glow.w * 0.25 * exp(-dot(d.xy - vec2(0, 0.1), d.xy - vec2(0, 0.1)) * 3.0);
  vec3 c = mix(U_haze.rgb, U_zenith.rgb, smoothstep(-0.02, 0.6, y));
  vec2 o = vec2(a - 0.28, y - 0.3); float disc = smoothstep(0.105, 0.095, length(o));
  float orb = max(U_zenith.w, max(U_haze.w, U_walls.w));
  c = mix(c, U_orb.rgb * 1.5, disc * orb) + U_orb.rgb * exp(-length(o) * 7.0) * 0.35 * orb;
  vec2 g = vec2(a, y) * 40.0; c += step(0.97, hash(floor(g))) * smoothstep(0.3, 0.05, length(fract(g) - 0.5)) * U_place.z;
  float hill = 0.05 + 0.05 * sin(a * 3.1 + 1.0) + 0.025 * sin(a * 7.3);
  float peak = 0.10 + 0.13 * abs(fract(a * 1.3 + 0.2) - 0.5) + 0.05 * abs(fract(a * 3.7) - 0.5);
  float town = 0.05 + 0.14 * hash(vec2(floor(a * 9.0), 3.0));
  float h = max(max(hill * max(U_lines.x, U_lines.y), peak * U_lines.w), max(town * U_walls.x, max((0.09 + 0.05 * noise(vec2(a * 14.0, 0.0))) * U_walls.y, 0.5 * U_walls.z)));
  c = mix(c, mix(U_horizon.rgb, U_haze.rgb, 0.25), smoothstep(0.004, -0.004, y - h) * step(0.001, h));
  return mix(home, c * mix(1.0, 0.75, U_misc.x), U_place.x);
}
void main() {
  vec3 d = normalize(U_camF.xyz + U_camR.xyz * at.x * U_camF.w * U_res.x / U_res.y + U_camU.xyz * at.y * U_camF.w);
  vec3 c = sky(d);
  if (d.y < -0.001) {
    float t = -cameraPosition.y / d.y; vec3 x = cameraPosition + d * t; vec2 p = x.xz;
    vec3 alb = mix(clamp(U_skyLow.rgb * 1.3 + 0.12, 0.0, 0.9), U_ground.rgb, U_place.x);
    float dot1 = smoothstep(0.17, 0.14, length(fract(p * 1.1) - 0.5)) * U_ground.w;
    float line = smoothstep(0.42, 0.46, abs(fract(p.x * 0.9) - 0.5)) * U_dots.w;
    float check = step(0.5, fract((floor(p.x * 1.2) + floor(p.y * 1.2)) * 0.5)) * U_horizon.w;
    float wave = smoothstep(0.35, 0.42, abs(fract(p.y * 1.2 + sin(p.x * 2.2) * 0.12) - 0.5)) * U_orb.w;
    alb = mix(alb, U_dots.rgb, max(max(dot1, line), max(check, wave)) * U_place.x * 0.8);
    alb = mix(alb, U_rug.rgb, smoothstep(2.05, 2.0, length((p - vec2(0, 0.1)) * vec2(0.9, 1.35)) / max(U_belly.z, 0.01)) * step(0.5, U_place.x) * 0.9);
    vec2 b = p - U_cen.xz; float under = U_cen.w > 0.5 ? 0.0 : exp(-dot(b, b) * 1.6) * smoothstep(2.4, 0.3, U_cen.y);
    vec3 e = U_sunCol.rgb * 0.36 * U_sunDir.y * sunlit(x, vec3(0, 1, 0)) + U_skyTop.rgb * 0.85 * (1.0 - 0.5 * under);
    // Light that came through the jelly lands in its color.
    vec2 s = b + U_sunDir.xz * 0.9; e += GEL * U_sunCol.rgb * 0.16 * (U_cen.w > 0.5 ? 0.0 : exp(-dot(s, s) * 1.4));
    vec3 f = alb * e; vec3 r = reflect(d, vec3(0, 1, 0));
    f += sky(r) * (0.03 + 0.5 * pow(1.0 - r.y, 5.0)) * (0.25 + 0.75 * U_place.y);
    c = mix(f, sky(normalize(vec3(d.x, 0.012, d.z))), smoothstep(7.0, 16.0, t));
  }
  color = vec4(film(c), 1.0);
}
#endif
#endif

// ── Things ─────────────────────────────────────────────────────────
#ifdef S_THING
uniform vec4 base; uniform vec4 second; uniform vec4 made; uniform vec4 kind; uniform vec4 more;
#ifdef VERT
#ifdef HAS_REST
in vec3 rest;
#endif
out vec3 world; out vec3 nrm; out vec2 at; out vec3 mid; out vec3 tint;
void main() {
  mat4 m = modelMatrix;
#ifdef USE_INSTANCING
  m = m * instanceMatrix;
#endif
  tint = vec3(1);
#ifdef USE_INSTANCING_COLOR
  tint = instanceColor.rgb;
#endif
  mid = position;
#ifdef HAS_REST
  mid = rest;
#endif
  world = (m * vec4(position, 1.0)).xyz; at = uv;
  nrm = normal.x * cross(m[1].xyz, m[2].xyz) + normal.y * cross(m[2].xyz, m[0].xyz) + normal.z * cross(m[0].xyz, m[1].xyz);
  gl_Position = project(world);
}
#else
in vec3 world; in vec3 nrm; in vec2 at; in vec3 mid; in vec3 tint;
float painted(vec3 d, float k, float w) {
  if (k < 1.5) return smoothstep(0.034 + w, 0.034 - w, min(min(abs(d.x), abs(d.y)), abs(abs(d.x) - (d.y * d.y * 0.2 + 0.6))));
  if (k < 2.5) return smoothstep(0.25 + w * 2.0, 0.25 - w * 2.0, abs(fract(d.y * 2.2 + 0.25) - 0.5));
  const float G = 0.8506508, H = 0.5257311; float best = 0.0, next = 0.0;
  vec3 e[6] = vec3[6](vec3(0, H, G), vec3(0, -H, G), vec3(H, G, 0), vec3(-H, G, 0), vec3(G, 0, H), vec3(G, 0, -H));
  for (int i = 0; i < 6; i++) { float q = abs(dot(d, e[i])); if (q > best) { next = best; best = q; } else next = max(next, q); }
  return k < 3.5 ? smoothstep(0.30 - w, 0.30 + w, best - next) : smoothstep(0.90 - w, 0.90 + w, best);
}
void main() {
  vec3 n = normalize(gl_FrontFacing ? nrm : -nrm); vec3 c = base.rgb * tint; float glow = made.w, rough = second.w; vec3 k = made.xyz;
#ifdef NET
  vec2 p = at * more.xy; float a = min(abs(fract(p.x + p.y) - 0.5), abs(fract(p.x - p.y) - 0.5));
  if (a > 0.10) discard;
#endif
  if (kind.z > 0.5) {
    vec3 d = normalize(mid + 1e-5); float w = clamp(length(fwidth(d)) * 0.7, 0.002, 0.2);
    c = mix(c, second.rgb, painted(d, kind.z, w));
  }
  float lamp = kind.w * mix(0.15, 1.0, U_misc.x); c = mix(c, vec3(1.0, 0.56, 0.15), 0.35 * lamp); glow += 1.7 * lamp;
  color = vec4(film(lit(c, rough, n, world, k, glow)), 1.0);
}
#endif
#endif

// ── The landscape ──────────────────────────────────────────────────
#ifdef S_SCENE
uniform vec4 wind;
#ifdef VERT
in vec3 aCol; in vec4 aFx; in vec4 iBase; in vec4 iMove; in float iPhase; in vec3 iTint;
out vec3 world; out vec3 nrm; out vec3 tint; out vec4 fx;
/** As `vsScene` in `things.wgsl`. */
void main() {
  mat4 m = instanceMatrix; vec3 x0 = (m * vec4(position, 1.0)).xyz; float time = wind.z, look = wind.w;
  float a = sat((wind.x - iBase.w) / 0.5) - 1.0, pop = 1.0 + a * a * a * 2.4 + a * a * 1.4;
  float rising = step(0.0001, iMove.w), age = fract(time * iMove.z + iPhase);
  float puff = mix(1.0, (age * 0.75 + 0.35) * smoothstep(1.0, 0.72, age) * smoothstep(0.0, 0.08, age), rising);
  float s = pop * (1.0 - wind.y) * puff; vec3 foot = iBase.xyz; float span = max(iMove.y, 0.001);
  float drift = (fract((foot.x + span * 0.5 + time * iMove.x) / span) * span - span * 0.5 - foot.x) * step(0.001, iMove.y);
  vec3 rel = x0 - foot, b = rel * s;
  if (look == 1.0 || look == 2.0) b = vec3(rel.x, rel.y * s, rel.z);
  if (look == 3.0) { float g = sin(time * 0.55 + iPhase * 6.2832) * 0.42; b = vec3(rel.x * cos(g) - rel.y * sin(g), rel.x * sin(g) + rel.y * cos(g), rel.z) * s; }
  float sway = aFx.y * sin(time * 1.7 + iPhase * 6.2832 + rel.y * 0.9) * s, lift = age * iMove.w * rising;
  world = foot + b + vec3(drift + sway + lift * 0.3, lift - wind.y * 1.4, 0.0);
  nrm = mat3(m) * normal; tint = look >= 2.0 ? iTint : mix(aCol, iTint, aFx.w); fx = aFx; gl_Position = project(world);
}
#else
in vec3 world; in vec3 nrm; in vec3 tint; in vec4 fx;
void main() {
  float glow = fx.x * mix(0.6, 1.8, U_misc.x);
  color = vec4(film(lit(tint * (0.85 + 0.25 * noise(world.xy * 3.0 + world.z)), 0.72, normalize(nrm), world, vec3(0.35, 0.45, 0), glow)), 1.0);
}
#endif
#endif

// ── Lim and the litter ─────────────────────────────────────────────
#ifdef S_GEL
#ifdef VERT
in vec4 rest;
out vec3 world; out vec3 nrm; out vec4 q;
void main() { world = position; nrm = normal; q = rest; gl_Position = project(world); }
#else
in vec3 world; in vec3 nrm; in vec4 q;
float heart(vec2 p0) {
  vec2 p = vec2(abs(p0.x), p0.y + 0.55); if (p.y + p.x > 1.0) return length(p - vec2(0.25, 0.75)) - 0.35355;
  vec2 a = p - vec2(0, 1), b = p - vec2(0.5 * max(p.x + p.y, 0.0)); return sqrt(min(dot(a, a), dot(b, b))) * sign(p.x - p.y);
}
float cover(float d, float e) { return smoothstep(e, -e, d); }
/** The face of `jelly.wgsl`, with plainer eyes. Color, and how much of it there is. */
vec4 face(vec3 at) {
  vec3 r = at - FACE_C.xyz; if (r.z < 0.0) return vec4(0);
  vec2 u = vec2(atan(r.x, r.z) * FACE_C.w, r.y), look = U_gaze.xy; float e = max(length(fwidth(at)) * 0.7, 0.002), love = sat(U_cheek.z);
  vec4 f = vec4(CHEEK_COL, 0);
  for (int i = 0; i < 2; i++) { vec2 b = (u - vec2((float(i) * 2.0 - 1.0) * CHEEK.x, CHEEK.y)) / CHEEK.zw; f.a = max(f.a, exp(-dot(b, b) * 1.6) * U_cheek.x * 0.85); }
  for (int i = 0; i < 2; i++) {
    float s = float(i) * 2.0 - 1.0, open = i == 0 ? U_eyes.x : U_eyes.y, smile = i == 0 ? U_eyes.z : U_eyes.w;
    vec2 c = vec2(s * EYE.x, EYE.y), o = u - c - look * vec2(0.045, 0.035);
    float w = EYE.z * (1.0 + 0.10 * max(open - 1.0, 0.0)), h = EYE.w * (1.0 + 0.16 * max(open - 1.0, 0.0)) * mix(0.86, 1.0, sat(open)); vec2 k = o / vec2(w, h);
    float shut = max(smoothstep(0.45, 0.8, smile), smoothstep(0.22, 0.10, open));
    float lid = mix(-1.0, 1.25, sat(open)) - s * k.x * U_cheek.w * 0.42;
    float eye = cover((length(k) - 1.0) * min(w, h), e) * cover((k.y - lid) * h, e) * (1.0 - shut) * (1.0 - love);
    vec3 c0 = mix(EYE_D, EYE_L, smoothstep(0.2, -0.95, k.y)); c0 = mix(c0, EYE_D * 0.35, smoothstep(0.56, 0.42, length(k + look * 0.12) / max(U_gaze.z, 0.2)));
    if (U_gaze.w > 0.01) c0 = mix(c0, mix(EYE_D * 0.6, vec3(0.98), smoothstep(-0.25, 0.25, sin(atan(k.y, k.x) + s * (length(k) * 11.0 - U_jitter.z * 7.0)))), U_gaze.w);
    float glint = max(cover((length((k - vec2(-0.30, 0.42)) / 0.33) - 1.0) * w * 0.33, e), 0.85 * cover((length((k - vec2(0.38, -0.36)) / 0.16) - 1.0) * w * 0.16, e)) * (1.0 - U_gaze.w);
    f = mix(f, vec4(mix(c0, vec3(1.6), glint), 1), eye);
    float x = o.x / w, bend = EYE.w * mix(-0.55, 0.85, smoothstep(0.35, 0.75, smile)), slope = bend * 1.7 * x / w;
    float line = max(abs(o.y - bend * (0.42 - x * x * 0.85)) / sqrt(1.0 + slope * slope) - 0.021 * (1.0 - 0.45 * x * x), (abs(x) - 0.98) * w);
    f = mix(f, vec4(EYE_D * 0.6, 1), cover(line, e) * shut * (1.0 - love));
    if (love > 0.01) { float z = 0.62 / (w * 1.25 * love * (1.0 + 0.08 * sin(U_jitter.z * 7.0))); f = mix(f, vec4(1.0, 0.13, 0.30, 1), cover(heart(o * z) / z, e)); }
    float bt = s * (i == 0 ? U_brows.x : U_brows.z), bl = i == 0 ? U_brows.y : U_brows.w; vec2 p = u - c - vec2(0, EYE.w + 0.08 + 0.05 * bl);
    p = vec2(p.x * cos(bt) + p.y * sin(bt), p.y * cos(bt) - p.x * sin(bt));
    f = mix(f, vec4(EYE_D, 1), cover(length(vec2(max(abs(p.x) - w * 0.42, 0.0), p.y + p.x * p.x * 1.4)) - 0.019, e) * sat(U_skin.x) * 0.85);
  }
  vec2 m = u - vec2(look.x * 0.03 + U_cheek.y, MOUTH.x + look.y * 0.02); float W = max(U_mouth.x * MOUTH.y, 0.012), op = U_mouth.z * MOUTH.y, mx = m.x, ww = W;
  if (MOUTH.z > 0.5 && op < 0.03 && U_mouth.y > 0.0) { mx = abs(m.x) - W * 0.5; ww = W * 0.5; }
  float nx = clamp(mx / ww, -1.0, 1.0), arc = sqrt(max(1.0 - nx * nx, 0.0)), ty = U_mouth.y * ww * 0.55 * (nx * nx - 0.5) + op * U_mouth.w * 0.4 * arc, by = ty - op * arc * (1.0 + U_mouth.w * 0.8);
  float edge = length(vec2(max(abs(mx) - ww, 0.0), m.y - clamp(m.y, by, ty))) - 0.0165 * MOUTH.w;
  vec3 mc = mix(vec3(0.23, 0.045, 0.085), vec3(0.95, 0.33, 0.40), smoothstep(0.0, -0.02, length(m - vec2(0, by + op * 0.12)) - op * 0.55) * smoothstep(0.03, 0.08, op));
  f = mix(f, vec4(mc, 1), cover(edge, e)); f.a *= smoothstep(0.0, 0.12, r.z); return f;
}
void main() {
  vec3 n = normalize(nrm), p = q.xyz, c = GEL; float glow = 0.05, gum = 1.0;
  float belly = exp(-dot((p - vec3(0, 0.3, 0.7)) * vec3(1.5, 2.4, 1.4), (p - vec3(0, 0.3, 0.7)) * vec3(1.5, 2.4, 1.4)));
  c = mix(c, vec3(1.0, 0.86, 0.70), belly * 0.35);
#ifdef CAP
  float an = atan(p.x, p.z); float cap = smoothstep(-0.02, 0.02, p.y - 1.0 + 0.1 * sin(an * 3.0 + 0.6) + 0.085 * sin(an * 5.0 + 2.0)); c = mix(c, vec3(0.34, 0.08, 0.012), cap); gum -= 0.6 * cap;
#endif
#ifdef GLOWS
  vec3 d = p - vec3(0, 1.5, 0.1); glow += 0.9 * exp(-dot(d, d) * 7.0) * (0.5 + U_misc.x);
#endif
#ifdef MINI
  float cast = sin(q.w * 2.4 + 0.9); c *= 1.0 + vec3(0.08, -0.02, -0.08) * cast;
#endif
  c = mix(c, U_tint.rgb, U_tint.w * 0.75 * smoothstep(0.35, -0.35, p.y / 1.7 - U_belly.x * 1.35 + 0.35));
  vec4 f = face(p); c = mix(c, f.rgb, f.a); gum *= 1.0 - f.a; glow *= 1.0 - f.a;
  color = vec4(film(lit(c, 0.10, n, world, vec3(1.4, 0.6, gum), glow + f.a * 0.15)), 1.0);
}
#endif
#endif

// ── See-through ────────────────────────────────────────────────────
#ifdef S_CLEAR
uniform vec4 base; uniform vec4 more; uniform vec4 wind;
#ifdef VERT
#ifdef PLANTED
in vec4 iBase; in float iPhase; in vec3 iTint;
#endif
out vec3 world; out vec3 nrm; out vec2 at; out vec3 tint; out vec2 grown;
void main() {
  mat4 m = modelMatrix;
#ifdef USE_INSTANCING
  m = m * instanceMatrix;
#endif
  tint = vec3(1); grown = vec2(0, 1);
#ifdef USE_INSTANCING_COLOR
  tint = instanceColor.rgb;
#endif
  world = (m * vec4(position, 1.0)).xyz; at = uv; nrm = mat3(m) * normal;
#ifdef PLANTED
  float s = sat((wind.x - iBase.w) / 0.5) * (1.0 - wind.y); tint = iTint; grown = vec2(iPhase, s);
#endif
  gl_Position = project(world);
}
#else
in vec3 world; in vec3 nrm; in vec2 at; in vec3 tint; in vec2 grown;
void main() {
  vec3 c = base.rgb * tint, v = normalize(cameraPosition - world), sky = U_skyMid.rgb * 0.75 + U_sunCol.rgb * 0.22; vec3 n = normalize(nrm); if (dot(n, v) < 0.0) n = -n;
  float a = base.a, d = length(at - 0.5) * 2.0, r = sat(1.0 - d), time = wind.z, k = 0.0, win = smoothstep(0.93, 0.97, dot(reflect(-v, n), normalize(U_box.xyz))); vec3 o = c;
#if KIND == 10
  float f = 0.06 + 0.94 * pow(1.0 - sat(dot(n, v)), 5.0); o = c * sky * 0.5 + win * 3.0 + f; k = sat(0.30 + f + win);
#elif KIND == 11
  k = pow(r, 1.8) * 0.8 * a;
#elif KIND == 12
  float w = noise(vec2(at.x * 9.0 + time * 0.05 + grown.x * 17.0, at.y * 1.6)); o = mix(vec3(1), U_haze.rgb, 0.5) * sky;
  k = smoothstep(0.25, 0.8, w) * smoothstep(0.0, 0.35, at.y) * (1.0 - smoothstep(0.45, 1.0, at.y)) * smoothstep(0.0, 0.08, at.x) * (1.0 - smoothstep(0.92, 1.0, at.x)) * grown.y * 0.6;
#elif KIND == 13
  k = pow(1.0 - abs(at.x - 0.5) * 2.0, 1.6) * pow(1.0 - at.y, 1.3) * grown.y * 0.7;
#elif KIND == 14
  o = base.rgb * sky * 1.1; k = smoothstep(1.0, 0.25, d + noise(at * 5.0) * 0.35) * 0.5 * a;
#elif KIND == 15
  float g = mix(0.16, 0.05, more.x); o = sky * 1.25; k = smoothstep(1.0 - g * 2.0, 1.0 - g, d) * (1.0 - smoothstep(1.0 - g * 0.6, 1.0, d)) * (1.0 - more.x) * 0.6;
#elif KIND == 16
  k = pow(r, 2.2) * U_misc.x * 0.2;
#elif KIND == 17
  float f = pow(1.0 - sat(dot(n, v)), 2.2); o = 0.6 + 0.5 * cos(vec3(0, 2, 4) + dot(n, vec3(3, 4, 2)) + time * 0.3) + win * 2.0; k = sat(f * 0.6 + 0.05 + win);
#elif KIND == 18
  float ring = smoothstep(0.62, 0.8, d) * (1.0 - smoothstep(0.86, 1.0, d)); o = c * mix(sky * 1.1, vec3(2.0), more.y); k = mix(1.0 - smoothstep(0.45, 1.0, d), ring, more.x) * a;
#elif KIND == 19
  k = exp(-5.0 * d * d) * max(1.0 - d * d, 0.0) * 0.6;
#else
  o = c * sky; k = a;
#endif
  color = vec4(film(o), k);
}
#endif
#endif

// ── What the sun sees ──────────────────────────────────────────────
#ifdef S_CAST
#ifdef VERT
void main() {
  mat4 m = modelMatrix;
#ifdef USE_INSTANCING
  m = m * instanceMatrix;
#endif
  vec4 s = mat4(U_sunView, U_sunView1, U_sunView2, U_sunView3) * m * vec4(position, 1.0);
  gl_Position = vec4(s.x * 2.0 - 1.0, 1.0 - s.y * 2.0, s.z * 2.0 - 1.0, 1.0);
}
#else
void main() { color = vec4(1); }
#endif
#endif
