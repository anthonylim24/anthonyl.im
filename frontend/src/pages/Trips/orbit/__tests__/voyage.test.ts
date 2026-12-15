import {describe,expect,it} from "vitest"
import {makeItem,makeTrip} from "../../__tests__/tripFixtures"
import {delayPlan,detours,transfer} from "../voyage"
import {solarAltitude} from "../sun"
import {personalize} from "../preferences"

describe("Orbit schedule rehearsal",()=>{
  const flexible=makeItem({time:"11:00",endTime:"11:45"})
  const booking=makeItem({kind:"reservation",time:"12:30",id:"train"})
  const day={...makeTrip().days[0]!,items:[flexible,booking]}
  it("shifts only a flexible block and blocks collisions, overnights and missing dates",()=>{
    expect(delayPlan(day,flexible.id,30)).toEqual([{...flexible,time:"11:30",endTime:"12:15"}])
    expect(delayPlan(day,flexible.id,60)).toEqual([])
    expect(delayPlan(day,booking.id,30)).toEqual([])
    expect(delayPlan({...day,items:[{...flexible,time:"23:30",endTime:"01:00"}]},flexible.id,60)).toEqual([])
    const trip=makeTrip({days:[day]})
    expect(transfer(trip,flexible.id,"gone")).toBe(trip)
    expect(day.items[0]?.time).toBe("11:00")
  })

  it("leaves timed stops parked under To schedule alone",()=>{
    const parked = makeItem({id:"later", time:"11:40"})
    const schedule = {...day, items:[flexible,makeItem({kind:"section",title:"To schedule",id:"section"}),parked]}
    expect(delayPlan(schedule,flexible.id,30).map(item=>item.id)).toEqual([flexible.id])
    expect(delayPlan(schedule,parked.id,30)).toEqual([])
  })

  it("keeps a walking buffer and budgets the second leg",()=>{
    const origin={lat:38.71,lng:-9.13}
    const park=makeItem({title:"Park",theme:"nature",location:{...origin,name:"Park",source:"user"}})
    expect(detours([park],origin,34,"nature")).toHaveLength(0)
    expect(detours([park],origin,60,"nature")[0]?.visit).toBe(45)
    expect(detours([park],origin,60,"food")).toHaveLength(0)
    expect(detours([park],origin,60,"",{lat:39,lng:-9})).toHaveLength(0)
  })

  it("switches hemispheres at midday and midnight",()=>{
    const noon=Date.parse("2027-03-21T12:00:00Z")
    expect(solarAltitude(noon,0,0)).toBeGreaterThan(85)
    expect(solarAltitude(noon,0,180)).toBeLessThan(-85)
    expect(solarAltitude(noon+43200000,0,0)).toBeLessThan(-85)
  })

  it("keeps preferences account-specific, bounded and opt-in",()=>{
    localStorage.setItem("orbit-tastes:u",JSON.stringify(["Art","arbitrary prompt"]))
    expect(personalize("Help","u")).toContain("Art")
    expect(personalize("Help","u")).not.toContain("arbitrary")
    expect(personalize("Help","v")).toBe("Help")
    expect(personalize("x".repeat(2000),"u")).toHaveLength(2000)
    localStorage.removeItem("orbit-tastes:u")
  })
})
