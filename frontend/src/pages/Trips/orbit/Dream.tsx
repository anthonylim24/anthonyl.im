import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import {
  ArrowUpRight, Bookmark, CalendarDays, Camera, Check, GripVertical, Heart,
  LockKeyhole, Plus, Search, Users, ZoomIn, ZoomOut,
} from "lucide-react"
import { useReloadBlock } from "@/hooks/useReloadBlock"
import { AuthError, HttpStatusError } from "@/effect/errors"
import { useAuthReady, useViewer } from "@/lib/safeAuth"
import { sx } from "@/styles/merge"
import { Select } from "../components/Select"
import { a } from "../atlas.stylex"
import { searchPlaces, type PlaceResult } from "../geocode"
import type { ItineraryItem } from "../types"
import { isLocated, distanceMeters, type LngLat } from "../map/geo"
import { addIdea, makeItem, ideasFull } from "../tripEdits"
import { withDeadline } from "../ideas/deadline"
import { joinRoom, photoLandmark, type RoomState, type GetToken } from "../tripsApi"
import { LIMITS } from "../limits"
import { normalizeLink, stopLink } from "../workspace/stopLinks"
import { resizePhoto } from "./album"
import { Choice, Still } from "./Tools"
import type { JourneyTools } from "./voyage"
import { clusters, movable, movePlaces, photoPoint } from "./dreamPlaces"
import "./dream.css"

function fromResult(p: PlaceResult): ItineraryItem {
  return {
    id:p.id, kind:"place", title:p.name.slice(0,LIMITS.itemTitle), status:"none", createdBy:"user",
    location:{name:p.name.slice(0,LIMITS.locationName),source:"user",lat:p.lat,lng:p.lng,
      address:(p.address || p.context)?.slice(0,LIMITS.address),category:p.category?.slice(0,40),placeId:p.placeId?.slice(0,256)},
  }
}

interface Shot {
  file: File
  url: string
  point: LngLat | null
  place?: ItineraryItem
}

function useShots() {
  const [files,setFiles] = useState<File[]>([])
  const [shots,setShots] = useState<Shot[]>([])
  useEffect(() => {
    if (!files.length) return
    const urls = files.map(file => URL.createObjectURL(file))
    let alive = true
    void Promise.all(files.map(async (file,index) => ({
      file, url:urls[index]!,
      point:await file.slice(0,262144).arrayBuffer().then(photoPoint).catch(()=>null),
    }))).then(rows => { if(alive)setShots(rows) })
    return () => {
      alive = false
      urls.forEach(url => URL.revokeObjectURL(url))
    }
  },[files])
  return { shots, setShots, load(files:File[]) { setShots([]); setFiles(files) } }
}

function Landmark({ file, tripId, token, search }: {
  file: File; tripId: string; token: GetToken; search: (query: string) => void
}) {
  const [busy,setBusy] = useState(false)
  const [guess,setGuess] = useState("")
  const [notice,say] = useState("")
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function identify() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    const deadline = withDeadline(controller.signal, 20000)
    setBusy(true)
    say("")
    try {
      const preview = await resizePhoto(file, 768)
      if (controller.signal.aborted) return
      if (deadline.timedOut() || preview.type !== "image/jpeg" || preview.size > 600 * 1024) throw new Error("No preview")
      const { suggestion } = await photoLandmark(token, tripId, preview, deadline.signal)
      if (controller.signal.aborted) return
      if (suggestion?.name && suggestion.city) setGuess(suggestion.name + ", " + suggestion.city)
      else say("No clear landmark. Try searching by name below.")
    } catch {
      if (!controller.signal.aborted) say("Photo lookup unavailable. You can still search below.")
    } finally {
      deadline.release()
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return <div className="dream-recognize">
    {guess ? <>
      <p role="status">Possible match · {guess}</p>
      <Choice onClick={()=>search(guess)}>Search for this place</Choice>
    </> : <>
      <p>For landmark identification, Trips sends a resized copy of this photo to Gemini without camera metadata. Only send photos you’re comfortable sharing.</p>
      <Choice disabled={busy} onClick={()=>void identify()}>{busy ? "Checking landmark…" : "Send resized photo to Gemini"}</Choice>
      {notice && <p role="status">{notice}</p>}
    </>}
  </div>
}

function includesText(item: ItineraryItem, query: string) {
  return [item.title, item.location?.name, item.location?.address].join(" ")
    .normalize("NFC").toLowerCase().includes(query.trim().normalize("NFC").toLowerCase())
}

function samePlace(a: ItineraryItem, b: ItineraryItem) {
  return a.id === b.id || (a.location?.placeId && a.location.placeId === b.location?.placeId)
    || (isLocated(a) && isLocated(b) && distanceMeters(a.location,b.location)<40 && a.title === b.title)
}

export function Gallery(props: JourneyTools) {
  return <GalleryView key={props.trip.id} {...props} />
}

function GalleryView({ trip, base, token, editable, edit, online, instagram }: JourneyTools) {
  const [query,setQuery] = useState("")
  const [localQuery,setLocalQuery] = useState("")
  const [localOnly,setLocalOnly] = useState(false)
  const [refresh,retry] = useState(0)
  const [limit,setLimit] = useState(8)
  const [index,select] = useState(0)
  const [gps,setGps] = useState(false)
  const [name,setName] = useState("")
  const [notice,say] = useState("")
  const { shots, setShots, load } = useShots()
  const input = useRef<HTMLInputElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const shot = shots[index]
  const ready = useAuthReady()
  const saved = [...trip.ideas ?? [], ...trip.days.flatMap(d => d.items.filter(i => i.kind === "place"))]
  const near = (gps && shot?.point) || trip.center || saved.find(isLocated)?.location
  const lat = near?.lat, lng = near?.lng
  const local = localOnly || !online
  const term = local ? "" : query.trim()
  const key = JSON.stringify([term,lat,lng,refresh])
  const [matches,setMatches] = useState<{key:string; places:ItineraryItem[]; failed?:boolean}>()
  useEffect(() => {
    if (!ready || !term) return
    const ctrl = new AbortController()
    const deadline = withDeadline(ctrl.signal, 12000)
    const timer = setTimeout(() => {
      void searchPlaces(term, lat != null && lng != null ? {lat,lng} : null, deadline.signal, token)
        .then(r => { if (!ctrl.signal.aborted) setMatches({key, places:r.places.map(fromResult), failed:deadline.timedOut()}) })
        .catch(() => { if (!ctrl.signal.aborted) setMatches({key, places:[], failed:true}) })
        .finally(deadline.release)
    }, 350)
    return () => { clearTimeout(timer); ctrl.abort(); deadline.release() }
  },[ready,key,term,lat,lng,token])

  function activate(n:number) {
    setQuery("")
    setLocalQuery("")
    setLimit(8)
    select(n)
    setGps(false)
    setName("")
    say("")
  }

  function save(item: ItineraryItem) {
    const existing = saved.find(i=>samePlace(i,item))
    if (!existing && (!editable || ideasFull(trip))) return
    const idea = existing ?? {...item,id:makeItem("place").id}
    if (!existing) edit(doc=>addIdea(doc,idea),{label:"Saved "+item.title,toast:true})
    if (shot) {
      setShots(current=>current.map(s=>s===shot ? {...s,place:idea} : s))
      activate((index+1)%shots.length)
    }
    say(existing ? "Matched "+idea.title : "Saved "+idea.title+" to your wishlist.")
  }

  const results = local ? saved.filter(i => includesText(i,localQuery)) : term ? (key===matches?.key ? matches.places : []) : saved
  const days = new Map(trip.days.flatMap(day => day.items.map(item => [item.id, day] as const)))
  const busy = term && key!==matches?.key
  return <div className="dream-leaf dream-discover">
    <div className="voy-row dream-import ph-no-capture sentry-block">
      <input ref={input} {...sx(a.srOnly)} type="file" multiple accept="image/jpeg,image/png,image/webp" tabIndex={-1}
        aria-label="Local inspiration photos" onChange={e=>{
          const files=Array.from(e.target.files ?? [])
          if (!files.length) return
          activate(0)
          const selected=files.filter(f=>/^image\/(jpeg|png|webp)$/.test(f.type) && f.size<=20000000).slice(0,12)
          if (selected.length!==files.length) say("Choose up to 12 JPEG, PNG or WebP photos under 20 MB each.")
          load(selected)
          e.target.value=""
        }}/>
      <Choice onClick={()=>input.current?.click()}><Camera size={17} aria-hidden/> {shots.length ? "Replace photos" : "Add photos"}</Choice>
      {online && editable && <Choice onClick={instagram}>Import from Instagram</Choice>}
    </div>
    {shot && <section className="dream-photos ph-no-capture sentry-block" aria-label="Photo inspiration">
      <img key={shot.url} src={shot.url} alt={shot.place?.title || "Selected inspiration photo"} onError={()=>say("This image could not be decoded.")}/>
      <div>
        <small className="dream-kicker">Photo {index+1} / {shots.length}</small>
        <h3>{shot.place?.title || "Where was this taken?"}</h3>
        <p>Photos stay on this device unless you choose to send one. Saved places and pins are shared with your trip.</p>
        {shot.point ? <>
          <p>{shot.point.lat.toFixed(4)}°, {shot.point.lng.toFixed(4)}° · Camera GPS</p>
          {editable && <form className="voy-row" onSubmit={e=>{
            e.preventDefault()
            if (shot.point && name.trim()) save({...makeItem("place",name.trim()), location:{...shot.point,name:name.trim(),source:"user"}})
          }}>
            <input {...sx(a.focusable,"voy-input")} value={name} onChange={e=>setName(e.target.value)} placeholder="Name this pin" aria-label="Name this pin" maxLength={LIMITS.locationName}/>
            <button type="submit" {...sx(a.focusable,"voy-choice")} disabled={!name.trim() || ideasFull(trip)}>Save GPS pin</button>
          </form>}
          {online && <Choice active={gps} onClick={()=>{setGps(!gps);setLocalOnly(false);setQuery("")}}>Use photo GPS for place search</Choice>}
        </> : <p>No GPS found. {online ? "Search for a place or match a stop below." : "Match a stop below."}</p>}
        {!shot.point && !shot.place && editable && online && ready && <Landmark key={shot.url} file={shot.file} tripId={trip.id} token={token}
          search={value=>{
            setLocalOnly(false)
            setQuery(value)
            setLimit(8)
            say("")
            searchInput.current?.focus()
          }}/>}
        <div className="dream-strip">
          {shots.map((s,n)=><button type="button" {...sx(a.focusable)} key={s.url} aria-pressed={n===index} onClick={()=>activate(n)}>
            <img src={s.url} alt={"Photo "+(n+1)+(s.place ? " · "+s.place.title : "")} loading="lazy"/>
          </button>)}
        </div>
        <Choice onClick={()=>{activate(0);load([])}}>Clear photos</Choice>
      </div>
    </section>}
    <div className="dream-search">
      <label>
        <Search aria-hidden size={20}/>
        <input ref={searchInput} type="search" {...sx(a.focusable,"voy-input")} value={local ? localQuery : query} aria-label={local ? "Search saved places" : "Find places"}
          placeholder={local ? "Search wishlist and itinerary" : gps ? "Search near the camera location" : "Explore near "+(trip.destinations[0] || trip.name)}
          onChange={e => {(local ? setLocalQuery : setQuery)(e.target.value);setLimit(8);say("")}} />
      </label>
      {online && <Choice active={localOnly} onClick={()=>{setLocalOnly(!localOnly); setLimit(8); say("")}}>
        <Bookmark size={16} aria-hidden fill={localOnly ? "currentColor" : "none"}/> Saved only · {saved.length}
      </Choice>}
    </div>
    <div className="voy-row dream-notice">
      <p role="status">{busy ? "Looking for places…" : notice || (term && matches?.failed ? "Place search unavailable." :
        !results.length ? local && localQuery ? "No saved places match your search." : term ? "No results. Try a landmark or city." :
          "Start with a place you want to visit." : null)}</p>
      {!busy && term && matches?.failed && <Choice onClick={()=>retry(n=>n+1)}>Try again</Choice>}
      {editable && ideasFull(trip) && <p>Your wishlist is full. Move a place onto a day to make space.</p>}
    </div>
    <div className="dream-gallery">
      {results.slice(0,limit).map(item => {
        const added = term ? saved.find(i => samePlace(i,item)) : item
        const day = added && days.get(added.id)
        const picture = added && shots.find(s=>s.place?.id===added.id)
        const nearest = !day && isLocated(item) ? trip.days.flatMap((d,n) => d.items.filter(isLocated).map(i => ({n,meters:distanceMeters(item.location,i.location)}))).reduce((a,b)=>a.meters<b.meters?a:b,{n:0,meters:Infinity}) : undefined
        return <article key={item.id} className="dream-place ph-no-capture sentry-block">
          <div className="dream-plate">
            {picture ? <img src={picture.url} className="voy-photo" alt=""/> : <Still item={item} city={trip.destinations[0] ?? ""}/>}
            {added && <span className="dream-ribbon" aria-hidden>
              {day ? <CalendarDays size={17}/> : <Heart size={16} fill="currentColor"/>}
            </span>}
          </div>
          <div className="dream-caption">
            <small className="dream-kicker">{day ? day.date : nearest && nearest.meters<50000 ? "Near day "+(nearest.n+1)+" · "+(nearest.meters/1000).toFixed(1)+" km" : item.location?.category || "Inspiration"}</small>
            <h3>{item.title}</h3>
            {item.location?.address && <p>{item.location.address}</p>}
            <div className="dream-place-action">
              {shot && added ? <Choice onClick={()=>save(item)}>Match photo</Choice> :
                day ? <Link {...sx(a.focusable)} to={base+"/day/"+day.id+"#stop-"+encodeURIComponent(added!.id)}>Open day <ArrowUpRight size={16} aria-hidden/></Link> :
                added ? <span className="dream-added"><Check size={16} aria-hidden/> In wishlist</span> : editable && <Choice disabled={ideasFull(trip)} onClick={()=>save(item)}><Plus size={16} aria-hidden/> {shot ? "Save and match" : "Save place"}</Choice>}
            </div>
          </div>
        </article>
      })}
    </div>
    {results.length > limit && <Choice onClick={()=>setLimit(limit+8)}>Show more</Choice>}
  </div>
}

interface Selection { from:string; ids:string[] }

export function Canvas(props: JourneyTools) {
  return <CanvasView key={props.trip.id} {...props}/>
}

function CanvasView({ trip, editable, edit, base }: JourneyTools) {
  const [scale,zoom] = useState(1)
  const [picked,pick] = useState<Selection>()
  const [text,setText] = useState("")
  const [message,say] = useState("")
  const canvas = useRef<HTMLDivElement>(null)
  const [radius,setRadius] = useState(1000)
  const lanes = [{id:"",title:"Wishlist",items:trip.ideas ?? []}, ...trip.days]
  const groups = clusters(trip.ideas ?? [],radius)
  const source = editable && picked && lanes.find(lane=>lane.id===picked.from && picked.ids.every(id=>lane.items.some(i=>i.id===id && movable(i))))
  function choose(selection?:Selection) {
    pick(selection)
    say("")
  }
  function reveal(id:string) {
    const lane = canvas.current?.children[lanes.findIndex(l=>l.id===id)]
    if (lane instanceof HTMLElement) {
      lane.focus({preventScroll:true})
      lane.scrollIntoView({block:"nearest", inline:"center"})
    }
  }
  function move(dest:string) {
    if (!source || !picked || movePlaces(trip,picked.ids,picked.from,dest) === trip) return
    edit(doc=>movePlaces(doc,picked.ids,picked.from,dest),{label:"Moved "+picked.ids.length+" to "+(dest?"day "+lanes.findIndex(d=>d.id===dest):"wishlist"),toast:true})
    choose()
    reveal(dest)
    say(dest ? "Moved to day "+lanes.findIndex(d => d.id === dest) : "Returned to wishlist.")
  }
  return <div className="dream-leaf">
    <div className="voy-row dream-actions">
      {editable && <form className="voy-row" onSubmit={e=>{
        e.preventDefault()
        if (!text.trim() || ideasFull(trip)) return
        const url = normalizeLink(text.trim())
        const idea = makeItem("place",text.trim().slice(0,LIMITS.itemTitle))
        if (url) idea.links = [url]
        else if (text.trim().length > LIMITS.itemTitle) {
          say("Keep the idea under "+(LIMITS.itemTitle+1)+" characters or enter a valid HTTPS link.")
          return
        }
        edit(doc=>addIdea(doc,idea),{label:"Added to wishlist",toast:true})
        setText("")
        say("Added to wishlist.")
        reveal("")
      }}>
        <input {...sx(a.focusable,"voy-input")} placeholder="Drop a link or an idea" aria-label="New wishlist idea" value={text}
          maxLength={LIMITS.link} onChange={e=>setText(e.target.value)}/>
        <button {...sx(a.focusable,"voy-choice")} type="submit" disabled={!text.trim() || ideasFull(trip)}><Plus size={16} aria-hidden/> Add</button>
      </form>}
      <div className="dream-zoom" role="group" aria-label="Canvas zoom">
        <button type="button" {...sx(a.focusable,"voy-choice")} aria-label="Zoom out" disabled={scale===0} onClick={()=>zoom(scale-1)}><ZoomOut size={18} aria-hidden/></button>
        <output>{[85,100,120][scale]}%</output>
        <button type="button" {...sx(a.focusable,"voy-choice")} aria-label="Zoom in" disabled={scale===2} onClick={()=>zoom(scale+1)}><ZoomIn size={18} aria-hidden/></button>
      </div>
    </div>
    {(trip.ideas?.filter(isLocated).length ?? 0)>1 && <div className="dream-clusters">
      <label className="voy-slider">Group around wishlist pins · {radius} m
        <input {...sx(a.focusable)} type="range" min={250} max={3000} step={250} value={radius} onChange={e=>{setRadius(+e.target.value);choose()}}/>
      </label>
      <div className="voy-row">
        {!groups.length && <span>No nearby pairs at this distance.</span>}
        {groups.map(g=>{
          const ids=g.items.map(i=>i.id)
          const active=!!source && picked?.ids.length===ids.length && ids.every(id=>picked.ids.includes(id))
          return <Choice key={ids[0]} active={active} disabled={!editable} title={g.items.map(i=>i.title).join(" · ")}
            onClick={()=>choose(active ? undefined : {from:"",ids})}>{g.items.length} near {g.items[0]?.title}</Choice>
        })}
      </div>
    </div>}
    {editable && ideasFull(trip) && <p>Your wishlist is full. Move a place onto a day to make space.</p>}
    <div className="voy-row dream-move">
      <Select label={source ? "Move selection to" : "Jump to lane"}
        placeholder={source ? "Move to…" : "Jump to…"} value=""
        onChange={value=>{
          const lane = lanes[Number(value)]
          if (lane) (source ? move : reveal)(lane.id)
        }}
        options={lanes.map((lane,n)=>({
          value:String(n),
          label:n ? "Day "+n+" · "+(lane.title || trip.days[n-1]?.date) : source ? "Wishlist · clear times" : "Wishlist",
          disabled:!!source && (source===lane || (n ? lane.items.length + (picked?.ids.length ?? 0) > LIMITS.itemsPerDay : ideasFull(trip))),
        }))}/>
      <p role="status">{source && picked ? picked.ids.length+" selected · choose a day." : message || (editable ? "Drag or select a stop to move it. Bookings stay fixed." : "Open a day to view its stops.")}</p>
      {source && <Choice onClick={()=>choose()}>Cancel</Choice>}
    </div>
    <div ref={canvas} className="dream-canvas" data-zoom={scale}>
      {lanes.map((lane,n) => {
        const eligible = source && picked && source!==lane && (n ? lane.items.length + picked.ids.length <= LIMITS.itemsPerDay : !ideasFull(trip))
        return <section key={lane.id} tabIndex={-1} {...sx(a.focusable)} aria-label={n ? "Day "+n : "Wishlist"} data-eligible={!!eligible} onDragOver={e=>{if(eligible)e.preventDefault()}}
          onDrop={e=>{e.preventDefault();if(eligible && picked.ids[0]===e.dataTransfer.getData("application/x-orbit"))move(lane.id)}}>
          <small className="dream-kicker">
            {n ? <CalendarDays size={15} aria-hidden/> : <Heart size={15} fill="currentColor" aria-hidden/>}
            {n ? "Day "+n : "Unscheduled"} · {lane.items.length}
          </small>
          <h3>{lane.title || trip.days[n-1]?.date}</h3>
          {eligible && <Choice onClick={()=>move(lane.id)}>{n ? "Move here" : "Unscheduled · clear times"}</Choice>}
          {!lane.items.length && !eligible && <p>{n ? "No plans yet" : "Collect your ideas here"}</p>}
          {lane.items.map(item=>{
            const canMove = editable && movable(item)
            const selected = source===lane && !!picked?.ids.includes(item.id)
            const selection = {from:lane.id, ids:[item.id]}
            const link = item.links?.[0] && stopLink(item.links[0])
            return <div key={item.id} className="dream-stop"><button {...sx(a.focusable)} type="button" disabled={!canMove} draggable={canMove}
              onDragStart={e=>{e.dataTransfer.setData("application/x-orbit",item.id);choose(selection)}}
              aria-pressed={selected} onClick={()=>choose(selected ? undefined : selection)}>
              <small>{item.time || item.kind}</small>
              <span>{item.title || "Untitled"}</span>
              {selected ? <Check size={18} aria-hidden/> : canMove ? <GripVertical size={18} aria-hidden/> : <LockKeyhole size={15} aria-hidden/>}
            </button>
            {link && <a {...sx(a.focusable)} href={link.href} target="_blank" rel="noopener noreferrer">{link.label} <ArrowUpRight size={16} aria-hidden/></a>}
            </div>
          })}
          {n>0 && <Link {...sx(a.focusable)} to={base+"/day/"+lane.id}>Open day <ArrowUpRight size={15} aria-hidden/></Link>}
        </section>
      })}
    </div>
  </div>
}

export function Room(props: JourneyTools) {
  const viewer = useViewer()
  return <RoomView key={JSON.stringify([props.trip.id, viewer.id])} {...props}/>
}

function RoomView({ trip, token, share, online }: JourneyTools) {
  const ready = useAuthReady()
  const [room, setRoom] = useState<RoomState>()
  const [selected, select] = useState<string>()
  const [pending, setPending] = useState<{ id: string; heart: boolean }>()
  const [failed, setFailed] = useState<"waiting" | "denied">()
  const [notice, say] = useState("")
  const [retry, refresh] = useState(0)
  const [filter, setFilter] = useState<"all" | "mine" | "matches">("all")
  const [search, setSearch] = useState("")
  const [limit, setLimit] = useState(32)
  useReloadBlock("orbit-ballot", !!pending)
  const places = [...trip.ideas ?? [], ...trip.days.flatMap(d => d.items)].filter(i => i.kind === "place")
  const focus = places.some(p => p.id === selected) ? selected : undefined
  useEffect(() => {
    if (!ready || !online) return
    const ctrl = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let failures = 0
    let loading = false
    async function load() {
      if (loading || ctrl.signal.aborted || (document.hidden && !pending)) return
      loading = true
      // Only stop polls on navigation. Finish an in-flight vote even after the
      // traveler switches tools. Retry just that choice, never an old ballot.
      const deadline = withDeadline(pending ? undefined : ctrl.signal, 15_000)
      try {
        const current = await joinRoom(token, trip.id, focus, pending, deadline.signal)
        if (ctrl.signal.aborted) return
        setRoom(current)
        setFailed(undefined)
        failures = 0
        if (pending) {
          if (current.mine.includes(pending.id) !== pending.heart) {
            say("Vote couldn’t be applied. Check the place is saved and your ballot has space.")
          }
          setPending(undefined)
          return
        }
      } catch (error) {
        if (ctrl.signal.aborted) return
        if (error instanceof AuthError || (error instanceof HttpStatusError && [400, 401, 403, 404].includes(error.status))) {
          setRoom(undefined)
          setPending(undefined)
          setFailed("denied")
          return
        }
        failures++
        setFailed("waiting")
      } finally {
        deadline.release()
        loading = false
      }
      if (!ctrl.signal.aborted) timer = setTimeout(load, failures ? Math.min(30_000, 1250 * 2 ** failures) : 8000)
    }
    function resume() {
      if (!document.hidden && !loading) {
        clearTimeout(timer)
        void load()
      }
    }
    document.addEventListener("visibilitychange", resume)
    if (pending) void load()
    else timer = setTimeout(load, 200)
    return () => {
      document.removeEventListener("visibilitychange", resume)
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [ready, online, token, trip.id, pending, focus, retry])

  if (!online) return <p role="status">{pending ? "Offline. Keep Together open to retry your vote when you reconnect." : "Connect to the internet to join your group."}</p>
  if (failed === "denied") return <div className="dream-leaf">
    <p role="status">Couldn’t open the group. Check that you’re signed in and still have access to this trip.</p>
    <Choice onClick={() => { setFailed(undefined); refresh(n => n+1) }}>Try again</Choice>
  </div>
  const byId = new Map(places.map(item => [item.id, item]))
  const votes = new Map(room?.matches.map(m => [m.id, m.votes]))
  const matched = room?.matches.flatMap(m => byId.get(m.id) ?? []) ?? []
  const ballot = new Set(room?.mine.filter(id => byId.has(id)))
  if (pending?.heart) ballot.add(pending.id)
  else if (pending) ballot.delete(pending.id)
  const candidates = filter === "matches" ? matched : filter === "mine" ? places.filter(i => ballot.has(i.id)) : places
  const visible = candidates.filter(i => includesText(i, search))
  const status = failed ? pending ? "Vote not confirmed. Retrying…" : "Reconnecting…" :
    pending ? "Saving your vote…" : room ? room.online + " here now" : "Joining…"
  return <div className="dream-leaf">
    <div className="dream-room-head">
      <div className="voy-row">
        <small className="dream-kicker" role="status"><Users size={16} aria-hidden/>{status}</small>
        {failed && <Choice onClick={() => refresh(n => n+1)}>Retry now</Choice>}
        <Choice onClick={share}>Share trip</Choice>
      </div>
      <h3>Find your favorites <em>together</em></h3>
      <p className="dream-prose">Heart a place to vote privately. Two hearts reveal a match. Select a title to show the group where you’re looking.</p>
    </div>
    <div className="voy-row dream-vote-filters">
      <Choice active={filter==="all"} onClick={()=>setFilter("all")}>All places · {places.length}</Choice>
      <Choice active={filter==="mine"} onClick={()=>setFilter("mine")}>My picks · {ballot.size}</Choice>
      <Choice active={filter==="matches"} onClick={()=>setFilter("matches")}>Matches · {matched.length}</Choice>
      {places.length > 8 && <input type="search" {...sx(a.focusable, "voy-input")} value={search} aria-label="Filter places to vote on"
        placeholder="Filter by place or address" onChange={e => setSearch(e.target.value)}/>}
    </div>
    {notice && <p role="status">{notice}</p>}
    {ballot.size>=100 && <p role="status">Remove a heart to choose another place. Each person has 100 votes.</p>}
    {!visible.length && <p role="status">{!places.length ? "Add places to your wishlist or itinerary to start voting." :
      candidates.length ? "No places match your search." : filter==="mine" ? "Choose a heart under All places to begin." :
        "No matches yet. Come back when more people have voted."}</p>}
    <div className="dream-ballot">
      {visible.slice(0, limit).map(i => {
        const total = votes.get(i.id)
        const mine = ballot.has(i.id)
        const count = room?.watching.filter(id => id===i.id).length
        return <div className="dream-vote" key={i.id} data-match={!!total}>
          <button type="button" {...sx(a.focusable, "dream-focus")} aria-pressed={focus===i.id} disabled={!!pending}
            onClick={()=>select(focus===i.id ? undefined : i.id)}>
            <span>{i.title}</span>
            {i.location?.address && <span>{i.location.address}</span>}
            {(total || !!count) && <small className="dream-kicker">{total ? "Match · "+total+" votes " : ""}{count ? " · "+count+" looking" : ""}</small>}
          </button>
          <button type="button" {...sx(a.focusable,"voy-choice")} aria-label={"Vote for "+i.title} aria-pressed={mine}
            disabled={!room || !!pending || !!failed || (!mine && ballot.size>=100)}
            onClick={()=>{ say(""); setPending({ id:i.id, heart:!mine }) }}>
            <Heart size={20} aria-hidden fill={mine ? "currentColor" : "none"}/>
          </button>
        </div>
      })}
    </div>
    {limit < visible.length && <Choice onClick={()=>setLimit(limit+32)}>Show more places</Choice>}
  </div>
}
