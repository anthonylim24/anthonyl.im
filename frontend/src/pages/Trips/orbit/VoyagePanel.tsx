import { useState } from "react"
import { useViewer } from "@/lib/safeAuth"
import { lazyRetry } from "@/lib/lazyRetry"
import { formatTripDate, todayIsoIn } from "../meta"
import { Horizon } from "./Horizon"
import { Choice } from "./Tools"
import type { Chapter } from "./VoyageNav"
import type { JourneyTools } from "./voyage"
import { Briefing, Wallet, Replan, Surprise } from "./Go"
import { Rehearse } from "./Rehearse"
import { Taste } from "./Taste"
import { Canvas, Gallery, Room } from "./Dream"

const Film=lazyRetry(()=>import("./Relive").then(m=>({default:m.Film})))
const Journal=lazyRetry(()=>import("./Relive").then(m=>({default:m.Journal})))
const chapters={
  dream:["Discover","Canvas","Together","Travel style"],
  go:["Briefing","Time travel","Wallet","Replan","Surprise me"],
  relive:["Journal","Film"],
} as const

export default function Voyage(props:JourneyTools & {chapter:Exclude<Chapter,"plan">;play:boolean}) {
  const {chapter,trip,play,online}=props
  const sections=chapters[chapter]
  const [tab,select]=useState<string>(play ? "Film" : sections[0])
  const [index,choose]=useState(()=>Math.max(0,trip.days.findIndex(d=>d.date===todayIsoIn(trip.timezone))))
  const day=trip.days[index] ?? trip.days[0]
  const viewer=useViewer()
  const perDay=tab==="Time travel" || tab==="Replan" || tab==="Surprise me"
  return <div className="voy-root">
    <header className="voy-hero">
      <Horizon chapter={chapter}/>
      <small>{trip.name} · {trip.days.length} days</small>
      <h2>{tab}</h2>
    </header>
    <nav className="voy-tabs" aria-label={chapter+" tools"}>
      {sections.map(label=><Choice key={label} onClick={()=>select(label)} active={tab===label}>{label}</Choice>)}
    </nav>
    <section className="voy-sheet" key={tab} aria-label={tab}>
      {perDay && day && <div className="voy-days" role="group" aria-label="Choose a day">
        {trip.days.map((d,i)=><Choice active={d===day} key={d.id} onClick={()=>choose(i)}><small>Day {i+1}</small>{formatTripDate(d.date)}</Choice>)}
      </div>}
      {tab==="Discover" && <Gallery {...props}/>}
      {tab==="Canvas" && <Canvas {...props}/>}
      {tab==="Travel style" && <Taste key={viewer.id} trip={trip}/>}
      {tab==="Together" && (online ? <Room {...props}/> : <p>Connect to the internet to join your group.</p>)}
      {tab==="Briefing" && <Briefing {...props}/>}
      {tab==="Wallet" && <Wallet {...props}/>}
      {tab==="Time travel" && day && <Rehearse {...props} day={day} key={day.id}/>}
      {tab==="Replan" && day && <Replan {...props} day={day} key={day.id}/>}
      {tab==="Surprise me" && day && <Surprise {...props} day={day} key={day.id}/>}
      {tab==="Film" && <Film {...props} autoPlay={play}/>}
      {tab==="Journal" && <Journal {...props}/>}
    </section>
  </div>
}
