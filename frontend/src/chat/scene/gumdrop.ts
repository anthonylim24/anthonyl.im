import { icosphere } from '../../three/jelly'

/** Gumdrop: a squat sphere, wider and flat at the base. */
export function gumdropRest(detail: number): { positions: Float32Array; index: Uint32Array } {
  const { positions, index } = icosphere(1, detail)
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1]
    const widen = 1 + 0.16 * ((1 - y) / 2) ** 1.6
    // The base flattens through a smooth curve, not a crease: no corner to
    // show when Lim squashes, puffs up or turns over.
    let ny = y * 0.95
    if (ny < -0.5) ny = -0.5 - 0.36 * Math.tanh((-0.5 - ny) / 0.36)
    positions[i] *= widen
    positions[i + 1] = ny
    positions[i + 2] *= widen * 0.92
  }
  return { positions, index }
}
