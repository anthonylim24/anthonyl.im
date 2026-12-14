import { useState, useRef, useEffect } from "react"
import { Link } from "react-router-dom"
import { sx } from "@/styles/merge"
import { externalMapsHref } from "@/lib/externalMaps"
import { a } from "../atlas.stylex"
import { BookingSummary } from "../bookings/BookingSummary"
import { formatClock, formatTripDate } from "../meta"
import { isLocated } from "../map/geo"
import { liveState } from "../live/liveTrip"
import { useNow } from "../live/useNow"
import { dayFull, ideaToDay, addItem, makeItem, saveForLater, ideasFull } from "../tripEdits"
import { dayZone } from "../dayClock"
import { Choice, Still } from "./Tools"
import { delayPlan, detours, fixed, type JourneyTools } from "./voyage"
import type { ItineraryItem, TripDay } from "../types"
import { searchPlaces } from "../geocode"
import { LIMITS } from "../limits"
import { themeOf } from "../ideas/themes"
import { splitDay } from "../map/geo"

function Directions({item}:{item:ItineraryItem}) {
  const href = item.location && externalMapsHref(item.location)
  return href ? <a {...sx(a.focusable,"voy-choice")} href={href} target="_blank" rel="noreferrer">Open in Maps ↗</a> : null
}

export function Wallet({trip,editable,online,importBookings}:JourneyTools){
  const bookings = trip.days.flatMap(day=>day.items.filter(i=>i.reservation || i.kind==="reservation" || i.status==="booked").map(item=>({item,day})))
  return <>
    <div className="voy-row"><p>{bookings.length} {bookings.length === 1 ? "booking" : "bookings"} · {online ? "Shared with trip members" : "Saved copy"}</p>
      {online && editable && <Choice onClick={importBookings}>Import confirmations</Choice>}
    </div>
    <div className="voy-tickets">
      {bookings.map(({day,item})=><article key={item.id}>
        <header><small>{item.reservation?.type || "Booking"} · {item.reservation?.status ?? item.status}</small>
          <strong>{item.reservation?.number}</strong></header>
        <h3>{item.title}</h3>
        <p>{formatTripDate(day.date)} {formatClock(item.time)} · {dayZone(trip,day)}</p>
        <BookingSummary item={item} day={day} trip={trip}/>
        <Directions item={item}/>
      </article>)}
    </div>
    {!bookings.length && <p>Bookings added to any day will appear here.</p>}
  </>
}

export function Briefing({trip,base,forecast}:JourneyTools){
  const now=useNow()
  const state=liveState(trip,now)
  const live=state.phase==="during" ? state : null
  const day=live?.day ?? (state.phase==="after" ? trip.days[trip.days.length-1] : trip.days[0])
  if(!day)return null
  const sky=forecast.get(day.id)
  const planned = splitDay(day).planned.filter(i => i.kind !== "section" && i.status !== "skipped")
  const first = live?.next?.item ?? (!live ? planned[0] : null)
  return <>
  <section className="voy-brief">
    <div>
      <small>{live ? "Local time" : state.phase==="after" ? "Last day" : "First day"} · {day.city || trip.name}</small>
      <h3>{live ? formatClock(live.clock) : formatTripDate(day.date)}</h3>
      {state.phase==="before" && <p>{state.label}</p>}
      {sky && <p>{sky.lowC}–{sky.highC}°C · {sky.rainChance}% chance of rain</p>}
      {live?.current && <p>Now · {live.current.item.title}</p>}
      {live && <progress max={1} value={live.progress} aria-label="Day progress"/>}
      <Link {...sx(a.focusable,"voy-choice")} to={base+"/day/"+day.id}>Open day →</Link>
    </div>
    <div className="voy-destination">
      <Still item={first?.kind === "place" ? first : undefined} city={day.city || trip.destinations[0] || ""} seed={day.id}/>
      <small>{live?.next?.when==="tomorrow" ? "Tomorrow" : live ? "Up next" : "On the itinerary"} {first?.time && " · "+formatClock(first.time)}</small>
      <h3>{first?.title || "Open time"}</h3>
      {live?.leaveBy && <p>Leave {live.leaveIn != null && live.leaveIn <= 0 ? "now" : "around "+formatClock(live.leaveBy)} · estimated {live.travel?.label}</p>}
      {first && <><p>{first.location?.address}</p><Directions item={first}/></>}
    </div>
  </section>
  {planned.length>0 && <div className="voy-roster">
    <small>{formatTripDate(day.date)} · {planned.length} plans</small>
    {planned.map(i=><Link {...sx(a.focusable)} key={i.id} to={base+"/day/"+day.id+"#item-"+i.id}>
      <time>{i.time ? formatClock(i.time) : "Anytime"}</time><span>{i.title}</span>
      <span>{live?.current?.item.id===i.id ? "Now" : first===i ? "Next" : "↗"}</span>
    </Link>)}
  </div>}
  </>
}

export function Replan({day,editable,edit,trip,forecast}:JourneyTools & {day:TripDay}){
  const [id,select]=useState("")
  const [delay,setDelay]=useState(30)
  const [message,setMessage]=useState("")
  const [intent,setIntent]=useState("Delay")
  const flexible=splitDay(day).planned.filter(i=>i.kind==="place" && !fixed(i) && i.time && i.status!=="skipped")
  const sky=forecast.get(day.id)
  const start=flexible.find(i=>i.id===id) ?? flexible[0]
  const changes=delayPlan(day,start?.id ?? "",delay)
  return <>
    <div className="voy-row">{["Delay","Rain plan","Take it easy"].map(mode=>
      <Choice key={mode} active={intent===mode} onClick={()=>{setIntent(mode);setMessage("")}}>{mode}</Choice>)}</div>
    {intent==="Delay" ? <p>Choose the first stop to move. Bookings and completed stops stay fixed.</p> :
      <p>{intent==="Rain plan" ? (sky ? sky.rainChance+"% chance of rain. " : "")+"Select an outdoor stop to save for later." : "Choose a stop to take off the schedule and keep in your wishlist."}</p>}
    <div className="voy-row">{flexible.map(i=><Choice key={i.id} active={start===i} onClick={()=>{select(i.id);setMessage("")}}>{i.title}</Choice>)}</div>
    {start && intent!=="Delay" ? <>
      <div className="voy-line"><span>{formatClock(start.time)} · {start.title}</span>→ Wishlist</div>
      {intent==="Rain plan" && <p>Indoor ideas to check nearby · {trip.ideas?.filter(i=>/museum|gallery|indoor|theat(er|re)/i.test(i.title+" "+i.location?.category)).map(i=>i.title).slice(0,3).join(" · ") || "Search for museums or galleries in Discover."}</p>}
      {editable && <Choice disabled={ideasFull(trip)} onClick={()=>{
        edit(doc=>saveForLater(doc,day.id,start.id),{label:"Saved for later",toast:true})
        setMessage(start.title+" moved to wishlist.")
      }}>{ideasFull(trip) ? "Wishlist full" : "Move to wishlist"}</Choice>}
      <p role="status">{message}</p>
    </> : start ? <>
      <label className="voy-slider">Delay by {delay} min<input {...sx(a.focusable)} type="range" value={delay} min="5" max="180" step="5" onChange={e=>{setDelay(+e.target.value);setMessage("")}}/></label>
      {message ? <p role="status">{message}</p> : changes.length ? <>
        {changes.map(i=><div key={i.id} className="voy-line"><span>{i.title}</span><s>{formatClock(day.items.find(j=>j.id===i.id)?.time)}</s><strong>{formatClock(i.time)}</strong></div>)}
        <p>Check travel time and opening hours before applying.</p>
        {editable && <Choice onClick={()=>{
          edit(doc=>({...doc,days:doc.days.map(d=>{
            if(d.id!==day.id)return d
            const update=delayPlan(d,start.id,delay)
            return {...d,items:d.items.map(i=>update.find(j=>i.id===j.id) ?? i)}
          })}),{label:"Adjusted schedule",toast:true})
          setMessage("Schedule adjusted. Use Undo to restore the previous times.")
        }}>Apply new times</Choice>}
      </> : <p role="status">This shift crosses midnight or conflicts with another stop. Try a shorter delay.</p>}
    </> : <p>Add a time to a flexible stop to preview changes.</p>}
  </>
}

export function Surprise({trip,day,token,online,editable,edit,forecast}:JourneyTools & {day:TripDay}){
  const [mood,setMood]=useState("")
  const [budget,setBudget]=useState(120)
  const [index,setIndex]=useState(0)
  const [gps,setGps]=useState<{lat:number;lng:number}>()
  const [status,say]=useState("")
  const [nearby,setNearby]=useState<ItineraryItem[]>([])
  const ctrl=useRef<AbortController | null>(null)
  useEffect(()=>()=>ctrl.current?.abort(),[])
  const now=useNow()
  const live=liveState(trip,now)
  const today=live.phase==="during" && live.day?.id===day.id ? live : null
  const current=today?.current?.item
  const next=today?.next?.when==="today" ? today.next.item : undefined
  const origin=gps ?? (current && isLocated(current) ? current.location : splitDay(day).planned.filter(isLocated)[0]?.location ?? trip.center)
  const rain=forecast.get(day.id)?.rainChance
  const wet=rain!==undefined && rain>=60
  const available=Math.min(budget,today?.minutesToNext ?? budget)
  const choices=origin ? detours([...trip.ideas ?? [],...nearby],origin,available,mood,next && isLocated(next) ? next.location : origin) : []
  if(wet && !mood)choices.sort((a,b)=>Number(themeOf(a.item)==="nature")-Number(themeOf(b.item)==="nature"))
  const hit=choices[index%choices.length]
  const moods=[["","Anything"],["food","Eat"],["nature","Outdoors"],["sights","Culture"]]
  async function find(){
    if (!origin) return
    ctrl.current?.abort()
    const request=new AbortController()
    ctrl.current=request
    say("Looking nearby…")
    try {
      const results=await searchPlaces(({food:"cafe",nature:"park",sights:"museum"} as Record<string,string>)[mood] ?? "attractions",origin,request.signal,token)
      if(request.signal.aborted)return
      setNearby(results.places.map(p=>({kind:"place",id:p.id,title:p.name,status:"none",createdBy:"user",
        location:{source:"user",name:p.name,lat:p.lat,lng:p.lng,address:p.address,category:p.category}})))
      say("Search complete. Only places that fit the walking estimate are shown.")
    }catch{if(!request.signal.aborted)say("Place search unavailable. Try again.")}
  }
  return <>
    <div className="voy-row">{moods.map(([key,label])=><Choice key={key} active={mood===key} onClick={()=>{setMood(key!);setIndex(0)}}>{label}</Choice>)}</div>
    <label className="voy-slider">I have {budget} minutes<input {...sx(a.focusable)} type="range" min={30} max={240} step={15} value={budget} onChange={e=>setBudget(+e.target.value)}/></label>
    {rain!==undefined && <p>{rain}% chance of rain{wet && !mood ? " · Outdoor suggestions shown last" : ""}</p>}
    <p>{gps ? "From your location" : origin ? "From the current stop, first pin or trip center" : "Choose your location to start"} · {available} min available · {next && isLocated(next) ? "finishing at "+next.title : "round trip"}</p>
    <div className="voy-row">
      {gps ? <Choice onClick={()=>{ctrl.current?.abort();setGps(undefined);setNearby([]);say("")}}>Forget location</Choice> :
        <Choice onClick={()=>{
          if(!navigator.geolocation){say("Location unavailable.");return}
          navigator.geolocation.getCurrentPosition(p=>{ctrl.current?.abort();setNearby([]);setGps({lat:p.coords.latitude,lng:p.coords.longitude});say("")},()=>say("Location unavailable."))
        }}>Use my location</Choice>}
      {online && origin && <Choice onClick={()=>void find()}>Search around me</Choice>}
    </div>
    <p role="status">{status}</p>
    {hit ? <div className="voy-ticket">
      <small>{hit.walk} min walking · up to {hit.visit} min there</small>
      <h3>{hit.item.title}</h3><p>{hit.item.location.address}</p>
      <p>Rough distance estimate with a 15 min buffer. Check the route and opening hours.</p>
      <div className="voy-row"><Directions item={hit.item}/>
        {choices.length>1 && <Choice onClick={()=>setIndex(index+1)}>Another idea</Choice>}
        {editable && <Choice disabled={dayFull(day)} onClick={()=>{
          const item=hit.item
          const place=makeItem("place",item.title.slice(0,LIMITS.itemTitle))
          place.location={name:item.location.name.slice(0,LIMITS.locationName),source:"user",
            lat:item.location.lat,lng:item.location.lng,address:item.location.address?.slice(0,LIMITS.address)}
          edit(doc=>{
            const target=doc.days.find(d=>d.id===day.id)
            if(!target || dayFull(target))return doc
            return trip.ideas?.includes(item) ? ideaToDay(doc,item.id,day.id) : {...doc,days:addItem(doc.days,day.id,place)}
          },{label:"Added detour",toast:true})
          setNearby(prev=>prev.filter(i=>i!==item))
          say("Added "+item.title+" to "+formatTripDate(day.date)+".")
        }}>Add to day</Choice>}
      </div>
    </div> : <p>No matching walk yet. Search nearby or adjust your time.</p>}
  </>
}
