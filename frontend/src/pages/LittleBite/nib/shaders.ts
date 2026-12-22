/* Colors are authored in sRGB, lit in (approximately) linear light, then tone mapped once at the end of every shader. */
const HEAD = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform vec4 cam;
uniform vec2 res;
uniform float uTime, uGloom;
uniform vec3 uSun, uKey, uSky, uGround, uRim, uHaze;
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

uniform mat4 M[12];
uniform vec3 rad[12];
float blockOne(vec3 p, vec3 L, int i, float soft) {
  mat3 T = transpose(mat3(M[i]));
  float s2 = dot(M[i][1].xyz, M[i][1].xyz);
  vec3 q = T * (p - M[i][3].xyz) / s2 / rad[i], d = normalize(T * L / s2 / rad[i]);
  float b = dot(q, d);
  if (b > 0.0)
    return 1.0;
  float c = sqrt(max(0.0, dot(q, q) - b * b));
  return smoothstep(1.0 - soft, 1.0 + soft, c);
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

const FURSHAPE = HEAD + PROJ + BODY + /* glsl */ `

uniform float uDecay, uBelly, uCheek, uCheekS, uFluff;
float bump(vec3 d, vec3 c, float k) {
  vec3 q = d - c;
  return exp(-dot(q, q) * k);
}
vec3 shape(vec3 d, int part) {
  vec3 p = d;
  if (part == 0) {
    vec3 m = vec3(abs(d.x), d.yz);
    float k = 0.98 - 0.05 * d.y - 0.17 * exp(-(d.y + 0.40) * (d.y + 0.40) * 26.0) +
              0.17 * exp(-(d.y + 0.80) * (d.y + 0.80) * 16.0);
    p = vec3(d.x * k, d.y * 0.98, d.z * k * 0.95);
    p.z += uBelly * bump(d, vec3(0.0, -0.5, 0.84), 2.6) * smoothstep(0.02, -0.42, d.y) +
           0.05 * bump(d, vec3(0.0, -0.55, 0.82), 3.0);
    p.z += 0.16 * bump(d, vec3(0.0, -0.03, 1.0), 13.0);
    p.z -= 0.055 * bump(m, normalize(vec3(0.34, 0.24, 0.88)), 22.0);
    float ck = bump(m, vec3(0.6, -0.12, 0.78), 7.0) *
               smoothstep(0.20, 0.42, distance(m, normalize(vec3(0.335, 0.235, 0.90))));
    float cs = uCheek * mix(0.15, 1.0, smoothstep(-0.3, 0.3, d.x * uCheekS));
    p.x += sign(d.x) * (cs + 0.035) * ck;
    p.z += cs * 0.7 * ck;
  }
  if (part == 7) {
    float u = d.y * 0.5 + 0.5;
    p.xz *= mix(0.62, 1.28, smoothstep(0.05, 0.75, u));
    p.x += 1.5 * u * u * u - 0.5 * u;
  }
  return p * rad[part];
}
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
                 mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
                 mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
             f.z);
}
float bald(vec3 d, int part) {
  float n = noise(d * 2.6 + float(part) * 7.3) * 0.75 + noise(d * 6.0) * 0.25;
  return smoothstep(-0.06, 0.22, uDecay * 0.44 - n) * smoothstep(0.55, 0.95, uDecay);
}
float castOn(vec3 p, int self) {
  float s = 1.0;
  for (int i = 0; i < 5; i++)
    if (i != self)
      s *= mix(1.0, blockOne(p, uSun, i, 0.3), i == 0 ? 1.0 : 0.75);
  return s;
}
float ao(vec3 p, vec3 n) {
  return mix(1.0, 0.42, smoothstep(-0.35, -1.05, p.y) * (0.6 - 0.4 * n.y));
}
`;
const FURLIT = TONE + /* glsl */ `

uniform float uDecay;
vec3 sick(vec3 c) {
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  return mix(c, mix(vec3(l), vec3(0.55, 0.49, 0.41) * (0.5 + l), 0.5) * 0.88, uDecay * 0.66);
}
vec3 amb(vec3 n) {
  return mix(uGround, uSky, n.y * 0.5 + 0.5);
}
`;

export const FUR = [FURSHAPE + /* glsl */ `
layout(location = 0) in vec2 aV;
layout(location = 1) in vec4 aDir;
layout(location = 2) in vec4 aRnd;
layout(location = 3) in vec4 aA;
layout(location = 4) in vec4 aB;
layout(location = 5) in float aT;
layout(location = 6) in vec3 aC;
uniform vec4 brush[8];
uniform vec4 brushV[8];
uniform vec3 uSway, uLitDir;
uniform vec3 uFlowC, uFlowD;
uniform vec2 uFlow;
uniform float uLit, uWidth, uBrow, uBrowY, uBlush, uTilt, uSmile, uLow, uClose;
out vec3 vC, vN, vT, vP;
out float vt, vS, vL, vG, vV;

/* length, width, curl, droop */

const vec4 K[6] = vec4[6](vec4(0.165, 0.0078, 0.004, 0.42), vec4(0.185, 0.0088, 0.006, 0.35),
                          vec4(0.215, 0.0068, 0.002, 0.68), vec4(0.19, 0.0082, 0.020, 0.35),
                          vec4(0.15, 0.0078, 0.0, 0.8), vec4(0.195, 0.0078, 0.010, 0.45));
void main() {
  int part = int(aDir.w + 0.5);
  vec3 d = aDir.xyz;
  float g = uTime - aT;
  bool on = g > 0.0;
  vec4 cc = on ? aB : aA;
  int kind = int(cc.a * 255.0 + 0.5);
  vec4 k = K[kind];
  bool fade = aT > 5e4;
  if (fade) {
    g = uTime - (aT - 1e5);
    on = g >= 0.0;
  }
  float grow = on ? min(1.0, g * 1.7) : 1.0;
  grow = on && !fade
             ? 1.0 - pow(1.0 - grow, 3.0) + sin(min(1.0, g * 1.2) * 9.4) * 0.22 * (1.0 - min(1.0, g * 1.2))
             : 1.0;
  bool guard = aRnd.w > 0.965;
  float vel = 0.0;
  float L = k.x * (guard ? 1.22 + aRnd.x * 0.25 : 0.62 + aRnd.x * 0.45) * grow * uFluff;
  vec3 m = vec3(abs(d.x), d.yz);
  float brow = 0.0, pinkc = 0.0, rim = 0.0, pad = 0.0;
  if (part == 0) {
    float e = distance(m, normalize(vec3(0.335, 0.235, 0.90))),
          mz = distance(d, normalize(vec3(0.0, -0.06, 1.0)));
    vel = max(1.0 - smoothstep(0.20, 0.62, mz), 1.0 - smoothstep(0.17, 0.42, e));
    L *= mix(0.13, 1.0, smoothstep(0.17, 0.60, e));
    L *= mix(0.19, 1.0, smoothstep(0.10, 0.70, mz));
    if (e < 0.187)
      L = 0.0;
    L *= smoothstep(0.085, 0.135, length((d.xy - vec2(0.0, 0.035)) * vec2(0.85, 1.15)) + step(d.z, 0.0));
    L *= 1.0 + 0.55 * bump(m, normalize(vec3(0.86, -0.18, 0.42)), 7.0) +
         0.45 * bump(d, vec3(0.0, 1.0, 0.12), 16.0) + 0.42 * bump(d, vec3(0.0, -0.42, 0.86), 7.0);
    L *= mix(1.0, 0.55, smoothstep(-0.55, -0.97, d.y));
    vec2 bp = vec2(m.x - 0.345, d.y - (0.50 + uBrowY * 0.055));
    bp.y -= -uBrow * bp.x * 0.62 * 1.0 - bp.x * bp.x * 1.6;
    brow = smoothstep(0.036, 0.018, abs(bp.y)) * smoothstep(0.135, 0.10, abs(bp.x)) * step(0.0, d.z);
    L = mix(L, 0.075, brow * 0.8);
    pinkc = uBlush * bump(m, normalize(vec3(0.60, -0.08, 0.80)), 36.0);
    rim = smoothstep(0.225, 0.18, e) * (1.0 - uClose);
  } else if (part == 8 || part == 11) {
    float x = d.x * (part == 8 ? 1.0 : -1.0), mid = uSmile * (0.34 - 0.80 * x * x) - 0.05,
          top = mix(1.02 - 0.25 * x * x, mid, uClose) - 1.5 * uClose * (1.0 - uClose) * x * x +
                uTilt * x * 0.55,
          bot = mix(-1.12 + uLow, mid, uClose) + 1.1 * uClose * (1.0 - uClose) * x * x;
    float in1 = max(d.y - top, bot - d.y);
    L = 0.030 * (1.0 - smoothstep(0.15, 0.5, uDecay)) * (0.7 + aRnd.x * 0.5) * smoothstep(0.06, 0.11, in1) *
        step(0.0, d.z) * mix(1.0, 0.45, smoothstep(0.30, 0.08, in1) * uClose);
    rim = smoothstep(0.14, 0.05, in1) * 0.25;
    vel = 1.0;
  } else if (part == 1 || part == 2) {
    vel = smoothstep(0.10, 0.35, d.z);
    L *= mix(0.58, 0.24, vel);
  } else if (part == 3 || part == 4) {
    pad = smoothstep(0.50, 0.34, distance(d * vec3(1.0, 1.0, 0.9), vec3(0.0, -0.94, -0.12)));
    L *= 0.55 * mix(1.0, 0.16, pad);
  } else if (part == 5 || part == 6)
    L *= 0.36;
  else
    L *= mix(0.7, 1.12, smoothstep(-0.9, 0.2, d.y));
  float b = part > 7 ? 0.0 : bald(d, part);
  L *= mix(1.0, 0.34, b) * (1.0 - uDecay * 0.10);
  float hot = uLit * smoothstep(0.55, 0.2, distance(m, uLitDir)) * float(part == 0);
  L *= 1.0 + hot * 0.45;
  mat3 R = mat3(M[part]);
  float sc = length(R[1]);
  vec3 n = normalize(R * (d / rad[part])), base = (M[part] * vec4(shape(d, part), 1.0)).xyz;

  /* Hair lies the way it does on a real animal: away from the nose over the face, then down the body. */

  vec3 dn = vec3(0.0, -1.0, 0.0);
  if (part == 0) {
    vec3 away = normalize(R * (d - normalize(vec3(0.0, 0.02, 1.0)) * 0.96) + 1e-4);
    dn = normalize(mix(away, dn, smoothstep(0.45, 1.15, distance(d, vec3(0.0, 0.02, 1.0)))) + 1e-4);
  }
  if (part > 7 && d.y < 0.0 && uClose < 0.5)
    dn = vec3(0.0, 1.0, 0.0);
  vec3 tang = dn - n * dot(dn, n);
  float dr = k.w + uDecay * 0.6;
  vec3 a1 = normalize(cross(n, vec3(0.31, 0.9, 0.2))), a2 = cross(n, a1);
  vec3 f =
      normalize(n * (1.0 - dr * 0.5) + tang * dr * 0.95 +
                (a1 * (aRnd.y - 0.5) + a2 * (aRnd.z - 0.5)) * mix(0.30, 0.16, vel) * (1.0 + uDecay * 0.3));
  vec3 bend =
      vec3(0.0, -1.0, 0.0) * (0.10 + dr * 0.35) * L + uSway * (0.5 + aRnd.x * 0.6) * min(1.0, L * 6.0);
  float gust =
      sin(uTime * 1.25 + base.x * 2.2 - base.y * 1.1) + 0.5 * sin(uTime * 2.9 + base.x * 5.0 + base.y * 4.0);
  bend += vec3(gust, 0.0, cos(uTime * 1.1 + base.y * 3.0)) * L * 0.055;
  for (int i = 0; i < 8; i++) {
    if (brush[i].w > 0.01) {
      vec3 q = base - brush[i].xyz;
      float w = exp(-dot(q, q) * 13.0) * brush[i].w;
      bend += (brushV[i].xyz - n * 0.06) * w * min(1.0, L * 7.0);
    }
  }
  float mx = L * 1.3, bl = length(bend);
  if (bl > mx)
    bend *= mx / bl;

  /* Tips gather into locks. */

  vec3 cb = (M[part] * vec4(shape(normalize(aC), part), 1.0)).xyz;
  vec3 pull = cb - base;
  pull -= n * dot(pull, n);
  float cl = min(0.86, mix(0.62, 0.12, vel) + uDecay * 0.30) * (guard ? 0.6 : 1.0);
  float t = aV.x, t2 = min(1.0, t + 0.14), ph = aRnd.w * 6.28, cw = k.z * (0.6 + aRnd.x * 0.7);
#define AT(q)                                                   \
  base + f * L * (q) + bend*(q) * (q) + pull * cl * (q) * (q) + \
      (a1 * cos((q) * 10.0 + ph) + a2 * sin((q) * 10.0 + ph) - a1 * cos(ph) - a2 * sin(ph)) * cw*(q)
  vec3 p = AT(t), p2 = AT(t2);
  if (t > 0.95)
    p2 = p + (p - (AT(0.8)));
  vec3 T = normalize(p2 - p + 1e-6), V = normalize(vec3(0.0, 0.0, cam.w) - p),
       side = normalize(cross(T, V) + 1e-6);
  float w = k.y * uWidth * sc * (1.0 - t * t * 0.88) * (0.75 + aRnd.y * 0.5) * (guard ? 0.72 : 1.0) *
            mix(1.0, 0.62, vel);
  w = max(w, 0.30 / cam.z) * step(t, 1.0);
  p += side * aV.y * w * step(0.001, L);
  gl_Position = proj(p);
  if (fade && on)
    cc.rgb = mix(aA.rgb, aB.rgb, min(1.0, g * 1.2));
  vV = vel;
  float dye = 0.0;
  if (uFlow.y > 0.0 && part != 3 && part != 4 && part != 5 && part != 6) {
    vec3 q = part == 0 || part > 7 ? vec3(abs(d.x), d.yz) : normalize(vec3(0.42, 0.9, 0.1)),
         a = vec3(0.0, -0.2, 0.98), b = uFlowD - a;
    float s = clamp(dot(q - a, b) / max(dot(b, b), 0.01), 0.0, 1.0),
          w = distance(q, a + b * s) + (aRnd.x - 0.5) * 0.10;
    float len = length(b);
    dye = (1.0 - smoothstep(mix(0.16, 0.34, s), mix(0.26, 0.52, s), w)) *
          (1.0 - smoothstep(uFlow.x - 0.22, uFlow.x, s * len / 1.6 + 0.02)) * uFlow.y;
    dye *= mix(1.0, 0.55, smoothstep(0.0, 0.5, uFlow.x - s * len / 1.6));
  }
  cc.rgb = mix(cc.rgb, uFlowC, dye * 0.92);
  vec3 c = cc.rgb * mix(0.86 + aRnd.z * 0.24, 0.94 + aRnd.z * 0.10, vel) * (1.0 + hot * 0.25);
  c = mix(c, vec3(0.98, 0.47, 0.50), clamp(pinkc, 0.0, 0.42));
  c = mix(c, vec3(0.17, 0.10, 0.10), brow * 0.92);
  c = mix(c, c * 0.35, rim * 0.8);
  if ((part == 1 || part == 2) && d.z > 0.15)
    c = mix(c, vec3(0.95, 0.70, 0.66),
            smoothstep(0.30, 0.75, d.z) * smoothstep(0.98, 0.70, length(d.xy)) * 0.85);
  c = mix(c, vec3(0.86, 0.56, 0.54), pad * 0.9 * (1.0 - uDecay * 0.4));
  if (part == 5 || part == 6 || part == 3 || part == 4)
    c *= mix(1.0, 0.72, smoothstep(0.2, -0.9, d.y) * 0.6);
  vC = c;
  vN = n;
  vT = T;
  vP = p;
  vt = t;
  vS = (kind == 2 || kind == 4 ? 1.0 : 0.55);
  vL = castOn(base + n * 0.05, part > 7 ? 0 : part) *
       (part > 7 ? 0.95 : mix(1.0, 0.72, 1.0 - smoothstep(0.0, 0.12, L)));
  vG = ao(base, n) * (guard ? 1.12 : 1.0);
}
`, HEAD + /* glsl */ `
in vec3 vC, vN, vT, vP;
in float vt, vS, vL, vG, vV;
out vec4 o;
` + FURLIT + /* glsl */ `

void main() {
  vec3 v = normalize(vec3(0.0, 0.0, cam.w) - vP), n = normalize(vN), T = normalize(vT), c = lin(sick(vC));
  float wrap = clamp(dot(n, uSun) * 0.70 + 0.30, 0.0, 1.0);
  wrap *= wrap;
  float tl = sqrt(max(0.0, 1.0 - pow(dot(T, uSun), 2.0)));
  float depth = mix(mix(0.30, 0.74, vV), 1.0, smoothstep(0.0, 0.85, vt));
  vec3 col = c *
             (uKey * wrap * (0.45 + 0.55 * tl) * mix(0.22, 1.0, vL) +
              amb(normalize(n + vec3(0.0, 0.25, 0.0))) * 0.62 * vG) *
             depth;
  vec3 h = normalize(uSun + v);
  float th = dot(T, h), s1 = pow(max(0.0, 1.0 - pow(th + 0.10, 2.0)), 70.0),
        s2 = pow(max(0.0, 1.0 - pow(th - 0.14, 2.0)), 18.0);
  col += uKey * (s1 * 0.085 * vS + s2 * 0.17 * c) * wrap * vL * vt * (1.0 - uDecay * 0.9);
  float edge = pow(1.0 - max(0.0, dot(n, v)), 3.0);
  vec3 back = normalize(vec3(uSun.x * 1.5, 0.40, -0.35));
  col += c * uGround * max(0.0, -n.y) * 0.55 * vG;
  col += (uRim * (0.12 + c * 1.15) * pow(max(0.0, dot(n, back) * 0.6 + 0.45), 1.6) * 1.7 + uSky * c * 0.35) *
         edge * vt * (1.0 - uDecay * 0.5);
  o = vec4(film(col) * uFade, uFade);
}
`] as const;

export const SKIN = [FURSHAPE + /* glsl */ `
layout(location = 0) in vec4 aDir;
layout(location = 1) in vec4 aA;
layout(location = 2) in vec4 aB;
layout(location = 3) in float aT;
out vec3 vC, vN, vP, vD;
out float vB, vG, vL, vO;
void main() {
  int part = int(aDir.w + 0.5);
  vec3 d = aDir.xyz;
  float g = clamp((uTime - aT) * 2.0, 0.0, 1.0);
  g = aT > 5e4 ? clamp(uTime - (aT - 1e5), 0.0, 1.0) : g;
  vC = mix(aA.rgb, aB.rgb, g);
  vec3 q = shape(d, part), l = q * (part == 9 ? 1.0 : 0.985);
  if (part == 9) {
    l.y += 0.3 * rad[9].y * d.x * d.x * step(0.0, d.y) - 0.0;
    l.x *= 1.0 - 0.28 * smoothstep(0.2, -1.0, d.y);
  }
  vec3 e1 = normalize(cross(d, vec3(0.13, 0.9, 0.31))), e2 = cross(d, e1);
  vec3 nn =
      part == 0
          ? normalize(cross(shape(normalize(d + e1 * 0.03), 0) - q, shape(normalize(d + e2 * 0.03), 0) - q))
          : d / rad[part];
  if (dot(nn, d) < 0.0)
    nn = -nn;
  vN = normalize(mat3(M[part]) * nn);
  vec3 p = (M[part] * vec4(l, 1.0)).xyz;
  vP = p;
  vD = part == 0 ? d : vec3(0.0, 0.0, (part == 1 || part == 2) && d.z > 0.0 ? 1.0 : -1.0);
  vB = part == 9 ? 0.0 : bald(d, part);
  vG = part == 9 ? 1.0 : 0.0;
  vL = castOn(p + vN * 0.03, part == 9 ? 0 : part);
  vO = ao(p, vN);
  gl_Position = proj(p);
}
`,
HEAD + /* glsl */ `
in vec3 vC, vN, vP, vD;
in float vB, vG, vL, vO;
uniform float uClose;
out vec4 o;
` + FURLIT + /* glsl */ `

void main() {
  vec3 v = normalize(vec3(0.0, 0.0, cam.w) - vP), n = normalize(vN), d = normalize(vD);
  float fz = 1.0 - smoothstep(0.25, 0.62, distance(d, normalize(vec3(0.0, -0.06, 1.0))));
  vec3 c = mix(sick(vC) * mix(0.60, 0.90, fz), vec3(0.70, 0.60, 0.55), vB * 0.35);
  float e = distance(vec3(abs(d.x), d.yz), normalize(vec3(0.335, 0.235, 0.90)));
  c = mix(c, vec3(0.13, 0.075, 0.075), smoothstep(0.222, 0.185, e) * (1.0 - uClose));
  if (e < 0.24)
    c *= mix(1.0, 1.12, uClose);
  c = mix(c, vC, vG);
  c = lin(c);
  float k = clamp(dot(n, uSun) * 0.6 + 0.4, 0.0, 1.0);
  vec3 col = c * (uKey * k * k * mix(0.25, 1.0, vL) + amb(n) * 0.65 * vO);
  vec3 h = normalize(uSun + v);
  float nh = max(0.0, dot(n, h));
  col += vG * (uKey * (pow(nh, 90.0) * 0.75 + pow(nh, 12.0) * 0.10) +
               uSky * pow(1.0 - max(0.0, dot(n, v)), 3.0) * 0.22 + uSky * smoothstep(0.55, 0.95, n.y) * 0.10);
  o = vec4(film(col) * uFade, uFade);
}
`] as const;

export const EYE = [HEAD + PROJ + BODY + /* glsl */ `
layout(location = 0) in vec4 aDir;
uniform int uPart;
out vec3 vL, vN, vP;
void main() {
  vec3 d = aDir.xyz;
  vL = d;
  vN = normalize(mat3(M[uPart]) * d);
  vec3 p = (M[uPart] * vec4(d * rad[uPart], 1.0)).xyz;
  vP = p;
  gl_Position = proj(p);
}
`,
HEAD + /* glsl */ `
in vec3 vL, vN, vP;
uniform float uSide, uClose, uTilt, uSmile, uPupil, uWet, uLow, uHeart;
uniform vec2 uGaze;
uniform vec3 uLid, uIris;
out vec4 o;
` + FURLIT + NOISE + /* glsl */ `

void main() {
  vec3 v = normalize(vec3(0.0, 0.0, cam.w) - vP), n = normalize(vN), l = normalize(vL),
       g = normalize(vec3(uGaze, 1.0));
  float x = l.x * uSide, y = l.y;

  /* The iris sits behind a clear cornea, so what you see is shifted by refraction. */

  vec3 il = normalize(l - vec3(v.x, v.y, 0.0) * 0.05);
  float a = acos(clamp(dot(il, g), -1.0, 1.0)), r = 1.02, pu = uPupil * 0.60;
  vec2 q = (il - g * dot(il, g)).xy;
  float an = atan(q.y, q.x), aw = fwidth(a);
  float fib = 0.5 + 0.5 * sin(an * 46.0 + sin(an * 11.0) * 2.6 + a * 3.0),
        fib2 = 0.5 + 0.5 * sin(an * 21.0 + a * 9.0);
  float ra = clamp((a - pu) / (r - pu), 0.0, 1.0);
  vec3 iris = mix(uIris * 1.5, uIris * 0.62, ra) * (0.72 + 0.38 * mix(fib, fib2, 0.4));
  iris *= mix(0.45, 1.55, smoothstep(0.55, -0.65, q.y + q.x * 0.25));
  iris = mix(iris, uIris * 0.16, smoothstep(0.72, 1.0, ra));
  iris = mix(iris, uIris * 1.9, exp(-ra * 9.0) * 0.35);
  vec3 white = mix(vec3(0.93, 0.90, 0.87), vec3(0.86, 0.74, 0.60), uDecay * 0.8);
  vec3 c = lin(mix(iris, white, smoothstep(r - aw, r + 0.05 + aw, a)));
  c = mix(lin(vec3(0.03, 0.022, 0.035)), c, smoothstep(pu - aw, pu + 0.035 + aw, a));
  if (uHeart > 0.01) {
    vec2 h = q * 1.75;
    h.y += 0.08;
    h /= max(0.01, uHeart);
    float s = pow(max(0.0, 1.0), 1.0) * (pow(dot(h, h) - 0.36, 3.0) - h.x * h.x * h.y * h.y * h.y * 1.2);
    c = mix(c, vec3(0.82, 0.03, 0.10), step(s, 0.0));
  }
  float mid = uSmile * (0.34 - 0.80 * x * x) - 0.05,
        top =
            mix(1.02 - 0.25 * x * x, mid, uClose) - 1.5 * uClose * (1.0 - uClose) * x * x + uTilt * x * 0.55,
        bot = mix(-1.12 + uLow, mid, uClose) + 1.1 * uClose * (1.0 - uClose) * x * x, e = fwidth(y) * 1.2;
  float shade = mix(0.42, 1.0, smoothstep(0.02, 0.55, top - y));
  c *= (uKey * clamp(dot(n, uSun) * 0.5 + 0.55, 0.0, 1.0) * 0.62 + amb(n) * 0.62) * shade;

  /* Reflections: a soft window of sky, a sharp sun, and a low bounce. */

  vec3 rf = reflect(-v, n);
  float sky = smoothstep(0.12, 0.75, rf.y + rf.x * -0.15);
  c += uSky * sky * 0.055 * shade;
  float fr = pow(1.0 - max(0.0, dot(n, v)), 4.0);
  c += uSky * fr * 0.25;
  float l1 = distance(n, normalize(vec3(-0.30, 0.44, 0.86))),
        l2 = distance(n, normalize(vec3(0.30, -0.36, 0.9)));
  c += (smoothstep(0.215, 0.165, l1) * 1.9 * (uKey * 0.5 + uSky * 0.5 + 0.15) +
        smoothstep(0.13, 0.03, l2) * 0.42 * (uSky + 0.1)) *
       smoothstep(-0.02, 0.08, top - y);
  c += uWet *
       (smoothstep(0.10, 0.06, distance(n, normalize(vec3(0.04 + sin(uTime * 5.0) * 0.015, -0.62, 0.8)))) *
            0.9 +
        smoothstep(0.20, 0.06, y - bot) * 0.45) *
       (uSky + 0.2);
  float up = smoothstep(-e, e, y - top), dn = smoothstep(-e, e, bot - y),
        lidk = clamp(dot(n, uSun) * 0.6 + 0.4, 0.0, 1.0);
  float hair = n2(vec2(l.x * 46.0 + sin(l.y * 9.0) * 1.5, l.y * 9.0)) * 0.6 +
               n2(vec2(l.x * 90.0, l.y * 16.0 + 4.0)) * 0.4;
  vec3 lid = lin(mix(sick(uLid), vec3(0.50, 0.43, 0.37), uDecay * 0.6) * mix(0.93, 0.95, uDecay)) *
             (uKey * lidk * lidk * 0.92 + amb(n) * 0.52) * (0.60 + 0.50 * hair) *
             mix(0.80, 1.0, smoothstep(0.0, 0.35, abs(y - top))) *
             mix(1.0, 0.78, smoothstep(0.45, 0.95, length(l.xy)) * uClose);
  float gap = min(abs(y - top), mix(9.0, abs(y - bot), step(0.35, uClose))),
        lw = mix(0.032, 0.088 * sqrt(max(0.0, 1.0 - pow(abs(x) / 0.92, 2.6))) + 0.004, uClose),
        line = 1.0 - smoothstep(lw, lw + 0.018 + e * 1.5, gap);
  c = mix(c, lid, max(up, dn));
  c = mix(c, vec3(0.006, 0.003, 0.004), line);
  float rimk = smoothstep(0.05, 0.50, dot(l, vec3(0.0, 0.0, 1.0)));
  c *= mix(mix(0.10, 0.90, max(up, dn)), 1.0, rimk);
  o = vec4(film(c) * uFade, uFade);
}
`] as const;

export const LEAF = [HEAD + PROJ + BODY + /* glsl */ `
layout(location = 0) in vec2 aV;
layout(location = 1) in vec4 uL;
layout(location = 2) in vec4 uS;
layout(location = 3) in vec4 aCol;
layout(location = 4) in vec3 aTip;
uniform float uWilt;
out vec2 vU;
out vec3 vN, vP, vCol, vTip;
/* uL: which way it faces, how far it leans, and where it starts. uS: length, width, curl and where it is widest. */
void main() {
  float uPit = aCol.a;
  vCol = aCol.rgb;
  vTip = aTip;
  float t = aV.x, w = uS.y * pow(max(0.0, sin(3.1416 * pow(t, uS.w))), 0.8) + 0.008 * (1.0 - t);
  float curve = uS.z + uWilt * 2.3, a = uL.y + curve * t * 0.5, L = uS.x;
  vec3 p = vec3(aV.y * w, cos(a) * t * L, sin(a) * t * L + abs(aV.y) * w * 0.35);
  float c = cos(uL.x), s = sin(uL.x);
  p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  vec3 n = vec3(s * cos(a) + aV.y * 0.5 * c, -sin(a), c * cos(a) - aV.y * 0.5 * s);
  float cp = cos(uPit), sp = sin(uPit);
  p.yz = vec2(cp * p.y - sp * p.z, sp * p.y + cp * p.z);
  n.yz = vec2(cp * n.y - sp * n.z, sp * n.y + cp * n.z);
  p.x += sin(uTime * 1.8 + uL.z * 5.0 + step(uPit, 0.01) * uL.x * 3.0) * 0.03 * (uPit > 0.01 ? 1.0 : t);
  p += vec3(uL.z, uL.w, 0.0);
  vN = normalize(mat3(M[10]) * n);
  p = (M[10] * vec4(p, 1.0)).xyz;
  vP = p;
  vU = vec2(t, aV.y);
  gl_Position = proj(p);
}
`,
HEAD + /* glsl */ `
in vec2 vU;
in vec3 vN, vP, vCol, vTip;
uniform float uWilt;
out vec4 o;
` + FURLIT + /* glsl */ `

void main() {
  vec3 v = normalize(vec3(0.0, 0.0, cam.w) - vP), n = normalize(vN);
  if (dot(n, v) < 0.0)
    n = -n;
  vec3 c = mix(vCol, vTip, vU.x);
  c = mix(c, vec3(0.50, 0.38, 0.2) * (0.6 + vU.x * 0.5), uWilt * 0.85);
  c *= 1.0 - 0.16 * smoothstep(0.10, 0.02, abs(vU.y)) - 0.05 * sin(vU.x * 34.0 - abs(vU.y) * 8.0);
  c = lin(c);
  float k = clamp(dot(n, uSun) * 0.6 + 0.4, 0.0, 1.0), thr = clamp(-dot(n, uSun) * 0.5 + 0.3, 0.0, 1.0);
  vec3 col = c * (uKey * (k * k + thr * 0.55) + amb(n) * 0.6) +
             uKey * pow(max(0.0, dot(n, normalize(uSun + v))), 30.0) * 0.06;
  o = vec4(film(col) * uFade, uFade);
}
`] as const;

export const FACE = [FURSHAPE + /* glsl */ `
layout(location = 0) in vec2 aV;
out vec2 vU;
out vec3 vN;
void main() {
  vec3 d = normalize(vec3(aV.x * 0.78, aV.y * 0.78, 1.0));
  vec3 p = shape(d, 0) + d * 0.032;
  vN = normalize(mat3(M[0]) * d);
  p = (M[0] * vec4(p, 1.0)).xyz;
  vU = vec2(aV.x * 0.5 + 0.5, 0.5 - aV.y * 0.5);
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
  vec3 n = normalize(vN);
  float k = clamp(dot(n, uSun) * 0.5 + 0.5, 0.0, 1.0);
  vec3 q = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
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
  float ct = 1.0 - 0.75 * exp(-pow(length(vP.xz * vec2(1.0, 1.15) - vec2(0.0, 0.05)) / (0.95 * min(1.1, length(M[0][1].xyz))), 4.0)) * near;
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
  float r = length((g - vec2(0.0, 0.42)) * vec2(1.0, 0.92)) / min(1.1, length(M[0][1].xyz));
  float press = smoothstep(0.95, 1.6, r);
  H *= mix(0.12, 1.0, press);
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
  vL = s * mix(0.5, 1.0, smoothstep(0.55, 1.35, r + t * 0.25)) *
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
export const WEAR = [HEAD + PROJ + BODY + /* glsl */ `
layout(location = 0) in vec3 aP;
layout(location = 1) in vec3 aN;
layout(location = 2) in vec2 aU;
layout(location = 3) in vec3 aC;
layout(location = 4) in vec4 aStuff;
uniform float uSettle;
uniform vec3 uDrag;
out vec3 vP, vN, vC;
out vec2 vU;
out vec4 vStuff;
out float vL;
void main() {
  float loose = smoothstep(-0.45, -1.0, aP.y);
  vec3 q = aP * mix(0.92, 1.0, uSettle) + vec3(0.0, (1.0 - uSettle) * 0.5, 0.0) + uDrag * loose;
  vec3 p = (M[0] * vec4(q, 1.0)).xyz;
  vP = p;
  vN = normalize(mat3(M[0]) * aN);
  vC = aC;
  vU = aU;
  vStuff = aStuff;
  float s = 1.0;
  for (int i = 1; i < 5; i++)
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
