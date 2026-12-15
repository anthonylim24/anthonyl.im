import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { ArrowLeft, ArrowRight, LocateFixed, Pause, Play, Square, Trash2 } from "lucide-react"
import { sx } from "@/styles/merge"
import { a } from "../../atlas.stylex"
import { useMedia } from "../../useMedia"
import { distanceMeters, isLocated } from "../../map/geo"
import { Choice } from "../Tools"
import type { JourneyTools } from "../voyage"
import { useTrail } from "./useTrail"
import { LIMIT, MAX_ACCURACY, project, type Fix } from "./track"

const lengthText = (m: number) => m < 1000 ? Math.round(m) + " m" : (m / 1000).toFixed(1) + " km"

function Replay({ points, trip }: Pick<JourneyTools, "trip"> & { points: Fix[] }) {
  const [cursor, seek] = useState<number>()
  const reduced = useMedia("(prefers-reduced-motion: reduce)")
  const [playing, play] = useState(false)
  const index = Math.min(cursor ?? points.length - 1, points.length - 1)
  const sample = points[index]!
  const chart = useMemo(() => project(points), [points])
  const marker = chart[index]!
  const dates = useMemo(() => new Intl.DateTimeFormat("en", {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: trip.timezone,
  }), [trip.timezone])
  const pins = useMemo(() => trip.days.flatMap(day => day.items.filter(isLocated).filter(i => i.kind === "place")), [trip.days])
  const nearby = pins.reduce<{ name: string; distance: number } | null>((best, item) => {
    const distance = distanceMeters(item.location, sample)
    return distance < (best?.distance ?? 200) ? { name: item.title, distance } : best
  }, null)
  const steps = chart.map(p => (p.start ? "M" : "L") + p.x + " " + p.y)
  const jump = (n: number) => { play(false); seek(n === points.length - 1 ? undefined : n) }
  useEffect(() => {
    if (!playing || reduced) return
    const timer = window.setTimeout(() => {
      const next = Math.min(points.length - 1, index + Math.ceil(points.length / 100))
      if (next >= points.length - 1 || document.hidden) play(false)
      seek(next)
    }, Math.max(160, Math.min(900, 16000 / points.length)))
    return () => window.clearTimeout(timer)
  }, [playing, index, points.length, reduced])

  return <div className="trail-chart ph-no-capture">
    <div className="trail-screen">
      <svg viewBox="0 0 600 340" role="img" aria-label="North-up trace of recorded movement. Gaps show separate segments.">
        <g fill="none" stroke="currentColor" opacity=".2">
          {[50, 100, 150].map(r => <circle key={r} cx="300" cy="170" r={r}/>)}
          <path d="M300 0V340 M0 170H600" strokeDasharray="3 6"/>
        </g>
        <g fill="currentColor" transform="translate(561 28)">
          <text textAnchor="middle" fontSize="15">N</text>
          <path d="M0 6L-7 26L0 21L7 26Z"/>
        </g>
        <path d={steps.join(" ")} fill="none" stroke="#aca596" strokeDasharray="4 5" strokeWidth="2"/>
        <path d={steps.slice(0,index+1).join(" ")} fill="none" stroke="#ff9974" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3"/>
        {chart.map((p,i) => p.start && <circle key={i} cx={p.x} cy={p.y} r="5" fill="#14171a" stroke="#ffe1bd" strokeWidth="2"/>)}
        <circle cx={marker.x} cy={marker.y} r="18" fill="#ff997433" stroke="#ff997490"/>
        <circle cx={marker.x} cy={marker.y} r="7" fill="#ff9974" stroke="#14171a" strokeWidth="2"/>
      </svg>
      <div className="trail-caption">
        <small>{trip.timezone} · ±{Math.ceil(sample.accuracy)} m</small>
        <h3>{dates.format(sample.at)}</h3>
        {nearby && <span>Near {nearby.name}</span>}
      </div>
    </div>
    <div className="trail-deck">
      <small>{lengthText(marker.metres)} recorded · {Math.floor(marker.seconds/60)} min between fixes</small>
      <input {...sx(a.focusable)} aria-label="History position" type="range" min={0} max={points.length-1}
        value={index} disabled={points.length < 2} aria-valuetext={dates.format(sample.at)} onChange={e => jump(Number(e.target.value))}/>
      <div className="voy-row">
        <Choice title="Previous point" disabled={!index} onClick={() => jump(index-1)}><ArrowLeft aria-hidden size={16}/></Choice>
        {!reduced && <Choice disabled={points.length < 2} onClick={() => {
          if (!playing && index === points.length - 1) seek(0)
          play(!playing)
        }}>{playing ? <Pause size={16} aria-hidden/> : <Play size={16} aria-hidden/>}{playing ? "Pause replay" : "Replay"}</Choice>}
        <Choice title="Next point" disabled={index === points.length-1} onClick={() => jump(index+1)}><ArrowRight aria-hidden size={16}/></Choice>
        <small>{index+1} / {points.length}</small>
      </div>
    </div>
  </div>
}

function Track({ trip, trail }: Pick<JourneyTools, "trip"> & { trail: NonNullable<ReturnType<typeof useTrail>> }) {
  const state = useSyncExternalStore(trail.subscribe, trail.snapshot)
  const [confirm, ask] = useState<"start" | "clear">()
  useEffect(() => { void trail.load() }, [trail])
  const active = state.status === "recording"
  const stopped = state.status === "stopped"
  return <section className="trail-panel" aria-label="Private GPS history">
    <div className="trail-controls">
      <small>Private · This browser</small>
      <h3>{active ? "Recording your path" : stopped ? "Your path" : "Recording paused"}</h3>
      <p>Record while this trip is open in Orbit. Switching tabs or locking your screen pauses GPS. Leaving the trip stops it.</p>
      <p>Only the latest {LIMIT.toLocaleString()} points stay in this browser for your account and trip. Clear them here before leaving a shared trip. Nothing is uploaded.</p>
      {confirm === "start" ? <div className="trail-confirm">
        <p>Allow precise location? Recording continues across Orbit chapters and can use extra battery. Only fixes accurate to {MAX_ACCURACY} m or better are kept.</p>
        <div className="voy-row">
          <Choice disabled={state.pending} onClick={() => { ask(undefined); trail.start() }}>Start recording</Choice>
          <Choice onClick={() => ask(undefined)}>Cancel</Choice>
        </div>
      </div> : confirm === "clear" ? <div className="trail-confirm">
        <p>Delete every recorded point for this trip from this browser? This cannot be undone.</p>
        <div className="voy-row">
          <Choice onClick={() => { ask(undefined); void trail.clear() }}>Delete history</Choice>
          <Choice onClick={() => ask(undefined)}>Cancel</Choice>
        </div>
      </div> : <div className="voy-row">
        {!state.ready && !state.pending ? <Choice onClick={() => void trail.load()}>Retry storage</Choice> :
          active ? <Choice onClick={trail.pause}><Pause aria-hidden size={16}/>Pause GPS</Choice> :
            <Choice disabled={!state.ready || state.pending} onClick={() => stopped ? ask("start") : trail.start()}>
              <LocateFixed aria-hidden size={16}/>{stopped ? "Record path" : "Resume GPS"}
            </Choice>}
        {!stopped && <Choice onClick={trail.stop}><Square aria-hidden size={15}/>Stop recording</Choice>}
        {stopped && state.points.length > 0 && <Choice disabled={state.pending} onClick={() => ask("clear")}><Trash2 aria-hidden size={16}/>Clear history</Choice>}
      </div>}
      <p role="status">{state.message || (state.ready ? "" : "Opening local history…")}</p>
    </div>
    {state.points.length > 0 ? <Replay points={state.points} trip={trip}/> : <div className="trail-empty">
      <LocateFixed size={48} aria-hidden strokeWidth={1}/>
      <h3>{active ? "Finding your position" : "No recorded path yet"}</h3>
      <p>Replay your movement here without loading a map. Distances are estimates between GPS points.</p>
    </div>}
  </section>
}

export default function History({ trip }: JourneyTools) {
  const trail = useTrail()
  return trail ? <Track key={trail.key} trip={trip} trail={trail}/> : <p>Sign in to record a private path on this device.</p>
}
