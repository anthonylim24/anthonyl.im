import { useId, useState, type KeyboardEvent } from "react"
import { Coffee, Footprints, Search, Sofa } from "lucide-react"
import { composing } from "@/lib/ime"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { Spinner } from "../components/kit"
import { LIMITS } from "../limits"
import type { LngLat } from "../map/geo"
import { itemIcon } from "../meta"
import { makeItem, placeItem } from "../tripEdits"
import type { ItineraryItem } from "../types"
import { ws as s } from "../workspace.stylex"
import { usePlaceSearch } from "./usePlaceSearch"

const activities = [
  { title: "Coffee", icon: Coffee },
  { title: "A walk", icon: Footprints },
  { title: "Rested", icon: Sofa },
]

export function InsteadField({ near, onAdd }: { near: LngLat | null; onAdd: (item: ItineraryItem) => void }) {
  const listId = useId()
  const [text, setText] = useState("")
  const [selected, setSelected] = useState<string | null>(null)
  const typed = text.trim()
  const { results, loading } = usePlaceSearch(typed, near)
  const index = results.findIndex((place) => place.id === selected)
  const active = results[index]

  // A memory can be anything. Enter never waits for a lookup or accepts
  // a place that arrived while the traveler was typing.
  const submit = () => {
    if (active) onAdd(placeItem(active))
    else if (typed) onAdd(makeItem("place", typed))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (composing(event)) return
    if (event.key === "Enter") {
      event.preventDefault()
      submit()
    } else if (results.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault()
      const next = event.key === "ArrowDown" ? index + 1 : index < 0 ? results.length - 1 : index - 1
      setSelected(results[next]?.id ?? null)
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" })
    }
  }

  return (
    <div {...sx(s.insteadComposer)}>
      <div {...sx(a.row, s.insteadField)}>
        {loading ? <Spinner /> : <Search size={18} aria-hidden {...sx(a.noShrink)} />}
        <input
          {...sx(a.fieldBare, s.insteadInput, "trips-instead-input")}
          role="combobox"
          aria-label="Place, activity or event"
          placeholder="Place or activity…"
          autoComplete="off"
          enterKeyHint="done"
          aria-autocomplete="list"
          aria-expanded={results.length > 0}
          aria-controls={results.length ? listId : undefined}
          aria-activedescendant={active ? `${listId}-${index}` : undefined}
          maxLength={LIMITS.itemTitle}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setSelected(null)
          }}
          onKeyDown={onKeyDown}
        />
        <button type="button" {...sx(a.btn, a.btnPrimary, s.logButton)} disabled={!typed} onClick={submit}>Log</button>
      </div>
      <span {...sx(a.srOnly)} role="status">
        {loading ? "Searching places…" : typed && (results.length ? "Places available. Use the arrow keys to choose." : "Press Enter to log your text.")}
      </span>
      {!typed && (
        <div {...sx(s.activities)}>
          {activities.map(({ title, icon: Icon }) => (
            <button key={title} type="button" {...sx(a.btn, a.btnSecondary, s.activity)} onClick={() => onAdd(makeItem("place", title))}>
              <Icon size={16} aria-hidden /> {title}
            </button>
          ))}
        </div>
      )}
      {results.length > 0 && (
        <ul id={listId} role="listbox" aria-label="Places" {...sx(s.insteadResults)}>
          {results.map((place, i) => {
            const Icon = itemIcon("place", place.category)
            return (
              <li
                key={place.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={index === i}
                {...sx(s.result, s.insteadResult, index === i && s.resultOn)}
                onClick={() => onAdd(placeItem(place))}
              >
                <Icon size={18} aria-hidden {...sx(a.noShrink, a.accentText)} />
                <span {...sx(a.grow, a.wrap)}>
                  {place.name}
                  {place.context && <span {...sx(a.small, s.placeContext)}>{place.context}</span>}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
