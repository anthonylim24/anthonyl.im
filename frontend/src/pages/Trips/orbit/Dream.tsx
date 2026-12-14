import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { ArrowUpRight, Camera, Heart, Plus, ZoomIn, ZoomOut } from "lucide-react"
import { useReloadBlock } from "@/hooks/useReloadBlock"
import { useAuthReady } from "@/lib/safeAuth"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { searchPlaces, type PlaceResult } from "../geocode"
import type { ItineraryItem } from "../types"
import { isLocated, distanceMeters, type LngLat } from "../map/geo"
import { addIdea, makeItem, ideasFull } from "../tripEdits"
import { withDeadline } from "../ideas/deadline"
import { joinRoom, photoLandmark, type RoomState, type GetToken } from "../tripsApi"
import { LIMITS } from "../limits"
import { normalizeLink } from "../workspace/stopLinks"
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

function samePlace(a: ItineraryItem, b: ItineraryItem) {
  return a.id === b.id || (a.location?.placeId && a.location.placeId === b.location?.placeId)
    || (isLocated(a) && isLocated(b) && distanceMeters(a.location,b.location)<40 && a.title === b.title)
}

export function Gallery(props: JourneyTools) {
  return <GalleryView key={props.trip.id} {...props} />
}

function GalleryView({ trip, base, token, editable, edit, online, instagram }: JourneyTools) {
  const [query,setQuery] = useState("")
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
  const term = online ? query.trim() : ""
  const key = JSON.stringify([term,lat,lng])
  const [matches,setMatches] = useState<{key:string; places:ItineraryItem[]; failed?:boolean}>()
  useEffect(() => {
    if (!ready || !term) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      void searchPlaces(term, lat != null && lng != null ? {lat,lng} : null, ctrl.signal, token)
        .then(r => { if (!ctrl.signal.aborted) setMatches({key, places:r.places.map(fromResult)}) })
        .catch(() => { if (!ctrl.signal.aborted) setMatches({key, places:[], failed:true}) })
    }, 400)
    return () => { clearTimeout(timer); ctrl.abort() }
  },[ready,key,term,lat,lng,token])

  function activate(n:number) {
    setQuery("")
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

  const results = term ? (key===matches?.key ? matches.places : []) : saved
  const busy = term && key!==matches?.key
  return <>
    <div className="voy-row dream-import">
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
    {shot && <section className="dream-photos" aria-label="Photo inspiration">
      <img key={shot.url} src={shot.url} alt={shot.place?.title || "Selected inspiration photo"} onError={()=>say("This image could not be decoded.")}/>
      <div>
        <small>Photo {index+1} / {shots.length}</small>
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
          {online && <Choice active={gps} onClick={()=>setGps(!gps)}>Use photo GPS for place search</Choice>}
        </> : <p>No GPS found. {online ? "Search for a place or match a stop below." : "Match a stop below."}</p>}
        {!shot.point && !shot.place && editable && online && ready && <Landmark key={shot.url} file={shot.file} tripId={trip.id} token={token}
          search={value=>{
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
    {online && <input ref={searchInput} type="search" {...sx(a.focusable,"voy-input")} value={query} aria-label="Find places"
      placeholder={gps ? "Search near the camera location" : "Explore near "+(trip.destinations[0] || trip.name)}
      onChange={e => {setQuery(e.target.value);setLimit(8);say("")}} />}
    <p role="status">{busy ? "Looking for places…" : notice || (term && matches?.failed ? "Place search unavailable." : !results.length ? term ? "No results. Try a landmark or city." : "Start with a place you want to visit." : "Place photos when available · illustrated covers otherwise")}</p>
    <div className="voy-gallery">
      {results.slice(0,limit).map(item => {
        const added = saved.find(i => samePlace(i,item))
        const day = trip.days.find(d => d.items.some(i => i.id === added?.id))
        const picture = added && shots.find(s=>s.place?.id===added.id)
        const nearest = !day && isLocated(item) ? trip.days.flatMap((d,n) => d.items.filter(isLocated).map(i => ({n,meters:distanceMeters(item.location,i.location)}))).reduce((a,b)=>a.meters<b.meters?a:b,{n:0,meters:Infinity}) : undefined
        return <article key={item.id} className="voy-print">
          {picture ? <img src={picture.url} className="voy-photo" alt=""/> : <Still item={item} city={trip.destinations[0] ?? ""} seed={item.title}/>}
          <div><small>{day ? day.date : nearest && nearest.meters<50000 ? "Near day "+(nearest.n+1)+" · "+(nearest.meters/1000).toFixed(1)+" km" : item.location?.category || "Inspiration"}</small>
            <h3>{item.title}</h3><p>{item.location?.address}</p>
            {shot && added ? <Choice onClick={()=>save(item)}>Match photo</Choice> :
              day ? <Link {...sx(a.focusable)} to={base+"/day/"+day.id+"#item-"+added?.id}>Open day <ArrowUpRight size={16}/></Link> :
              added ? <span>In wishlist</span> : editable && <Choice disabled={ideasFull(trip)} onClick={()=>save(item)}><Plus size={16}/> {shot ? "Save and match" : "Save place"}</Choice>}
          </div>
        </article>
      })}
    </div>
    {results.length > limit && <Choice onClick={()=>setLimit(limit+8)}>Show more</Choice>}
  </>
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
  const [radius,setRadius] = useState(1000)
  const lanes = [{id:"",title:"Wishlist",items:trip.ideas ?? []}, ...trip.days]
  const groups = clusters(trip.ideas ?? [],radius)
  const source = editable && picked && lanes.find(lane=>lane.id===picked.from && picked.ids.every(id=>lane.items.some(i=>i.id===id && movable(i))))
  function choose(selection?:Selection) {
    pick(selection)
    say("")
  }
  function move(dest:string) {
    if (!source || !picked || movePlaces(trip,picked.ids,picked.from,dest) === trip) return
    edit(doc=>movePlaces(doc,picked.ids,picked.from,dest),{label:"Moved "+picked.ids.length+" to "+(dest?"day "+lanes.findIndex(d=>d.id===dest):"wishlist"),toast:true})
    choose()
    say(dest ? "Moved to day "+lanes.findIndex(d => d.id === dest) : "Returned to wishlist.")
  }
  return <>
    <div className="voy-row dream-actions">
      {editable && <form className="voy-row" onSubmit={e=>{
        e.preventDefault()
        if (!text.trim() || ideasFull(trip)) return
        const url = normalizeLink(text.trim())
        const idea = makeItem("place",text.trim().slice(0,LIMITS.itemTitle))
        if (url) idea.links = [url]
        edit(doc=>addIdea(doc,idea),{label:"Added to wishlist",toast:true})
        setText("")
      }}>
        <input {...sx(a.focusable,"voy-input")} placeholder="Drop a link or an idea" aria-label="New wishlist idea" value={text}
          maxLength={LIMITS.link} onChange={e=>setText(e.target.value)}/>
        <button {...sx(a.focusable,"voy-choice")} type="submit" disabled={!text.trim() || ideasFull(trip)}>Add</button>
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
    <div className="voy-row">
      <p role="status">{source && picked ? picked.ids.length+" selected · choose a day." : message || (editable ? "Drag or select a stop to move it. Bookings stay fixed." : "Open a day to view its stops.")}</p>
      {source && <Choice onClick={()=>choose()}>Cancel</Choice>}
    </div>
    <div className="voy-canvas" data-zoom={scale}>
      {lanes.map((lane,n) => {
        const eligible = source && picked && source!==lane && (n ? lane.items.length + picked.ids.length <= LIMITS.itemsPerDay : !ideasFull(trip))
        return <section key={lane.id} onDragOver={e=>{if(eligible)e.preventDefault()}}
          onDrop={e=>{e.preventDefault();if(eligible && picked.ids[0]===e.dataTransfer.getData("application/x-orbit"))move(lane.id)}}>
          <small>{n ? "Day "+n : "Unscheduled"}</small>
          <h3>{lane.title || trip.days[n-1]?.date}</h3>
          {eligible && <Choice onClick={()=>move(lane.id)}>{n ? "Move here" : "Unscheduled · clear times"}</Choice>}
          {lane.items.map(item=>{
            const canMove = editable && movable(item)
            const selected = source===lane && !!picked?.ids.includes(item.id)
            const selection = {from:lane.id, ids:[item.id]}
            return <button key={item.id} {...sx(a.focusable)} type="button" disabled={!canMove} draggable={canMove}
              onDragStart={e=>{e.dataTransfer.setData("application/x-orbit",item.id);choose(selection)}}
              aria-pressed={selected} onClick={()=>choose(selected ? undefined : selection)}>
              <small>{item.time || item.kind}</small>{item.title || "Untitled"}
            </button>
          })}
          {n>0 && <Link {...sx(a.focusable)} to={base+"/day/"+lane.id}>Open day <ArrowUpRight size={15}/></Link>}
        </section>
      })}
    </div>
  </>
}

export function Room(props: JourneyTools) {
  return <RoomView key={props.trip.id} {...props}/>
}

function RoomView({trip,token,share,online}: JourneyTools) {
  const ready=useAuthReady()
  const [room,setRoom]=useState<RoomState>()
  const [selected,select]=useState<string>()
  const [pending,setPending]=useState<string[]>()
  const [failed,setFailed]=useState(false)
  useReloadBlock("orbit-ballot", !!pending)
  const places=[...trip.ideas ?? [], ...trip.days.flatMap(d=>d.items.filter(i=>i.kind==="place"))]
  const focus=places.some(p=>p.id===selected) ? selected : undefined
  const [matchesOnly,filter]=useState(false)
  useEffect(()=>{
    if (!ready || !online) return
    const ctrl=new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function load(){
      // Finish a submitted ballot if the traveler switches tools. Polls are
      // disposable. Only the active session may update this view.
      const deadline = withDeadline(pending ? undefined : ctrl.signal, 15000)
      try {
        if (!document.hidden || pending) {
          const current=await joinRoom(token,trip.id,focus,pending,deadline.signal)
          if (ctrl.signal.aborted) return
          setRoom(current)
          setFailed(false)
          if (pending) {
            setPending(undefined)
            return
          }
        }
      } catch {
        if (ctrl.signal.aborted) return
        setFailed(true)
      } finally {
        deadline.release()
      }
      // Writing the same full ballot twice is idempotent. Retry it before
      // resuming polls so that a late response never replaces local votes.
      if (!ctrl.signal.aborted) timer=setTimeout(load,pending ? 2500 : 8000)
    }
    if (pending) void load()
    else timer=setTimeout(load,250)
    return ()=>{clearTimeout(timer);ctrl.abort()}
  },[ready,online,token,trip.id,pending,focus])
  if (!online) return <p>Connect to the live trip to join your group.</p>
  const byId=new Map(places.map(item=>[item.id,item]))
  const votes=new Map(room?.matches.map(m=>[m.id,m.votes]))
  const matched=room?.matches.flatMap(m=>byId.get(m.id) ?? []) ?? []
  const ballot=pending ?? room?.mine ?? []
  return <>
    <div className="voy-row"><p role="status">{failed ? pending ? "Vote not confirmed. Retrying…" : "Reconnecting…" : pending ? "Saving your votes…" : room ? room.online+" here now" : "Joining…"}</p>
      <Choice onClick={share}>Share trip</Choice></div>
    <p>Heart places independently. Two votes reveal a match. Select a place to show the group what you’re looking at. Votes expire after 24 hours away or a server restart.</p>
    <div className="voy-row">
      <Choice active={!matchesOnly} onClick={()=>filter(false)}>All places · {places.length}</Choice>
      <Choice active={matchesOnly} onClick={()=>filter(true)}>Matches · {matched.length}</Choice>
    </div>
    {!places.length && <p>Add places to your wishlist or itinerary to start voting.</p>}
    {ballot.length>=100 && <p role="status">Remove a heart to choose another place. Each person has 100 votes.</p>}
    {matchesOnly && !!places.length && !matched.length && <p>No matches yet. Come back when more people have voted.</p>}
    {(matchesOnly ? matched : places).map(i=>{
      const total=votes.get(i.id)
      const mine=ballot.includes(i.id)
      const count=room?.watching.filter(id=>id===i.id).length
      return <div className="voy-line dream-vote" key={i.id}>
        <Choice active={focus===i.id} disabled={!!pending} onClick={()=>select(focus===i.id?undefined:i.id)}>{i.title}</Choice>
        <span>{total ? total+" votes · Match " : ""}{count ? count+" looking" : ""}</span>
        <button type="button" {...sx(a.focusable,"voy-choice")} aria-label={"Vote for "+i.title} aria-pressed={mine}
          disabled={!room || !!pending || failed || (!mine && ballot.length>=100)}
          onClick={()=>setPending(mine ? ballot.filter(id=>id!==i.id) : [...ballot,i.id])}><Heart size={18} aria-hidden fill={mine?"currentColor":"none"}/></button>
      </div>
    })}
  </>
}
