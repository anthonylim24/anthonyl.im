import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { FlightTracker } from "./FlightTracker"

const props = {tripId:"trip",dayId:"d",itemId:"i",number:"UA 123",online:true,token:async()=>"token",date:new Date().toISOString().slice(0,10)}
afterEach(()=>{
  cleanup()
  vi.unstubAllGlobals()
})

it.each([
  ["landed", "landed"],
  ["cancelled", "Canceled"],
])("requests status only when visible and shows %s with airport local time", async (status, label) => {
  const fetcher=vi.fn<typeof fetch>().mockResolvedValue(Response.json({flight:{
    status,checked:Date.now(),departure:{code:"SFO"},arrival:{code:"LHR",actual:"2026-08-12T08:00:00Z",zone:"Europe/London"},
  }}))
  vi.stubGlobal("fetch",fetcher)
  let visible: (entries:{isIntersecting:boolean}[])=>void
  vi.stubGlobal("IntersectionObserver",class {
    constructor(callback:typeof visible){ visible=callback }
    observe(){}
    disconnect(){}
  })
  render(<FlightTracker {...props}/>)
  expect(fetcher).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button",{name:"Track flight"}))
  expect(fetcher).not.toHaveBeenCalled()
  act(()=>visible([{isIntersecting:true}]))
  expect(await screen.findByText(label)).toBeVisible()
  expect(screen.getByText(/09:00|9:00/)).toBeVisible()
  expect(screen.getByText(/Tracking finished/)).toBeVisible()
  expect(fetcher).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole("button",{name:"Stop tracking"}))
  expect(screen.queryByText("LHR")).toBeNull()
})

it("keeps search available outside the live window and never links invalid identifiers",()=>{
  const view=render(<FlightTracker {...props} date="2002-01-01"/>)
  expect(screen.queryByRole("button",{name:"Track flight"})).toBeNull()
  expect(screen.getByRole("link")).toHaveAttribute("href",expect.stringContaining("UA123%20flight%20status%202002-01-01"))
  view.rerender(<FlightTracker {...props} number="Confidential 999"/>)
  expect(screen.queryByRole("link")).toBeNull()
})

it("pauses automatic checks outside the viewport and resumes only after the interval",async()=>{
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async()=>Response.json({flight:{
    status:"scheduled",checked:Date.now(),departure:{code:"SFO"},arrival:{code:"LHR"},
  }}))
  vi.stubGlobal("fetch",fetcher)
  let visible: (entries:{isIntersecting:boolean}[])=>void
  vi.stubGlobal("IntersectionObserver",class {
    constructor(callback:typeof visible){ visible=callback }
    observe(){}
    disconnect(){}
  })
  const clock=vi.spyOn(Date,"now").mockReturnValue(Date.now())
  try {
    render(<FlightTracker {...props}/>)
    fireEvent.click(screen.getByRole("button",{name:"Track flight"}))
    act(()=>visible([{isIntersecting:true}]))
    expect(await screen.findByText("scheduled")).toBeVisible()
    act(()=>visible([{isIntersecting:false}]))
    act(()=>visible([{isIntersecting:true}]))
    expect(fetcher).toHaveBeenCalledTimes(1)
    act(()=>visible([{isIntersecting:false}]))
    clock.mockReturnValue(Date.now()+121_000)
    expect(fetcher).toHaveBeenCalledTimes(1)
    act(()=>visible([{isIntersecting:true}]))
    expect(await screen.findByText("Updates every 2 min while visible")).toBeVisible()
    expect(fetcher).toHaveBeenCalledTimes(2)
  } finally {
    clock.mockRestore()
  }
})
