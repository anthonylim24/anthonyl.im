import { Color, Mesh, MeshBasicMaterial, MeshStandardMaterial, Texture } from "three"
import { expect, it } from "vitest"
import { prepareTile } from "../tilesGround"

it("shares a changing grade with streamed tiles without lighting prelit imagery twice", () => {
  const tint = new Color()
  const map = new Texture()
  const first = new MeshStandardMaterial({ map })
  prepareTile(new Mesh(undefined, first), 4, tint)
  expect(first.emissiveMap).toBe(map)
  expect(first.color.getHex()).toBe(0)
  expect(map.anisotropy).toBe(4)
  tint.setRGB(1, 0.91, 0.8)
  const late = new MeshBasicMaterial({ map })
  prepareTile(new Mesh(undefined, late), 4, tint)
  expect(late.color).toBe(tint)
  expect(first.emissive).toBe(tint)
  tint.setRGB(0.44, 0.5, 0.62)
  expect(first.emissive.b).toBe(0.62)
  expect(first.color.getHex()).toBe(0)
})
