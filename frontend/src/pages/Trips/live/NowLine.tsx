import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { timetable } from "../timeline/timeline.stylex"
import { live as s } from "./live.stylex"

/**
 * The "now" marker in today's stop list: a dot on the timeline's gutter and
 * a hairline in the trip's color, labeled with the time ("HH:mm"). It is an
 * `li` because the stop list is an `ol`; pass `as="div"` anywhere else. Not a
 * live region: the minute changing is not news.
 */
export function NowLine({ time, as: Tag = "li", atlas = true }: { time: string; as?: "li" | "div"; atlas?: boolean }) {
  return (
    <Tag role="separator" aria-label={`Now, ${time}`} {...sx(s.nowLine)}>
      <span {...sx(s.nowGutter)} aria-hidden>
        <span {...sx(s.nowGutterLine, atlas && timetable.path)} />
        <span {...sx(s.nowDot)} />
      </span>
      <span {...sx(s.nowTrack, atlas && timetable.now)} aria-hidden>
        <span {...sx(a.mono, s.nowLabel, atlas && timetable.label)}>Now · {time}</span>
        <span {...sx(s.nowRule)} />
      </span>
    </Tag>
  )
}
