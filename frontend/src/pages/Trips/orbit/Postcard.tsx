import { memo } from "react"
import type { Chapter } from "./look"
import compass from "./prints/compass.webp"
import train from "./prints/train.webp"
import cafe from "./prints/cafe.webp"
import sea from "./prints/sea.webp"
import lisbon from "./prints/lisbon.webp"
import castle from "./prints/castle.webp"
import bakery from "./prints/bakery.webp"
import guesthouse from "./prints/guesthouse.webp"

const travel = { dream: compass, plan: train, go: cafe, relive: sea }
const portugal = { dream: castle, plan: lisbon, go: bakery, relive: guesthouse }

interface PrintProps {
  seed: string
  edition?: number
  destinations?: readonly string[]
  chapter?: Chapter
}

// Chapter covers have a fixed plate. Other leaves vary by trip and day.
export const Postcard = memo(function Postcard({ seed, edition = 0, destinations, chapter }: PrintProps) {
  const collection = destinations?.some(city => /\b(lisbon|lisboa)\b/i.test(city)) ? portugal : travel
  const prints = Object.values(collection)
  let index = edition
  for (const char of seed) index = (index * 31 + char.charCodeAt(0)) % prints.length
  return <img className="orbit-art" alt="" draggable={false} decoding="async"
    src={chapter ? collection[chapter] : prints[index % prints.length]} />
})
