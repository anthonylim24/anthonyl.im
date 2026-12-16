import { useState } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { SkipForward } from "lucide-react"
import { useReloadBlock } from "@/hooks/useReloadBlock"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { DialogFrame } from "../components/kit"
import { Presence } from "../components/presence"
import { LIMITS } from "../limits"
import type { UpdateDay } from "../live/NowCard"
import { isLocated } from "../map/geo"
import { formatClock, resolveAccent } from "../meta"
import { dayBias } from "../searchArea"
import { stopTitle } from "../timeline/timeline"
import { recordInstead } from "../tripEdits"
import type { Trip } from "../types"
import { ws as s } from "../workspace.stylex"
import { InsteadField } from "./InsteadField"

// The phone keyboard can shrink and pan the visual viewport without changing dvh.
function fitToViewport(description: HTMLElement | null) {
  const dialog = description?.closest<HTMLElement>('[role="dialog"]')
  const viewport = window.visualViewport
  if (!dialog || !viewport) return
  const sync = () => {
    dialog.style.setProperty("--instead-height", `${viewport.height}px`)
    dialog.style.setProperty("--instead-offset", `${viewport.offsetTop}px`)
  }
  sync()
  viewport.addEventListener("resize", sync)
  viewport.addEventListener("scroll", sync)
  return () => {
    viewport.removeEventListener("resize", sync)
    viewport.removeEventListener("scroll", sync)
  }
}

// The row or the live menu can disappear as soon as the skip lands. Keep
// the prompt on the panel and look up the stop in the latest document.
export function useInsteadPrompt(trip: Trip, update: UpdateDay | undefined) {
  const [target, setTarget] = useState<{ dayId: string; itemId: string } | null>(null)
  const dayIndex = target ? trip.days.findIndex((day) => day.id === target.dayId) : -1
  const day = trip.days[dayIndex]
  const skipped = day?.items.find((item) => item.id === target?.itemId && item.status === "skipped")
  if (target && (!skipped || !update)) setTarget(null)
  useReloadBlock("trips-instead", !!skipped)

  const close = () => setTarget(null)
  const prompt = (
    <Presence when={skipped}>
      {(stop) => (
        <DialogFrame
          open
          onClose={close}
          accent={resolveAccent(trip.appearance?.accent)}
          content={[a.dialog, s.instead, "trips-ui-sheet"]}
          returnFocus={() => document.getElementById("trips-main")}
        >
          <DialogPrimitive.Description ref={fitToViewport} {...sx(s.skippedContext)}>
            <SkipForward size={16} aria-hidden {...sx(a.noShrink, a.accentText)} />
            <span {...sx(a.truncate)}>Skipped {stopTitle(stop)}</span>
            {stop.time && <span {...sx(a.mono, a.noShrink)}>{formatClock(stop.time)}</span>}
          </DialogPrimitive.Description>
          <DialogPrimitive.Title {...sx(a.dialogTitle, a.wrap)}>What did you do instead?</DialogPrimitive.Title>
          {day && day.items.length >= LIMITS.itemsPerDay ? (
            <p {...sx(a.body)}>This day is full. Remove a stop to make room for another.</p>
          ) : (
            <InsteadField
              near={isLocated(stop) ? stop.location : dayBias(trip, dayIndex, trip.center ?? null)}
              onAdd={(item) => {
                if (!day || !update) return
                update(day.id, (current) => recordInstead(current, stop.id, item), {
                  label: `Logged “${item.title}”`,
                  toast: true,
                })
                close()
              }}
            />
          )}
          <DialogPrimitive.Close {...sx(a.btn, a.btnGhost, s.justSkip)}>Just skip</DialogPrimitive.Close>
        </DialogFrame>
      )}
    </Presence>
  )
  return { prompt, askInstead: (dayId: string, itemId: string) => setTarget({ dayId, itemId }) }
}
