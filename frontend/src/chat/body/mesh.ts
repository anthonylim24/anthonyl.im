/**
 * A jelly's skin as triangles, from its distance field (surface nets): one vertex per grid cell the skin
 * passes through, slid onto the skin itself. The litter is drawn from it, and so is Lim without WebGPU.
 */
import type { Vec3 } from '../../three/jelly'
import { SHAPES, sdfNormal, toSkin, type CharacterId } from './shapes'
import { BASE } from './lattice'

export type SkinMesh = { positions: Float32Array; normals: Float32Array; index: Uint32Array }

const made = new Map<string, SkinMesh>()

/** `cell` is the grid's pitch; feet at `BASE`, as the lattice has them. */
export function skinMesh(id: CharacterId, cell: number): SkinMesh {
  const key = `${id} ${cell}`
  const known = made.get(key)
  if (known) return known
  const { sdf, lo, hi } = SHAPES[id]
  const from = lo.map((v) => v - cell * 1.5)
  const n = hi.map((v, k) => Math.ceil((v - from[k]) / cell) + 2)
  const [nx, ny, nz] = n
  const at = (x: number, y: number, z: number) => x + nx * (y + ny * z)
  const d = new Float32Array(nx * ny * nz)
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) d[at(x, y, z)] = sdf(from[0] + x * cell, from[1] + y * cell, from[2] + z * cell)
  const cellOf = new Int32Array(d.length).fill(-1)
  const positions: number[] = []
  const normals: number[] = []
  for (let z = 0; z + 1 < nz; z++) for (let y = 0; y + 1 < ny; y++) for (let x = 0; x + 1 < nx; x++) {
    const sum = [0, 0, 0]
    let hits = 0
    for (let k = 0; k < 3; k++) for (let u = 0; u < 2; u++) for (let v = 0; v < 2; v++) {
      // The cell's twelve edges: four along each axis.
      const a = [0, 0, 0]
      a[(k + 1) % 3] = u
      a[(k + 2) % 3] = v
      const b = [...a]
      b[k] = 1
      const da = d[at(x + a[0], y + a[1], z + a[2])]
      const db = d[at(x + b[0], y + b[1], z + b[2])]
      if (da < 0 === db < 0) continue
      a[k] = da / (da - db)
      for (let i = 0; i < 3; i++) sum[i] += a[i]
      hits++
    }
    if (!hits) continue
    const p = toSkin(sdf, [from[0] + (x + sum[0] / hits) * cell, from[1] + (y + sum[1] / hits) * cell, from[2] + (z + sum[2] / hits) * cell] as Vec3)
    cellOf[at(x, y, z)] = positions.length / 3
    positions.push(p[0], p[1] + BASE, p[2])
    normals.push(...sdfNormal(sdf, p))
  }
  const index: number[] = []
  const step = [1, nx, nx * ny]
  for (let z = 1; z + 1 < nz; z++) for (let y = 1; y + 1 < ny; y++) for (let x = 1; x + 1 < nx; x++) {
    const i = at(x, y, z)
    for (let k = 0; k < 3; k++) {
      const inside = d[i] < 0
      if (inside === d[i + step[k]] < 0) continue
      // The four cells round this edge.
      const u = step[(k + 1) % 3]
      const v = step[(k + 2) % 3]
      const q = [cellOf[i - u - v], cellOf[i - v], cellOf[i], cellOf[i - u]]
      if (inside) index.push(q[0], q[1], q[2], q[0], q[2], q[3])
      else index.push(q[0], q[2], q[1], q[0], q[3], q[2])
    }
  }
  const mesh = { positions: new Float32Array(positions), normals: new Float32Array(normals), index: new Uint32Array(index) }
  made.set(key, mesh)
  return mesh
}
