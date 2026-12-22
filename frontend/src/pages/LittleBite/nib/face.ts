import { FACE_SPAN, facing } from './body'
import { clamp, lerp, smooth, TAU } from './math'
import { EYE_AT, MOUTH_AT, type Nib } from './nib'

const SIDE = 640
const INK = '#3B1D13'
const SHEEN = 'rgba(140,84,58,.5)'

/** Where a point on the front of the body falls in the picture. */
function spot(x: number, y: number): [number, number] {
  const d = facing(x, y)
  return [SIDE * (0.5 + (d[0] / d[2] / FACE_SPAN) * 0.5), SIDE * (0.5 - (d[1] / d[2] / FACE_SPAN) * 0.5)]
}
const MOUTH = spot(MOUTH_AT[0], MOUTH_AT[1])
const EYES = [spot(-EYE_AT[0], EYE_AT[1]), spot(EYE_AT[0], EYE_AT[1])]
/** Picture points to one body radius. */
const UNIT = (spot(0.1, MOUTH_AT[1])[0] - MOUTH[0]) * 10

/** The mouth, closed eyes and tears, drawn flat and wrapped onto the front. Redrawn only when something in it moved. */
export class Face {
  readonly canvas = document.createElement('canvas')
  /** The open mouth's middle and half size on the body, so the fur makes way for it. */
  gape: [number, number, number, number] = [0, 0, 0, 0]
  private readonly g: CanvasRenderingContext2D | null
  private last = ''

  constructor() {
    this.canvas.width = this.canvas.height = SIDE
    this.g = this.canvas.getContext('2d')
  }

  /** True when the picture changed. */
  draw(nib: Nib): boolean {
    const { p } = nib
    const g = this.g
    const crying = p.wet.v > 0.6
    const shut = smooth(0.35, 0.7, nib.shut)
    const now = [p.open, p.smile, p.mw, p.skew, p.tongue, p.cheek].map((s) => Math.round(s.v * 200)).join()
      + (shut ? [shut, p.arc.v, p.wince.v].map((v) => Math.round(v * 60)).join() : '') + (crying ? nib.t : '')
    if (!g || now === this.last) return false
    this.last = now
    g.clearRect(0, 0, SIDE, SIDE)
    g.lineCap = g.lineJoin = 'round'

    const open = clamp(p.open.v, 0, 1.1)
    const parted = smooth(0.02, 0.09, open)
    this.gape = [0, 0, 0, 0]
    if (parted < 1) {
      g.globalAlpha = 1 - parted
      this.lips(nib)
      g.globalAlpha = 1
    }
    if (parted > 0) this.inside(nib, open, parted)
    if (shut) {
      g.globalAlpha = shut
      EYES.forEach(([x, y], i) => this.lash(x, y, i ? 1 : -1, p.arc.v, clamp(p.wince.v)))
      g.globalAlpha = 1
    }
    if (crying) this.tears(nib.calm ? 1.6 : nib.t)
    return true
  }

  /** A line of thick thread, with the light catching its upper side. */
  private thread(path: Path2D, wide = 0.026) {
    const g = this.g
    if (!g) return
    g.strokeStyle = 'rgba(96,44,24,.32)'
    g.lineWidth = UNIT * wide * 1.5
    g.save()
    g.translate(0, UNIT * 0.006)
    g.stroke(path)
    g.restore()
    g.strokeStyle = INK
    g.lineWidth = UNIT * wide
    g.stroke(path)
    g.save()
    g.translate(-UNIT * wide * 0.1, -UNIT * wide * 0.2)
    g.strokeStyle = SHEEN
    g.lineWidth = UNIT * wide * 0.22
    g.stroke(path)
    g.restore()
  }

  private lips({ p }: Nib) {
    const [x, y] = MOUTH
    const w = UNIT * 0.068 * p.mw.v
    const sag = UNIT * 0.052 * p.smile.v
    const skew = UNIT * 0.018 * p.skew.v
    const line = new Path2D()
    const full = clamp(p.cheek.v)
    line.moveTo(x - w, y - sag * 0.45 + skew)
    line.bezierCurveTo(x - w * 0.62, y + sag * 0.92 + skew, x + w * 0.62, y + sag * 0.92 - skew, x + w, y - sag * 0.45 - skew)
    /* Full cheeks pinch its corners. */
    if (full > 0.3) {
      const tick = UNIT * 0.034 * full
      for (const s of [-1, 1]) {
        line.moveTo(x + s * w, y - sag * 0.45 - s * skew - tick)
        line.lineTo(x + s * w, y - sag * 0.45 - s * skew + tick)
      }
    }
    this.thread(line)
  }

  private inside({ p }: Nib, open: number, parted: number) {
    const g = this.g
    if (!g) return
    const [x, y0] = MOUTH
    const merry = clamp(p.smile.v)
    const w = UNIT * (0.05 + 0.03 * merry + open * lerp(0.2, 0.09, merry)) * p.mw.v
    const h = UNIT * (0.02 + open * lerp(0.42, 0.34, merry))
    /* A laugh hangs from a level lip. A bite opens round, upward as well as down. */
    const y = y0 - UNIT * open * 0.12 * (1 - merry) - UNIT * 0.012
    const skew = UNIT * 0.014 * p.skew.v
    const lips = new Path2D()
    const bow = h * lerp(0.62, -0.1, merry)
    lips.moveTo(x - w, y + skew + h * 0.42 * (1 - merry))
    lips.bezierCurveTo(x - w * lerp(1, 0.5, merry), y - bow * 0.5, x + w * lerp(1, 0.5, merry), y - bow * 0.5, x + w, y - skew + h * 0.42 * (1 - merry))
    lips.bezierCurveTo(x + w * 1.02, y + h * 1.2, x - w * 1.02, y + h * 1.2, x - w, y + skew + h * 0.42 * (1 - merry))
    lips.closePath()
    this.gape = [0, MOUTH_AT[1] + (y0 - (y + h * lerp(0.33, 0.48, merry))) / UNIT, (w / UNIT) * 1.02, (h / UNIT) * lerp(0.62, 0.56, merry)]

    g.save()
    g.globalAlpha = parted
    g.fillStyle = INK
    g.fill(lips)
    g.clip(lips)
    const deep = g.createRadialGradient(x, y + h * 0.1, h * 0.06, x, y + h * 0.42, h * 0.86)
    deep.addColorStop(0, '#2C080C')
    deep.addColorStop(0.6, '#6E1F20')
    deep.addColorStop(1, '#9A3B34')
    g.fillStyle = deep
    g.fillRect(0, 0, SIDE, SIDE)
    const tongue = clamp(p.tongue.v) * 0.75 + 0.25
    const tw = w * 0.7
    const th = h * 0.42 * tongue
    const ty = y + h * 1.0
    const pink = g.createRadialGradient(x - tw * 0.2, ty - th * 0.7, 1, x, ty, tw * 1.2)
    pink.addColorStop(0, '#F0664C')
    pink.addColorStop(1, '#C9433C')
    g.fillStyle = pink
    g.beginPath()
    g.ellipse(x, ty, tw, th, 0, 0, TAU)
    g.fill()
    g.restore()
    g.globalAlpha = parted
    g.strokeStyle = INK
    g.lineWidth = UNIT * lerp(0.007, 0.014, merry)
    g.stroke(lips)
    g.globalAlpha = 1
  }

  /** A closed eye: an arch when it is happy, a cradle when it is asleep, and a pinch when something tickles. */
  private lash(x: number, y: number, side: number, arc: number, wince: number) {
    const w = UNIT * 0.076
    const tall = UNIT * 0.062 * clamp(arc, -1, 1)
    const line = new Path2D()
    const mid = lerp(0, -side * w, wince)
    const outer = lerp(0, UNIT * 0.052, wince)
    const from = side * w
    line.moveTo(x + from, y + tall * 0.42 * (1 - wince) - outer)
    if (wince > 0.5) {
      line.lineTo(x + mid, y)
      line.lineTo(x + from, y + outer * 0.8)
    } else {
      line.bezierCurveTo(x + from * 0.6, y - tall * 0.9, x - from * 0.6, y - tall * 0.9, x - from, y + tall * 0.42)
    }
    this.thread(line)
  }

  /** Pearls that well up at the outside corners, and roll. */
  private tears(t: number) {
    const g = this.g
    if (!g) return
    EYES.forEach(([ex, ey], i) => {
      const s = i ? 1 : -1
      const q = (t * 0.24 + i * 0.5) % 1
      const roll = Math.max(0, q - 0.5) * 2
      const r = UNIT * 0.036 * smooth(0, 0.3, q) * (1 - smooth(0.82, 1, q))
      if (r < 0.8) return
      const x = ex + s * UNIT * (0.045 + roll * 0.05)
      const y = ey + UNIT * (0.092 + roll * roll * 0.24)
      const pearl = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r)
      pearl.addColorStop(0, '#FFFFFF')
      pearl.addColorStop(0.55, '#DCEBF6')
      pearl.addColorStop(1, '#9DBBD3')
      g.fillStyle = pearl
      g.globalAlpha = 0.94
      g.beginPath()
      g.arc(x, y, r, 0, TAU)
      g.fill()
      g.globalAlpha = 1
    })
  }
}
