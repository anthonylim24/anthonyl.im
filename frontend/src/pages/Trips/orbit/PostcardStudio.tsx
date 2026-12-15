import { useEffect, useRef, useState } from "react"
import { Download } from "lucide-react"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { Select } from "../components/Select"
import { Modal } from "../components/kit"
import { formatRange, formatTripDate } from "../meta"
import type { Trip } from "../types"
import { drawLandscape } from "./landscape"

interface Props {
  trip: Trip
  initialDay: number
  onClose: () => void
}

// Only the visible caption and optional date go into the PNG. No itinerary,
// hidden metadata, photos or network requests.
function paint(canvas: HTMLCanvasElement, seed: string, index: number, caption: string, date: string) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return false
  const { width, height } = canvas
  ctx.save()
  drawLandscape(ctx, width, height, seed, index)
  ctx.restore()
  const shade = ctx.createLinearGradient(0, 550, 0, height)
  shade.addColorStop(0, "transparent")
  shade.addColorStop(1, "#051125ef")
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = "#fff0ceaa"
  ctx.lineWidth = 2
  ctx.strokeRect(34, 34, width - 68, height - 68)
  ctx.fillStyle = "#fff2d8"
  ctx.font = '500 26px monospace'
  ctx.fillText(index === 0 ? "O R B I T" : `O R B I T   /   DAY ${String(index).padStart(2, "0")}`, 80, 110)
  if (date) ctx.fillText(date.toUpperCase(), 80, height - 90)
  for (let size = 162; size >= 42; size -= 4) {
    ctx.font = `400 ${size}px "Instrument Serif", Georgia, serif`
    if (ctx.measureText(caption).width <= width - 160) break
  }
  ctx.fillText(caption, 76, height - (date ? 154 : 104), width - 160)
  return true
}

export default function PostcardStudio({ trip, initialDay, onClose }: Props) {
  const [index, setIndex] = useState(initialDay + 1)
  const [captions, setCaptions] = useState<Record<string, string>>({})
  const [dated, setDated] = useState(false)
  const [status, setStatus] = useState("")
  const ref = useRef<HTMLCanvasElement>(null)
  const day = trip.days[index - 1]
  const key = day?.id ?? trip.id
  const caption = captions[key] ?? (day?.title || day?.city || trip.name)
  const date = dated ? day ? formatTripDate(day.date, trip.timezone, { year: "numeric" }) : formatRange(trip.startDate, trip.endDate) : ""
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let current = true
    const render = () => {
      if (current && !paint(canvas, trip.id, index, caption, date)) setStatus("This browser can’t draw a postcard.")
    }
    render()
    void document.fonts?.load('400 162px "Instrument Serif"').then(render, render)
    return () => { current = false }
  }, [trip.id, index, caption, date])

  const save = () => {
    const canvas = ref.current
    if (!canvas) return
    canvas.toBlob(blob => {
      if (!blob || !canvas.getContext("2d")) {
        setStatus("Couldn’t make the postcard.")
        return
      }
      const link = document.createElement("a")
      const url = URL.createObjectURL(blob)
      link.href = url
      link.download = index ? `orbit-day-${index}.png` : "orbit-trip.png"
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      setStatus("Postcard saved.")
    }, "image/png")
  }

  return (
    <Modal open onClose={onClose} title="Make a postcard" focusDialog
      description="Your edits only change this picture."
      footer={<><span role="status">{status}</span><button type="button" {...sx(a.btn, a.btnPrimary)} onClick={save}><Download size={16} aria-hidden /> Save PNG</button></>}>
      <div className="orbit-studio" onChange={() => setStatus("")}>
        <canvas ref={ref} width={1800} height={1200} role="img" aria-label={`Postcard preview · ${caption} ${date}`} />
        <div className="orbit-illustration">Illustration
          <Select
            label="Illustration"
            value={String(index)}
            onChange={value => {
              setStatus("")
              setIndex(Number(value))
            }}
            options={[
              { value: "0", label: "Trip cover" },
              ...trip.days.map((d, i) => ({ value: String(i + 1), label: `Day ${i + 1} · ${d.title || d.city || d.date}` })),
            ]}
          />
        </div>
        <label>Caption
          <input {...sx(a.focusable)} value={caption} maxLength={80} onChange={e => setCaptions({ ...captions, [key]: e.target.value })} />
        </label>
        <label><input {...sx(a.focusable)} type="checkbox" checked={dated} onChange={e => setDated(e.target.checked)} /> Include dates</label>
      </div>
    </Modal>
  )
}
