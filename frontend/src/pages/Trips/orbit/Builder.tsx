import { useEffect, useRef, useState, type ReactNode } from "react"
import { Map as MapIcon, PanelsTopLeft, PenLine, Compass } from "lucide-react"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { formatRangeLong } from "../components/dateRangeFormat"
import { Postcard } from "./Postcard"

const steps = [
  { numeral: "I", title: "Route", question: <>Where <i>to?</i></> },
  { numeral: "II", title: "Dates", question: <>When do you <i>go?</i></> },
  { numeral: "III", title: "Plan", question: <>Make it <i>yours.</i></> },
]

export function BuilderPreview({ map, name, start, end, step }: {
  map: ReactNode; name: string; start: string; end: string; step: number
}) {
  const [showMap, setShowMap] = useState(false)
  return (
    <aside className="orbit-preview" aria-label="Trip preview">
      {showMap ? map : <div className="orbit-plate">
        <Postcard seed="voyage" chapter="dream" />
        <span aria-hidden>{steps[step].numeral}</span>
      </div>}
      <button type="button" {...sx(a.focusable)} aria-pressed={showMap} onClick={() => setShowMap(!showMap)}>
        {showMap ? <><PanelsTopLeft size={17} aria-hidden /> Cover</> : <><MapIcon size={17} aria-hidden /> Map</>}
      </button>
      <div className="orbit-imprint">
        <em>{name || "New trip"}</em>
        {step > 0 && <small>{formatRangeLong(start, end)}</small>}
      </div>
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
        {steps.map(({ title, numeral }, i) => (
          <button type="button" key={title} {...sx(a.focusable)} disabled={busy || i >= step}
            aria-current={i === step ? "step" : undefined} onClick={() => back(i)}>
            <span aria-hidden>{numeral}</span> {title}
          </button>
        ))}
      </nav>
      <h1 ref={heading} tabIndex={-1} aria-live="polite">{steps[step].question}</h1>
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
