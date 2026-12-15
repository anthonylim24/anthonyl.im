import { Play } from "lucide-react"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"

import { chapterNumber, type Chapter } from "./look"

export function VoyageNav({ chapter, select, movie }: {
  chapter: Chapter; select: (c: Chapter) => void; movie: () => void
}) {
  return <nav className="voy-nav" aria-label="Trip experiences">
    {([["dream", "Dream"], ["plan", "Plan"], ["go", "Go"], ["relive", "Relive"]] as const)
      .map(([key, label]) => <button type="button" key={key} {...sx(a.focusable)}
        aria-current={chapter === key ? "page" : undefined} onClick={() => select(key)}>
        <span aria-hidden>{chapterNumber[key]}</span>{label}
      </button>)}
    <button type="button" {...sx(a.focusable)} onClick={movie} aria-label="Play trip preview" title="Play trip preview">
      <Play size={16} aria-hidden /><span>Preview</span>
    </button>
  </nav>
}
