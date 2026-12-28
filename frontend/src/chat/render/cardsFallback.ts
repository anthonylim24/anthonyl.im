/** The toy box's cards where there is no WebGPU: three.js's own renderer. A file of its own, since it is most of three.js. */
import * as THREE from 'three'
import type { CardPainter } from './cards'
import { isSurface, type Surface } from './surface'

export function plainCards(canvas: HTMLCanvasElement): CardPainter {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  gl.setClearColor(0x000000, 0)
  const sun = new THREE.DirectionalLight('#fff3e0', 2.6)
  sun.position.set(-0.5, 0.75, 0.55)
  const sky = new THREE.HemisphereLight('#dfe6ff', '#c79a9a', 1.7)
  const worn = new Map<Surface, THREE.MeshStandardMaterial>()
  const dress = (s: Surface) => {
    let m = worn.get(s)
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color: s.color, roughness: s.rough, side: s.side, emissive: s.color, emissiveIntensity: s.glow,
        transparent: s.transparent, opacity: s.transparent ? 0.45 : 1, depthWrite: !s.transparent,
      })
      worn.set(s, m)
    }
    return m
  }
  return {
    night: false,
    render(scene, camera) {
      const bare: [THREE.Mesh, THREE.Material | THREE.Material[]][] = []
      scene.traverseVisible((o) => {
        if (!(o instanceof THREE.Mesh)) return
        const mesh = o as THREE.Mesh
        const was = mesh.material
        const list = Array.isArray(was) ? was : [was]
        if (!list.every(isSurface)) return
        bare.push([mesh, was])
        mesh.material = Array.isArray(was) ? list.map(dress) : dress(list[0])
      })
      scene.add(sun, sky)
      gl.render(scene, camera)
      scene.remove(sun, sky)
      for (const [mesh, was] of bare) mesh.material = was
      return true
    },
    dispose() {
      for (const m of worn.values()) m.dispose()
      gl.dispose()
      gl.forceContextLoss()
    },
  }
}
