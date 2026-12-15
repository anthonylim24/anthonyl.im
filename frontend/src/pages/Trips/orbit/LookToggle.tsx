import { Orbit } from "lucide-react"
import { sx } from "@/styles/merge"
import { idx as s } from "../index.stylex"
import { chooseLook, leaveOrbit, useLook } from "./look"

export function LookToggle() {
  const look = useLook()
  const orbit = look === "orbit"
  return (
    <button
      type="button"
      {...sx(s.orbitToggle, orbit && s.orbitOn, "trips-look-switch")}
      aria-pressed={orbit}
      aria-label="Orbit experimental view"
      title={orbit ? "Leave Orbit" : "Try Orbit across Trips"}
      onClick={() => orbit ? leaveOrbit() : chooseLook("orbit")}
    >
      <Orbit size={18} aria-hidden />
      <span {...sx(s.orbitLabel)}>Orbit <span {...sx(s.experimental)}>Experimental</span></span>
      <span {...sx(s.track, orbit && s.trackOn)} aria-hidden><span {...sx(s.knob, orbit && s.knobOn)} /></span>
    </button>
  )
}
