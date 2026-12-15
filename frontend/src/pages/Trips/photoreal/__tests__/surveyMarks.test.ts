import { Group, Matrix4, Vector3 } from "three"
import { describe, expect, it, vi } from "vitest"
import { SurveyMarks } from "../surveyMarks"

describe("stop footprints", () => {
  it("keeps one batch through day changes and releases superseded instance buffers", () => {
    const marks = new SurveyMarks()
    const parent = new Group()
    const old = marks.mesh
    const released = vi.fn()
    old.addEventListener("dispose", released)
    parent.add(old)
    marks.resize(8)
    expect(released).toHaveBeenCalledOnce()
    expect(parent.children).toEqual([marks.mesh])
    const full = marks.mesh
    marks.resize(0)
    expect(full.visible).toBe(false)
    marks.resize(3)
    expect(marks.mesh).toBe(full)
    expect(full.visible).toBe(true)
    expect(full.count).toBe(3)
    marks.set(2, -12, 8, 17, 3)
    const transform = new Matrix4()
    full.getMatrixAt(2, transform)
    expect(new Vector3().setFromMatrixPosition(transform).toArray()).toEqual([-12, 8, 17])
    const disposed = vi.fn()
    full.geometry.addEventListener("dispose", disposed)
    full.material.addEventListener("dispose", disposed)
    full.addEventListener("dispose", disposed)
    marks.dispose()
    expect(disposed).toHaveBeenCalledTimes(3)
  })
})
