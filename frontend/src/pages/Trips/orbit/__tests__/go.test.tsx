import { bookingReminder } from "../bookingReminder"
import { tripToIcs } from "../../calendar/ics"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi, afterEach } from "vitest"
import { fireEvent, screen, render, cleanup } from "@testing-library/react"
import { makeTrip, makeItem } from "../../__tests__/tripFixtures"
import { delayPlan, swapForRain, type JourneyTools } from "../voyage"
import { Surprise, Wallet } from "../Go"

const props:JourneyTools = {
  trip:makeTrip(), base:"/trips/lisbon", editable:true, online:true, edit:vi.fn(),
  forecast:new Map(), token:async()=>"token", share:vi.fn(), importBookings:vi.fn(), instagram:vi.fn(), recap:vi.fn(), studio:vi.fn(),
}
const day = props.trip.days[0]!
afterEach(()=>{
  cleanup()
  vi.unstubAllGlobals()
})

describe("Go",()=>{
  it("stops on untimed bookings and rejects a spring-forward gap or shifted day",()=>{
    const morning = makeItem({time:"11:50"})
    const fixed = makeItem({kind:"reservation",id:"fixed"})
    const evening = makeItem({time:"13:00",id:"other"})
    expect(delayPlan({...day,items:[morning,fixed,evening]},morning.id,20).map(i=>i.id)).toEqual([morning.id])
    expect(delayPlan({...day,items:[morning,fixed,{...evening,time:"05:00"}]},morning.id,20)).toEqual([])
    expect(delayPlan({...day,date:"2027-03-14",items:[{...morning,time:"01:45"}]},morning.id,30,"America/New_York")).toEqual([])
  })

  it("exchanges a wishlist idea and a stop without erasing either or dislodging a new booking",()=>{
    const garden = makeItem({id:"garden",time:"09:00",endTime:"10:00",notes:"By the lake"})
    const museum = makeItem({id:"art",notes:"East door"})
    const original = makeTrip({days:[{...day,items:[garden]}],ideas:[museum]})
    const updated = swapForRain(original,day.id,garden.id,museum.id)
    expect(updated.days[0]?.items[0]).toMatchObject({...museum,time:"09:00",endTime:"10:00",fromWishlist:true})
    expect(updated.ideas?.[0]).toMatchObject({id:garden.id,notes:garden.notes})
    expect(updated.ideas?.[0]?.time).toBeUndefined()
    const reserved = makeTrip({days:[{...day,items:[{...garden,status:"booked"}]}],ideas:[museum]})
    expect(swapForRain(reserved,day.id,garden.id,museum.id)).toBe(reserved)
  })

  it("exports a single timed reminder without confirmation, trip name, links or free text",()=>{
    const item = makeItem({kind:"reservation",title:"Secret flight",notes:"Secret note",time:"08:30",
      links:["https://secret.example"],reservation:{type:"flight",status:"confirmed",confirmation:"Secret 123"}})
    const {events,text} = tripToIcs(bookingReminder({...props.trip,name:"Secret"}, {...day,title:"Secret day"}, item),{now:0})
    expect(events).toBe(1)
    expect(text).not.toMatch(/secret/i)
    expect(text).toContain("BEGIN:VALARM")
    expect(text).toContain("083000")
  })

  it("hides reservation credentials until revealed and hides them again in background",()=>{
    const item=makeItem({kind:"reservation",title:"Lisbon train",reservation:{type:"train",status:"confirmed",confirmation:"Secret 372"}})
    render(<MemoryRouter><Wallet {...props} trip={makeTrip({days:[{...day,items:[item]}]})}/></MemoryRouter>)
    expect(screen.queryByText("Secret 372")).toBeNull()
    fireEvent.click(screen.getByRole("button",{name:"Show booking details"}))
    expect(screen.getByText("Secret 372")).toBeVisible()
    fireEvent(document,new Event("visibilitychange"))
    expect(screen.queryByText("Secret 372")).toBeNull()
  })

  it("checks both legs on demand without sending venue names, then blocks an infeasible detour",async()=>{
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({route:{minutes:105,km:7}})))
    vi.stubGlobal("fetch",fetcher)
    const idea = makeItem({title:"Secret venue", location:{name:"Sensitive",source:"user",lat:38.71,lng:-9.14}})
    const trip = makeTrip({center:{lat:38.7101,lng:-9.14},ideas:[idea]})
    render(<Surprise {...props} trip={trip} day={day}/>)
    expect(fetcher).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button",{name:"Check route"}))
    expect(await screen.findByText(/Too little time/)).toBeVisible()
    expect(screen.getByRole("button",{name:"Add to day"})).toBeDisabled()
    const body = String(fetcher.mock.calls[0]?.[1]?.body)
    expect(body).not.toContain("Sensitive")
    expect(JSON.parse(body)).toMatchObject({from:trip.center,onward:trip.center,mode:"walk"})
  })
})
