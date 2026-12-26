/* Colors are authored in sRGB, lit in (approximately) linear light, then tone mapped once at the end of every shader. */
const HEAD = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform vec4 cam;
uniform vec2 res;
uniform float uTime, uGloom;
uniform vec3 uSun, uKey, uSky, uGround, uRim, uFill, uHaze;
uniform float uFade;
vec3 lin(vec3 c) {
  return c * c;
}
`;
const TONE = /* glsl */ `

float dith(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) / 255.0 - 0.5 / 255.0;
}
vec3 film(vec3 x) {
  x *= 0.62;
  return sqrt(clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0));
}
`;
const NOISE = /* glsl */ `

float h2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y);
}
float fb(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * n2(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1;
    a *= 0.5;
  }
  return s;
}
`;
const PROJ = /* glsl */ `

vec4 proj(vec3 p) {
  float w = 1.0 - p.z / cam.w;
  vec2 q = cam.xy * w + vec2(p.x, -p.y) * cam.z;
  return vec4(q.x / res.x * 2.0 - w, w - q.y / res.y * 2.0, w - 0.2, w);
}
`;
/* The creature's parts, used for its own shape and for the shadows it casts. */
const BODY = /* glsl */ `

uniform mat4 M[11];
uniform vec3 rad[11];
float blockOne(vec3 p, vec3 L, int i, float soft) {
  i = i == 0 ? 7 : i;
  mat3 T = transpose(mat3(M[i]));
  float s2 = dot(M[i][1].xyz, M[i][1].xyz);
  vec3 q = T * (p - M[i][3].xyz) / s2 / rad[i], d = normalize(T * L / s2 / rad[i]);
  float b = dot(q, d), clear_ = smoothstep(-0.5, 0.05, b);
  if (clear_ >= 1.0)
    return 1.0;
  float c = sqrt(max(0.0, dot(q, q) - b * b));
  return mix(smoothstep(1.0 - soft, 1.0 + soft, c), 1.0, clear_);
}
`;
const LAND = NOISE + /* glsl */ `

uniform vec4 uMat;

/* Something flat lying in the grass: its depth, half width, half length, and how far down it is. */

float spotted(vec2 g, float grow) {
  vec2 q = abs(g - vec2(0.0, uMat.x)) - uMat.yz * grow;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  return mix(1.0, smoothstep(-0.02, 0.10, d), uMat.w);
}
float terr(vec2 p) {
  float z = -p.y, r = length(vec2(p.x * 0.42, max(z - 0.4, 0.0)));
  float mound = -1.07 - 0.011 * r * r + 0.05 * (n2(p * 0.8) - 0.5) * smoothstep(1.0, 2.5, length(p));
  float m = smoothstep(3.6, 15.0, r);
  if (m <= 0.0)
    return mound;
  float f = -6.0 + smoothstep(10.0, 52.0, z) * 7.2 * fb(p * 0.026 + vec2(2.3, 0.7)) +
            smoothstep(52.0, 165.0, z) * 17.0 * fb(p * 0.0125 + vec2(7.1, 3.0));
  return mix(mound, f, m);
}
vec3 meadow(vec2 p) {
  float a = fb(p * 0.32), b = fb(p * 1.7 + 9.0);
  vec3 c = mix(vec3(0.22, 0.35, 0.17), vec3(0.40, 0.49, 0.24), smoothstep(0.25, 0.72, a));
  c = mix(c, vec3(0.56, 0.56, 0.32), smoothstep(0.55, 0.8, b) * 0.45);
  return mix(c, vec3(0.50, 0.45, 0.28) * (0.75 + a * 0.4), uGloom * 0.72);
}
vec3 haze(vec3 c, float d) {
  return mix(c, uHaze, 1.0 - exp(-max(0.0, d - 9.0) * 0.0088));
}
`;

/* The creature's surface is baked, so this only moves it: a full belly, stuffed cheeks, a melt into sleep, a lean, and the
 * topknot's droop. `seat` in nib.ts does the same to whatever is pinned to the body. */
const FURSHAPE = HEAD + PROJ + BODY + /* glsl */ `

uniform float uDecay, uBelly, uCheek, uCheekS, uFluff, uTuft, uMelt, uPerk, uTip, uClose, uHat, uTall, uOld;
uniform vec2 uLean;
uniform vec4 uMouth, uEyes;
const vec2 EYE = vec2(0.30, 0.167);
const vec2 BLUSH = vec2(0.475, 0.06);
/* The loose ends of an elder's rope lie on the pleats while the rope above them tips. */
float tips(vec3 p, int part) {
  if (part != 2)
    return 1.0;
  /* A hat's crown props the rope up. */
  return uHat > 0.0 ? 0.35 : 1.0 - 0.85 * smoothstep(0.08, 0.26, length(p.xz)) * smoothstep(0.34, 0.16, p.y);
}
/* A hat gathers the ends up inside its crown, and they spill over the rim. gather() in nib.ts does the same for touch.
 * How far an end has to come up rides in the fraction of its part. */
float loose_ = 0.0;
vec3 gather(vec3 p) {
  float r = length(p.xz), w = step(0.001, uHat) * smoothstep(0.02, 0.26, r) * smoothstep(0.02, 0.1, loose_);
  return vec3(p.x, p.y + loose_ * w, p.z) - vec3(p.x, 0.0, p.z) / max(r, 0.01) * 0.13 * w;
}
/* An elder's pleats are more and deeper, and laid beside the others: where this place is on them, and which way it faces. */
void aged(vec4 old, int part, inout vec3 at, inout vec4 n, inout vec3 lock) {
  if (part > 0 || uOld < 0.001)
    return;
  float swell = mix(1.0, fract(old.w) * 2.0, uOld);
  at.xz *= swell;
  lock.xz *= swell;
  n = vec4(normalize(mix(n.xyz, old.xyz, uOld)), mix(n.w, floor(old.w) / 63.0, uOld));
}
/* The sun does not reach the bottom of a crease as deep as an elder's. */
float creased(float fold, int part) {
  return part > 0 ? 1.0 : mix(1.0, smoothstep(-0.1, 1.0, fold), 0.7 * uOld);
}
vec3 live(vec3 p, int part) {
  if (part == 0) {
    vec3 m = vec3(abs(p.x), p.yz), q = p - vec3(0.0, -0.5, 0.78);
    p.z += uBelly * exp(-dot(q, q) * 2.4);
    if (uCheek > 0.001) {
      q = m - vec3(0.57, 0.045, 0.68);
      float w = exp(-dot(q, q) * 13.0) * smoothstep(0.18, 0.42, m.x) * uCheek * (0.95 + 0.05 * sign(p.x) * uCheekS);
      p += vec3(sign(p.x) * 0.15, 0.02, 0.22) * w;
    }
    p.y *= p.y > 0.0 ? uTall : 1.0;
    float h = clamp((p.y + 1.0) * 0.5, 0.0, 1.3);
    p.xz *= 1.0 + uMelt * (0.5 * pow(1.0 - min(1.0, h), 1.4));
    p.y = -1.0 + (p.y + 1.0) * (1.0 - 0.4 * uMelt);
    p.xz += uLean * h * h * 0.3;
  } else if (part == 1 || part == 2) {
    vec3 q0 = p;
    if (part == 2)
      p = gather(p);
    float wilt = max(0.0, -uPerk), h = max(0.0, p.y);
    p.y *= 1.0 + 0.16 * max(0.0, uPerk) + 0.22 * wilt;
    p.xz *= 1.0 - 0.07 * max(0.0, uPerk);
    float a = (uTip * 0.85 + wilt * 1.5) * smoothstep(-0.02 + uHat, 0.30 + uHat, h) * tips(q0, part);
    float c = cos(a), s = sin(a);
    p.xy = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    p.z += wilt * h * 0.45;
  }
  return p;
}
/* How much of the soft light held up to the face at night falls here. It fades out before the edges, which the moon keeps. */
float lamp(vec3 q, vec3 n, int part) {
  if (part != 0)
    return 0.0;
  vec3 d = (q - vec3(0.0, -0.05, 0.88)) * vec3(1.0, 0.85, 1.0);
  return exp(-dot(d, d) * 1.7) * smoothstep(0.1, 0.85, n.z);
}
/* An arm's upper end takes the body's own slope, so the two are one piece of cloth. */
vec3 joined(vec3 n, vec3 p, vec3 at, int part) {
  if (part != 3 && part != 4)
    return n;
  return normalize(mix(n, normalize((at - M[7][3].xyz) * vec3(1.0, 0.8, 1.0)), smoothstep(-0.15, 0.75, p.y) * 0.85));
}
vec3 liveN(vec3 n, vec3 p, int part) {
  if (part == 0) {
    n = vec3(n.x / (1.0 + 0.3 * uMelt), n.y / (p.y > 0.0 ? uTall : 1.0) / (1.0 - 0.4 * uMelt), n.z / (1.0 + 0.3 * uMelt));
    if (uCheek > 0.001) {
      vec3 q = vec3(abs(p.x), p.yz) - vec3(0.57, 0.045, 0.68);
      n += vec3(sign(p.x) * q.x, q.y, 0.0) * exp(-dot(q, q) * 13.0) * smoothstep(0.18, 0.42, abs(p.x)) * uCheek * 4.6;
    }
  } else if (part == 1 || part == 2) {
    float a = (uTip * 0.85 + max(0.0, -uPerk) * 1.5) * smoothstep(-0.02 + uHat, 0.30 + uHat, p.y) * tips(p, part), c = cos(a), s = sin(a);
    n.xy = vec2(c * n.x - s * n.y, s * n.x + c * n.y);
  }
  return normalize(n);
}
float castOn(vec3 p, int self) {
  float s = 1.0;
  for (int i = 0; i < 5; i++)
    if (i != self && !(self == 2 && i == 1) && !(self == 1 && i == 2))
      s *= mix(1.0, blockOne(p, uSun, i, 0.3), i == 0 ? 0.9 : 0.6);
  return s;
}
/* The grass below darkens it, a crease is deep, and an arm or foot presses into the pile it rests on. */
float ao(vec3 p, vec3 n, float fold, int part) {
  float a = mix(1.0, 0.46, smoothstep(-0.45, -1.10, p.y) * (0.6 - 0.4 * n.y));
  /* The gaps between a rope's rolls stay warm. */
  a *= mix(part == 2 ? 0.62 : 0.34, 1.0, smoothstep(0.0, part == 0 ? 0.62 + 0.33 * uOld : 0.62, fold));
  if (part == 0)
    for (int i = 3; i < 7; i++) {
      vec3 q = transpose(mat3(M[i])) * (p - M[i][3].xyz) / dot(M[i][1].xyz, M[i][1].xyz) / rad[i];
      a *= mix(1.0, 0.56, smoothstep(1.55, 0.95, length(q)) * (i < 5 ? smoothstep(0.35, -0.5, q.y) : 1.0));
    }
  return a;
}
`;
const FURLIT = TONE + /* glsl */ `

uniform float uDecay;
vec3 sick(vec3 c) {
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  return mix(c, mix(vec3(l), vec3(0.60, 0.52, 0.45) * (0.42 + l), 0.8) * 0.92, uDecay * 0.88);
}
vec3 amb(vec3 n) {
  return mix(uGround, uSky, n.y * 0.5 + 0.5);
}
`;

export const FUR = [FURSHAPE + /* glsl */ `
layout(location = 0) in vec2 aV;
layout(location = 1) in vec4 aAt;
layout(location = 2) in vec4 aRnd;
layout(location = 3) in vec4 aA;
layout(location = 4) in vec4 aB;
layout(location = 5) in float aT;
layout(location = 6) in vec3 aLock;
layout(location = 7) in vec4 aN;
layout(location = 8) in vec4 aComb;
layout(location = 9) in vec4 aOld;
uniform vec4 brush[8];
uniform vec4 brushV[8];
uniform vec3 uSway;
uniform float uWidth, uBlush, uWrap;
/* Across the scarf's width, 0 in the middle and 1 at an edge. lies() and wide() in wear.ts lay the cloth itself. */
float wrapped(vec3 p) {
  float front = p.z / max(length(p.xz), 1e-3), y = 0.06 - 0.42 * smoothstep(-0.05, 1.0, front), h = 0.105 + 0.035 * smoothstep(0.0, 0.9, front);
  y = y < 0.0 ? pow(1.0 + y, 1.16) - 1.0 : y;
  return (p.y - y) / h;
}
out vec3 vC, vN, vT, vP;
out float vt, vS, vL, vG, vV, vA, vF;
flat out float vI;

/* length, width, curl, droop */

const vec4 K[6] = vec4[6](vec4(0.094, 0.0100, 0.002, 0.80), vec4(0.096, 0.0104, 0.003, 0.76),
                          vec4(0.098, 0.0094, 0.001, 0.88), vec4(0.096, 0.0100, 0.008, 0.76),
                          vec4(0.092, 0.0098, 0.001, 0.90), vec4(0.098, 0.0100, 0.004, 0.78));
void main() {
  int part = int(aAt.w + 0.5);
  loose_ = max(0.0, aAt.w - float(part));
  vec3 at = aAt.xyz, lock_ = aLock;
  vec4 fold_n = aN;
  aged(aOld, part, at, fold_n, lock_);
  vec3 q0 = at;
  bool fade = aT > 5e4;
  float g = uTime - (fade ? aT - 1e5 : aT);
  bool on = g > 0.0;
  vec4 cc = on ? aB : aA;
  int kind = int(cc.a * 255.0 + 0.5);
  vec4 k = K[kind];
  float grow = on ? min(1.0, g * 1.7) : 1.0;
  grow = on && !fade
             ? mix(0.35, 1.0, 1.0 - pow(1.0 - grow, 3.0)) + sin(min(1.0, g * 1.2) * 9.4) * 0.26 * (1.0 - min(1.0, g * 1.2))
             : 1.0;
  bool guard = aRnd.w > 0.955;
  float L = k.x * aComb.w * (guard ? 1.2 + aRnd.x * 0.4 : 0.62 + aRnd.x * 0.5) * grow * uFluff;
  float near = 0.0, pinkc = 0.0, rim = 0.0, parted = 0.0, calm = 0.0;
  vec3 comb = aComb.xyz;
  if (part == 0) {
    vec2 m = vec2(abs(q0.x), q0.y);
    float front = step(0.0, q0.z), b = distance(m * vec2(1.0, 1.08), BLUSH * vec2(1.0, 1.08));
    vec2 eye = m - EYE - vec2(uEyes.x * sign(q0.x), uEyes.y), gape = (q0.xy - uMouth.xy) / max(uMouth.zw, vec2(0.02));
    float e = length(eye / uEyes.zw), mo = length(gape);
    near = front * max(smoothstep(3.6, 1.2, e), smoothstep(0.42, 0.12, length((q0.xy - vec2(0.0, 0.112)) * vec2(0.8, 1.2))));
    /* The face is the shortest pile, so it never hides what it says. */
    L *= mix(1.0, 0.42, near) * mix(1.0, 0.74, front * smoothstep(0.85, 0.5, length((q0.xy - vec2(0.0, -0.04)) * vec2(1.0, 0.95))));
    /* The belly's is longer and lies flatter, so it reads as nap and not as dashes. */
    float nap = front * smoothstep(-0.12, -0.35, q0.y) * smoothstep(0.75, 0.5, abs(q0.x));
    L *= 1.0 + 0.5 * nap;
    calm = nap;
    /* When it is unwell its coat grows long, but not over its feet. */
    L *= 1.0 - 0.8 * min(1.0, uDecay * 1.4) * step(-0.3, q0.z) * smoothstep(-0.42, -0.74, q0.y);
    /* The pile is rooted right up to the eyes and the open mouth and parts around them, so no skin shows. */
    float open_ = smoothstep(0.02, 0.06, uMouth.w), seen = 1.0 - smoothstep(0.75, 1.0, uClose);
    L *= 1.0 - front * max(smoothstep(0.86, 0.72, e) * seen, smoothstep(0.94, 0.86, mo) * open_);
    float round_ = front * smoothstep(1.75, 0.95, e) * seen, lip = front * smoothstep(1.35, 0.95, mo) * open_;
    comb = normalize(mix(comb, vec3(normalize(eye / uEyes.zw + 1e-4) * vec2(sign(q0.x), 1.0), 0.0), round_ * 0.92));
    comb = normalize(mix(comb, vec3(normalize(gape + 1e-4), 0.0), lip * 0.85));
    parted = max(round_, lip);
    L *= mix(1.0, 0.7, smoothstep(-0.72, -0.97, q0.y)) * mix(1.0, 0.5, smoothstep(0.70, 0.98, q0.y)) * mix(0.72 - 0.34 * uOld, 1.0, fold_n.w);
    pinkc = front * smoothstep(0.150, 0.088, b + (aRnd.x - 0.5) * 0.030) * (0.66 + 0.22 * uBlush);
    rim = front * smoothstep(1.35, 0.9, e) * seen;
  } else if (part < 3)
    L *= mix(0.8, 1.0, fold_n.w) * (guard ? mix(1.0, uTuft, 0.6) : mix(1.0, uTuft, aRnd.y * aRnd.y));
  float band = part == 0 && uWrap > 0.5 ? wrapped(q0) : 9.0;
  L *= mix(0.1, 1.0, band > 0.0 ? smoothstep(0.75, 1.15, band) : smoothstep(-0.55, -0.95, band));
  /* A sole is a smooth pad, and the pile thins into it. */
  float pad = part > 4 ? smoothstep(-0.55, 0.1, q0.y) : 1.0;
  L *= pad;
  L *= 1.0 + uDecay * (guard ? 0.75 : 0.22) * (part == 0 ? smoothstep(-0.95, -0.55, q0.y) : 1.0);
  mat3 R = mat3(M[part]);
  float sc = length(R[1]);
  vec3 rr = part > 2 ? rad[part] : vec3(1.0), q = live(q0 * rr, part), n0 = part > 2 ? fold_n.xyz / rr : liveN(fold_n.xyz, q0, part);
  vec3 base = (M[part] * vec4(q, 1.0)).xyz, n = joined(normalize(R * n0), q0, base, part);
  /* Seen edge on, the pile stands up longer, finer and looser, which is what makes an outline soft. */
  float edge = pow(1.0 - abs(dot(n, normalize(vec3(0.0, 0.0, cam.w) - base))), 2.2) * (part > 4 ? 0.35 : part > 0 && part < 3 ? 0.5 : 1.0);
  L *= smoothstep(0.02, 0.2, sc) * mix(1.0, sc, 0.65) * (1.0 + edge * (0.1 + 0.5 * aRnd.x * aRnd.x)) * (guard ? 1.0 - edge * 0.25 : 1.0);
  vec3 dn = normalize(R * (liveN(comb, q0, part) * rr));
  vec3 tang = dn - n * dot(dn, n);
  tang /= max(length(tang), 0.2);
  float dr = min(0.95, k.w + uDecay * 0.3 + near * 0.18) * (1.0 - edge * 0.1);
  vec3 a1 = normalize(cross(n, vec3(0.31, 0.9, 0.2))), a2 = cross(n, a1);
  vec3 f = normalize(n * (1.0 - dr * 0.55) * (part == 0 ? mix(1.0 - 0.6 * uOld, 1.0, fold_n.w * fold_n.w) : 1.0) + tang * dr +
                     (a1 * (aRnd.y - 0.5) + a2 * (aRnd.z - 0.5)) * mix(mix(part == 0 ? 0.62 - 0.3 * uOld : 0.62, 0.36, near), 0.16, max(parted, calm * 0.75)) * (1.0 + uDecay * 0.9 * (1.0 - parted)));
  /* A turn combs the pile over. It never pulls it out from the body, where it would thin to streaks. */
  vec3 swing = uSway - n * max(0.0, dot(uSway, n)) * 0.86;
  vec3 bend = vec3(0.0, -1.0, 0.0) * (0.06 + dr * 0.18) * L + swing * (0.5 + aRnd.x * 0.6) * min(1.0, L * 6.0);
  float gust =
      sin(uTime * 1.25 + base.x * 2.2 - base.y * 1.1) + 0.5 * sin(uTime * 2.9 + base.x * 5.0 + base.y * 4.0);
  bend += vec3(gust, 0.0, cos(uTime * 1.1 + base.y * 3.0)) * L * 0.05;
  for (int i = 0; i < 8; i++) {
    if (brush[i].w > 0.01) {
      vec3 z = base - brush[i].xyz;
      float w = exp(-dot(z, z) * 13.0) * brush[i].w;
      bend += (brushV[i].xyz - n * 0.05) * w * min(1.0, L * 9.0);
    }
  }
  float mx = L * 1.2, bl = length(bend);
  if (bl > mx)
    bend *= mx / bl;

  /* Tips gather into locks. */

  vec3 cb = (M[part] * vec4(live(lock_ * rr, part), 1.0)).xyz;
  vec3 pull = cb - base;
  pull -= n * dot(pull, n);
  float cl = min(0.8, mix(0.26, 0.08, near) + uDecay * 0.42) * (1.0 - parted) * (guard ? 0.5 : 1.0) * (1.0 - edge * 0.75);
  float t = aV.x, t2 = min(1.0, t + 0.14), ph = aRnd.w * 6.28, cw = k.z * (0.6 + aRnd.x * 0.7);
#define AT(q)                                                   \
  base + f * L * (q) + bend*(q) * (q) + pull * cl * (q) * (q) + \
      (a1 * cos((q) * 10.0 + ph) + a2 * sin((q) * 10.0 + ph) - a1 * cos(ph) - a2 * sin(ph)) * cw*(q)
  vec3 p = AT(t), p2 = AT(t2);
  if (t > 0.95)
    p2 = p + (p - (AT(0.8)));
  vec3 T = normalize(p2 - p + 1e-6), V = normalize(vec3(0.0, 0.0, cam.w) - p),
       side = normalize(cross(T, V) + 1e-6);
  float w = k.y * uWidth * sc * (part == 2 ? 1.35 : part == 0 ? 1.0 + 0.25 * uOld * (1.0 - edge) : 1.0) * (1.0 - t * t * 0.45) * (0.75 + aRnd.y * 0.5) * (guard ? 0.66 : 1.0) * mix(1.0, 0.62, near) * (1.0 - edge * 0.5);
  w = max(w * mix(0.4, 1.0, pad), 0.55 / cam.z);
  p += side * aV.y * w * step(0.001, L);
  gl_Position = proj(p);
  if (fade && on)
    cc.rgb = mix(aA.rgb, aB.rgb, min(1.0, g * 1.2));
  /* The wet edge of a new dye is its strongest. */
  float wet = on && !fade ? 1.0 - smoothstep(0.0, 0.9, g) : 0.0;
  vec3 c = cc.rgb * (0.94 + 0.055 * calm + aRnd.z * 0.11 * (1.0 - max(calm, part == 0 ? 0.6 * uOld : 0.0))) * (1.0 + wet * 0.35);
  c = mix(c, vec3(0.96, 0.43, 0.38), pinkc);
  c *= 1.0 - 0.2 * rim;
  /* A crease holds more dye than a ridge. */
  c = mix(c * c * 1.02, c, mix(part == 2 ? 0.72 : 0.35 + 0.08 * uOld, 1.0, fold_n.w));
  vC = c;
  vN = n;
  vT = T;
  vP = p;
  vt = t;
  vV = max(max(near, calm), part == 0 ? uOld : 0.0);
  vA = aV.y;
  vI = aRnd.x * 91.0 + aRnd.y * 37.0;
  vS = kind == 2 || kind == 4 ? 0.8 : 0.5;
  vL = castOn(base + n * 0.05, part) * creased(fold_n.w, part);
  vG = ao(base, n, fold_n.w, part) * (guard ? 1.1 - 0.1 * uOld : 1.0);
  vG *= mix(0.55, 1.0, smoothstep(0.9, 1.5, -band) + step(-0.9, band));
  vF = lamp(at, n, part);
}
`, HEAD + /* glsl */ `
in vec3 vC, vN, vT, vP;
in float vt, vS, vL, vG, vV, vA, vF;
flat in float vI;
out vec4 o;
` + FURLIT + /* glsl */ `

void main() {
  /* Every ribbon is a tuft of four fine hairs, each with its own length, so the pile is four times as dense as it is drawn. */
  float x = (vA * 0.5 + 0.5) * 4.0, id = floor(clamp(x, 0.0, 3.99)), r1 = fract(sin(id * 12.99 + vI) * 437.58), r2 = fract(r1 * 57.31);
  float along = vt / (0.62 + 0.38 * r1), half_ = 0.52 * sqrt(max(0.0, 1.0 - along * along * 0.96));
  float px = fwidth(x), a = clamp((half_ - abs(x - id - 0.5 - (r2 - 0.5) * 0.3 * vt)) / max(px, 0.02) + 0.5, 0.0, 1.0) * step(along, 1.0);
  a = mix(a, max(a, 0.75), smoothstep(0.35, 0.0, vt));
  vec3 v = normalize(vec3(0.0, 0.0, cam.w) - vP), n = normalize(vN);
  float rim_ = 1.0 - abs(dot(n, v));
  a *= 1.0 - smoothstep(0.55, 1.0, rim_) * vt * vt * 0.7;
  if (a < 0.08)
    discard;
  vec3 T = normalize(vT), c = lin(sick(vC * (0.95 + 0.10 * r2)));
  float wrap = clamp(dot(n, uSun) * 0.62 + 0.38, 0.0, 1.0);
  wrap *= mix(1.0, wrap, 0.7);
  float tl = sqrt(max(0.0, 1.0 - pow(dot(T, uSun), 2.0)));
  float depth = mix(mix(0.76, 0.92, vV), 1.0, smoothstep(0.0, 0.8, vt));
  vec3 col = c *
             (uKey * wrap * (0.55 + 0.45 * tl) * mix(0.30, 1.0, vL) * mix(0.72, 1.0, vG) +
              amb(normalize(n + vec3(0.0, 0.25, 0.0))) * 0.68 * vG + uFill * vF * vG) *
             depth;
  vec3 h = normalize(uSun + v);
  float th = dot(T, h), s1 = pow(max(0.0, 1.0 - pow(th + 0.10, 2.0)), 60.0),
        s2 = pow(max(0.0, 1.0 - pow(th - 0.14, 2.0)), 14.0);
  col += uKey * (s1 * 0.045 * vS + s2 * 0.13 * c) * wrap * vL * vG * vt * (1.0 - uDecay * 0.9);
  float edge = pow(1.0 - max(0.0, dot(n, v)), 2.6);
  vec3 back = normalize(vec3(uSun.x * 1.5, 0.40, -0.35));
  col += c * uGround * max(0.0, -n.y) * 0.55 * vG;
  /* Light passes through the ends of the pile, so its outline glows in its own color. */
  col += (uRim * (0.07 + c * 1.35) * pow(max(0.0, dot(n, back) * 0.6 + 0.45), 1.5) * 1.6 + (uSky * 0.55 + uKey * vec3(1.0, 0.68, 0.36)) * (c * 1.35 + c.r * vec3(0.16, 0.12, 0.07))) *
         edge * mix(0.35, 1.0, vt) * vG * (1.0 - uDecay * 0.5);
  /* Light that has been through the pile comes out warm. */
  o = vec4(film(col * vec3(1.07, 0.93, 0.87)), a);
}
`] as const;

export const SKIN = [FURSHAPE + /* glsl */ `
layout(location = 0) in vec4 aAt;
layout(location = 1) in vec4 aA;
layout(location = 2) in vec4 aB;
layout(location = 3) in float aT;
layout(location = 4) in vec4 aN;
layout(location = 5) in vec4 aOld;
out vec3 vC, vN, vP;
out float vG, vL, vF;
out vec3 vQ;
void main() {
  int part = int(aAt.w + 0.5);
  loose_ = max(0.0, aAt.w - float(part));
  vec3 at = aAt.xyz, lock_ = at;
  vec4 fold_n = aN;
  aged(aOld, part, at, fold_n, lock_);
  float g = clamp((uTime - aT) * 2.0, 0.0, 1.0);
  g = aT > 5e4 ? clamp(uTime - (aT - 1e5), 0.0, 1.0) : g;
  vC = mix(aA.rgb, aB.rgb, g);
  vec3 rr = part > 2 ? rad[part] : vec3(1.0);
  vN = normalize(mat3(M[part]) * (part > 2 ? fold_n.xyz / rr : liveN(fold_n.xyz, at, part)));
  vec3 p = (M[part] * vec4(live(at * rr, part), 1.0)).xyz;
  p -= vN * 0.006;
  vN = joined(vN, at, p, part);
  vP = p;
  vQ = vec3(at) + vec3(0.0, 0.0, part == 0 ? 0.0 : -9.0);
  vL = castOn(p + vN * 0.03, part) * creased(fold_n.w, part);
  vG = ao(p, vN, fold_n.w, part);
  vF = lamp(at, vN, part);
  gl_Position = proj(p);
}
`,
HEAD + /* glsl */ `
in vec3 vC, vN, vP, vQ;
in float vG, vL, vF;
uniform float uBlush;
out vec4 o;
` + FURLIT + /* glsl */ `

void main() {
  vec3 n = normalize(vN), c = vC * mix(0.86, 0.95, step(0.0, vQ.z));
  float pink = step(0.0, vQ.z) * smoothstep(0.155, 0.085, distance(vec2(abs(vQ.x), vQ.y) * vec2(1.0, 1.08), vec2(0.475, 0.059)));
  c = mix(c, vec3(0.93, 0.40, 0.35), pink * 0.7);
  c = lin(sick(c));
  float k = clamp(dot(n, uSun) * 0.62 + 0.38, 0.0, 1.0);
  vec3 col = c * (uKey * k * k * mix(0.30, 1.0, vL) * mix(0.6, 1.0, vG) + amb(n) * 0.62 * vG + uFill * vF * vG);
  /* Bare skin on a limb takes the same bounce and rim as the pile beside it. */
  if (vQ.z < -5.0) {
    vec3 v = normalize(vec3(0.0, 0.0, cam.w) - vP);
    col += c * (uGround * max(0.0, -n.y) * 0.55 + (uSky * 0.55 + uKey * vec3(1.0, 0.68, 0.36)) * pow(1.0 - max(0.0, dot(n, v)), 2.6) * 0.8) * vG;
  }
  o = vec4(film(col * vec3(1.07, 0.93, 0.87)) * uFade, uFade);
}
`] as const;

/* Two glossy beads. They show their whites only when it looks a long way round. */
export const EYE = [HEAD + PROJ + BODY + /* glsl */ `
layout(location = 0) in vec3 aDir;
uniform int uPart;
out vec3 vL, vN, vP;
void main() {
  vL = aDir;
  vN = normalize(mat3(M[uPart]) * (aDir / rad[uPart]));
  vP = (M[uPart] * vec4(aDir * rad[uPart], 1.0)).xyz;
  gl_Position = proj(vP);
}
`,
HEAD + /* glsl */ `
in vec3 vL, vN, vP;
uniform float uSide, uTilt, uWet, uHeart, uClose;
uniform vec2 uGaze;
out vec4 o;
` + FURLIT + /* glsl */ `

void main() {
  vec3 v = normalize(vec3(0.0, 0.0, cam.w) - vP), n = normalize(vN), l = normalize(vL);
  float x = l.x * uSide, y = l.y;
  /* A lid is the pile above it leaning over: outside corners when it is sad, inside when it is up to something. */
  float top = uTilt > 0.0 ? 1.15 - uTilt * (0.62 + 0.62 * x) : 1.15 + uTilt * (0.55 - 0.62 * x);
  float round_ = smoothstep(0.75, 1.15, abs(uGaze.x));
  vec2 c0 = vec2(clamp(uGaze.x, -1.3, 1.3) * 0.29, uGaze.y * 0.2) * round_;
  float d = length(l.xy - c0), r = mix(1.4, 0.76, round_), aw = fwidth(d) * 1.2;
  vec3 dark = mix(vec3(0.050, 0.026, 0.020), vec3(0.165, 0.080, 0.048), smoothstep(0.35, -0.95, y) * 0.8);
  vec3 c = mix(lin(vec3(0.97, 0.94, 0.89)) * mix(1.0, 0.55, smoothstep(0.72, 0.98, length(l.xy))), dark * dark * 3.4, 1.0 - smoothstep(r - aw, r + aw, d));
  if (uHeart > 0.01) {
    vec2 h = l.xy * 1.12 / max(0.01, uHeart);
    h.y += 0.06;
    float s = pow(dot(h, h) - 0.42, 3.0) - h.x * h.x * h.y * h.y * h.y * 1.3;
    c = mix(c, vec3(0.92, 0.05, 0.12), smoothstep(0.01, -0.01, s));
  }
  c *= uKey * clamp(dot(n, uSun) * 0.5 + 0.5, 0.0, 1.0) * 0.8 + amb(n) * 0.8 + uFill;
  c *= mix(0.35, 1.0, smoothstep(0.0, 0.42, top - y));

  /* Reflections: a soft window of sky, one round light, and a low bounce off the cheek. */
  vec3 rf = reflect(-v, n);
  c += uSky * smoothstep(0.05, 0.9, rf.y) * 0.045 + uSky * pow(1.0 - max(0.0, dot(n, v)), 4.0) * 0.16;
  float open_ = 1.0 - uClose, a = distance(l.xy, vec2(-0.24, 0.42)), b = distance(l.xy, vec2(0.30, -0.44));
  c += (smoothstep(0.255, 0.205, a) * (uKey * 0.7 + uSky * 0.7 + 0.35) + smoothstep(0.20, 0.03, b) * (0.09 + uWet * 0.35) * (uSky + uKey * 0.4 + 0.1)) * open_;
  c += uWet * smoothstep(-0.55, -0.9, y) * 0.35 * (uSky + 0.2);
  /* The lid is a soft fold of the face, with a dark thread along its edge. */
  float la = fwidth(y - top) + 0.01, lid = smoothstep(-la, la, y - top), edge = smoothstep(0.17, 0.10, y - top);
  if (lid > 0.0) {
    vec3 fold = lin(sick(mix(vec3(0.93, 0.70, 0.52), vec3(0.15, 0.07, 0.05), edge)));
    fold *= uKey * pow(clamp(dot(n, uSun) * 0.62 + 0.38, 0.0, 1.0), 1.7) * 0.85 + amb(n) * 0.6 + uFill;
    c = mix(c, fold, lid);
  }
  o = vec4(film(c) * uFade, uFade);
}
`] as const;

export const FACE = [FURSHAPE + /* glsl */ `
layout(location = 0) in vec4 aAt;
layout(location = 1) in vec4 aN;
out vec2 vU;
out vec3 vN;
void main() {
  vec3 n = liveN(aN.xyz, aAt.xyz, 0);
  vN = normalize(mat3(M[0]) * n);
  vec3 p = (M[0] * vec4(live(aAt.xyz, 0) + n * 0.022, 1.0)).xyz;
  vU = vec2(aAt.w * 0.5 + 0.5, 0.5 - aN.w * 0.5);
  gl_Position = proj(p);
  gl_Position.z -= 0.012 * gl_Position.w;
}
`,
HEAD + /* glsl */ `
in vec2 vU;
in vec3 vN;
uniform sampler2D uTex;
out vec4 o;
` + TONE + /* glsl */ `
void main() {
  vec4 c = texture(uTex, vU);
  if (c.a < 0.004)
    discard;
  vec3 n = normalize(vN);
  float k = clamp(dot(n, uSun) * 0.5 + 0.5, 0.0, 1.0);
  vec3 q = c.rgb / c.a;
  q = film(lin(q) * (uKey * k + mix(uGround, uSky, n.y * 0.5 + 0.5) * 0.7));
  o = vec4(q * c.a, c.a) * uFade;
}
`] as const;

/* ---------- The meadow ---------- */
export const SKY = [/* glsl */ `#version 300 es
layout(location = 0) in vec2 aV;
out vec2 vU;
void main() {
  vU = aV;
  gl_Position = vec4(aV, 0.99999, 1.0);
}
`, HEAD + /* glsl */ `
in vec2 vU;
out vec4 o;
uniform vec3 uTop, uMid, uLow, uCloud, uCloudDark;
uniform vec4 uOrb;
uniform float uStars, uCover;
` + TONE + NOISE + /* glsl */ `

/* A cloud is a level floor with towers of puffs on it: big ones in the middle, small ones on top, all torn at
 * the edges. Returns height; g is the slope. */

float heap(vec2 q, out vec2 g) {
  float best = -2.0;
  g = vec2(0.0);
  float e1 = fb(q * 3.1 + 3.0) - 0.48, e2 = fb(q * 3.1 + 17.0) - 0.48, e3 = fb(q * 9.0 + 5.0) - 0.48,
        e4 = fb(q * 9.0 + 31.0) - 0.48;
  vec2 w = q + vec2(e1, e2) * 0.15 + vec2(e3, e4) * 0.075;
  for (int i = 0; i < 9; i++) {
    float f = float(i), r1 = h2(vec2(f, 3.7)), r2 = h2(vec2(f, 9.1)), r3 = h2(vec2(f, 14.3));
    bool small = i > 4;
    float S = small ? 0.13 + 0.10 * r2 : 0.30 + 0.17 * r2;
    vec2 c = vec2(
        mod(f * (small ? 2.9 : 2.17) + r1 * 1.5 + uTime * (small ? 0.003 : 0.005 + 0.003 * r2), 12.0) - 6.0,
        small ? 0.62 + r3 * 0.42 : 0.98 + fract(f * 0.618 + 0.31) * 1.35);
    vec2 d = (w - c) / S;
    if (abs(d.x) > 2.7 || d.y > 2.6 || d.y < -1.0)
      continue;
    float hs = 0.0;
    vec2 gs = vec2(0.0);
    float peak = (r3 - 0.5) * 1.3;
    for (int j = 0; j < 17; j++) {
      float t = float(j) / 16.0 * 2.0 - 1.0, k = h2(vec2(f * 7.0 + float(j), r3 * 31.0)),
            k2 = h2(vec2(float(j) * 3.1, f + r1 * 9.0));
      float env = max(0.0, 1.0 - pow(abs(t - peak * 0.4) / 1.25, 1.7));
      float up = float(j % 3) * 0.5;
      float R = (0.30 + 0.30 * k) * (0.42 + 0.58 * env) * (1.0 - up * 0.34);
      vec2 o = vec2(t * 1.75 + (k2 - 0.5) * 0.4, R * 0.55 + up * env * (0.40 + 0.50 * k2));
      vec2 z = (d - o) / R;
      float hh = 1.0 - dot(z, z);
      if (hh > -1.4) {
        float m = exp(4.2 * hh);
        hs += m;
        gs += m * z;
      }
    }
    if (hs > 0.0) {
      float v = log(hs) / 4.2 - smoothstep(0.10, -0.20, d.y + (e3 + e4) * 0.4) * 1.5;
      if (v > best) {
        best = v;
        g = gs / hs;
        g.y -= smoothstep(0.55, -0.05, d.y) * 0.9;
      }
    }
  }
  return best;
}

/* A mountain range as a height profile with ribs running down from the crest. Returns coverage; lit is how
 * much sun its slope gets. */

float ridge(vec2 q, float seed, float base, float amp, float fr, out float lit, out float dep) {
  float x = q.x * fr + seed, a = fb(vec2(x, seed)) * 0.62 +
                                 (1.0 - abs(2.0 * n2(vec2(x * 1.7, seed + 4.0)) - 1.0)) * 0.26 +
                                 fb(vec2(x * 5.0, seed + 8.0)) * 0.12;
  float h = base + amp * (a - 0.32), px = 1.5 / cam.z;
  dep = (h - q.y) / max(amp, 0.01);
  vec2 s = vec2(q.x * fr * 3.2 + dep * 0.55 * sin(x * 2.1 + seed), dep * 1.1 + seed);
  float r0 = fb(s) + 0.5 * fb(s * 2.7 + 3.0),
        r1 = fb(s + vec2(0.09, -0.03)) + 0.5 * fb(s * 2.7 + 3.0 + vec2(0.20, -0.06));
  float slope = (fb(vec2(x + 0.12, seed)) - fb(vec2(x - 0.12, seed))) * 2.4;
  lit = clamp(0.5 + (r1 - r0) * 2.6 * -sign(uSun.x) * -1.0 - slope * sign(-uSun.x) * -0.8, 0.0, 1.0);
  return smoothstep(-px, px, h - q.y);
}
void main() {
  vec2 px = vec2(vU.x * 0.5 + 0.5, 0.5 - vU.y * 0.5) * res, q = (px - cam.xy) / cam.z * vec2(1.0, -1.0);
  float y = q.y;
  vec3 rd = normalize(vec3(q, -cam.w));
  float h = clamp(y / 3.2, 0.0, 1.0);
  vec3 c = mix(lin(uLow), lin(uMid), smoothstep(0.0, 0.42, h));
  c = mix(c, lin(uTop), smoothstep(0.25, 1.0, h));
  vec2 s = q - uOrb.xy;
  float sd = length(s);
  vec3 glow = uKey + uRim;
  c += glow * (exp(-sd * 1.3) * 0.16 + exp(-sd * 0.42) * 0.07) * (1.0 - uGloom * 0.8) * uOrb.w;
  if (uStars > 0.01) {
    vec2 g = q * 13.0;
    vec2 id = floor(g);
    float r = h2(id);
    vec2 f = fract(g) - 0.5 - (vec2(h2(id + 7.0), h2(id + 3.0)) - 0.5) * 0.7;
    float tw = 0.65 + 0.35 * sin(uTime * (1.0 + r * 2.0) + r * 40.0);
    c += vec3(0.8, 0.88, 1.0) * smoothstep(0.055 * (0.4 + r), 0.0, length(f)) * step(0.62, r) * tw * uStars *
         smoothstep(0.1, 0.9, h) * (r * r);
  }
  if (uOrb.z > 0.0) {
    float m = smoothstep(uOrb.z + 0.012, uOrb.z - 0.012, sd);
    float cr = fb(s * 9.0 + 4.0) * 0.35;
    c = mix(c, vec3(0.92, 0.90, 0.80) * (1.0 - cr) * 1.15, m * (1.0 - uGloom));
  }

  /* Clouds on a high plane, lit from the sun's side. */

  float ci = fb(vec2(q.x * 0.55 + q.y * 0.35 + uTime * 0.003, q.y * 1.9 - q.x * 0.25) + 4.0);
  c = mix(c, lin(uCloud), smoothstep(0.50, 0.86, ci) * 0.34 * smoothstep(0.4, 1.4, y));
  vec2 g;
  float d = heap(q, g), a = smoothstep(-0.12, 0.42, d + (fb(q * 15.0) - 0.48) * 0.35);
  if (a > 0.0) {
    vec3 n = normalize(vec3(g * 0.95, 0.62));
    float det = fb(q * 6.5 + 20.0) - 0.48;
    vec3 sl = normalize(vec3(normalize(uOrb.xy - q + vec2(0.0, 0.9)) * 0.9, 0.55));
    float li = clamp(dot(n, sl) * 0.58 + 0.44 + det * 0.42, 0.0, 1.0);
    li *= mix(0.66, 1.0, smoothstep(-1.2, 0.25, g.y + det * 0.7));
    vec3 cc = mix(mix(lin(uCloudDark), lin(uMid), 0.35), lin(uCloud) * 1.18, smoothstep(0.08, 0.92, li)) +
              glow * (1.0 - a) * exp(-sd * 0.8) * 0.35 * (1.0 - uGloom);
    c = mix(c, cc, a * mix(0.55, 0.97, smoothstep(0.1, 1.2, y)));
  }
  if (uGloom > 0.01) {
    float o1 = fb(q * vec2(0.8, 1.7) + vec2(uTime * 0.008, 2.0)),
          o2 = fb(q * vec2(0.8, 1.7) + vec2(uTime * 0.008 + 0.05, 1.86));
    vec3 oc = mix(lin(uCloudDark), lin(uCloud) * 0.8, clamp(o1 * 0.9 + (o2 - o1) * 2.2, 0.0, 1.0));
    c = mix(c, oc, uGloom * 0.88 * smoothstep(-0.1, 0.7, y + o1 * 0.4));
  }
  c = mix(c, uHaze, exp(-max(0.0, y) * 4.5) * 0.35);
  float lit, dep;
  vec3 air = mix(mix(uHaze, lin(uLow), 0.45), lin(uMid), 0.42) * mix(1.0, 0.8, uGloom),
       rock = vec3(0.105, 0.155, 0.245),
       veg = vec3(0.10, 0.165, 0.12);
  for (int i = 0; i < 3; i++) {
    float f = float(i),
          k = ridge(q, f * 13.7 + 2.3, 0.64 - f * 0.17, 0.72 - f * 0.17, 0.42 + f * 0.24, lit, dep);
    if (k > 0.0) {
      vec3 m = mix(rock, veg, f * 0.45) * (uSky * 0.62 + uKey * lit * mix(0.75, 0.95, f * 0.5));
      m = mix(m, air, 0.58 - f * 0.17);
      m = mix(m, air * 1.04, smoothstep(0.25, 1.15, dep) * 0.58);
      c = mix(c, m, k);
    }
  }
  o = vec4(film(c) + dith(gl_FragCoord.xy), 1.0);
}
`] as const;
/* The painted sky, cut to what the camera sees. */
export const BLIT = [/* glsl */ `#version 300 es
layout(location = 0) in vec2 aV;
uniform vec4 uCrop;
out vec2 vU;
void main() {
  vU = uCrop.xy + uCrop.zw * (aV * 0.5 + 0.5);
  gl_Position = vec4(aV, 0.99999, 1.0);
}
`, /* glsl */ `#version 300 es
precision highp float;
in vec2 vU;
uniform sampler2D uTex;
out vec4 o;
void main() {
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  o = vec4(texture(uTex, vU).rgb + grain / 255.0, 1.0);
}
`] as const;

export const GROUND = [HEAD + PROJ + LAND + /* glsl */ `
layout(location = 0) in vec2 aV;
uniform float uHalf, uNear;
out vec3 vP, vN;
void main() {
  float t = aV.y, z = uNear + 0.12 - (exp(t * 5.2) - 1.0) * 1.9, w = uHalf * (1.0 - z / cam.w) * 1.12 + 0.3;
  vec2 p = vec2(aV.x * w, z);
  float e = 0.04 + max(0.0, -z) * 0.018;
  float h = terr(p);
  vN = normalize(vec3(h - terr(p + vec2(e, 0.0)), e, h - terr(p + vec2(0.0, e))));
  vP = vec3(p.x, h, p.y);
  gl_Position = proj(vP);
  /* The nearest row reaches past the bottom of the screen however small the creature is. */
  if (aV.y == 0.0)
    gl_Position.y -= 8.0 * gl_Position.w;
}
`,
HEAD + BODY + /* glsl */ `
in vec3 vP, vN;
out vec4 o;
` + TONE + LAND + /* glsl */ `

void main() {
  vec3 n = normalize(vN);
  float d = cam.w - vP.z;
  vec3 c = meadow(vP.xz);
  float far = smoothstep(14.0, 40.0, d);
  float f = fb(vP.xz * 0.085 + 4.0), wood = smoothstep(0.54, 0.60, f + 0.05 * n2(vP.xz * 1.1)) * far;
  vec3 field =
      mix(vec3(0.40, 0.55, 0.24), vec3(0.70, 0.68, 0.34), smoothstep(0.35, 0.65, fb(vP.xz * 0.05 + 21.0)));
  c = mix(c, mix(field, vec3(0.50, 0.46, 0.33), uGloom * 0.6), far * 0.75);
  float tex = n2(vP.xz * vec2(1.6, 0.7) * 2.2) * 0.5 + n2(vP.xz * 4.7) * 0.5;
  c *= mix(1.0, 0.86 + 0.28 * tex, far);
  c = mix(c, vec3(0.16, 0.29, 0.17) * (0.7 + 0.6 * n2(vP.xz * 2.6)), wood * 0.85);
  c = lin(c);
  float k = clamp(dot(n, uSun) * 0.75 + 0.25, 0.0, 1.0);
  float near = 1.0 - smoothstep(8.0, 16.0, d);
  float sh = 1.0;
  if (near > 0.0)
    for (int i = 0; i < 5; i++)
      sh *= blockOne(vP, uSun, i, 0.42);
  float cs = mix(1.0, 0.72 + 0.4 * smoothstep(0.35, 0.6, fb(vP.xz * 0.03 + uTime * 0.012)), far);
  float ct = 1.0 - 0.5 * exp(-pow(length(vP.xz * vec2(1.0, 1.15) - vec2(0.0, 0.05)) / (0.8 * min(1.1, length(M[0][1].xyz))), 2.0)) * near;
  ct *= mix(0.3, 1.0, spotted(vP.xz, 1.02));
  sh *= mix(0.3, 1.0, spotted(vP.xz - vec2(0.05, 0.03), 1.02));
  vec3 col = c * (uKey * k * mix(1.0, mix(0.2, 1.0, sh), near) * cs + mix(uGround, uSky, 0.8) * 0.55 * ct) *
             mix(0.52, 1.0, 1.0 - near);
  o = vec4(film(haze(col, d)) + dith(gl_FragCoord.xy), 1.0);
}
`] as const;

export const GRASS = [HEAD + PROJ + BODY + LAND + /* glsl */ `
layout(location = 0) in vec2 aV;
layout(location = 1) in vec4 aI;
layout(location = 2) in vec4 aR;
uniform float uHalf, uNear;
out vec3 vC, vN;
out float vt, vL, vD;
void main() {
  float z = uNear - pow(aI.y, 0.80) * (uNear + 8.6), w = uHalf * (1.0 - z / cam.w) * 1.06 + 0.2;
  vec2 g = vec2((aI.x * 2.0 - 1.0) * w, z);
  float d = cam.w - z, y = terr(g);
  float cl = n2(g * 2.3) * 0.6 + n2(g * 0.7 + 5.0) * 0.6,
        H = (0.13 + 0.17 * aR.x * aR.x + 0.15 * cl) * (1.0 - uGloom * 0.12);
  float r = length((g - vec2(0.0, 0.62)) * vec2(1.0, 0.72)) / min(1.1, length(M[0][1].xyz));
  float press = smoothstep(0.6, 1.5, r + (aR.y - 0.5) * 0.5);
  H *= mix(0.2, 1.0, press);
  float stood = spotted(g - vec2(0.0, 0.03), 1.0);
  H *= mix(0.02, 1.0, stood) * mix(1.0, 0.55,
                                   (1.0 - smoothstep(0.0, 0.55, abs(g.y - uMat.x - uMat.z - 0.25))) *
                                       step(abs(g.x), uMat.y) * uMat.w);
  H *= mix(1.0, 0.80, smoothstep(1.2, 3.2, z));
  float t = aV.x;
  float a = aR.y * 6.283;
  vec2 fw = vec2(cos(a), sin(a));
  float lean = (0.18 + 0.5 * aR.z) * H;
  vec2 out2 = normalize(g + 1e-4) * (1.0 - press) * 0.16;
  float wv = sin(g.x * 1.1 + g.y * 0.7 - uTime * 1.35) * 0.6 +
             sin(g.x * 2.9 - uTime * 2.3 + aR.w * 3.0) * 0.28 + 0.35;
  vec2 wind = vec2(1.0, 0.25) * wv * 0.17 * H * 2.2 * (1.0 - uGloom * 0.5);
  float t2 = t * t;
  vec3 p = vec3(g.x, y - 0.015, g.y) + vec3((fw.x * lean + wind.x + out2.x) * t2,
                                            H * (t - 0.22 * t2 * (0.4 + aR.z + uGloom * 1.4)),
                                            (fw.y * lean + wind.y + out2.y) * t2);
  float bw = (0.0085 + 0.0065 * aR.w) * (1.0 + max(0.0, d - 7.0) * 0.075) * (1.0 - pow(t, 2.2) * 0.96) *
             mix(0.65, 1.0, t < 0.3 ? t / 0.3 : 1.0);
  bw = max(bw, 0.36 * d / 7.0 / cam.z);
  vec2 sd = normalize(mix(vec2(1.0, 0.0), vec2(-fw.y, fw.x), 0.45) + 1e-3);
  p.xz += sd * aV.y * bw;
  gl_Position = proj(p);
  vec3 c = meadow(g);
  c *= 0.82 + 0.42 * aR.x;
  c = mix(c, vec3(0.80, 0.74, 0.42), step(0.93, aR.w) * 0.55);
  vC = lin(c);
  vN = normalize(vec3(fw.x * 0.5 + sd.x * aV.y * 0.5, 0.9, fw.y * 0.5 + 0.35));
  vt = t;
  vD = d;
  float s = 1.0;
  vec3 b = vec3(g.x, y + H * t * 0.8, g.y);
  for (int i = 0; i < 5; i++)
    s *= blockOne(b, uSun, i, 0.38);
  vL = mix(1.0, s, 0.8) * mix(0.62, 1.0, smoothstep(0.2, 1.3, r + t * 0.3)) *
       mix(0.35, 1.0, spotted(g - vec2(0.04, 0.02), 1.02));
}
`,
HEAD + /* glsl */ `
in vec3 vC, vN;
in float vt, vL, vD;
out vec4 o;
` + TONE + /* glsl */ `

void main() {
  vec3 n = normalize(vN);
  float k = clamp(dot(n, uSun) * 0.5 + 0.5, 0.0, 1.0);
  float dp = mix(0.16, 1.0, pow(vt, 0.9));
  vec3 col = vC * mix(vec3(0.75, 0.95, 0.8), vec3(1.18, 1.12, 0.85), vt) *
             (uKey * k * mix(0.16, 1.0, vL) * (0.75 + 0.5 * vt) + uSky * 0.52 * mix(0.6, 1.0, vL) +
              uRim * vt * vt * 0.38) *
             dp;
  col = mix(col, uHaze, 1.0 - exp(-max(0.0, vD - 9.0) * 0.0088));
  o = vec4(film(col), 1.0);
}
`] as const;

export const BLOOM = [HEAD + PROJ + BODY + LAND + /* glsl */ `
layout(location = 0) in vec2 aV;
layout(location = 1) in vec4 aI;
layout(location = 2) in vec4 aR;
uniform float uHalf, uGrow, uStem;
out vec2 vU;
out float vK, vL, vD, vR;
out vec3 vG;
void main() {
  float z = 2.6 - pow(aI.y, 0.8) * 8.4, w = uHalf * (1.0 - z / cam.w) * 1.02;
  vec2 g = vec2((aI.x * 2.0 - 1.0) * w, z);
  g += (vec2(n2(g * 3.0), n2(g * 3.0 + 9.0)) - 0.5) * 0.4;
  float r = length(g * vec2(1.0, 0.62) - vec2(0.0, 0.28));
  float y = terr(g), keep = step(1.28, r) * step(g.y, 1.75) * step(0.36, n2(g * 0.55 + 3.0) + aR.w * 0.3),
        on = keep * smoothstep(aI.z, aI.z + 0.08, uGrow) * step(0.6, spotted(g - vec2(0.0, 0.1), 1.2)),
        H = (0.20 + 0.26 * aR.x) * on * (1.0 - uGloom * 0.3), d = cam.w - g.y;
  float wv = sin(g.x * 1.1 + g.y * 0.7 - uTime * 1.35) * 0.6 +
             sin(g.x * 2.9 - uTime * 2.3 + aR.w * 3.0) * 0.28 + 0.35;
  vec3 top =
      vec3(g.x + wv * 0.10 * H + (aR.z - 0.5) * 0.10 + uGloom * 0.08 * (aR.y - 0.5), y + H, g.y + 0.03);
  float sz = (0.052 + 0.034 * aR.y) * on;
  vK = floor(aI.w * 4.0);
  if (vK == 1.0)
    sz *= 1.15;
  if (vK == 2.0)
    sz *= 0.8;
  vec3 p;
  if (uStem > 0.5) {
    float t = aV.y * 0.5 + 0.5;
    p = mix(vec3(g.x, y, g.y), top, vec3(t * t, t, t * t));
    p.x += aV.x * 0.0055 * (1.0 + max(0.0, d - 7.0) * 0.05);
    vU = vec2(aV.x, t);
  } else {
    float sq = 0.62 + 0.25 * aR.x, tl = (aR.z - 0.5) * 0.9 + wv * 0.1;
    vec2 q = aV * vec2(1.0, sq) * sz;
    q = mat2(cos(tl), sin(tl), -sin(tl), cos(tl)) * q;
    p = top + vec3(q, 0.0);
    vU = aV;
  }
  gl_Position = proj(p);
  float s = 1.0;
  for (int i = 0; i < 5; i++)
    s *= blockOne(p, uSun, i, 0.38);
  vL = s;
  vD = d;
  vR = aR.w;
  vG = lin(meadow(g) * 0.9);
}
`,
HEAD + /* glsl */ `
in vec2 vU;
in float vK, vL, vD, vR;
in vec3 vG;
uniform float uStem;
out vec4 o;
` + TONE + /* glsl */ `

void main() {
  vec3 c;
  float sh = 1.0, cov = 1.0;
  if (uStem > 0.5) {
    c = vG * (0.3 + 0.7 * vU.y);
  } else {
    float r = length(vU), a = atan(vU.y, vU.x) + vR * 6.0;
    float n = vK == 0.0 ? 13.0 : vK == 1.0 ? 5.0 : vK == 2.0 ? 9.0 : 6.0;
    float pet = abs(cos(a * n * 0.5));
    float edge = vK == 0.0   ? 0.70 + 0.28 * pow(pet, 0.5)
                 : vK == 1.0 ? 0.82 + 0.16 * pow(pet, 0.6)
                 : vK == 2.0 ? 0.52 + 0.46 * pow(pet, 1.4)
                             : 0.60 + 0.36 * pow(pet, 0.7);
    float al = clamp((edge - r) / max(fwidth(edge - r), 1e-4) + 0.5, 0.0, 1.0);
    if (al < 0.02)
      discard;
    cov = al;
    vec3 A = vK == 0.0   ? vec3(0.98, 0.97, 0.93)
             : vK == 1.0 ? vec3(0.93, 0.30, 0.20)
             : vK == 2.0 ? vec3(0.42, 0.46, 0.93)
                         : vec3(0.97, 0.77, 0.25);
    float core = vK == 0.0 ? 0.30 : vK == 1.0 ? 0.22 : vK == 2.0 ? 0.20 : 0.24;
    sh = 0.62 + 0.38 * smoothstep(core, 0.9, r) - 0.18 * (1.0 - pet) * smoothstep(0.95, 0.3, r);
    vec3 C = vK == 1.0 ? vec3(0.13, 0.09, 0.12) : vK == 2.0 ? vec3(0.24, 0.18, 0.5) : vec3(0.95, 0.66, 0.12);
    c = mix(A, C * (0.75 + 0.4 * (1.0 - r / core)), smoothstep(core + 0.05, core - 0.05, r));
    sh *= 0.86 + 0.20 * vU.y;
    c = mix(c, vec3(0.52, 0.42, 0.3), uGloom * 0.6);
    c = lin(c);
    /* By moonlight a petal keeps little of its color, like the grass around it. */
    float moon = smoothstep(1.5, 0.6, uKey.r);
    c = mix(c, mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, 0.55) * 0.6, moon);
  }
  vec3 col = c * sh * (uKey * 0.72 * mix(0.2, 1.0, vL) + uSky * 0.55 + uRim * 0.3);
  col = mix(col, uHaze, 1.0 - exp(-max(0.0, vD - 9.0) * 0.0088));
  o = vec4(film(col), cov);
}
`] as const;

export const TREE = [HEAD + PROJ + LAND + /* glsl */ `
layout(location = 0) in vec2 aV;
layout(location = 1) in vec4 aI;
layout(location = 2) in vec4 aL;
layout(location = 3) in vec4 aN;
out vec2 vU;
out vec3 vN, vC;
out float vD, vR, vW, vA;

/* aI: place, size, kind. Leaves: aL is where in the tree, aN the way that part of the crown faces and how
 * buried it is. Limbs: aL and aN are the two ends and their widths. */

void main() {
  vec2 g = aI.xy;
  float S = aI.z, y = terr(g), d = cam.w - g.y;
  vec3 b = vec3(g.x, y - 0.06 * S, g.y);
  vW = aI.w;
  vR = fract(aL.w * 7.3);
  vU = aV;
  vD = d;
  vec3 p;
  float sw = sin(uTime * 0.8 + g.x * 0.6 + aL.y * 2.0) * 0.010 * S * aL.y;
  if (aI.w > 7.5) {
    float t = aV.y * 0.5 + 0.5;
    vec3 q = mix(aL.xyz, aN.xyz, t);
    vec2 dir = normalize((aN.xy - aL.xy) + vec2(1e-4));
    vec2 sd = vec2(-dir.y, dir.x);
    q.xy += sd * aV.x * mix(aL.w, aN.w, t) * (1.0 + 0.9 * pow(1.0 - t, 6.0) * step(aL.y, 0.01));
    p = b + q * S + vec3(sin(uTime * 0.8 + g.x * 0.6 + q.y * 2.0) * 0.010 * S * q.y, 0.0, 0.0);
    vN = vec3(sd * aV.x * 0.9, 0.55);
    vA = 0.62;
    vC = vec3(0.33, 0.27, 0.21);
  } else {
    vec3 c = b + aL.xyz * S + vec3(sw, 0.0, 0.0);
    float a = aL.w * 43.0, sz = S *
                                (aI.w < 0.5   ? 0.056
                                 : aI.w < 1.5 ? 0.034
                                 : aI.w < 2.5 ? 0.044
                                              : 0.052) *
                                (0.7 + 0.6 * vR);
    vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * (aV * vec2(1.0, 0.8));
    q.y = q.y * (aI.w > 0.5 && aI.w < 1.5 ? 1.9 : 1.0);
    p = c + vec3(q * sz, 0.0);
    vN = normalize(aN.xyz + vec3(q * 0.35, 0.12));
    vA = aN.w;
    vec3 A = aI.w < 0.5   ? vec3(0.27, 0.38, 0.16)
             : aI.w < 1.5 ? vec3(0.15, 0.26, 0.16)
             : aI.w < 2.5 ? vec3(0.38, 0.46, 0.20)
                          : vec3(0.25, 0.35, 0.17);
    vC = A * (0.86 + 0.28 * fract(g.x * 3.7 + S)) * (0.80 + 0.40 * fract(aL.w * 13.0));
    vC = mix(vC, vec3(0.47, 0.50, 0.20), step(0.86, fract(aL.w * 29.0)) * 0.4);
    vC = mix(vC, vec3(0.38, 0.33, 0.22), uGloom * 0.45);
  }
  gl_Position = proj(p);
}
`, HEAD + /* glsl */ `
in vec2 vU;
in vec3 vN, vC;
in float vD, vR, vW, vA;
out vec4 o;
` + TONE + NOISE + /* glsl */ `

void main() {
  float cov = 1.0;
  if (vW < 7.5) {
    /* A spray of small leaves with sky between them. */
    float r = length(vU), a = atan(vU.y, vU.x);
    float leaf = n2(vU * 3.4 + vR * 57.0) * 0.62 + n2(vU * 7.5 + vR * 91.0) * 0.38;
    float e = leaf - mix(0.18, 0.86, smoothstep(0.15, 1.0, r + 0.10 * sin(a * 5.0 + vR * 30.0)));
    float px = max(fwidth(e), 1e-4);
    cov = clamp(e / px + 0.5, 0.0, 1.0) * step(r, 1.0);
    if (cov < 0.03)
      discard;
  }
  vec3 n = normalize(vN);
  float k = clamp(dot(n, uSun) * 0.72 + 0.28, 0.0, 1.0),
        thr = pow(clamp(-dot(n, uSun) * 0.5 + 0.35, 0.0, 1.0), 2.0);
  vec3 c = lin(vC) * 1.25;
  vec3 col = c * (uKey * (k * k * 1.55 * vA * vA + thr * 0.30 * vA) +
                  mix(uGround * 0.8, uSky, n.y * 0.5 + 0.5) * 0.58 * mix(0.18, 1.0, vA));
  col = mix(col, uHaze, 1.0 - exp(-max(0.0, vD - 9.0) * 0.0088));
  o = vec4(film(col), cov);
}
`] as const;

/* A food lifted out of a photo. Two copies of one grid make its front and back, pushed out by the food's own relief and meeting at the edge, so it is a solid thing from every side. */
export const MINI = [HEAD + PROJ + BODY + /* glsl */ `
layout(location = 0) in vec2 aV;
uniform mat4 uM;
uniform vec2 uSize;
uniform float uSide, uPuff, uThick, uBack;
uniform sampler2D uRelief;
out vec2 vU;
out vec3 vN, vP;
out float vS;
void main() {
  vec4 r = texture(uRelief, aV);
  vec2 t = (r.xy * 2.0 - 1.0) * 0.84;
  float h = r.z * uThick * uPuff * (uSide < 0.0 ? uBack : 1.0);
  vec3 n = normalize(vec3(t * uPuff, uSide * sqrt(max(0.04, 1.0 - dot(t, t)))));
  vec4 p = uM * vec4((aV.x - 0.5) * uSize.x, (0.5 - aV.y) * uSize.y, uSide * h, 1.0);
  vU = aV;
  vP = p.xyz;
  vN = normalize(mat3(uM) * n);
  float s = 1.0;
  for (int i = 0; i < 5; i++)
    s *= mix(1.0, blockOne(p.xyz, uSun, i, 0.35), i == 0 ? 1.0 : 0.7);
  vS = s;
  gl_Position = proj(p.xyz);
}
`, HEAD + /* glsl */ `
in vec2 vU;
in vec3 vN, vP;
in float vS;
uniform mat4 uM;
uniform vec2 uSize;
uniform sampler2D uPic, uRelief;
uniform float uPuff, uSide, uGlow;
uniform vec4 uBite[3];
uniform vec3 uInside;
out vec4 o;
` + TONE + NOISE + /* glsl */ `

void main() {
  vec4 t = texture(uPic, vU);
  float cov = clamp((t.a - 0.5) / max(fwidth(t.a), 1e-3) + 0.5, 0.0, 1.0);
  float rim = 0.0;
  for (int i = 0; i < 3; i++)
    if (uBite[i].z > 0.0) {
      vec2 q = (vU - uBite[i].xy) * uSize;
      float a = atan(q.y, q.x), d = length(q) - uBite[i].z * (1.0 + 0.09 * abs(sin(a * 5.5)));
      cov *= clamp(d / max(fwidth(d), 1e-4) + 0.5, 0.0, 1.0);
      rim = max(rim, 1.0 - smoothstep(0.0, 0.035, d));
    }
  if (cov < 0.04)
    discard;
  vec3 v = normalize(vec3(0.0, 0.0, cam.w) - vP), n = normalize(vN);
  vec3 pic = t.rgb / max(t.a, 0.02);
  /* The hollow behind a bite. */
  if (dot(n, v) < 0.0) {
    o = vec4(film(lin(uInside) * 0.8 * (uKey * 0.35 + uSky * 0.5)), cov);
    return;
  }

  vec3 r = texture(uRelief, vU).xyz;
  vec2 e = r.xy * 2.0 - 1.0;
  n = normalize(mix(n, normalize(mat3(uM) * vec3(e * 0.74, uSide * sqrt(max(0.03, 1.0 - dot(e, e))))), 0.85));
  vec3 c = lin(pic);
  c = mix(c, lin(uInside) * 1.15, rim * 0.55);
  vec3 key = mix(uKey, vec3(dot(uKey, vec3(0.3, 0.59, 0.11))), 0.55);
  float k = clamp(dot(n, uSun) * 0.68 + 0.32, 0.0, 1.0);
  vec3 h = normalize(uSun + v);
  float sp = pow(max(0.0, dot(n, h)), 42.0) * 0.20 + pow(max(0.0, dot(n, h)), 9.0) * 0.05,
        edge = pow(1.0 - max(0.0, dot(n, v)), 3.0);
  vec3 col = c * 0.98 * (key * k * mix(0.28, 1.0, vS) + mix(uGround, uSky, n.y * 0.5 + 0.5) * 0.62) +
             uKey * sp * mix(0.3, 1.0, vS) + (uRim * 0.35 + uSky * 0.25) * (c + 0.06) * edge;
  col += vec3(1.0, 0.93, 0.72) * uGlow * (0.10 + edge * 1.3);
  o = vec4(mix(pic, film(col), uPuff), cov);
}
`] as const;

/* The photo, standing in the meadow like a print. The reading light passes down it, and each food leaves a paper hole where it was. */
export const PRINT = [HEAD + PROJ + /* glsl */ `
layout(location = 0) in vec2 aV;
uniform mat4 uM;
uniform vec2 uSize;
uniform float uPad;
out vec2 vQ;
void main() {
  vQ = aV * (uSize * 0.5 + uPad);
  gl_Position = proj((uM * vec4(vQ, 0.0, 1.0)).xyz);
}
`, HEAD + /* glsl */ `
in vec2 vQ;
uniform vec2 uSize;
uniform float uPad, uRound, uEdge, uSweep, uDim, uShow, uFlash, uFlip, uLay;
uniform vec3 uLit;
uniform vec4 uCast[12];
uniform vec4 uCrop;
uniform sampler2D uPic, uHole;
out vec4 o;
float box(vec2 q, vec2 b, float r) {
  vec2 d = abs(q) - b + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}
void main() {
  vec2 hs = uSize * 0.5;
  float d = box(vQ, hs, uRound), aa = max(fwidth(d), 1e-4), in1 = clamp(0.5 - d / aa, 0.0, 1.0);
  float shade =
      exp(-pow(max(0.0, box(vQ + vec2(-0.02, 0.06), hs, uRound) + 0.02) / (uPad * 0.42), 2.0)) * 0.34;
  vec2 u = vec2(vQ.x / uSize.x + 0.5, 0.5 - vQ.y / uSize.y);
  float di = box(vQ, hs - uEdge, max(0.01, uRound - uEdge)), in2 = clamp(0.5 - di / aa, 0.0, 1.0);
  vec2 p = mix(uCrop.xy, uCrop.zw, (u * uSize - uEdge) / (uSize - 2.0 * uEdge));
  if (uFlip > 0.5)
    p.x = 1.0 - p.x;
  vec3 c = texture(uPic, p).rgb;
  float g = dot(c, vec3(0.3, 0.59, 0.11));
  c = mix(c, mix(vec3(g), c, 0.35) * 0.62 + 0.06, uDim * 0.55);
  if (uSweep > -0.5) {
    float b = u.y - uSweep;
    float tail = exp(-max(0.0, -b) * 9.0) * step(b, 0.0), line = exp(-b * b * 2600.0);
    c += vec3(1.0, 0.95, 0.78) * (line * 0.62 + tail * 0.20) * (0.45 + g);
  }
  float ho = texture(uHole, p).a, up = texture(uHole, p - vec2(0.006, 0.010)).a;
  vec3 paper = vec3(0.97, 0.945, 0.885) * mix(0.80, 1.0, up);
  c = mix(c, paper, ho);
  c = mix(c, vec3(1.0), uFlash);
  vec3 col = mix(vec3(1.0, 0.984, 0.94), c, in2);
  if (uLay > 0.0) {
    float k = 1.0;
    for (int i = 0; i < 12; i++)
      if (uCast[i].w > 0.0) {
        vec2 q = (vQ - uCast[i].xy) / uCast[i].z;
        float a = length(vec2(q.x - 0.30 * max(0.0, q.y), q.y - 0.18) * vec2(0.95, 1.5));
        k *= 1.0 - 0.62 * uCast[i].w * (1.0 - smoothstep(0.25, 1.25, a));
      }
    col *= mix(vec3(1.0), uLit * k, uLay);
  }
  float a = mix(shade, 1.0, in1) * uShow;
  o = vec4(mix(vec3(0.03, 0.06, 0.10), col, in1) * a, a);
}
`] as const;

/* Small flat things in the air: crumbs, hearts, seeds, fireflies, confetti, letters and a butterfly's wings. */
export const MOTE = [/* glsl */ `#version 300 es
layout(location = 0) in vec2 aV;
layout(location = 1) in vec4 aPlace;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec4 aShape;
uniform vec2 res;
out vec2 vU;
out vec4 vC;
flat out int vK;
out float vPx;
/* aPlace: where, how big, and how far round. aShape: what it is and how much it is squeezed each way. */
void main() {
  vK = int(aShape.x + 0.5);
  vU = aV * 1.15;
  vC = aColor;
  vPx = 1.0 / aPlace.z;
  vec2 q = vU * aPlace.z * aShape.yz;
  float c = cos(aPlace.w), s = sin(aPlace.w);
  vec2 p = aPlace.xy + vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  gl_Position = vec4(p.x / res.x * 2.0 - 1.0, 1.0 - p.y / res.y * 2.0, 0.0, 1.0);
}
`, /* glsl */ `#version 300 es
precision highp float;
in vec2 vU;
in vec4 vC;
flat in int vK;
in float vPx;
out vec4 o;
float line(vec2 p, vec2 a, vec2 b) {
  vec2 q = p - a, d = b - a;
  return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0));
}
void main() {
  float d;
  vec3 c = vC.rgb;
  float a = 1.0;
  float r = length(vU);
  if (vK == 1) {
    vec2 q = vec2(abs(vU.x), 0.35 - vU.y) * 1.12;
    q.y -= 0.05;
    d = q.x + q.y > 1.0 ? sqrt(dot(q - vec2(0.25, 0.75), q - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0
                        : sqrt(min(dot(q - vec2(0.0, 1.0), q - vec2(0.0, 1.0)),
                                   dot(q - 0.5 * max(q.x + q.y, 0.0), q - 0.5 * max(q.x + q.y, 0.0)))) *
                              sign(q.x - q.y);
    c = mix(c, c * 0.78, smoothstep(-0.5, 0.7, vU.y));
    c = mix(c, vec3(1.0), 0.5 * smoothstep(0.17, 0.08, length((vU - vec2(-0.34, -0.36)) * vec2(1.3, 0.9))));
  } else if (vK == 2) {
    float n = 5.0, an = atan(vU.y, vU.x), seg = 6.2832 / n;
    an = mod(an + seg * 0.5, seg) - seg * 0.5;
    vec2 q = r * vec2(cos(an), sin(an));
    d = line(q, vec2(0.0), vec2(0.92, 0.0)) - 0.09;
  } else if (vK == 3) {
    a = exp(-r * r * 5.0) * 0.55 + smoothstep(0.24, 0.08, r);
    d = r - 1.0;
  } else if (vK == 4) {
    vec2 q = abs(vU) - vec2(0.82, 0.42);
    d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.12;
  } else if (vK == 5) {
    d = min(min(line(vU, vec2(-0.5, -0.6), vec2(0.5, -0.6)), line(vU, vec2(0.5, -0.6), vec2(-0.5, 0.6))),
            line(vU, vec2(-0.5, 0.6), vec2(0.5, 0.6))) -
        0.16;
  } else if (vK == 6) {
    vec2 q = vU - vec2(0.42, -0.34), w = vU - vec2(0.32, 0.42);
    float up = (length(mat2(0.82, 0.57, -0.57, 0.82) * q / vec2(0.60, 0.40)) - 1.0) * 0.4;
    float lo = (length(mat2(0.82, -0.57, 0.57, 0.82) * w / vec2(0.42, 0.32)) - 1.0) * 0.32;
    d = min(up, lo);
    c = mix(c, c * vec3(0.32, 0.24, 0.24), smoothstep(-0.10, -0.03, d));
    c = mix(c, vec3(1.0, 0.98, 0.92), smoothstep(0.09, 0.05, length(vU - vec2(0.70, -0.56))));
  } else {
    d = r - 1.0;
  }
  a *= clamp(0.5 - d / vPx, 0.0, 1.0) * vC.a;
  o = vec4(c * a, vK == 3 ? 0.0 : a);
}
`] as const;

/* Things it wears, modeled in the body's own space. aStuff: how fine the weave is each way, how deep it is cut, and shine. */
export const WEAR = [FURSHAPE + /* glsl */ `
layout(location = 0) in vec3 aP;
layout(location = 1) in vec3 aN;
layout(location = 2) in vec2 aU;
layout(location = 3) in vec3 aC;
layout(location = 4) in vec4 aStuff;
uniform int uPart;
uniform float uSettle, uCloth, uSpread, uPitch;
uniform vec3 uDrag, uShift, uHinge;
out vec3 vP, vN, vC;
out vec2 vU;
out vec4 vStuff;
out float vL;
void main() {
  float loose = uCloth * smoothstep(-0.5, -0.85, aP.y);
  vec3 q = aP * mix(0.92, 1.0, uSettle) + vec3(0.0, (1.0 - uSettle) * 0.4, 0.0) + uDrag * loose;
  vec3 arm = q - uHinge;
  float cp = cos(uPitch), sp = sin(uPitch);
  q = uHinge + vec3(arm.x, cp * arm.y - sp * arm.z, sp * arm.y + cp * arm.z);
  q = q * vec3(uSpread, 1.0, 1.0) + uShift * vec3(1.0, 1.0, clamp(aP.z * 1.3, 0.0, 1.0));
  if (uCloth > 0.5) {
    /* A scarf comes on loose and is pulled snug. */
    float slack = max(0.0, 1.0 - uSettle);
    q = live(aP * vec3(1.0 + slack * 0.2, 1.0, 1.0 + slack * 0.2) + vec3(0.0, slack * 0.16, 0.0) + uDrag * loose, 0);
  }
  vec3 p = (M[uPart] * vec4(q, 1.0)).xyz;
  vP = p;
  vN = normalize(mat3(M[uPart]) * vec3(aN.x, cp * aN.y - sp * aN.z, sp * aN.y + cp * aN.z));
  vC = aC;
  vU = aU;
  vStuff = aStuff;
  float s = 1.0;
  for (int i = 3; i < 5; i++)
    s *= mix(1.0, blockOne(p + vN * 0.04, uSun, i, 0.35), 0.75);
  vL = s;
  gl_Position = proj(p);
}
`, HEAD + /* glsl */ `
in vec3 vP, vN, vC;
in vec2 vU;
in vec4 vStuff;
in float vL;
out vec4 o;
` + TONE + NOISE + /* glsl */ `
void main() {
  vec3 v = normalize(vec3(0.0, 0.0, cam.w) - vP), n = normalize(vN);
  if (dot(n, v) < 0.0)
    n = -n;
  vec2 w = vU * vStuff.xy;
  float row = floor(w.y), u = fract(w.x + 0.5 * mod(row, 2.0)) - 0.5, t = fract(w.y) - 0.5;
  float stitch = 1.0 - smoothstep(0.12, 0.62, length(vec2(u * 0.9, t + abs(u) * 0.35) * 1.5));
  vec2 lean = vec2(u, -t);
  if (vStuff.w < 0.0) {
    /* Stocking stitch: two slanted loops to a V, each row tucked into the one before. */
    vec2 k = fract(w) - 0.5;
    float side = sign(k.x), along = k.y - abs(k.x) * 0.9 + 0.22;
    vec2 leg = vec2((abs(k.x) - 0.25) / 0.27, (fract(along + 0.5) - 0.5) / 0.56);
    float yarn = dot(leg, leg);
    stitch = 1.0 - smoothstep(0.35, 1.15, yarn);
    lean = vec2(leg.x * side, -leg.y) * 0.7;
  }
  float fine = clamp(1.0 - 1.4 * max(fwidth(w.x), fwidth(w.y)), 0.0, 1.0);
  float weave = mix(0.62, stitch, fine);
  vec3 c = vC * (1.0 - vStuff.z * (1.0 - weave)) * (0.93 + 0.14 * n2(w * 0.7));
  c = lin(c);
  n = normalize(n + vStuff.z * fine * 0.5 * vec3(lean, 0.0));
  float k = clamp(dot(n, uSun) * 0.68 + 0.32, 0.0, 1.0);
  vec3 h = normalize(uSun + v);
  float edge = pow(1.0 - max(0.0, dot(n, v)), 3.0);
  vec3 col = c * (uKey * k * k * mix(0.28, 1.0, vL) + mix(uGround, uSky, n.y * 0.5 + 0.5) * 0.66);
  col += max(0.0, vStuff.w) * (uKey * pow(max(0.0, dot(n, h)), 60.0) * 0.9 + uSky * smoothstep(0.3, 0.9, reflect(-v, n).y) * 0.2);
  col += (uRim * 0.35 + uSky * 0.25) * (c + 0.05) * edge * 0.8;
  o = vec4(film(col), 1.0);
}
`] as const;
