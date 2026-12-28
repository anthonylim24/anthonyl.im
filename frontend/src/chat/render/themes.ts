/**
 * Each character's home light, by day and by night. Colors are linear; `sun` and `box` (the softbox the
 * wet coat mirrors) point toward the light.
 */
import type { CharacterId } from '../body/shapes'

type V3 = readonly [number, number, number]
type V4 = readonly [number, number, number, number]
export type Theme = {
  sun: V3
  sunCol: V3
  skyTop: V3
  skyMid: V3
  skyLow: V3
  /** Haze and its density: what light shafts show in. */
  fog: V4
  box: V4
  rim: V4
  exposure: number
  bloom: number
  dof: number
  vignette: number
  /** Brightness of the lamps in the set. */
  practicals: number
}

export const THEMES: Record<CharacterId, { day: Theme; night: Theme }> = {
  mochi: {
    day: {
      sun: [-0.70, 0.42, 0.50], sunCol: [4.6, 2.75, 1.40], skyTop: [0.72, 0.66, 0.70], skyMid: [0.62, 0.52, 0.50], skyLow: [0.55, 0.32, 0.22],
      fog: [1.0, 0.66, 0.40, 0.022], box: [-0.50, 0.80, 0.52, 7], rim: [1, 0.72, 0.55, 1.3], exposure: 0.74, bloom: 0.10, dof: 0.8, vignette: 0.30, practicals: 0.3,
    },
    night: {
      sun: [-0.70, 0.42, 0.50], sunCol: [0.55, 0.80, 1.55], skyTop: [0.17, 0.17, 0.33], skyMid: [0.19, 0.15, 0.27], skyLow: [0.24, 0.13, 0.13],
      fog: [0.30, 0.42, 0.85, 0.022], box: [-0.50, 0.80, 0.52, 3.4], rim: [1, 0.55, 0.32, 1.3], exposure: 1.15, bloom: 0.14, dof: 0.8, vignette: 0.45, practicals: 1,
    },
  },
  soda: {
    day: {
      sun: [0.50, 0.72, -0.48], sunCol: [3.6, 3.35, 2.9], skyTop: [0.42, 0.66, 1.0], skyMid: [0.78, 0.92, 1.0], skyLow: [0.30, 0.58, 0.60],
      fog: [0.8, 0.95, 1, 0], box: [-0.5, 0.78, 0.52, 8], rim: [1, 0.97, 0.9, 1.8], exposure: 0.68, bloom: 0.10, dof: 0.75, vignette: 0.16, practicals: 1,
    },
    night: {
      sun: [0.50, 0.66, -0.55], sunCol: [2.4, 1.05, 0.95], skyTop: [0.16, 0.17, 0.42], skyMid: [0.62, 0.32, 0.42], skyLow: [0.16, 0.20, 0.36],
      fog: [0.9, 0.5, 0.5, 0], box: [-0.5, 0.78, 0.52, 4.5], rim: [1, 0.55, 0.5, 1.8], exposure: 0.98, bloom: 0.13, dof: 0.75, vignette: 0.32, practicals: 0.45,
    },
  },
  flan: {
    day: {
      sun: [-0.48, 0.70, 0.50], sunCol: [3.5, 3.1, 2.5], skyTop: [0.62, 0.68, 0.74], skyMid: [0.56, 0.55, 0.52], skyLow: [0.42, 0.28, 0.22],
      fog: [1, 0.9, 0.7, 0], box: [-0.45, 0.74, 0.55, 7], rim: [0.7, 0.9, 1, 1.2], exposure: 0.76, bloom: 0.10, dof: 1, vignette: 0.25, practicals: 1.6,
    },
    night: {
      sun: [-0.28, 0.86, 0.40], sunCol: [3.7, 2.25, 1.12], skyTop: [0.23, 0.22, 0.24], skyMid: [0.24, 0.20, 0.18], skyLow: [0.32, 0.15, 0.09],
      fog: [1, 0.6, 0.3, 0], box: [-0.45, 0.74, 0.55, 4.5], rim: [0.30, 0.80, 0.82, 2.0], exposure: 0.80, bloom: 0.15, dof: 1, vignette: 0.42, practicals: 0.5,
    },
  },
  cub: {
    day: {
      sun: [0.52, 0.72, -0.30], sunCol: [4.2, 3.35, 2.35], skyTop: [0.62, 0.62, 0.70], skyMid: [0.66, 0.54, 0.56], skyLow: [0.26, 0.24, 0.14],
      fog: [1.0, 0.74, 0.66, 0.016], box: [-0.5, 0.80, 0.50, 5.5], rim: [1, 0.96, 0.6, 1.8], exposure: 0.74, bloom: 0.13, dof: 1, vignette: 0.30, practicals: 1,
    },
    night: {
      sun: [0.52, 0.72, -0.30], sunCol: [0.75, 1.15, 1.75], skyTop: [0.10, 0.19, 0.27], skyMid: [0.11, 0.19, 0.24], skyLow: [0.05, 0.10, 0.08],
      fog: [0.32, 0.62, 0.80, 0.024], box: [-0.5, 0.80, 0.50, 2.8], rim: [0.6, 0.9, 1, 1.8], exposure: 1.30, bloom: 0.17, dof: 1, vignette: 0.45, practicals: 0.5,
    },
  },
  moon: {
    day: {
      sun: [0.30, 0.90, -0.10], sunCol: [1.6, 2.9, 3.1], skyTop: [0.22, 0.62, 0.82], skyMid: [0.20, 0.48, 0.66], skyLow: [0.08, 0.20, 0.34],
      fog: [0.18, 0.58, 0.72, 0.022], box: [-0.4, 0.8, 0.45, 4.5], rim: [0.6, 0.95, 1, 1.8], exposure: 0.92, bloom: 0.17, dof: 0.9, vignette: 0.35, practicals: 1,
    },
    night: {
      sun: [0.30, 0.90, -0.10], sunCol: [0.75, 1.25, 2.3], skyTop: [0.15, 0.20, 0.55], skyMid: [0.13, 0.14, 0.40], skyLow: [0.07, 0.05, 0.19],
      fog: [0.16, 0.20, 0.62, 0.018], box: [-0.4, 0.8, 0.45, 3], rim: [0.45, 0.72, 1, 2], exposure: 1.18, bloom: 0.23, dof: 0.9, vignette: 0.45, practicals: 1,
    },
  },
}
