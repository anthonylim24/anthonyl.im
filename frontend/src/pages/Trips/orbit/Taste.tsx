import { useState } from "react"
import { Check, Cloud, Compass, Moon, Sunrise, TrainFront, Coffee, Trees, Camera, Landmark, Palette, Utensils, Footprints, Route, Leaf } from "lucide-react"
import { useViewer } from "@/lib/safeAuth"
import { tastes } from "./preferences"
import { Choice } from "./Tools"
import type { Trip } from "../types"
import type { useTravelStyle } from "./useTravelStyle"
import { themeOf, themeLabel } from "../ideas/themes"
import "./dream.css"

const icons = [Moon, Sunrise, Footprints, Route, Landmark, Coffee, Utensils, Palette, Trees, Camera, Leaf, TrainFront]
const statuses = {
  loading: "Checking your account…",
  saved: "Saved to your account",
  device: "Your choices stay on this device until you save.",
  saving: "Saving your travel style…",
  unavailable: "Couldn’t check your account. Reconnect before saving.",
  retry: "Couldn’t save. Your selection is still here.",
  uncached: "Saved online. Allow browser storage to use these choices with the concierge.",
}

export function Taste({ trip, profile, online }: {trip: Trip; profile: ReturnType<typeof useTravelStyle>; online: boolean}) {
  const { id } = useViewer()
  const [draft, select] = useState<string[] | null>(null)
  const {current, save, refresh} = profile
  const choices = draft ?? current?.choices ?? []
  const highlights = trip.days.flatMap(d => d.items.filter(i => i.highlight))
  const likes = new Set(highlights.map(themeOf))
  const blocked = !id || !current || current.status === "saving" || current.status === "loading"
  const changed = current && (current.status !== "saved" || choices.length !== current.choices.length || choices.some(c => !current.choices.includes(c)))

  return <div className="dream-leaf">
    <div className="dream-style">
      <aside>
        <small className="dream-kicker"><Compass size={18} aria-hidden/> Personal settings</small>
        <h3>Set your <em>own pace</em></h3>
        <p className="dream-prose">Save your preferences across devices. The concierge uses them when you ask a question. Your travel companions can’t see your profile.</p>
        {likes.size>0 && <p>Trip highlights · {[...likes].map(themeLabel).join(" · ")}</p>}
      </aside>
      <div className="dream-fields">
        {["Start the day", "Pace", "Interests & transport"].map((label, group) =>
          <fieldset key={label} disabled={blocked}>
            <legend>{label}</legend>
            <div className="dream-options">
              {tastes.map((taste,i) => {
                if (Math.min(2,Math.floor(i/2)) !== group) return null
                const Icon = icons[i]!
                const active = choices.includes(taste)
                return <Choice key={taste} active={active} onClick={() => select(active
                  ? choices.filter(c => c !== taste)
                  : [...choices.filter(c => i >= 4 || c !== tastes[i^1]),taste])}>
                  <Icon size={17} aria-hidden/><span>{taste}</span>{active && <Check size={15} aria-hidden/>}
                </Choice>
              })}
            </div>
          </fieldset>
        )}
        <div className="voy-row">
          <Choice disabled={blocked || !online || !changed || current?.status==="unavailable"} onClick={()=>void save(choices)}>
            <Cloud size={18} aria-hidden/>Save travel style
          </Choice>
          <Choice disabled={blocked || !choices.length} onClick={()=>select([])}>Clear selection</Choice>
          {current?.status==="unavailable" && <Choice onClick={refresh}>Retry</Choice>}
        </div>
        <p role="status">{!id ? "Sign in to save preferences" : !online ? "Reconnect to save your travel style." :
          changed && draft && current.status==="saved" ? "Unsaved changes" : statuses[current?.status ?? "loading"]}</p>
      </div>
    </div>
  </div>
}
