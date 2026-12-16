import { useEffect, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { ChevronLeft, ChevronRight, Download, Heart, Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react"
import { layout } from "@/styles/common.stylex"
import { sx } from "@/styles/merge"
import { HttpStatusError } from "@/effect/errors"
import { useViewer, useAuthReady } from "@/lib/safeAuth"
import { useReloadBlock } from "@/hooks/useReloadBlock"
import { a } from "../atlas.stylex"
import { useMedia } from "../useMedia"
import { formatTripDate } from "../meta"
import { LIMITS } from "../limits"
import { Choice, Still } from "./Tools"
import { albumPhoto, resizePhoto, cloudAlbum, cloudPreview, type CloudAlbum } from "./album"
import { storyboard, trailer, videoFormat, playScore } from "./film"
import type { JourneyTools } from "./voyage"
import "./relive.css"

type Scene = ReturnType<typeof storyboard>[number]
const digits = (n: number) => String(n).padStart(2, "0")

function Portrait({ scene, owner, trip, album = false, token, online }: Pick<JourneyTools, "token" | "online"> & {
  scene: Scene; owner: string | null; trip: string; album?: boolean
}) {
  const { day, hero } = scene
  const input = useRef<HTMLInputElement>(null)
  const [local, setLocal] = useState<{ url: string; blob: Blob }>()
  const [cloud, setCloud] = useState<CloudAlbum | "failed">()
  const [viewCloud, showCloud] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, say] = useState("")
  const key = JSON.stringify([owner, trip, day.id])
  const [version, bump] = useState(0)
  const [refresh, reload] = useState(0)
  const ready = useAuthReady()
  const sequence = useRef(0)
  const [confirm, ask] = useState<"replace" | "delete" | "remove">()
  useReloadBlock("orbit-album", busy)

  useEffect(() => {
    if (!owner) return
    let live = true
    let url: string | undefined
    void albumPhoto(key).then(blob => {
      if (!live) return
      url = blob ? URL.createObjectURL(blob) : undefined
      setLocal(blob && url ? { url, blob } : undefined)
    }, () => { if (live && album) say("Browser storage unavailable.") })
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [owner, key, version, album])

  useEffect(() => {
    if (!owner || !ready || !online) return
    const seq = ++sequence.current
    let live = true
    void cloudAlbum(token, trip, day.id, owner).then(
      result => { if (live && seq === sequence.current) setCloud(result) },
      () => { if (live && seq === sequence.current) setCloud("failed") },
    )
    return () => { live = false }
  }, [ready, online, owner, token, trip, day.id, refresh])

  const available = cloud && cloud !== "failed" && cloud.available
  const synced = available ? cloud.photo : null
  const showingSync = !!synced && (!local || viewCloud)
  const src = showingSync ? "data:image/jpeg;base64," + synced.jpeg : local?.url

  async function change(file: File | null) {
    setBusy(true)
    ask(undefined)
    try {
      await albumPhoto(key, file ? await resizePhoto(file) : null)
      showCloud(false)
      bump(v => v + 1)
      say(file ? "Saved in this browser." : "Browser copy removed.")
    } catch {
      say(file ? "Try a JPEG, PNG or WebP under 20 MB." : "Couldn’t remove the browser copy.")
    } finally {
      setBusy(false)
    }
  }

  async function sync(remove: boolean) {
    if (!owner || !online || !available || (!remove && !local)) return
    const seq = ++sequence.current
    ask(undefined)
    setBusy(true)
    try {
      const jpeg = remove ? null : await cloudPreview(local!.blob)
      const result = await cloudAlbum(token, trip, day.id, owner, { jpeg, expected: synced?.revision ?? null })
      if (seq !== sequence.current) return
      setCloud(result)
      showCloud(!remove)
      say(!result.available ? "Sync unavailable." : remove ? "Account copy deleted." : "Saved privately to your account.")
    } catch (e) {
      if (seq !== sequence.current) return
      say(e instanceof HttpStatusError && e.status === 409
        ? "Changed on another device. Check the latest copy before trying again."
        : "Couldn’t confirm sync. Check the account copy before trying again.")
      setCloud(undefined)
      reload(v => v + 1)
    } finally {
      setBusy(false)
    }
  }

  const portrait = src ? <img className="voy-photo" src={src} alt="Your day photograph"/> :
    <Still item={hero} city={day.city ?? ""} seed={day.id} />
  if (!album) return portrait
  return <>
    <div className="reel-print" data-personal={!!src}>{portrait}</div>
    {owner && <div className="reel-upload">
      <input type="file" hidden {...sx(a.focusable)} ref={input} accept="image/jpeg,image/png,image/webp"
        onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file) void change(file)
        }}/>
      {confirm ? <>
        <span>{confirm === "remove" ? "Remove from this browser?" : confirm === "replace"
          ? "Replace your account photo with this browser copy?" : "Delete the account copy for all your devices?"}</span>
        <Choice disabled={busy || (confirm !== "remove" && !online)}
          onClick={() => void (confirm === "remove" ? change(null) : sync(confirm === "delete"))}>Confirm</Choice>
        <Choice onClick={() => ask(undefined)}>Cancel</Choice>
      </> : <>
        {local && synced && <Choice disabled={busy} onClick={() => { say(""); showCloud(!viewCloud) }}>
          {showingSync ? "View browser copy" : "View account copy"}
        </Choice>}
        {!showingSync && <Choice disabled={busy} onClick={() => input.current?.click()}>{local ? "Replace photo" : "Add photo"}</Choice>}
        {showingSync && !local && <Choice disabled={busy} onClick={() => input.current?.click()}>Add browser copy</Choice>}
        {local && !showingSync && <>
          {available && online && <Choice disabled={busy} onClick={() => synced ? ask("replace") : void sync(false)}>
            {synced ? "Update account copy" : "Sync to my account"}
          </Choice>}
          <Choice disabled={busy} onClick={() => ask("remove")}>Remove photo</Choice>
        </>}
        {showingSync && <Choice disabled={busy || !online} onClick={() => ask("delete")}>Delete account copy</Choice>}
        {online && cloud === "failed" && <Choice disabled={busy} onClick={() => reload(v => v+1)}>Retry sync</Choice>}
      </>}
      <span role="status">{busy ? "Saving…" : message || (src ? (showingSync ? "Account copy" : "Browser copy") : "Private photo")}
        {!online ? " · Offline" : cloud === "failed" ? " · Couldn’t check sync" : cloud && !cloud.available ? " · Sync unavailable" : ""}
      </span>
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
  useEffect(() => playScore(context, context.destination, index), [context, index])
  return null
}

function ExportFilm({ trip, pause }: Pick<JourneyTools, "trip"> & { pause: () => void }) {
  const [score, includeScore] = useState(false)
  const [status, setStatus] = useState("")
  const [working, setWorking] = useState(false)
  const active = useRef<AbortController | null>(null)
  const type = videoFormat()
  useReloadBlock("orbit-film", working)
  useEffect(() => () => active.current?.abort(), [])
  if (!type) return <p>Video downloads need a browser with canvas recording. You can still play the whole film here.</p>
  const save = async () => {
    if (working) { active.current?.abort(); return }
    pause()
    setStatus("Preparing film…")
    const ctrl = new AbortController()
    active.current = ctrl
    setWorking(true)
    try {
      await trailer(trip, type, ctrl.signal, pct => setStatus("Rendering · " + pct + "%"), score)
      setStatus(ctrl.signal.aborted ? "Export canceled." : "Film download started.")
    } catch {
      setStatus(ctrl.signal.aborted ? "Export canceled." : "Keep the tab visible. If export still fails, try without sound.")
    } finally {
      setWorking(false)
    }
  }
  return <div className="reel-export">
    {typeof AudioContext !== "undefined" && <Choice active={score} disabled={working} onClick={() => includeScore(!score)}>
      {score ? <Volume2 size={16} aria-hidden/> : <VolumeX size={16} aria-hidden/>} Include music
    </Choice>}
    <Choice onClick={() => void save()}><Download size={17} aria-hidden />{working ? "Cancel export" : "Save illustrated film"}</Choice>
    <p role="status">{status || "Includes every day, your trip name and cities. Photos and journal entries stay private. Keep this tab visible."}</p>
  </div>
}

export function Film({ trip, token, online, autoPlay = false }: JourneyTools & { autoPlay?: boolean }) {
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
      <div className="reel-plate ph-no-capture sentry-block" key={JSON.stringify([albumOwner, trip.id, day.id])}>
        <Portrait online={online} token={token} scene={scene} owner={albumOwner} trip={trip.id}/>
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
    <ExportFilm trip={trip} pause={() => play(false)}/>
  </section>
}

export function Journal({ trip, token, online, editable, edit, studio, recap }: JourneyTools) {
  const albumOwner = useViewer().id
  const [id, setId] = useState("")
  const [params, move] = useSearchParams()
  const scenes = storyboard(trip)
  const scene = scenes.find(s => s.day.id === id) ?? scenes[0]
  if (!scene) return <p>Add a day to start your journal.</p>
  const { day, title, stops } = scene
  return <section className="reel-journal" aria-label="Trip journal">
    <div className="reel-spread">
      <div className="reel-page">
        <div className="reel-dateline" aria-live="polite" aria-atomic="true">
          {day.city && day.city !== title && <em>{day.city}</em>}
          <time dateTime={day.date}>
            {formatTripDate(day.date, trip.timezone, { weekday: "long", month: "long", year: "numeric" })}
          </time>
        </div>
        <div className="reel-pages">
          <em aria-hidden>Day</em>
          <div className="reel-days" role="group" aria-label="Journal day">
            {scenes.map(s => <Choice key={s.day.id} active={s === scene} title={formatTripDate(s.day.date)}
              onClick={() => setId(s.day.id)}>
              <span {...sx(layout.srOnly)}>Day </span>{digits(s.index + 1)}
              {s.day.journal && <span className="reel-mark" aria-label="With entry">●</span>}
            </Choice>)}
          </div>
        </div>
        <h3 aria-live="polite">{title}</h3>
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
          <button type="button" {...sx(a.focusable, "reel-stop")} key={item.id} disabled={!editable} aria-pressed={!!item.highlight}
            onClick={() => edit(doc => ({ ...doc, days: doc.days.map(d => d.id !== day.id ? d : {
              ...d, items: d.items.map(i => i.id === item.id ? { ...i, highlight: !i.highlight } : i),
            }) }), { label: "Updated favorites" })}>
            <span>{item.title}</span>
            <Heart size={18} aria-hidden fill={item.highlight ? "currentColor" : "none"}/>
          </button>)}
      </div>
      <div>
        <div className="reel-frame ph-no-capture sentry-block" key={JSON.stringify([albumOwner, trip.id, day.id])}>
          <Portrait online={online} token={token} scene={scene} owner={albumOwner} trip={trip.id} album/>
        </div>
        {albumOwner && <p>Photos start in this browser. Sync a resized copy to your other devices privately. Removing a day or leaving the trip removes its account photos.</p>}
      </div>
    </div>
    <div className="voy-row">
      {albumOwner && <Choice onClick={() => {
        const next = new URLSearchParams(params)
        next.set("tool", "history")
        next.delete("play")
        move(next, { replace: true })
      }}>Private GPS history</Choice>}
      <Choice onClick={recap}>Trip recap & print</Choice><Choice onClick={studio}>Make a postcard</Choice></div>
  </section>
}
