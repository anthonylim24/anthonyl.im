import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Download, Heart, Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react"
import { sx } from "@/styles/merge"
import { useViewer } from "@/lib/safeAuth"
import { useReloadBlock } from "@/hooks/useReloadBlock"
import { a } from "../atlas.stylex"
import { useMedia } from "../useMedia"
import { formatTripDate } from "../meta"
import { LIMITS } from "../limits"
import { Choice, Still } from "./Tools"
import { albumPhoto, resizePhoto } from "./album"
import { storyboard, trailer, videoFormat } from "./film"
import type { JourneyTools } from "./voyage"
import "./relive.css"

type Scene = ReturnType<typeof storyboard>[number]
const digits = (n: number) => String(n).padStart(2, "0")

function Portrait({ scene, owner, trip, album = false }: { scene: Scene; owner: string | null; trip: string; album?: boolean }) {
  const { day, hero } = scene
  const input = useRef<HTMLInputElement>(null)
  const [local, setLocal] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [message, say] = useState("")
  const key = JSON.stringify([owner, trip, day.id])
  const [version, bump] = useState(0)
  useReloadBlock("orbit-album", busy)
  useEffect(() => {
    if (!owner) return
    let live = true
    let url: string | undefined
    void albumPhoto(key).then(blob => {
      if (!live) return
      url = blob ? URL.createObjectURL(blob) : undefined
      setLocal(url)
    }, () => { if (live && album) say("Photo storage unavailable.") })
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [owner, key, version, album])
  async function change(file: File | null) {
    setBusy(true)
    try {
      await albumPhoto(key, file ? await resizePhoto(file) : null)
      bump(v => v + 1)
      say(file ? "Saved in this browser." : "Photo removed.")
    } catch {
      say("Couldn’t update this photo. Try a JPEG, PNG or WebP under 20 MB.")
    } finally {
      setBusy(false)
    }
  }
  return <>
    {local ? <img className="voy-photo" src={local} alt="Your day photograph"/> :
      <Still item={hero} city={day.city ?? ""} seed={day.id} />}
    {album && owner && <div className="reel-upload">
      <input type="file" hidden {...sx(a.focusable)} ref={input} accept="image/jpeg,image/png,image/webp"
        onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file) void change(file)
        }}/>
      <Choice disabled={busy} onClick={() => input.current?.click()}>{local ? "Replace photo" : "Add photo"}</Choice>
      {local && <Choice disabled={busy} onClick={() => void change(null)}>Remove photo</Choice>}
      <span role="status">{busy ? "Saving…" : message}</span>
    </div>}
  </>
}

function Chart({ route }: Pick<Scene, "route">) {
  if (!route.length) return null
  const line = route.map(({ x, y }) => x + "," + y).join(" ")
  return <svg className="reel-chart" viewBox="0 0 160 160" aria-label="Day route between pinned places" role="img">
    <circle cx="80" cy="80" r="78" stroke="currentColor" strokeOpacity=".45" fill="none"/>
    <path d="M80 2v156 M2 80h156" stroke="currentColor" strokeOpacity=".3" strokeDasharray="3 5"/>
    <polyline points={line} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" pathLength={1} fill="none"/>
    {route.map(({ x, y }, i) => <circle key={i} cx={x} cy={y} r={i ? 3 : 5} fill="currentColor"/>)}
  </svg>
}

function Score({ context, index }: { context: AudioContext; index: number }) {
  useEffect(() => {
    const base = [146.83, 130.81, 98, 110][index % 4]!
    const notes = [1, 1.5, 2, 3, 4.5].map((ratio, n) => {
      const oscillator = context.createOscillator()
      const envelope = context.createGain()
      const start = context.currentTime + n * .29
      oscillator.frequency.value = base * ratio
      envelope.gain.setValueAtTime(.00001, start)
      envelope.gain.linearRampToValueAtTime(.036 / (n + 1), start + .38)
      envelope.gain.exponentialRampToValueAtTime(.00001, start + 5)
      oscillator.connect(envelope).connect(context.destination)
      oscillator.start(start)
      oscillator.stop(start + 5)
      return oscillator
    })
    return () => { for (const note of notes) note.disconnect() }
  }, [context, index])
  return null
}

function ExportFilm({ trip }: Pick<JourneyTools, "trip">) {
  const [status, setStatus] = useState("")
  const [working, setWorking] = useState(false)
  const active = useRef<AbortController | null>(null)
  const type = videoFormat()
  useReloadBlock("orbit-film", working)
  useEffect(() => () => active.current?.abort(), [])
  if (!type) return null
  const save = async () => {
    if (working) { active.current?.abort(); return }
    const ctrl = new AbortController()
    active.current = ctrl
    setWorking(true)
    try {
      await trailer(trip, type, ctrl.signal, pct => setStatus("Rendering · " + pct + "%"))
      setStatus(ctrl.signal.aborted ? "Export canceled." : "Trailer saved.")
    } catch {
      setStatus("Video export unavailable in this browser.")
    } finally {
      setWorking(false)
    }
  }
  return <div className="reel-export">
    <Choice onClick={() => void save()}><Download size={17} aria-hidden />{working ? "Cancel export" : "Save illustrated trailer"}</Choice>
    <p role="status">{status || "Silent video with your trip name, cities and illustrated covers. Keep this tab visible during export."}</p>
  </div>
}

export function Film({ trip, autoPlay = false }: JourneyTools & { autoPlay?: boolean }) {
  const reduced = useMedia("(prefers-reduced-motion: reduce)")
  const [playing, play] = useState(() => autoPlay && !reduced)
  const [position, seek] = useState(0)
  const [audio, setAudio] = useState<AudioContext>()
  const [soundError, setSoundError] = useState(false)
  const albumOwner = useViewer().id
  const scenes = storyboard(trip)
  const index = Math.min(position, scenes.length - 1)
  const scene = scenes[index]
  const end = index === scenes.length - 1
  const stage = useRef<HTMLDivElement>(null)
  const player = useRef<HTMLElement>(null)
  const [full, setFull] = useState(false)
  const [fullError, setFullError] = useState(false)
  useEffect(() => {
    const changed = () => setFull(document.fullscreenElement === player.current)
    document.addEventListener("fullscreenchange", changed)
    return () => document.removeEventListener("fullscreenchange", changed)
  }, [])
  async function toggleFullscreen() {
    setFullError(false)
    try {
      if (document.fullscreenElement === player.current) await document.exitFullscreen()
      else await player.current?.requestFullscreen()
    } catch { setFullError(true) }
  }
  useEffect(() => () => { void audio?.close() }, [audio])
  useEffect(() => {
    const pause = () => { if (document.hidden) play(false) }
    document.addEventListener("visibilitychange", pause)
    const observer = typeof IntersectionObserver !== "undefined" ?
      new IntersectionObserver(([entry]) => { if (entry && !entry.isIntersecting) play(false) }) : null
    if (stage.current) observer?.observe(stage.current)
    return () => { document.removeEventListener("visibilitychange", pause); observer?.disconnect() }
  }, [])
  useEffect(() => {
    if (!playing) return
    const timer = setTimeout(() => end ? play(false) : seek(index + 1), 6200)
    return () => clearTimeout(timer)
  }, [playing, index, end])
  function sound() {
    if (audio) { setAudio(undefined); return }
    try {
      const context = new AudioContext()
      void context.resume().catch(() => setSoundError(true))
      setAudio(context)
      if (end && !playing) seek(0)
      play(true)
    } catch { setSoundError(true) }
  }
  if (!scene) return <p>Add a day to begin your film.</p>
  const { day, stops, title } = scene
  const jump = (n: number) => { play(false); seek(n) }
  return <section ref={player} className="reel" aria-label="Trip film" data-playing={playing}>
    {playing && audio && <Score context={audio} index={index}/>}
    <div ref={stage} className="reel-stage">
      <div className="reel-plate" key={JSON.stringify([albumOwner, trip.id, day.id])}>
        <Portrait scene={scene} owner={albumOwner} trip={trip.id}/>
        <Chart route={scene.route}/>
        <div className="reel-caption" aria-live={playing ? "off" : "polite"}>
          <small>Day {digits(index + 1)} &nbsp; / &nbsp; {formatTripDate(day.date)}</small>
          <h3>{title}</h3>
          <p>{stops.map(item => item.title).filter(t => t !== title).slice(0, 3).join("  ·  ")}</p>
        </div>
      </div>
    </div>
    <div className="reel-deck">
      <Choice title="Previous scene" disabled={!index} onClick={() => jump(index - 1)}><ChevronLeft aria-hidden/></Choice>
      <Choice onClick={() => {
        if (!playing && end) seek(0)
        play(!playing)
      }}>{playing ? <Pause size={16} aria-hidden/> : <Play size={16} aria-hidden/>}{playing ? "Pause" : end && scenes.length > 1 ? "Replay" : "Play"}</Choice>
      <Choice title="Next scene" disabled={end} onClick={() => jump(index + 1)}><ChevronRight aria-hidden/></Choice>
      <input {...sx(a.focusable)} type="range" min={1} max={scenes.length} disabled={scenes.length < 2} value={index + 1}
        aria-label="Film scene" aria-valuetext={"Day " + (index + 1) + " · " + title} onChange={e => jump(Number(e.target.value) - 1)}/>
      <small>{digits(index + 1)} / {digits(scenes.length)}</small>
      <Choice title="Ambient score" active={!!audio} onClick={sound}>{audio ? <Volume2 aria-hidden/> : <VolumeX aria-hidden/>}</Choice>
      {typeof document !== "undefined" && document.fullscreenEnabled && <Choice title={full ? "Exit fullscreen" : "Watch fullscreen"} onClick={() => void toggleFullscreen()}>
        {full ? <Minimize size={18} aria-hidden/> : <Maximize size={18} aria-hidden/>}
      </Choice>}
    </div>
    {fullError && <p role="status">Fullscreen unavailable in this window.</p>}
    {soundError && <p role="status">Audio unavailable in this browser.</p>}
    <ExportFilm trip={trip}/>
  </section>
}

export function Journal({ trip, editable, edit, studio, recap }: JourneyTools) {
  const albumOwner = useViewer().id
  const [id, setId] = useState("")
  const scenes = storyboard(trip)
  const scene = scenes.find(s => s.day.id === id) ?? scenes[0]
  if (!scene) return <p>Add a day to start your journal.</p>
  const { day, title, stops } = scene
  return <section className="reel-journal" aria-label="Trip journal">
    <div className="reel-days" role="group" aria-label="Journal day">
      {scenes.map(s => <Choice key={s.day.id} active={s === scene} onClick={() => setId(s.day.id)}>
        Day {digits(s.index + 1)} {s.day.journal && <span aria-label="With entry">●</span>}
      </Choice>)}
    </div>
    <div className="reel-spread">
      <div>
        <div className="reel-frame" key={JSON.stringify([albumOwner, trip.id, day.id])}>
          <Portrait scene={scene} owner={albumOwner} trip={trip.id} album/>
        </div>
        {albumOwner && <p>One photo per day, saved only in this browser. It also appears in your preview.</p>}
      </div>
      <div className="reel-page">
        <small>{formatTripDate(day.date, trip.timezone, { year: "numeric" })}</small>
        <h3>{title}</h3>
        {editable ? <label>
          Journal · shared with your trip
          <textarea {...sx(a.focusable)} value={day.journal ?? ""} maxLength={LIMITS.journal} rows={5}
            placeholder="What do you want to remember?"
            onChange={e => {
              const journal = e.target.value || undefined
              edit(doc => ({ ...doc, days: doc.days.map(d => d.id === day.id ? { ...d, journal } : d) }),
                { label: "Edited journal", key: "journal-" + day.id })
            }}/>
        </label> : <p>{day.journal || "No entry for this day."}</p>}
        {(editable ? stops : stops.filter(i => i.highlight)).map(item =>
          <button type="button" {...sx(a.focusable)} key={item.id} disabled={!editable} aria-pressed={!!item.highlight}
            onClick={() => edit(doc => ({ ...doc, days: doc.days.map(d => d.id !== day.id ? d : {
              ...d, items: d.items.map(i => i.id === item.id ? { ...i, highlight: !i.highlight } : i),
            }) }), { label: "Updated favorites" })}>
            <Heart size={17} aria-hidden fill={item.highlight ? "currentColor" : "none"}/>{item.title}
          </button>)}
      </div>
    </div>
    <div className="voy-row"><Choice onClick={recap}>Trip recap & print</Choice><Choice onClick={studio}>Make a postcard</Choice></div>
  </section>
}
