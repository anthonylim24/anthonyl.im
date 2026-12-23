/**
 * Lim's effects: pooled, instanced particles (confetti, dust puffs, impact
 * stars, hearts). CPU-light: one draw call per pool, no allocation after
 * start-up.
 */
import * as THREE from 'three'

type Particle = {
  p: THREE.Vector3
  v: THREE.Vector3
  axis: THREE.Vector3
  angle: number
  spin: number
  life: number
  span: number
  size: number
}

type PoolConfig = {
  gravity: number
  /** Velocity decay per second. */
  drag: number
  /** Face the camera (stars, hearts) instead of tumbling (confetti). */
  billboard?: boolean
  /** Side-to-side flutter as it falls. */
  flutter?: number
  /** Come to rest on the floor instead of passing through it. */
  settle?: boolean
  /** Size over normalized age 0..1. */
  shape: (k: number) => number
}

const dummy = new THREE.Object3D()
const quat = new THREE.Quaternion()
const tint = new THREE.Color()

export class Pool {
  readonly mesh: THREE.InstancedMesh
  private readonly items: Particle[]
  private next = 0

  constructor(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    count: number,
    private readonly cfg: PoolConfig,
  ) {
    this.mesh = new THREE.InstancedMesh(geo, mat, count)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.items = Array.from({ length: count }, () => ({
      p: new THREE.Vector3(),
      v: new THREE.Vector3(),
      axis: new THREE.Vector3(0, 0, 1),
      angle: 0,
      spin: 0,
      life: 0,
      span: 1,
      size: 1,
    }))
    for (let i = 0; i < count; i++) this.mesh.setColorAt(i, tint.set('#ffffff'))
  }

  spawn(hex: string, life: number, size = 1): Particle {
    const i = this.next++ % this.items.length
    const it = this.items[i]
    it.life = it.span = life
    it.size = size
    it.angle = 0
    it.spin = 0
    it.axis.set(0, 0, 1)
    this.mesh.setColorAt(i, tint.set(hex))
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    return it
  }

  step(dt: number, t: number, camera: THREE.Camera) {
    const { gravity, drag, billboard, flutter, settle, shape } = this.cfg
    let any = false
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i]
      if (it.life <= 0) {
        dummy.scale.setScalar(0)
      } else {
        any = true
        it.life -= dt
        if (!settle || it.p.y > 0.02) {
          it.v.y -= gravity * dt
          it.v.multiplyScalar(Math.exp(-drag * dt))
          if (flutter) it.v.x += Math.sin(t * 7 + i) * flutter * dt
          it.p.addScaledVector(it.v, dt)
          it.angle += it.spin * dt
        } else {
          it.p.y = 0.012
          it.axis.set(1, 0, 0)
          it.angle = -Math.PI / 2
        }
        dummy.position.copy(it.p)
        if (billboard) {
          dummy.quaternion.copy(camera.quaternion)
          dummy.rotateZ(it.angle)
        } else {
          dummy.quaternion.copy(quat.setFromAxisAngle(it.axis, it.angle))
        }
        dummy.scale.setScalar(Math.max(0, it.size * shape(1 - Math.max(0, it.life) / it.span)))
      }
      dummy.updateMatrix()
      this.mesh.setMatrixAt(i, dummy.matrix)
    }
    this.mesh.instanceMatrix.needsUpdate = true
    this.mesh.visible = any
  }
}

export function starGeometry(points = 4, inner = 0.36): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : 1
    const a = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r)
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r)
  }
  shape.closePath()
  return new THREE.ShapeGeometry(shape)
}

export function heartGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape()
  s.moveTo(0, -0.9)
  s.bezierCurveTo(-1.5, 0.1, -0.95, 1.15, 0, 0.42)
  s.bezierCurveTo(0.95, 1.15, 1.5, 0.1, 0, -0.9)
  return new THREE.ShapeGeometry(s, 10)
}
