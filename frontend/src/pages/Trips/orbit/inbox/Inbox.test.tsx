import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeTrip } from "../../__tests__/tripFixtures"
import { Inbox } from "./Inbox"
import { GMAIL_SCOPE, authorize, type Identity } from "./identity"
import { findConfirmations, travelQuery } from "./gmail"
import { extractMessage } from "./extract"

vi.mock("@/lib/safeAuth", () => ({ useAuthReady: () => true, useViewer: () => ({id:"u"}) }))
vi.mock("./extract", () => ({ extractMessage: vi.fn(async () => "Clean booking text") }))

const trip = makeTrip()
const review = vi.fn()
const consent = vi.fn()
const revoke = vi.fn()
const sdk: Identity = {
  initTokenClient(config) {
    consent(config)
    return { requestAccessToken: () => config.callback({ scope:GMAIL_SCOPE, access_token:"memory-only", expires_in:3600 }) }
  },
  revoke(token, callback) {
    revoke(token)
    callback({ successful:true })
  },
}
const fetchMail = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async url => {
  const params = new URL(url).searchParams
  if (!params.has("format")) return Response.json({messages:[{id:"aa"}, {id:"aa"}]})
  return Response.json({id:"aa", internalDate:"1739790800000",payload:{
    headers:[{name:"Subject", value:"Travel receipt"}, {name:"From", value:"Host"}],
  }})
})
const tick = async (ms=0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
const click = (name:string) => fireEvent.click(screen.getByRole("button", {name}))
async function connect() {
  click("Set up Gmail sync")
  await tick()
  click("Choose Google account")
  await tick()
  await tick(5)
}

describe("Orbit Gmail connection", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.stubGlobal("google", {accounts:{oauth2:sdk}})
    vi.stubGlobal("fetch",fetchMail)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("requests only read access and fetches text exclusively for an explicit review", async () => {
    render(<Inbox clientId="client" trip={trip} onReview={review}/>)
    expect(fetchMail).not.toHaveBeenCalled()
    await connect()
    expect(consent).toHaveBeenCalledWith(expect.objectContaining({scope:GMAIL_SCOPE, include_granted_scopes:false}))
    expect(screen.getByText("Travel receipt")).toBeVisible()
    expect(fetchMail).toHaveBeenCalledTimes(2)
    const [list, detail] = fetchMail.mock.calls
    expect(new URL(list[0]).searchParams.get("q")).toContain('subject:"reservation"')
    expect(new URL(detail[0]).searchParams.get("format")).toBe("metadata")
    expect(list[0]).not.toContain("memory-only")
    expect(list[1]).toMatchObject({credentials:"omit",cache:"no-store", redirect:"error", headers:{Authorization:"Bearer memory-only"}})
    expect(extractMessage).not.toHaveBeenCalled()
    expect(review).not.toHaveBeenCalled()
    click("Review")
    await tick()
    expect(new URL(fetchMail.mock.calls[2][0]).searchParams.get("format")).toBe("full")
    expect(review).toHaveBeenCalledWith("Clean booking text")
    click("Disconnect and revoke")
    await tick(310000)
    expect(revoke).toHaveBeenCalledWith("memory-only")
    expect(screen.queryByText("Travel receipt")).toBeNull()
    expect(fetchMail).toHaveBeenCalledTimes(3)
  })

  it("refreshes automatically, keeping dismissed messages out of the queue and clearing on expiry", async () => {
    render(<Inbox clientId="client" trip={trip} onReview={review}/>)
    await connect()
    click("Dismiss")
    await tick(300000)
    expect(fetchMail).toHaveBeenCalledTimes(3)
    expect(screen.queryByText("Travel receipt")).toBeNull()
    await tick(3300000)
    expect(screen.getByText(/Gmail access expired/)).toBeVisible()
    expect(consent).toHaveBeenCalledTimes(1)
  })

  it("rejects partial grants and never discloses the provider error payload", async () => {
    await expect(authorize({
      ...sdk, initTokenClient: config => ({
        requestAccessToken: () => config.callback({scope:"openid",access_token:"secret", expires_in:100}),
      }),
    },"client")).rejects.toThrow("Gmail read access")
    fetchMail.mockResolvedValueOnce(Response.json({error:"private"}, {status:401}))
    render(<Inbox clientId="client" trip={trip} onReview={review}/>)
    await connect()
    expect(screen.getByText(/Gmail access expired/)).toBeVisible()
    expect(document.body.textContent).not.toContain("private")
  })

  it("cancels delayed reads when the trip changes", async () => {
    const view = render(<Inbox clientId="client" trip={trip} onReview={review}/>)
    await connect()
    let finish!: (value:Response) => void
    fetchMail.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    click("Review")
    await tick()
    view.rerender(<Inbox clientId="client" trip={{...trip,id:"other"}} onReview={review}/>)
    expect(fetchMail.mock.calls[2][1]?.signal?.aborted).toBe(true)
    finish(Response.json({id:"aa",payload:{}}))
    await tick()
    expect(review).not.toHaveBeenCalled()
  })

  it("limits queries to a receipt window, pages safely and ignores malformed or known IDs", async () => {
    const query = travelQuery(trip)
    expect(query).not.toContain("Lisbon")
    fetchMail.mockResolvedValueOnce(Response.json({messages:[{id:"../secret"}, {id:"aa"}],nextPageToken:"next"}))
    const page = await findConfirmations("secret",query,new Set(["aa"]),new AbortController().signal,"cursor")
    expect(page).toEqual({rows:[],next:"next"})
    expect(new URL(fetchMail.mock.calls[0][0]).searchParams.get("pageToken")).toBe("cursor")
    expect(fetchMail).toHaveBeenCalledTimes(1)
  })
})
