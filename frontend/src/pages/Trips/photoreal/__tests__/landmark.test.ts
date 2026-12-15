import { expect, it, vi } from "vitest"
import { Landmark } from "../landmark"

it("shares the lacquer, retains one mesh and releases every visited miniature", () => {
  const badge = new Landmark()
  const mesh = badge.mesh
  expect(mesh.visible).toBe(false)
  const release = vi.fn()
  mesh.material.addEventListener("dispose", release)
  const models = ["museum", "park", "market", "hotel", "viewpoint"].map((category) => {
    badge.select(category)
    expect(mesh.visible).toBe(true)
    const geometry = mesh.geometry
    geometry.addEventListener("dispose", release)
    geometry.computeBoundingBox()
    expect(geometry.boundingBox!.min.y).toBeCloseTo(0)
    expect(geometry.boundingBox!.max.y).toBeLessThan(2.2)
    expect(geometry.getAttribute("position").count).toBeLessThan(3000)
    for (const key of ["normal", "position", "color"]) expect(geometry.getAttribute(key).array.every(Number.isFinite)).toBe(true)
    return geometry
  })
  expect(new Set(models).size).toBe(5)
  badge.select(" Place-of worship ")
  expect(mesh.geometry).toBe(models[0])
  badge.select("unsupported")
  expect(mesh.visible).toBe(false)
  badge.select()
  expect(mesh.visible).toBe(false)
  badge.dispose()
  expect(release).toHaveBeenCalledTimes(6)
})
