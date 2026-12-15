import { isLocated, splitDay } from "../map/geo"
import type { Trip } from "../types"
import { drawLandscape } from "./landscape"

export function storyboard(trip: Trip) {
  return trip.days.map((day, index) => {
    const stops = splitDay(day).planned.filter(item => item.kind === "place" && item.status !== "skipped")
    const pins = stops.filter(isLocated)
    const hero = pins.find(item => item.highlight) ?? pins[0]
    return {
      day, index, stops, hero,
      title: day.title || day.city || hero?.title || trip.name,
      route: trace(pins.map(item => item.location)),
    }
  })
}

// A miniature route trace, not directions. Unwrap the international date
// line so a day spanning it takes the short way across the chart.
export function trace(points: { lat: number; lng: number }[]) {
  if (!points.length) return []
  const cos = Math.cos(points[0]!.lat * Math.PI / 180)
  let lon = points[0]!.lng
  const projected = points.map(({ lat, lng }) => {
    lon = lng + 360 * Math.round((lon - lng) / 360)
    return { x: lon * cos, y: -lat }
  })
  const xs = projected.map(p => p.x)
  const ys = projected.map(p => p.y)
  const loX = Math.min(...xs), hiX = Math.max(...xs)
  const loY = Math.min(...ys), hiY = Math.max(...ys)
  const scale = 120 / Math.max(hiX - loX, hiY - loY, .0001)
  return projected.map(p => ({
    x: 80 + (p.x - (hiX + loX) / 2) * scale,
    y: 80 + (p.y - (hiY + loY) / 2) * scale,
  }))
}

export function download(blob: Blob, name: string) {
  const link = document.createElement("a")
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export function videoFormat() {
  if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream) return
  return ["video/webm", "video/mp4"].find(type => MediaRecorder.isTypeSupported(type))
}

export function playScore(context: AudioContext, destination: AudioNode, index: number) {
  const base = [146.83, 130.81, 98, 110][index % 4]!
  const notes = [1, 1.5, 2, 3, 4.5].map((ratio, n) => {
    const oscillator = context.createOscillator()
    const envelope = context.createGain()
    const start = context.currentTime + n * .29
    oscillator.frequency.value = base * ratio
    envelope.gain.setValueAtTime(.00001, start)
    envelope.gain.linearRampToValueAtTime(.036 / (n + 1), start + .38)
    envelope.gain.exponentialRampToValueAtTime(.00001, start + 5)
    oscillator.connect(envelope).connect(destination)
    oscillator.start(start)
    oscillator.stop(start + 5)
    return oscillator
  })
  return () => { for (const note of notes) note.disconnect() }
}

export function filmTitles(trip: Trip) {
  return [trip.name, ...trip.days.map(day => day.city || trip.destinations[0] || trip.name)]
}

// The share cut deliberately uses only original illustrations and chapter
// titles. Never record the screen, journal, booking details or private photos.
export async function trailer(trip: Trip, type: string, signal: AbortSignal, report: (pct: number) => void, score = false) {
  const titles = filmTitles(trip)
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  const canvas = document.createElement("canvas")
  canvas.width = 1280
  canvas.height = 720
  const scene = document.createElement("canvas")
  scene.width = canvas.width
  scene.height = canvas.height
  const ctx = canvas.getContext("2d")
  const art = scene.getContext("2d")
  if (!ctx || !art) throw new Error("Canvas unavailable")
  const stream = canvas.captureStream(24)
  let sound: AudioContext | undefined
  let track: MediaStreamAudioDestinationNode | undefined
  try {
    if (score) {
      sound = new AudioContext()
      track = sound.createMediaStreamDestination()
      stream.addTrack(track.stream.getAudioTracks()[0]!)
      await sound.resume()
    }
    if (signal.aborted) return
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4_000_000 })
    const chunks: Blob[] = []
    await new Promise<void>((resolve, reject) => {
      let frame = 0
      const stop = () => {
        cancelAnimationFrame(frame)
        if (recorder.state !== "inactive") recorder.stop()
      }
      const hidden = () => {
        if (document.hidden) {
          stop()
          reject(new Error("Recording interrupted"))
        }
      }
      signal.addEventListener("abort", stop, { once: true })
      document.addEventListener("visibilitychange", hidden)
      const cleanup = () => {
        signal.removeEventListener("abort", stop)
        document.removeEventListener("visibilitychange", hidden)
      }
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      recorder.onstop = () => { cleanup(); resolve() }
      recorder.onerror = () => { cleanup(); stop(); reject(new Error("Recording unavailable")) }
      let last = -1
      const start = performance.now()
      const render = () => {
        const position = (performance.now() - start) / 2400
        const n = Math.floor(position)
        if (n >= titles.length || signal.aborted) { stop(); return }
        const t = position - n
        try {
          if (n !== last) {
            if (sound && track) playScore(sound, track, n)
            art.save()
            drawLandscape(art, 1280, 720, trip.id, n)
            art.restore()
            last = n
            report(Math.round(n / titles.length * 100))
          }
          const drift = reduced ? 0 : 30 * t
          ctx.drawImage(scene, -drift, -drift * .56, 1280 + drift * 2, 720 + drift * 1.12)
          const shade = ctx.createLinearGradient(0, 180, 0, 720)
          shade.addColorStop(0, "transparent")
          shade.addColorStop(1, "#101114f5")
          ctx.fillStyle = shade
          ctx.fillRect(0, 0, 1280, 720)
          ctx.fillStyle = "#ff9974"
          ctx.font = "500 24px monospace"
          ctx.fillText(n ? "D A Y   " + String(n).padStart(2,"0") : "O R B I T", 76, 493)
          ctx.fillStyle = "#fff6e4"
          ctx.font = '400 115px "Instrument Serif", Georgia, serif'
          ctx.fillText(titles[n]!, 72, reduced ? 610 : 623 - 22 * t, 1136)
          ctx.fillRect(76, 657, 1128 * position / titles.length, 2)
          ctx.fillStyle = "rgba(3,12,26," + (reduced ? 0 : Math.max(0, 1 - Math.min(t, 1 - t) * 8)) + ")"
          ctx.fillRect(0, 0, 1280, 720)
          frame = requestAnimationFrame(render)
        } catch (error) { stop(); reject(error) }
      }
      try {
        recorder.start(1000)
        render()
      } catch (error) { cleanup(); reject(error) }
    })
    if (signal.aborted) return
    if (!chunks.length) throw new Error("Recording unavailable")
    download(new Blob(chunks, { type }), "orbit-film." + type.split("/")[1])
  } finally {
    void sound?.close()
    stream.getTracks().forEach(track => track.stop())
  }
}
