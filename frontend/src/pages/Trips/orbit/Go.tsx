import { ArrowRight, Check, Search } from "lucide-react"
import { ItemIcon } from "../ItemIcon"
import { Inbox } from "./inbox/Inbox"
import { FlightTracker } from "./flights/FlightTracker"
import { exportCalendar } from "../calendar/calendarMenu"
import { addDays, arrival, isoOf, parseDate } from "../calendar/bookingTime"
import { endFor } from "../calendar/ics"
import { bookingDates, bookingReminder } from "./bookingReminder"
import { useState, useRef, useEffect } from "react"
import { Link } from "react-router-dom"
import { sx } from "@/styles/merge"
import { externalMapsHref } from "@/lib/externalMaps"
import { a } from "../atlas.stylex"
import { BookingSummary } from "../bookings/BookingSummary"
import { zoneShortName } from "../bookings/lines"
import { bookingForm, bookingTypeLabel } from "../bookings/kinds"
import { clockText } from "../live/liveTrip"
import { forecastLine, FAHRENHEIT } from "../forecast"
import { useRouteCheck } from "./useRouteCheck"
import { Hours } from "./Hours"
import { formatClock, formatTripDate } from "../meta"
import { isLocated } from "../map/geo"
import { liveState } from "../live/liveTrip"
import { useNow } from "../live/useNow"
import { sunsetPlan } from "../timing"
import { clockLabel, stopTitle } from "../timeline/timeline"
import { dayFull, makeItem, saveForLater, ideasFull } from "../tripEdits"
import { clockMinutes, dayZone, validZone, wallClock, zonedEpoch } from "../dayClock"
import { Choice, Still } from "./Tools"
import { addDetour, delayPlan, detours, fixed, swapForRain, type JourneyTools } from "./voyage"
import type { ItineraryItem, TripDay } from "../types"
import { searchPlaces } from "../geocode"
import { LIMITS } from "../limits"
import { themeOf } from "../ideas/themes"
import { splitDay, distanceMeters } from "../map/geo"
import "./go.css"

function Directions({item}:{item:ItineraryItem}) {
  const href = item.location && externalMapsHref(item.location)
  return href ? <a {...sx(a.focusable,"voy-choice")} href={href} target="_blank" rel="noreferrer">Open in Maps ↗</a> : null
}

function Station({ name, date, time, zone }: { name: string; date: string; time?: string; zone: string }) {
  return <div className="voy-station">
    <small>{formatTripDate(date)} · {zoneShortName(date, time, zone)}</small>
    <h3>{name}</h3>
    {time && <time dateTime={date + "T" + time}>{time}</time>}
  </div>
}

/** The arrival the calendar would write: an explicit date, a landing in another zone, or the next day when the clock passes midnight. */
function arrivalStop(item: ItineraryItem, departDate: string, departZone: string): { date: string; zone: string } {
  const booking = item.reservation
  const zone = validZone(booking?.endTimezone) ?? departZone
  if (booking?.endDate) return { date: booking.endDate, zone }
  const depart = parseDate(departDate)
  const start = clockMinutes(item.time)
  if (!depart || start === null) return { date: departDate, zone }
  if (booking?.endTimezone) {
    const landed = arrival(item, { zone: departZone, date: depart, minutes: start })
    return landed ? { date: isoOf(landed.date), zone: landed.zone ?? zone } : { date: departDate, zone }
  }
  const until = endFor(start, item.endTime)
  if (until === null) return { date: departDate, zone }
  return { date: isoOf(addDays(depart, Math.floor(until / 1440))), zone }
}

function Pass({item,trip,day,date,base,online,token}:Pick<JourneyTools,"trip"|"base"|"token"|"online"> & {day:TripDay;date:string;item:ItineraryItem}) {
  const [visible,show] = useState(false)
  useEffect(()=>{
    if (!visible) return
    const hide = ()=>show(false)
    const timer = window.setTimeout(hide,90_000)
    document.addEventListener("visibilitychange", hide)
    return ()=>{ clearTimeout(timer); document.removeEventListener("visibilitychange", hide) }
  },[visible])
  const status = item.status === "skipped" ? "Skipped" : item.reservation?.status ?? (item.status === "none" ? "Check status" : item.status)
  const booking = item.reservation
  const form = bookingForm(booking?.type)
  const transit = form === "ride" || form === "flight"
  const zone = dayZone(trip, day)
  const from = booking?.from
  const to = booking?.to
  const arrived = transit && from && to ? arrivalStop(item, date, zone) : null
  return <article className="go-pass ph-no-capture sentry-block">
    <header>
      <small>
        <ItemIcon kind={item.kind} reservationType={booking?.type} size={20} strokeWidth={1.75} aria-hidden />
        <span>{bookingTypeLabel(booking?.type)}{transit && booking?.number && " · " + booking.number}</span>
      </small>
      <strong data-status={status}>{status}</strong>
    </header>
    {arrived && from && to ? <div className="voy-route">
      <Station name={from} date={date} time={item.time} zone={zone}/>
      <ArrowRight size={28} strokeWidth={2.75} aria-hidden />
      <Station name={to} date={arrived.date} time={item.endTime} zone={arrived.zone}/>
    </div> : <div className="voy-stub">
      <Station name={item.title} date={date} zone={zone}/>
      <time dateTime={date + (item.time ? "T" + item.time : "")}>{item.time || "All day"}</time>
    </div>}
    {item.status!=="skipped" && item.reservation?.type.trim().toLowerCase()==="flight" && <FlightTracker
      key={JSON.stringify([item.id,item.reservation.number,date,item.reservation.from,item.reservation.to])}
      online={online} token={token} tripId={trip.id} dayId={day.id} date={date} itemId={item.id} number={item.reservation.number}/>}
    <footer>
      {booking && <button {...sx(a.focusable)} type="button" aria-expanded={visible} onClick={()=>show(!visible)}>{visible ? "Hide details" : "Details"}</button>}
      {visible && <div className="voy-private"><BookingSummary item={item} day={{...day,date}} trip={trip}/>
        <p>Hides automatically after 90 seconds.</p></div>}
      <Link {...sx(a.focusable)} to={base+"/day/"+day.id+"#stop-"+encodeURIComponent(item.id)}>View on itinerary</Link>
      {item.time && item.status!=="skipped" && <button {...sx(a.focusable)} type="button" onClick={()=>void exportCalendar(bookingReminder(trip,day,item))}>Add to calendar</button>}
      <Directions item={item}/>
    </footer>
  </article>
}

export function Wallet({trip,base,editable,online,importBookings,token}:JourneyTools){
  const [query,filter] = useState("")
  const bookings = trip.days.flatMap(day=>{
    const dates = bookingDates(day)
    return day.items.flatMap((item,i)=>item.reservation || item.kind==="reservation" || item.status==="booked"
      ? [{item,day,date:dates[i]!}] : [])
  })
  const shown = bookings.filter(({day,item,date})=>[item.title,day.city,date,item.reservation?.provider,item.reservation?.from,item.reservation?.to,item.reservation?.number,bookingTypeLabel(item.reservation?.type)]
    .join(" ").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  return <div className="go-wallet">
    <div className="go-filters">
      <p><strong>{bookings.length} {bookings.length === 1 ? "booking" : "bookings"}</strong> · Shared with trip members{!online && " · Offline copy"}</p>
      {bookings.length>1 && <label>
        <Search size={18} aria-hidden />
        <input type="search" {...sx(a.focusable,"voy-input ph-no-capture")} value={query} onChange={e=>filter(e.target.value)}
          aria-label="Search bookings" placeholder="Search by name, city or provider"/>
      </label>}
    </div>
    <div className="voy-tickets" aria-live="polite">
      {shown.map(({day,item,date})=><Pass date={date} key={item.id} online={online} token={token} trip={trip} base={base} day={day} item={item}/>)}
    </div>
    {shown.some(({item})=>item.time && item.status!=="skipped") && <p className="voy-calendar-note">Calendar entries show only “Travel booking” and the scheduled time.</p>}
    {!bookings.length ? <p>Bookings added to any day will appear here.</p> : !shown.length && <p role="status">No matching bookings.</p>}
    {editable && <Inbox clientId={import.meta.env.VITE_GOOGLE_INBOX_CLIENT_ID} trip={trip} online={online} onReview={importBookings}/>}
  </div>
}

function SunsetBrief({ tools, day, item, minute, timing }: {
  tools: JourneyTools; day: TripDay; item: ItineraryItem; minute: number
  timing: NonNullable<ReturnType<typeof sunsetPlan>>
}) {
  const [extra, stay] = useState(0)
  const zone = dayZone(tools.trip, day)
  const { sunset, travel, cushion } = timing
  const plan = timing.preview(extra)
  const { leave, arrive, margin } = plan
  const route = useRouteCheck(tools, isLocated(travel.from) && isLocated(item) ? {
    dayId: day.id, from: travel.from.location, to: item.location, mode: travel.mode,
    departAt: travel.mode === "transit" ? zonedEpoch(day.date, leave, zone) : undefined,
  } : undefined, travel.mode === "transit" ? "Check transit times →" : "Check walking time →")
  const remaining = leave - minute
  const checked = route.result && sunset - leave - route.result.minutes - cushion
  return <div className="voy-sunset">
    <div className="go-signal">
      <small>Sunset · {clockLabel(sunset)}{timing.estimated && " (est.)"}</small>
      <h3>{remaining ? "Leave in " + remaining + " min" : "Leave now"}</h3>
      <strong>{stopTitle(item)}</strong>
      <p>From {stopTitle(travel.from)} · ~{travel.label} + {cushion} min cushion</p>
    </div>
    <div className="voy-solar" role="status" aria-atomic="true">
      <span>Leave <b>{clockLabel(leave)}</b></span>
      <span>Arrive <b>{clockLabel(arrive)}</b></span>
      <span>Sunset <b>{clockLabel(sunset)}</b></span>
      <strong>{margin > 0 ? margin + " min before sunset" : plan.issue}</strong>
    </div>
    <p>What if we stay longer?</p>
    <div className="go-modes">{[5, 10, 15, 20].map(n =>
      <Choice key={n} active={extra === n} onClick={() => stay(extra === n ? 0 : n)}>+{n}</Choice>)}</div>
    {(plan.ripple || (margin > 0 && plan.issue)) && <p>{[plan.ripple, margin > 0 && plan.issue].filter(Boolean).join(" · ")}</p>}
    {tools.editable && plan.canMove && <Choice onClick={() =>
      tools.edit(doc => ({ ...doc, days: plan.apply(doc.days) }), { label: "Moved sunset visit" })
    }>Move visit to {clockLabel(arrive)}</Choice>}
    {route.controls}
    {checked != null && <p role="status">Checked route with cushion · {Math.abs(checked)} min {checked > 0 ? "before" : "past"} sunset</p>}
  </div>
}

export function Briefing(props:JourneyTools){
  const {trip,base,forecast,online,token} = props
  const now=useNow()
  const state=liveState(trip,now)
  const live=state.phase==="during" ? state : null
  const day=live?.day ?? (state.phase==="after" ? trip.days[trip.days.length-1] : trip.days[0])
  const from = live?.from
  const to = live?.next?.item
  const route = useRouteCheck(props, day && live?.travel && from && isLocated(from) && to && isLocated(to)
    ? {dayId:day.id,from:from.location,to:to.location,mode:live.travel.mode} : undefined)
  if(!day || (live && !live.day))return <p>There is no itinerary for today. Open Plan to choose another day.</p>
  const leaveIn = live?.minutesToNext != null && route.result ? live.minutesToNext-route.result.minutes : null
  const departure = live && leaveIn != null ? clockText(wallClock(now.getTime()+leaveIn*60000,live.zone).minutes) : null
  const sky=forecast.get(day.id)
  const planned = splitDay(day).planned.filter(i => i.kind !== "section" && i.status !== "skipped")
  const first = live?.next?.item ?? (!live ? planned[0] : null)
  const destinationDay = live?.next?.day ?? day
  const sunset = live && to && day === destinationDay && sunsetPlan(day, to, live.zone, sky?.sunset, live.now)
  return <div className="go-brief">
    <section className="go-board">
      {sunset ? <SunsetBrief key={JSON.stringify([day.id, to.id, to.time])} tools={props} day={day} item={to} minute={live.now} timing={sunset}/> : <div className="go-signal go-clock">
        <small>{live ? "Local time" : state.phase==="after" ? "Last day" : "First day"} · {day.city || trip.name}</small>
        <h3>{live ? formatClock(live.clock) : formatTripDate(day.date)}</h3>
        {state.phase==="before" && <p>{state.label}</p>}
        {sky && <p>{forecastLine(sky,FAHRENHEIT)}</p>}
        {live?.current && <p>Now · {live.current.item.title}{live.current.end && " until " + formatClock(live.current.end)}</p>}
        {live && <progress max={1} value={live.progress} aria-label="Day progress"/>}
        <Link {...sx(a.focusable,"voy-choice")} to={base+"/day/"+day.id}>Open day →</Link>
      </div>}
      <div className="go-destination">
        <div className="go-head">
          <div className="go-print">
            <Still item={first?.kind === "place" ? first : undefined} city={destinationDay.city || trip.destinations[0] || ""}/>
          </div>
          <div>
            <small>{live?.next?.when==="tomorrow" ? "Tomorrow" : live ? "Up next" : "On the itinerary"} {first?.time && " · "+formatClock(first.time)+" · "+dayZone(trip,destinationDay)}</small>
            <h3>{first?.title || "Open time"}</h3>
          </div>
        </div>
        {first?.location?.address && <p>{first.location.address}</p>}
        {!sunset && live?.leaveBy && <p>{departure && leaveIn != null
          ? live.travel?.mode === "transit" ? (leaveIn<0 ? "Leaving now may be too late" : "Checked for departure now") : leaveIn<=0 ? "Leave now" : "Leave around "+formatClock(departure)
          : "Estimate · Leave "+(live.leaveIn != null && live.leaveIn <= 0 ? "now" : "around "+formatClock(live.leaveBy))+" · "+live.travel?.label}
          {" from "+from?.title}</p>}
        {sunset ? <>
          <p>{formatClock(live.clock)}{sky && " · " + forecastLine(sky,FAHRENHEIT)}</p>
          <Link {...sx(a.focusable,"voy-choice")} to={base+"/day/"+day.id}>Open day →</Link>
        </> : route.controls}
        {first && <div className="voy-row">
          {online && first.kind === "place" && <Hours item={first} token={token}/>}
          <Directions item={first}/>
        </div>}
      </div>
    </section>
    {planned.length>0 && <div className="go-roster">
      <small>{formatTripDate(day.date)} · {planned.length} {planned.length === 1 ? "plan" : "plans"}</small>
      {planned.map(item => {
        const marker = live?.current?.item.id === item.id ? "Now" : first === item ? "Next" : undefined
        return <Link {...sx(a.focusable)} key={item.id} data-marker={marker} to={base+"/day/"+day.id+"#stop-"+encodeURIComponent(item.id)}>
          <span className="go-node" aria-hidden>
            {item.status === "completed" ? <Check size={18}/> :
              <ItemIcon kind={item.kind} category={item.location?.category} reservationType={item.reservation?.type} size={18}/>}
          </span>
          <time>{item.time ? formatClock(item.time) : "Anytime"}</time>
          <span className="go-name">{item.title}</span>
          <span className="go-marker">{marker ?? "↗"}</span>
        </Link>
      })}
    </div>}
  </div>
}

export function Replan({day,editable,edit,trip,forecast,online,token}:JourneyTools & {day:TripDay}){
  const [id,select]=useState("")
  const [delay,setDelay]=useState(30)
  const [message,setMessage]=useState("")
  const [intent,setIntent]=useState("Delay")
  const [swap,pickSwap]=useState("")
  const flexible=splitDay(day).planned.filter(i=>i.kind==="place" && !fixed(i) && i.status!=="skipped" && (intent!=="Delay" || i.time))
  const sky=forecast.get(day.id)
  const start=flexible.find(i=>i.id===id) ?? flexible[0]
  const changes=intent==="Delay" ? delayPlan(day,start?.id ?? "",delay,dayZone(trip,day),trip) : []
  const alternatives = intent==="Rain plan" && start ? (trip.ideas ?? [])
    .filter(i=>i.kind==="place" && !fixed(i) && i.status!=="skipped" && /museum|gallery|indoor|theat(er|re)|cinema|aquarium/i.test(i.title+" "+i.location?.category))
    .map(i=>({item:i,meters:isLocated(i) && isLocated(start) ? distanceMeters(i.location,start.location):null}))
    .sort((x,y)=>(x.meters ?? Infinity)-(y.meters ?? Infinity)).slice(0,5) : []
  const substitute = alternatives.find(option=>option.item.id===swap)?.item
  return <div className="go-tool">
    <div className="go-settings">
      <div className="go-modes">{["Delay","Rain plan","Take it easy"].map(mode=>
        <Choice key={mode} active={intent===mode} onClick={()=>{setIntent(mode);setMessage("");pickSwap("")}}>{mode}</Choice>)}</div>
      {intent==="Delay" ? <p>Choose the first stop to move. Bookings and completed stops stay fixed.</p> :
        <p>{intent==="Rain plan" ? (sky ? sky.rainChance+"% chance of rain. " : "")+"Select an outdoor stop to save for later." : "Choose a stop to take off the schedule and keep in your wishlist."}</p>}
      <div className="go-options">{flexible.map(i=><Choice key={i.id} active={start===i} onClick={()=>{select(i.id);setMessage("");pickSwap("")}}>{i.title}</Choice>)}</div>
    </div>
    <div className="go-result">
      {start && intent!=="Delay" ? <>
        <div className="go-shift"><span>{start.time ? formatClock(start.time)+" · " : ""}{start.title}</span><strong>→ Wishlist</strong></div>
        {intent==="Rain plan" && (alternatives.length ? <>
          <p>Choose a possible indoor replacement for this slot. Distances are straight-line estimates from {start.title}.</p>
          <div className="go-options">
            {alternatives.map(({item,meters})=><Choice key={item.id} active={item===substitute} onClick={()=>pickSwap(item===substitute ? "" : item.id)}>
              {item.title}{meters!=null && " · "+(meters/1000).toFixed(1)+" km"}
            </Choice>)}
          </div>
          {online && substitute && <Hours item={substitute} token={token}/>}
        </> : <p>Save a museum or gallery in Discover to swap it into this slot.</p>)}
        {editable && (substitute ? <Choice onClick={()=>{
          edit(doc=>swapForRain(doc,day.id,start.id,substitute.id),{label:"Swapped plans",toast:true})
          pickSwap("")
          setMessage(substitute.title+" replaced "+start.title+".")
        }}>Replace with {substitute.title}</Choice> : <Choice disabled={ideasFull(trip)} onClick={()=>{
          edit(doc=>doc.days.find(d=>d.id===day.id)?.items.some(i=>i.id===start.id && !fixed(i)) ? saveForLater(doc,day.id,start.id) : doc,{label:"Saved for later",toast:true})
          setMessage(start.title+" moved to wishlist.")
        }}>{ideasFull(trip) ? "Wishlist full" : "Move to wishlist"}</Choice>)}
      </> : start ? <>
        <label className="voy-slider">Delay by {delay} min<input {...sx(a.focusable)} type="range" value={delay} min="5" max="180" step="5" onChange={e=>{setDelay(+e.target.value);setMessage("")}}/></label>
        {message ? <p role="status">{message}</p> : changes.length ? <>
          <div>
            {changes.map(i=><div key={i.id} className="go-shift">
              <span>{i.title}</span>
              <div><s>{formatClock(day.items.find(j=>j.id===i.id)?.time)}</s>
                <ArrowRight size={16} aria-hidden/><strong>{formatClock(i.time)}</strong>
              </div>
            </div>)}
          </div>
          <p>Check travel time and opening hours before applying.</p>
          {online && <Hours item={start} token={token}/>}
          {editable && <Choice onClick={()=>{
            edit(doc=>({...doc,days:doc.days.map(d=>{
              if(d.id!==day.id)return d
              const update=delayPlan(d,start.id,delay,dayZone(doc,d),doc)
              if (changes.length!==update.length || changes.some((i,n)=>i.id!==update[n]?.id || i.time!==update[n]?.time || i.endTime!==update[n]?.endTime)) return d
              return {...d,items:d.items.map(i=>update.find(j=>i.id===j.id) ?? i)}
            })}),{label:"Adjusted schedule",toast:true})
            setMessage("Schedule adjusted. Use Undo to restore the previous times.")
          }}>Apply new times</Choice>}
        </> : <p role="status">This shift changes the day, skips a clock change or conflicts with another stop. Try a shorter delay.</p>}
      </> : !message && <p>{intent==="Delay" ? "Add a time to a flexible stop to preview changes." : "There are no flexible stops left on this day."}</p>}
      {(intent!=="Delay" || !start) && message && <p role="status">{message}</p>}
    </div>
  </div>
}

export function Surprise(props:JourneyTools & {day:TripDay}){
  const {trip,day,token,online,editable,edit,forecast}=props
  const [mood,setMood]=useState("")
  const [budget,setBudget]=useState(120)
  const [index,setIndex]=useState(0)
  const [gps,setGps]=useState<{lat:number;lng:number}>()
  const [status,say]=useState("")
  const [nearby,setNearby]=useState<ItineraryItem[]>([])
  const [locating,locate] = useState(false)
  const locationRequest = useRef(0)
  const ctrl=useRef<AbortController | null>(null)
  useEffect(()=>()=>{ctrl.current?.abort();locationRequest.current++},[])
  const now=useNow()
  const live=liveState(trip,now)
  const today=live.phase==="during" && live.day?.id===day.id ? live : null
  const current=today?.current?.item
  const next=today?.next?.when==="today" ? today.next.item : undefined
  const anchor = current && isLocated(current) ? current : today?.from && isLocated(today.from) ? today.from
    : splitDay(day).planned.filter(i=>i.status!=="skipped").find(isLocated)
  const origin=gps ?? anchor?.location ?? trip.center
  const finish=next && isLocated(next) ? next.location : origin
  const rain=forecast.get(day.id)?.rainChance
  const wet=rain!==undefined && rain>=60
  const available=Math.min(budget,today?.minutesToNext ?? budget)
  const choices=origin ? detours([...trip.ideas ?? [],...nearby],origin,available,mood,finish) : []
  if(wet && !mood)choices.sort((a,b)=>Number(themeOf(a.item)==="nature")-Number(themeOf(b.item)==="nature"))
  const hit=choices[index%choices.length]
  const route=useRouteCheck(props, hit && origin && finish ? {dayId:day.id, from:origin, to:hit.item.location, onward:finish, mode:"walk"} : undefined)
  const walk = route.result?.minutes ?? hit?.walk ?? 0
  const visit = available-walk-15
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
        location:{source:"user",name:p.name,lat:p.lat,lng:p.lng,address:p.address,category:p.category?.slice(0,40),placeId:p.placeId?.slice(0,256)}})))
      setIndex(0)
      say("Search complete. Only places that fit the walking estimate are shown.")
    }catch{if(!request.signal.aborted)say("Place search unavailable. Try again.")}
  }
  return <div className="go-tool">
    <div className="go-settings">
      <div className="go-modes">{moods.map(([key,label])=><Choice key={key} active={mood===key} onClick={()=>{ctrl.current?.abort();setNearby([]);setMood(key!);setIndex(0);say("")}}>{label}</Choice>)}</div>
      <label className="voy-slider">I have {budget} minutes<input {...sx(a.focusable)} type="range" min={30} max={240} step={15} value={budget} onChange={e=>setBudget(+e.target.value)}/></label>
      {rain!==undefined && <p>{rain}% chance of rain{wet && !mood ? " · Outdoor suggestions shown last" : ""}</p>}
      <p>{gps ? "From your location" : anchor ? "From "+anchor.title : origin ? "From the trip center" : "Choose your location to start"} · {available} min available · {next && isLocated(next) ? "finishing at "+next.title : "round trip"}</p>
      <div className="voy-row">
        {gps ? <Choice onClick={()=>{ctrl.current?.abort();setGps(undefined);setNearby([]);say("")}}>Forget location</Choice> :
          <Choice disabled={locating} onClick={()=>{
            if(!navigator.geolocation){say("Location unavailable.");return}
            const sequence=++locationRequest.current
            locate(true)
            navigator.geolocation.getCurrentPosition(p=>{
              if(sequence!==locationRequest.current)return
              locate(false);ctrl.current?.abort();setNearby([]);setGps({lat:p.coords.latitude,lng:p.coords.longitude});say("")
            },()=>{if(sequence===locationRequest.current){locate(false);say("Location unavailable.")}},{timeout:10_000})
          }}>{locating ? "Locating…" : "Use my location"}</Choice>}
        {online && origin && <Choice onClick={()=>void find()}>Search around me</Choice>}
      </div>
      {gps && <p>Place search uses a nearby area. Checking a route shares your position with Google Maps.</p>}
      <p role="status">{status}</p>
    </div>
    {hit ? <div className="go-result">
      <div className="go-signal">
        <small>{walk} min walking · {visit < 20 ? "Too little time" : "up to "+visit+" min there"}</small>
        <h3>{hit.item.title}</h3>
        {hit.item.location.address && <p>{hit.item.location.address}</p>}
      </div>
      <p>{route.result ? "Walking route" : "Rough distance estimate"} with a 15 min buffer.</p>
      {route.controls}
      {online && <Hours item={hit.item} token={token}/>}
      <div className="voy-row go-actions"><Directions item={hit.item}/>
        {choices.length>1 && <Choice onClick={()=>setIndex(index+1)}>Another idea</Choice>}
        {editable && <Choice disabled={dayFull(day) || visit < 20 || route.pending} onClick={()=>{
          const item=hit.item
          const place=makeItem("place",item.title.slice(0,LIMITS.itemTitle))
          place.location={name:item.location.name.slice(0,LIMITS.locationName),source:"user",
            lat:item.location.lat,lng:item.location.lng,category:item.location.category,placeId:item.location.placeId,address:item.location.address?.slice(0,LIMITS.address)}
          const before = next && isLocated(next) ? next.id : undefined
          const ideaId = trip.ideas?.includes(item) ? item.id : undefined
          edit(doc=>addDetour(doc,day.id,place,ideaId,before),{label:"Added detour",toast:true})
          setNearby(prev=>prev.filter(i=>i!==item))
          say("Added "+item.title+" to "+formatTripDate(day.date)+".")
        }}>Add to day</Choice>}
      </div>
    </div> : <p className="go-empty">No matching walk yet. Search nearby or adjust your time.</p>}
  </div>
}
