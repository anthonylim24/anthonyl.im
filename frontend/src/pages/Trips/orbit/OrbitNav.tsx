import type { ReactNode } from "react"
import { Link, useMatch } from "react-router-dom"
import { Compass, Plus, Search } from "lucide-react"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { useCommandPalette } from "../command/commandHooks"
import { ThemeToggle } from "../ThemeToggle"
import { leaveOrbit } from "./look"

export function OrbitNav({ home, create, account }: { home: boolean; create: boolean; account: ReactNode }) {
  const { setOpen } = useCommandPalette()
  const day = useMatch("/trips/:tripId/day/:dayId")
  return (
    <nav className="orbit-nav" aria-label="Trips">
      <Link {...sx(a.focusable)} to="/trips" aria-label={home ? "Trips home" : "Back to all trips"}>
        <svg width="32" height="32" viewBox="0 0 38 36" fill="none" strokeWidth="1.6" aria-hidden>
          <circle cx="19" cy="18" r="12" stroke="currentColor" />
          <ellipse cx="19" cy="18" rx="20" ry="5" transform="rotate(-36 19 18)" stroke="var(--brand)" />
        </svg>
        <span>Trips</span>
      </Link>
      {(home || day) && <span className="orbit-chapter" aria-current="page">{home ? "Explore" : "Travel"}</span>}
      {create && <Link {...sx(a.focusable, "orbit-plus")} to="/trips/new" aria-label="Plan a trip" title="Plan a trip">
        <Plus size={18} aria-hidden /><span>Plan a trip</span>
      </Link>}
      <button {...sx(a.focusable)} type="button" aria-haspopup="dialog" aria-label="Search" onClick={() => setOpen(true)}>
        <Search size={20} aria-hidden /><span>Search</span>
      </button>
      <button {...sx(a.focusable, "orbit-exit")} type="button" aria-label="Orbit experimental view" aria-pressed title="Switch to Atlas" onClick={leaveOrbit}>
        <Compass size={21} aria-hidden /><span>Atlas</span>
      </button>
      <ThemeToggle />
      {account}
    </nav>
  )
}
