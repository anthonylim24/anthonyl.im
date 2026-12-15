import { useEffect, useRef, useState, type ReactNode } from "react"
import { Map as MapIcon, PanelsTopLeft, PenLine, Compass } from "lucide-react"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { formatRangeLong } from "../components/dateRangeFormat"
import { Postcard } from "./Postcard"

export function BuilderPreview({ map, name, start, end, step }: {
  map: ReactNode; name: string; start: string; end: string; step: number
}) {
  const [showMap, setShowMap] = useState(false)
  return (
    <aside className="orbit-preview" aria-label="Trip preview">
      {showMap ? map : <>
        <Postcard seed={name || "voyage"} />
        <div>
          <small>{step === 0 ? "New trip" : formatRangeLong(start, end)}</small>
          <p>{name || "Somewhere new"}</p>
        </div>
      </>}
      <button type="button" {...sx(a.focusable)} aria-pressed={showMap} onClick={() => setShowMap(!showMap)}>
        {showMap ? <><PanelsTopLeft size={17} aria-hidden /> Cover</> : <><MapIcon size={17} aria-hidden /> Map</>}
      </button>
    </aside>
  )
}

export function BuilderSteps({ step, back, busy }: { step: number; back: (step: number) => void; busy: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const previous = useRef(step)
  useEffect(() => {
    // Leave first focus to the city input. A timezone lookup can return there too.
    if (step !== previous.current && step > 0) heading.current?.focus()
    previous.current = step
  }, [step])
  return (
    <header>
      <nav aria-label="New trip">
        {["Route", "Dates", "Plan"].map((title, i) => (
          <button type="button" key={title} {...sx(a.focusable)} disabled={busy || i >= step}
            aria-current={i === step ? "step" : undefined} onClick={() => back(i)}>
            <small>0{i + 1}</small> {title}
          </button>
        ))}
      </nav>
      <h1 ref={heading} tabIndex={-1} aria-live="polite">{["Where to?", "When do you go?", "Make it yours."][step]}</h1>
    </header>
  )
}

export function PlanChoice({ ai, change, busy }: { ai: boolean; change: (ai: boolean) => void; busy: boolean }) {
  return (
    <div className="orbit-choice" role="group" aria-label="Starting point">
      <button type="button" {...sx(a.focusable)} disabled={busy} aria-pressed={!ai} onClick={() => change(false)}>
        <PenLine size={20} aria-hidden /> Plan myself
      </button>
      <button type="button" {...sx(a.focusable)} disabled={busy} aria-pressed={ai} onClick={() => change(true)}>
        <Compass size={20} aria-hidden /> Suggest an itinerary
      </button>
    </div>
  )
}
