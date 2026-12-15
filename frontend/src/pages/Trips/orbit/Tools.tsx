import { useState, type ReactNode } from "react"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { useStopPhoto } from "../stopPhoto"
import { isLocated } from "../map/geo"
import { Postcard } from "./Postcard"
import type { ItineraryItem } from "../types"

export function Choice({ children, onClick, active, disabled, title }: {
  children: ReactNode; onClick: () => void; active?: boolean; disabled?: boolean; title?: string
}) {
  return <button type="button" {...sx(a.focusable,"voy-choice")} aria-pressed={active} disabled={disabled} onClick={onClick} title={title}>{children}</button>
}

export function Still({ item, city, seed }: { item?: ItineraryItem; city: string; seed?: string }) {
  const photo = useStopPhoto(item && isLocated(item) ? {
    id:item.id, title:item.location.name || item.title, ...{ lat:item.location.lat, lng:item.location.lng },
    links:item.links, category:item.location.category,
  } : null, city, 960)
  const [failed,setFailed] = useState("")
  return photo.status === "ready" && photo.url !== failed
    ? <img className="voy-photo" src={photo.url} alt="" loading="lazy" onError={() => setFailed(photo.url)} />
    : seed ? <Postcard seed={seed} destinations={[city]} /> : null
}
