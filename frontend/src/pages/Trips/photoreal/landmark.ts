import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Mesh, MeshStandardMaterial } from "three"

// Cartographic symbols, never guesses about the architecture at an address.
const symbols = {
  hall: ["landmark", "museum", "palace", "temple", "shrine", "place_of_worship", "monastery", "synagogue", "mosque"],
  grove: ["park", "garden", "forest"],
  shop: ["restaurant", "cafe", "market", "bar", "shopping", "dining"],
  tower: ["viewpoint", "lookout", "castle", "cathedral", "church", "basilica", "chapel"],
  inn: ["hotel", "lodging", "neighborhood"],
}

type SymbolName = keyof typeof symbols

function symbolFor(category?: string) {
  const key = category
    ?.trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
  if (!key) return null
  return (Object.keys(symbols) as SymbolName[]).find((name) => symbols[name].includes(key)) ?? null
}

const ivory = 0xfff2ce
const shade = 0xc29b75
const ink = 0x26394a
const orange = 0xff6027

// One opaque draw, with creases preserved at the folds. Only the symbols
// actually visited get built. All use the same lacquer and catch the day sun.
function model(name: SymbolName) {
  const vertices: number[] = []
  const colors: number[] = []
  const tint = new Color()
  function stamp(shape: BufferGeometry, color: number, x: number, y: number, z: number) {
    const p = shape.getAttribute("position")
    const index = shape.getIndex()!
    tint.set(color)
    for (let i = 0; i < index.count; i++) {
      const j = index.getX(i)
      vertices.push(x + p.getX(j), y + p.getY(j), z + p.getZ(j))
      colors.push(tint.r, tint.g, tint.b)
    }
    shape.dispose()
  }
  function block(color: number, x: number, y: number, z: number, w: number, h: number, d: number, pitch = 0) {
    stamp(new BoxGeometry(w, h, d).rotateX(pitch), color, x, y, z)
  }
  function turn(color: number, x: number, y: number, z: number, bottom: number, top: number, h: number, sides = 8) {
    stamp(new CylinderGeometry(top, bottom, h, sides), color, x, y, z)
  }

  turn(ink, 0, 0.07, 0, 0.81, 0.94, 0.14, 24)
  turn(orange, 0, 0.17, 0, 0.94, 0.94, 0.06, 24)
  turn(ivory, 0, 0.23, 0, 0.94, 0.87, 0.06, 24)
  turn(ink, 0, 0.265, 0, 0.77, 0.77, 0.01, 24)
  switch (name) {
    case "hall":
      block(shade, 0, 0.34, 0, 1.26, 0.14, 0.88)
      block(ivory, 0, 0.44, 0, 1.16, 0.08, 0.8)
      block(ink, 0, 0.78, -0.12, 1, 0.62, 0.42)
      for (const x of [-0.48, -0.16, 0.16, 0.48]) turn(ivory, x, 0.78, 0.26, 0.092, 0.072, 0.62)
      block(ivory, 0, 1.12, 0, 1.3, 0.13, 0.95)
      stamp(new CylinderGeometry(0.74, 0.74, 0.98, 3).scale(1, 0.96, 0.36).rotateX(-Math.PI / 2), orange, 0, 1.31, 0)
      break
    case "grove":
      for (const [x, z, h, leaf] of [
        [-0.35, 0.15, 1, 0x67ac89],
        [0.03, -0.23, 1.56, 0x27716a],
        [0.39, 0.22, 0.78, 0xa8c678],
      ] as const) {
        turn(shade, x, 0.46, z, 0.08, 0.07, 0.4)
        turn(leaf, x, 0.51 + h * 0.32, z, 0.35, 0.04, h * 0.64)
        turn(leaf, x, 0.51 + h * 0.65, z, 0.29, 0, h * 0.7)
      }
      break
    case "shop":
      block(shade, 0, 0.69, -0.1, 1.1, 0.84, 0.73)
      block(ink, 0, 0.69, 0.28, 0.94, 0.66, 0.05)
      block(ivory, 0.18, 0.69, 0.32, 0.07, 0.7, 0.05)
      block(orange, -0.2, 0.45, 0.34, 0.62, 0.09, 0.14)
      for (let i = -3; i <= 3; i++) {
        const color = i % 2 ? orange : ivory
        block(color, i * 0.18, 1.14, 0.04, 0.18, 0.1, 1.1, 0.24)
        block(color, i * 0.18, 0.95, 0.56, 0.18, 0.14, 0.08)
      }
      break
    case "tower":
      turn(ivory, 0, 0.85, 0, 0.38, 0.3, 1.16)
      turn(ink, 0, 1.18, 0, 0.373, 0.37, 0.24)
      turn(shade, 0, 1.36, 0, 0.46, 0.48, 0.12)
      turn(orange, 0, 1.75, 0, 0.54, 0, 0.7)
      block(ink, 0, 0.51, 0.35, 0.18, 0.48, 0.08)
      break
    case "inn":
      block(ivory, 0, 0.94, 0, 1, 1.34, 0.78)
      block(ink, 0, 0.47, 0.4, 0.26, 0.4, 0.05)
      for (const x of [-0.32, 0, 0.32]) {
        for (const y of [0.86, 1.14, 1.42]) block(ink, x, y, 0.4, 0.17, 0.17, 0.04)
      }
      block(orange, 0, 1.65, 0, 1.13, 0.12, 0.9)
      block(orange, 0, 0.68, 0.52, 0.66, 0.07, 0.34)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute(vertices, 3))
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  return geometry
}

export class Landmark {
  private readonly cache = new Map<SymbolName, BufferGeometry>()
  private readonly empty = new BufferGeometry()
  readonly mesh = new Mesh(this.empty, new MeshStandardMaterial({ transparent: true, vertexColors: true, roughness: 0.46, metalness: 0.06 }))

  constructor() {
    // Draw after the translucent route (including its through-wall ghost)
    // while still depth testing against the real terrain.
    this.mesh.renderOrder = 23
    this.mesh.visible = false
  }

  select(category?: string) {
    const key = symbolFor(category)
    this.mesh.visible = !!key
    if (!key) return
    const geometry = this.cache.get(key) ?? model(key)
    this.cache.set(key, geometry)
    this.mesh.geometry = geometry
  }

  dispose() {
    for (const geometry of this.cache.values()) geometry.dispose()
    this.cache.clear()
    this.empty.dispose()
    this.mesh.material.dispose()
  }
}
