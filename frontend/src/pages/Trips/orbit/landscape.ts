// Screen-printed landscapes, not representations of the destination. Keep
// the horizon stable as the same trip moves from a small cover to a panorama.
const inks = [
  ["#162849", "#de7665", "#ffc073", "#ffe5a5", "#994654", "#402949", "#161d37"],
  ["#123455", "#58a7a6", "#ffce86", "#fff1be", "#336b79", "#1e4558", "#0a2239"],
  ["#251f4c", "#91669c", "#ffab86", "#ffdaac", "#654578", "#383260", "#171b39"],
  ["#182e45", "#5880a0", "#f9b383", "#ffe5c2", "#526286", "#273e60", "#0f263b"],
] as const

export function drawLandscape(ctx: CanvasRenderingContext2D, width: number, height: number, seed: string, edition: number) {
  let state = 23
  for (const c of seed) state = (Math.imul(state, 31) + c.charCodeAt(0)) >>> 0
  const [night, sky, light, gold, far, middle, front] = inks[(state + edition) % inks.length]!
  function rand() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
  const scene = (edition + (state % 5)) % 4
  state = (state + edition * 491) >>> 0
  const h = 400
  const w = width / height * h
  ctx.setTransform(height / h, 0, 0, height / h, 0, 0)
  const horizon = 278
  const sun = w * (.68 + .12 * rand())
  const y = 148 + rand() * 48
  const skyWash = ctx.createLinearGradient(0, 0, 0, horizon)
  skyWash.addColorStop(0, night)
  skyWash.addColorStop(.62, sky)
  skyWash.addColorStop(1, light)
  ctx.fillStyle = skyWash
  ctx.fillRect(0, 0, w, h)
  const halo = ctx.createRadialGradient(sun, y, 60, sun, y, 375)
  halo.addColorStop(0, light + "b0")
  halo.addColorStop(1, light + "00")
  ctx.fillStyle = halo
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = "#fffbdebb"
  for (let i = 0; i < 135; i++) {
    const size = rand() * 2
    ctx.fillRect(w * rand(), 119 * rand(), size, size)
  }
  ctx.fillStyle = gold
  ctx.strokeStyle = gold + "5c"
  ctx.lineWidth = .8
  for (const radius of [68, 101, 165, 248]) {
    ctx.beginPath()
    ctx.arc(sun, y, radius, 0, Math.PI * 2)
    if (radius === 68) ctx.fill()
    else ctx.stroke()
  }
  // Broken ribbons of cloud, with flat lower edges.
  ctx.fillStyle = gold + "57"
  for (let i = 0; i < 23; i++) {
    const x = rand() * w
    const top = 85 + rand() * 155
    const length = 25 + rand() * 135
    ctx.beginPath()
    ctx.moveTo(x - length, top)
    ctx.bezierCurveTo(x, top - 3, x - 20, top - rand() * 14, x + length, top)
    ctx.fill()
  }
  // Mountain silhouettes with long ridges and short, rough secondary folds.
  function ridge(base: number, amplitude: number, color: string, floor: number) {
    const phase = rand() * 9
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(-1, floor)
    for (let x = -1; x < w + 4; x += 3) {
      const d = (x - sun) / 104
      const lift = Math.min(1, Math.abs(d) / 2.4)
      const wave = .43 * Math.sin(d * 1.4 + phase) + .18 * Math.sin(d * 4 - phase) + .065 * Math.sin(d * 11)
      ctx.lineTo(x, base - (lift * (.89 + wave) + .09 * rand()) * amplitude)
    }
    ctx.lineTo(w + 4, floor)
    ctx.fill()
  }
  if (scene === 1) {
    // Crossing high passes. A lit face, a shaded face, then snow.
    for (let x = -140; x < w + 180; x += 145) {
      const peak = x + rand() * 75
      const top = 58 + rand() * 126
      ctx.fillStyle = far
      ctx.fill(new Path2D(`M${peak} ${top}l-252 260h450z`))
      ctx.fillStyle = middle
      ctx.fill(new Path2D(`M${peak} ${top}l-45 140 25 -20 -50 140h310z`))
      ctx.fillStyle = gold + "da"
      ctx.fill(new Path2D(`M${peak} ${top}l-64 66 30 -12 8 14 26 -68 48 52 -19 -7z`))
    }
    ridge(301, 70, middle, h)
    ridge(352, 65, front, h)
  } else if (scene === 2) {
    // Windswept dunes.
    for (const [i, fill] of [light, far, middle, front].entries()) {
      ctx.fillStyle = fill
      ctx.beginPath()
      ctx.moveTo(0, h)
      for (let x = 0; x < w + 3; x += 2) {
        ctx.lineTo(x, 213 + i * 42 + 28 * Math.sin(x / 168 + i * 1.7) + 5 * Math.sin(x / 63))
      }
      ctx.lineTo(w, h)
      ctx.fill()
    }
  } else {
    ridge(250, 98, far + "99", horizon)
    ridge(266, 83, far, horizon)
    ridge(280, 61, middle, horizon)
    if (scene === 3) {
      // Windows along the waterfront.
      for (let x = 0; x < w; x += 21) {
        const top = 137 + rand() * 111
        ctx.fillStyle = front
        ctx.fillRect(x, top, 24, horizon - top)
        if (rand() > .8) ctx.fillRect(x + 9, top - 28, 2, 28)
        ctx.fillStyle = gold
        for (let row = top + 5; row < horizon; row += 8) {
          if (rand() > .5) ctx.fillRect(x + Math.floor(rand() * 3) * 6 + 3, row, 4, 3)
        }
      }
    }
    const lake = ctx.createLinearGradient(0, horizon, 0, h)
    lake.addColorStop(0, light)
    lake.addColorStop(.25, sky)
    lake.addColorStop(1, middle)
    ctx.fillStyle = lake
    ctx.fillRect(0, horizon, w, h - horizon)
    for (let i = 0; i < 500; i++) {
      const depth = rand()
      ctx.fillStyle = i % 3 ? gold + "ad" : front + "33"
      const x = i % 3 ? sun + (rand() - .5) * (35 + depth * 140) : rand() * w
      ctx.fillRect(x - 12, horizon + depth * 122, rand() * 27, 1.4)
    }
    ridge(458, 95, middle, h)
    ridge(472, 85, front, h)
    const x = sun - Math.min(w * .18, 100)
    ctx.fillStyle = front
    ctx.fill(new Path2D(`M${x - 14} 317h29l-5 4h-19z M${x} 314v-33l-13 33z`))
    ctx.fillStyle = gold
    ctx.fill(new Path2D(`M${x + 2} 314v-25l11 25z`))
  }
  ctx.strokeStyle = front
  ctx.lineWidth = 1.8
  for (let i = 0; i < 6; i++) {
    const bx = sun - 67 - rand() * 130
    const by = 82 + rand() * 64
    ctx.stroke(new Path2D(`M${bx} ${by}q6 -2 10 4q4 -7 11 -7`))
  }
  // A small reusable grain tile keeps the texture cheap on wide displays.
  const tile = document.createElement("canvas")
  tile.width = tile.height = 96
  const grain = tile.getContext("2d")
  if (!grain) return
  const pixels = grain.createImageData(96, 96)
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = rand() > .5 ? 255 : 0
    pixels.data[i + 3] = rand() * 23
  }
  grain.putImageData(pixels, 0, 0)
  ctx.fillStyle = ctx.createPattern(tile, "repeat") ?? "transparent"
  ctx.fillRect(0, 0, w, h)
}
