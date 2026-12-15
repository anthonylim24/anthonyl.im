import { newBooking } from "../../bookings/addBookings"
import { addItem, setItemTime, updateItem } from "../../tripEdits"
import { bookingReminder } from "../bookingReminder"
import { tripToIcs } from "../../calendar/ics"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi, afterEach } from "vitest"
import { fireEvent, screen, render, cleanup } from "@testing-library/react"
import { makeTrip, makeItem } from "../../__tests__/tripFixtures"
import { addDetour, delayPlan, swapForRain, type JourneyTools } from "../voyage"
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
  it("keeps the selected date for a new early flight and respects deliberate later edits",()=>{
    const flight = newBooking("flight")
    const dinner = makeItem({id:"dinner",time:"18:00"})
    const days = addItem([{...day,items:[dinner]}],day.id,flight)
    for (const updated of [updateItem(days,day.id,flight.id,{time:"05:00"}),setItemTime(days,day.id,flight.id,"05:00")]) {
      const result = updated[0]!
      expect(result.items.map(i=>i.id)).toEqual([flight.id,dinner.id])
      expect(bookingReminder(props.trip,result,result.items[0]!).days[0]!.date).toBe(day.date)
    }
    const late = {...day,items:[dinner,{...flight,time:"01:00"}]}
    expect(updateItem([late],day.id,flight.id,{time:"01:30"})[0]!.items[1]!.id).toBe(flight.id)
  })

  it.each(["car","hotel"])("protects both %s appointments without blocking the day between them",type=>{
    const rental = makeItem({id:"rental",kind:"reservation",time:"09:00",endTime:"10:00",
      reservation:{type,status:"confirmed",endDate:"2026-07-11"}})
    const walk = makeItem({id:"walk",time:"13:00",endTime:"14:00"})
    const first = {...day,items:[rental,walk]}
    const second = {...props.trip.days[1]!,items:[{...walk,id:"museum",time:"09:00",endTime:"10:00"}]}
    const trip = makeTrip({days:[first,second]})
    expect(delayPlan(first,walk.id,30,trip.timezone,trip)).toHaveLength(1)
    expect(delayPlan(second,"museum",30,trip.timezone,trip)).toEqual([])
    const collision = {...walk,time:"08:00",endTime:"09:00"}
    expect(delayPlan({...day,items:[collision,rental]},walk.id,30)).toEqual([])
    const sameDay = {...rental,endTime:"14:00",reservation:{type,status:"confirmed" as const}}
    expect(delayPlan({...day,items:[sameDay,walk]},walk.id,30)).toEqual([])
  })

  it.each([false,true])("keeps calendar, Wallet and flight search on the actual departure date (overnight %s)", overnight=>{
    const flight = makeItem({id:"flight",kind:"reservation",time:"01:00",reservation:{type:"flight",status:"confirmed",number:"BA117"}})
    const earlier = makeItem({id:"previous",time:"23:00",kind:overnight ? "place" : "section"})
    const schedule = {...day,date:"2026-12-31",items:[earlier,flight]}
    const date = overnight ? "2027-01-01" : "2026-12-31"
    const trip = makeTrip({days:[schedule]})
    render(<MemoryRouter><Wallet {...props} trip={trip}/></MemoryRouter>)
    expect(screen.getByRole("link",{name:/Search Google/})).toHaveAttribute("href",expect.stringContaining(date))
    expect(document.querySelector("time")).toHaveAttribute("datetime",date+"T01:00")
    const reminder = tripToIcs(bookingReminder(trip,schedule,flight),{now:0})
    expect(reminder.events).toBe(1)
    expect(reminder.text).toContain(date.replace(/-/g,"")+"T010000")
  })

  it("compares real instants across arrival zones and honors an explicit landing date",()=>{
    const flight = makeItem({id:"flight",kind:"reservation",time:"08:00",endTime:"16:00",
      reservation:{type:"flight",status:"confirmed",endTimezone:"America/Los_Angeles"}})
    const stop = makeItem({id:"walk",time:"14:00",endTime:"14:30"})
    const schedule = {...day,items:[flight,stop]}
    expect(delayPlan(schedule,stop.id,30,"Pacific/Honolulu")).toMatchObject([{time:"14:30"}])
    const overnight = {...flight,reservation:{...flight.reservation!,endDate:"2026-07-11"}}
    expect(delayPlan({...day,items:[overnight,stop]},stop.id,30,"Pacific/Honolulu")).toEqual([])
    const west = {...flight,endTime:"13:00",reservation:{...flight.reservation!,endTimezone:"Pacific/Honolulu"}}
    expect(delayPlan({...day,items:[west,stop]},stop.id,30,"America/Los_Angeles")).toEqual([])
  })

  it.each([false,true])("puts a detour before the checked endpoint without moving parked stops (wishlist %s)", wishlist=>{
    const place = makeItem({id:"cafe"})
    const museum = makeItem({id:"museum",kind:"reservation"})
    const parked = makeItem({id:"parked",kind:"section",title:"To schedule"})
    const trip = makeTrip({days:[{...day,items:[museum,parked]}],ideas:wishlist ? [place] : []})
    const ideaId = wishlist ? place.id : undefined
    const updated = addDetour(trip,day.id,place,ideaId,museum.id)
    expect(updated.days[0]!.items.map(i=>i.id)).toEqual(["cafe","museum","parked"])
    expect(updated.ideas).toEqual([])
    expect(!!updated.days[0]!.items[0]!.fromWishlist).toBe(wishlist)
    expect(addDetour(trip,day.id,place,ideaId,"gone")).toBe(trip)
    expect(addDetour(trip,day.id,place,ideaId).days[0]!.items.map(i=>i.id)).toEqual(["museum","cafe","parked"])
  })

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

  it("pairs stations with local times and keeps the booking code private",()=>{
    const item=makeItem({kind:"reservation",time:"17:30",endTime:"20:40",reservation:{
      type:"train",status:"confirmed",number:"AP 182",from:"Lisbon, Santa Apolónia",to:"Porto, Campanhã",confirmation:"Private code",
    }})
    render(<MemoryRouter><Wallet {...props} trip={makeTrip({days:[{...day,items:[item]}]})}/></MemoryRouter>)
    expect(screen.getByText("Train · AP 182")).toBeVisible()
    expect(screen.getByText("Lisbon, Santa Apolónia").parentElement).toHaveTextContent("17:30")
    expect(screen.getByText("Porto, Campanhã").parentElement).toHaveTextContent("20:40")
    expect(screen.queryByText("Private code")).toBeNull()
  })

  it("hides reservation credentials until revealed and hides them again in background",()=>{
    const item=makeItem({kind:"reservation",title:"Lisbon train",reservation:{type:"train",status:"confirmed",confirmation:"Secret 372"}})
    render(<MemoryRouter><Wallet {...props} trip={makeTrip({days:[{...day,items:[item]}]})}/></MemoryRouter>)
    expect(screen.queryByText("Secret 372")).toBeNull()
    fireEvent.click(screen.getByRole("button",{name:"Details"}))
    const details = screen.getByRole("button",{name:"Hide details"})
    const copy = screen.getByRole("button",{name:"Copy confirmation Secret 372"})
    const itinerary = screen.getByRole("link",{name:"View on itinerary"})
    expect(details.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(copy.compareDocumentPosition(itinerary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText("Secret 372")).toBeVisible()
    fireEvent(document,new Event("visibilitychange"))
    expect(screen.queryByText("Secret 372")).toBeNull()
  })

  it("dates an overnight arrival on the next day and keeps an explicit arrival date",()=>{
    const overnight = makeItem({kind:"reservation",time:"23:30",endTime:"01:15",reservation:{
      type:"train",status:"confirmed",from:"Lisbon, Santa Apolónia",to:"Porto, Campanhã",
    }})
    render(<MemoryRouter><Wallet {...props} trip={makeTrip({days:[{...day,items:[overnight]}]})}/></MemoryRouter>)
    expect(screen.getByText("Lisbon, Santa Apolónia").parentElement).toHaveTextContent("Jul 10")
    expect(screen.getByText("Porto, Campanhã").parentElement).toHaveTextContent("Jul 11")
    expect(screen.getByText("Porto, Campanhã").parentElement).toHaveTextContent("01:15")
    cleanup()
    const dated = makeItem({kind:"reservation",time:"23:30",endTime:"01:15",reservation:{
      type:"train",status:"confirmed",from:"Lisbon, Santa Apolónia",to:"Madrid, Atocha",endDate:"2026-07-12",
    }})
    render(<MemoryRouter><Wallet {...props} trip={makeTrip({days:[{...day,items:[dated]}]})}/></MemoryRouter>)
    expect(screen.getByText("Madrid, Atocha").parentElement).toHaveTextContent("Jul 12")
  })

  it("dates a flight by the destination zone when it crosses midnight there",()=>{
    const item=makeItem({kind:"reservation",time:"22:00",endTime:"10:00",reservation:{
      type:"flight",status:"confirmed",from:"New York, JFK",to:"London, Heathrow",endTimezone:"Europe/London",
    }})
    render(<MemoryRouter><Wallet {...props} trip={makeTrip({timezone:"America/New_York",days:[{...day,items:[item]}]})}/></MemoryRouter>)
    expect(screen.getByText("New York, JFK").parentElement).toHaveTextContent("Jul 10")
    expect(screen.getByText("London, Heathrow").parentElement).toHaveTextContent("Jul 11")
    expect(screen.getByText("London, Heathrow").parentElement).toHaveTextContent("10:00")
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
