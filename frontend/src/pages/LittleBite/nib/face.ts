import { clamp, TAU } from './math'
import type { Nib } from './nib'

const SIDE = 512
const MIDDLE = SIDE / 2
const INK = '#38191C'

/** The mouth and tears, drawn flat and wrapped onto the face. Redrawn only when something in it moved. */
export class Face {
  readonly canvas = document.createElement('canvas')
  private readonly g: CanvasRenderingContext2D | null
  private last = ''

  constructor() {
    this.canvas.width = this.canvas.height = SIDE
    this.g = this.canvas.getContext('2d')
  }

  forget() {
    this.last = ''
  }

  /** True when the picture changed. */
  draw(nib: Nib): boolean {
    const { p } = nib
    const g = this.g
    const crying = p.wet.v > 0.6 && !nib.calm
    const now = [p.open, p.smile, p.mw, p.skew, p.teeth, p.tongue, p.lick].map((s) => Math.round(s.v * 250)).join() + (crying ? nib.t : '')
    if (!g || now === this.last) return false
    this.last = now

    const open = clamp(p.open.v, 0, 1.15)
    const smile = p.smile.v
    const x = MIDDLE
    const y = 297
    const w = (27 + open * 20 + Math.abs(smile) * 6) * p.mw.v
    const h = open * 84
    const curve = smile * 14
    const skew = p.skew.v * 9
    const teeth = clamp(p.teeth.v)
    g.clearRect(0, 0, SIDE, SIDE)
    g.lineCap = g.lineJoin = 'round'
    g.strokeStyle = g.fillStyle = INK
    g.shadowColor = 'rgba(70,30,30,.55)'
    g.shadowBlur = 5
    g.lineWidth = 5
    g.beginPath()
    g.moveTo(x, 254)
    g.lineTo(x, y - 4 + (open < 0.1 ? curve * 0.4 : 0))
    g.stroke()

    const parted = clamp((open - 0.03) / 0.1)
    if (parted < 1) {
      g.globalAlpha = 1 - parted
      g.lineWidth = 7
      g.beginPath()
      if (smile > 0.4) {
        g.moveTo(x - w - 6, y - curve * 0.62 + skew)
        g.quadraticCurveTo(x - w * 0.45, y + curve * 1.1, x, y + curve * 0.1)
        g.quadraticCurveTo(x + w * 0.45, y + curve * 1.1, x + w + 6, y - curve * 0.62 - skew)
      } else {
        g.moveTo(x - w, y + 5 - curve * 0.6 + skew)
        g.bezierCurveTo(x - w * 0.3, y + 5 + curve * 0.6 - skew, x + w * 0.3, y + 5 + curve * 0.6 + skew, x + w, y + 5 - curve * 0.6 - skew)
      }
      g.stroke()
      g.globalAlpha = 1
    }
    if (parted > 0) this.inside(g, { x, y, w, h, curve, skew, teeth, parted })

    g.shadowBlur = 0
    const tongue = p.tongue.v
    if (tongue > 0.05) {
      const pink = g.createLinearGradient(x - 14, 0, x + 14, 0)
      pink.addColorStop(0, '#C76477')
      pink.addColorStop(0.5, '#EE929C')
      pink.addColorStop(1, '#C76477')
      g.fillStyle = pink
      g.beginPath()
      g.roundRect(x - 11 + clamp(p.lick.v, -1, 1) * w * 0.72, y + (open > 0.15 ? h * 0.7 : 3), 23, 6 + tongue * 70, [3, 3, 11, 11])
      g.fill()
    }
    if (crying) this.tears(g, nib.t)
    return true
  }

  private inside(
    g: CanvasRenderingContext2D,
    m: { x: number; y: number; w: number; h: number; curve: number; skew: number; teeth: number; parted: number },
  ) {
    const { x, y, w, h, curve, skew, teeth, parted } = m
    g.globalAlpha = parted
    const lips = new Path2D()
    lips.moveTo(x - w, y - curve * 0.55 + skew)
    lips.quadraticCurveTo(x, y + curve * 0.35 - (1 - teeth) * h * 0.28, x + w, y - curve * 0.55 - skew)
    lips.bezierCurveTo(x + w * 1.02, y + h * 1.18 + 6, x - w * 1.02, y + h * 1.18 + 6, x - w, y - curve * 0.55 + skew)
    g.lineWidth = 6
    g.stroke(lips)
    g.shadowBlur = 0
    g.save()
    g.clip(lips)
    const deep = g.createLinearGradient(0, y - 8, 0, y + h)
    deep.addColorStop(0, '#2A0710')
    deep.addColorStop(1, '#8A2438')
    g.fillStyle = deep
    g.fillRect(0, 0, SIDE, SIDE)

    const ty = y + h * 0.98 + 5
    const tw = w * 0.76
    const th = h * 0.44 + 4
    const tongue = g.createRadialGradient(x - tw * 0.2, ty - th * 0.6, 2, x, ty, tw * 1.1)
    tongue.addColorStop(0, '#FF9FA6')
    tongue.addColorStop(1, '#D9566B')
    g.fillStyle = tongue
    g.beginPath()
    g.ellipse(x, ty, tw, th, 0, 0, TAU)
    g.fill()
    g.strokeStyle = 'rgba(150,40,60,.35)'
    g.lineWidth = 3
    g.beginPath()
    g.moveTo(x, ty - th * 0.75)
    g.lineTo(x, ty + th)
    g.stroke()

    if (teeth > 0.02) {
      const top = y + curve * 0.12 - 7
      const tall = Math.min(20, 8 + h * 0.2)
      const enamel = g.createLinearGradient(0, top, 0, top + tall)
      enamel.addColorStop(0, '#CFC1AE')
      enamel.addColorStop(0.5, '#FFFBF2')
      g.fillStyle = enamel
      g.globalAlpha *= teeth
      for (const left of [x - 13, x + 0.8]) {
        g.beginPath()
        g.roundRect(left, top, 12.2, tall, 4)
        g.fill()
      }
    }
    g.restore()
    g.globalAlpha = 1
  }

  private tears(g: CanvasRenderingContext2D, t: number) {
    for (const s of [-1, 1]) {
      const q = (t * 0.3 + (s > 0 ? 0.5 : 0)) % 1
      const x = MIDDLE + s * (112 + q * 26)
      const y = 214 + q * q * 180
      const r = 9 * Math.min(1, q * 4) * (1 - Math.max(0, q - 0.85) * 6)
      if (r <= 0.6) continue
      g.fillStyle = 'rgba(214,240,255,.62)'
      g.beginPath()
      g.moveTo(x, y - r * 2.2)
      g.bezierCurveTo(x + r * 1.5, y - r * 0.2, x + r, y + r, x, y + r)
      g.bezierCurveTo(x - r, y + r, x - r * 1.5, y - r * 0.2, x, y - r * 2.2)
      g.fill()
      g.fillStyle = 'rgba(255,255,255,.95)'
      g.beginPath()
      g.arc(x - r * 0.3, y, r * 0.26, 0, TAU)
      g.fill()
      g.strokeStyle = 'rgba(210,238,255,.28)'
      g.lineWidth = r * 0.9
      g.beginPath()
      g.moveTo(MIDDLE + s * 112, 214)
      g.lineTo(x, y - r * 2)
      g.stroke()
    }
  }
}
