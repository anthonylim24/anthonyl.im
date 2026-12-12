import { Color, DynamicDrawUsage, InstancedMesh, Matrix4, PlaneGeometry, ShaderMaterial } from "three"

// All the stop footprints in one draw. The enamel centre, rim and paper
// keyline share one distance field, including at oblique camera angles.
export class SurveyMarks {
  private readonly plane = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2)
  private readonly matrix = new Matrix4()
  readonly accent = new Color()
  readonly paper = new Color()
  private readonly material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { accent: { value: this.accent }, paper: { value: this.paper } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 local;
      void main() {
        local = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <logdepthbuf_pars_fragment>
      uniform vec3 accent;
      uniform vec3 paper;
      varying vec2 local;
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(local);
        float aa = max(0.5 * fwidth(r), 0.001);
        float core = 1. - smoothstep(.19 - aa, .19 + aa, r);
        float band = smoothstep(.60 - aa, .60 + aa, r);
        float edge = smoothstep(.81 - aa, .81 + aa, r);
        float cover = 1. - smoothstep(.93 - aa, .93 + aa, r);
        gl_FragColor = vec4(mix(accent, paper, edge), cover * mix(.22, .96, max(core, band)));
        #include <colorspace_fragment>
      }
    `,
  })
  mesh = this.create(1)

  private create(capacity: number) {
    const mesh = new InstancedMesh(this.plane, this.material, capacity)
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.count = 0
    mesh.renderOrder = 20
    mesh.frustumCulled = false
    return mesh
  }

  resize(count: number) {
    if (count > this.mesh.instanceMatrix.count) {
      const parent = this.mesh.parent
      this.mesh.removeFromParent()
      this.mesh.dispose()
      this.mesh = this.create(count)
      parent?.add(this.mesh)
    }
    this.mesh.count = count
    this.mesh.visible = count > 0
  }

  set(index: number, x: number, y: number, z: number, radius: number) {
    const scale = radius * 1.22
    this.mesh.setMatrixAt(index, this.matrix.makeScale(scale, 1, scale).setPosition(x, y, z))
  }

  dispose() {
    this.mesh.dispose()
    this.material.dispose()
    this.plane.dispose()
  }
}
