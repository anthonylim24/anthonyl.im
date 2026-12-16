import { useEffect, useRef } from "react"
import { useSearchParams } from "react-router-dom"
import type { useTravelStyle } from "./useTravelStyle"
import { useViewer } from "@/lib/safeAuth"
import { lazyRetry } from "@/lib/lazyRetry"
import { formatTripDate, todayIsoIn } from "../meta"
import { Choice } from "./Tools"
import { chapterNumber, type Chapter } from "./look"
import { Postcard } from "./Postcard"
import type { JourneyTools } from "./voyage"
import { Briefing, Wallet, Replan, Surprise } from "./Go"
import { Rehearse } from "./Rehearse"
import { Taste } from "./Taste"
import { Canvas, Gallery, Room } from "./Dream"

const History=lazyRetry(()=>import("./history/History"))
const Film=lazyRetry(()=>import("./Relive").then(m=>({default:m.Film})))
const Journal=lazyRetry(()=>import("./Relive").then(m=>({default:m.Journal})))
const chapters={
  dream:["Discover","Canvas","Together","Travel style"],
  go:["Briefing","Time travel","Wallet","Replan","Surprise me"],
  relive:["Journal","Film","History"],
} as const

export default function Voyage(props:JourneyTools & {chapter:Exclude<Chapter,"plan">;play:boolean;profile:ReturnType<typeof useTravelStyle>}) {
  const {chapter,trip,play,online}=props
  const sections=chapters[chapter]
  const [params, replace] = useSearchParams()
  const slug = (label:string) => label.toLowerCase().replace(/ /g, "-")
  const tab = play ? "Film" : sections.find(label => slug(label) === params.get("tool")) ?? sections[0]
  const date = params.get("date") ?? todayIsoIn(trip.timezone)
  const day = trip.days.find(d => d.date === date) ?? trip.days[0]
  function update(key: string, value: string) {
    const next = new URLSearchParams(params)
    next.delete("play")
    next.set(key, value)
    replace(next, {replace:true, preventScrollReset:true})
  }
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const active = root.current?.querySelectorAll<HTMLElement>('.voy-tabs [aria-pressed=true], .voy-days [aria-pressed=true]')
    active?.forEach(button => {
      const rail = button.parentElement
      if (!rail) return
      const edge = rail.getBoundingClientRect()
      const box = button.getBoundingClientRect()
      if (box.left < edge.left || box.right > edge.right) rail.scrollLeft += box.left-edge.left-(rail.clientWidth-box.width)/2
    })
  }, [tab, day?.id])
  const viewer=useViewer()
  const perDay=tab==="Time travel" || tab==="Replan" || tab==="Surprise me"
  const cover = !perDay && !["Wallet", "Film"].includes(tab)
  return <div className="voy-root" data-wallet={tab === "Wallet" || undefined} ref={root}>
    <nav className="voy-tabs" aria-label={chapter+" tools"}>
      {sections.map(label=><Choice key={label} onClick={()=>update("tool",slug(label))} active={tab===label}>{label}</Choice>)}
    </nav>
    <header className="voy-hero" data-chapter={chapter} data-journal={tab === "Journal" || undefined}>
      <div>
        <p>{trip.name}</p>
        <h2 aria-live="polite">{tab}</h2>
      </div>
      {tab === "Wallet" && online && props.editable && (
        <Choice onClick={() => props.importBookings()}>Import confirmations</Choice>
      )}
      {cover && <div className="orbit-plate" aria-hidden>
        <Postcard seed={trip.id} destinations={trip.destinations} chapter={chapter}/>
        <span>{chapterNumber[chapter]}</span>
      </div>}
    </header>
    <section className="voy-sheet" key={tab} aria-label={tab}>
      {perDay && day && <div className="voy-days" role="group" aria-label="Choose a day">
        {trip.days.map((d,i)=><Choice active={d===day} key={d.id} onClick={()=>update("date",d.date)}><small>Day {i+1}</small>{formatTripDate(d.date)}</Choice>)}
      </div>}
      {tab==="Discover" && <Gallery {...props}/>}
      {tab==="Canvas" && <Canvas {...props}/>}
      {tab==="Travel style" && <Taste key={viewer.id} trip={trip} profile={props.profile} online={online}/>}
      {tab==="Together" && <Room {...props}/>}
      {tab==="Briefing" && <Briefing {...props}/>}
      {tab==="Wallet" && <Wallet {...props}/>}
      {tab==="Time travel" && day && <Rehearse {...props} day={day} key={day.id}/>}
      {tab==="Replan" && day && <Replan {...props} day={day} key={day.id}/>}
      {tab==="Surprise me" && day && <Surprise {...props} day={day} key={day.id}/>}
      {tab==="History" && <History {...props}/>}
      {tab==="Film" && <Film {...props} autoPlay={play}/>}
      {tab==="Journal" && <Journal {...props}/>}
    </section>
  </div>
}
