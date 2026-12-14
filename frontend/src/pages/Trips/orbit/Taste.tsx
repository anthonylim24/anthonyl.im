import { useState } from "react"
import { useViewer } from "@/lib/safeAuth"
import { readTastes, tastes } from "./preferences"
import { Choice } from "./Tools"
import type { Trip } from "../types"
import { themeOf, themeLabel } from "../ideas/themes"

export function Taste({ trip }: {trip: Trip}) {
  const {id} = useViewer()
  const [saved, setSaved] = useState(() => readTastes(id))
  const [error,setError] = useState(false)
  const highlights = trip.days.flatMap(d => d.items.filter(i => i.highlight))
  const likes = new Set(highlights.map(themeOf))
  function persist(next:string[]){
    if (!id) return
    try {
      if (next.length) localStorage.setItem("orbit-tastes:"+id,JSON.stringify(next))
      else localStorage.removeItem("orbit-tastes:"+id)
      setSaved(next)
      setError(false)
    } catch {setError(true)}
  }
  return <div className="voy-taste">
    <small>Private to your account on this browser</small>
    <h3>How do you like to travel?</h3>
    <p>Select preferences to include with new Orbit concierge questions. Clear them anytime. Your travel companions won’t see this profile.</p>
    {likes.size>0 && <p>Based on your trip highlights · {[...likes].map(themeLabel).join(" · ")}</p>}
    <div className="voy-row">
      {tastes.map((label,i)=><Choice key={label} active={saved.includes(label)} disabled={!id}
        onClick={()=>persist(saved.includes(label) ? saved.filter(l=>l!==label) : [...saved.filter(l=>i>=4 || l!==tastes[i^1]),label])}>{label}</Choice>)}
    </div>
    <div className="voy-row">
      <Choice disabled={!saved.length} onClick={()=>persist([])}>Clear preferences</Choice>
      <span role="status">{error ? "Storage unavailable" : !id ? "Sign in to save preferences" : saved.length ? "Saved · Use Ask for a personal recommendation" : "No preferences shared"}</span>
    </div>
  </div>
}
