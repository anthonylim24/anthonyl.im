import { Aperture, CalendarRange, Navigation, Orbit, Play } from "lucide-react"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"

export type Chapter = "dream" | "plan" | "go" | "relive"

export function VoyageNav({ chapter, select, movie }: {
  chapter: Chapter; select: (c: Chapter) => void; movie: () => void
}) {
  return <nav className="voy-nav" aria-label="Trip experiences">
    {([["dream", "Dream", Aperture], ["plan", "Plan", CalendarRange], ["go", "Go", Navigation], ["relive", "Relive", Orbit]] as const)
      .map(([key,label,Icon]) => <button type="button" key={key} {...sx(a.focusable)}
        aria-current={chapter === key ? "page" : undefined} onClick={() => select(key)}>
        <Icon size={18} aria-hidden />{label}
      </button>)}
    <button type="button" {...sx(a.focusable)} onClick={movie} aria-label="Play trip preview"><Play size={16} aria-hidden /><span>Preview</span></button>
  </nav>
}
