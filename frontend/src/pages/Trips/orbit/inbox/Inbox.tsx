import { useEffect, useRef, useState } from "react"
import { Inbox as MailTray, RefreshCw } from "lucide-react"
import { useLatestCallback } from "@/hooks/useLatestCallback"
import { HttpStatusError } from "@/effect/errors"
import { useAuthReady, useViewer } from "@/lib/safeAuth"
import { sx } from "@/styles/merge"
import { a } from "../../atlas.stylex"
import type { Trip } from "../../types"
import { withDeadline } from "../../ideas/deadline"
import { Choice } from "../Tools"
import { findConfirmations, readConfirmation, travelQuery, type Candidate } from "./gmail"
import { authorize, loadIdentity, revoke, type Grant, type Identity } from "./identity"
import { extractMessage } from "./extract"
import "./inbox.css"

interface Props {
  clientId?: string
  trip: Trip
  online?: boolean
  onReview: (text: string) => void
}

export function Inbox({ clientId, trip, onReview, online = true }: Props) {
  const viewer = useViewer()
  const ready = useAuthReady()
  if (!clientId?.trim() || !ready) return null
  return <Connection key={JSON.stringify([viewer.id, trip.id, clientId])}
    clientId={clientId.trim()} query={travelQuery(trip)} online={online} onReview={onReview}/>
}

type SessionProps = { query: string; online: boolean; onReview: Props["onReview"] }

function Connection({ clientId, ...props }: SessionProps & { clientId: string }) {
  const [expanded, expand] = useState(false)
  const [sdk, setSDK] = useState<Identity>()
  const [grant, setGrant] = useState<Grant>()
  const [stage, setStage] = useState<"idle" | "loading" | "asking" | "disconnecting">("idle")
  const [notice, setNotice] = useState("")
  const generation = useRef(0)
  useEffect(() => () => { generation.current++ }, [])

  async function connect() {
    expand(true)
    const seq = ++generation.current
    setNotice("")
    if (!sdk) {
      setStage("loading")
      try {
        const library = await loadIdentity()
        if (generation.current === seq) setSDK(library)
      } catch {
        if (generation.current === seq) setNotice("Can’t load Google sign-in. Check your connection or paste a confirmation.")
      } finally {
        if (generation.current === seq) setStage("idle")
      }
      return
    }
    setStage("asking")
    try {
      const result = await authorize(sdk, clientId)
      if (generation.current === seq) setGrant(result)
    } catch (error) {
      if (generation.current === seq) setNotice(error instanceof Error ? error.message : "Sign-in failed.")
    } finally {
      if (generation.current === seq) setStage("idle")
    }
  }

  async function disconnect() {
    if (!grant || !sdk) return
    const seq = ++generation.current
    setStage("disconnecting")
    setGrant(undefined)
    const revoked = await revoke(sdk, grant.token)
    if (generation.current !== seq) return
    setStage("idle")
    setNotice(revoked ? "Gmail disconnected. Access revoked." : "Sync stopped. Remove access in your Google Account to finish disconnecting.")
  }

  function expire() {
    setGrant(undefined)
    setNotice("Gmail access expired. Connect again to resume.")
  }

  if (!expanded) return <div className="voy-row voy-gmail">
    <Choice disabled={!props.online} onClick={()=>void connect()}><MailTray size={17} aria-hidden/>Set up Gmail sync</Choice>
    <span>Read-only access</span>
  </div>

  return <section aria-label="Gmail confirmations" className="orbit-inbox ph-no-capture sentry-block">
    <div className="voy-row">
      <h4><MailTray size={20} aria-hidden/> Gmail confirmations</h4>
      {grant && <Choice onClick={()=>void disconnect()}>Disconnect and revoke</Choice>}
    </div>
    {grant ? <Queue key={props.query} grant={grant} {...props} onExpire={expire}/> : <>
      <p>Google grants read-only access to your entire mailbox. Trips checks travel-related subjects every five minutes while Wallet is visible. Only Review opens a message. Nothing goes to AI until you choose Extract bookings.</p>
      <p>Leaving Wallet clears this connection and the list on this device. Google keeps your permission until you revoke it. Disconnecting revokes all access for this Google app.</p>
      <div className="voy-row">
        <Choice disabled={!props.online || stage !== "idle"} onClick={()=>void connect()}>
          {stage === "loading" ? "Loading Google…" : stage === "asking" ? "Waiting for Google…" : stage === "disconnecting" ? "Disconnecting…" :
            sdk ? "Choose Google account" : "Set up Gmail sync"}
        </Choice>
        <Choice disabled={stage !== "idle"} onClick={()=>{setSDK(undefined); expand(false)}}>Close setup</Choice>
        <a {...sx(a.focusable)} href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer">Manage Google access</a>
      </div>
      <p role="status">{notice || (!props.online && "Connect to the internet to sync.")}</p>
    </>}
  </section>
}

const INTERVAL = 5 * 60_000

function Queue({ grant, online, query, onReview, onExpire }: SessionProps & { grant: Grant; onExpire: () => void }) {
  const [rows, setRows] = useState<Candidate[]>([])
  const [page, setPage] = useState<string>()
  const [busy, setBusy] = useState("")
  const [notice, setNotice] = useState("")
  const [last, setLast] = useState(0)
  const [hidden, setHidden] = useState(document.hidden)
  const [reviewed, setReviewed] = useState<Set<string>>(new Set())
  const seen = useRef(new Set<string>())
  const current = useRef<AbortController | null>(null)
  const lastAttempt = useRef(0)
  const paged = useRef(false)

  async function request(mode: "sync" | "more" | "review", id?: string) {
    if (!online || current.current || document.hidden) return
    if (Date.now() >= grant.expires) return onExpire()
    const ctrl = new AbortController()
    current.current = ctrl
    const deadline = withDeadline(ctrl.signal, 30_000)
    const valid = () => !deadline.signal.aborted && current.current === ctrl && Date.now() < grant.expires
    setBusy(id ?? mode)
    setNotice("")
    try {
      if (mode === "review" && id) {
        const message = await readConfirmation(grant.token, id, deadline.signal)
        if (!valid()) return
        const plain = await extractMessage(message)
        if (!valid()) return
        if (!plain.trim()) {
          setNotice("No readable message text. Paste the booking details instead.")
          return
        }
        setReviewed(previous => new Set(previous).add(id))
        onReview(plain)
      } else {
        if (mode === "sync") lastAttempt.current = Date.now()
        const result = await findConfirmations(grant.token, query, seen.current, deadline.signal, mode === "more" ? page : undefined)
        if (!valid()) return
        for (const row of result.rows) seen.current.add(row.id)
        setRows(previous => [...result.rows,...previous].sort((a,b)=>b.received-a.received))
        if (mode === "more") paged.current = true
        if (mode === "more" || !paged.current) setPage(result.next)
        setLast(Date.now())
        if (!result.rows.length) setNotice("No new confirmations found.")
      }
    } catch (error) {
      if (ctrl.signal.aborted) return
      if (error instanceof HttpStatusError && error.status === 401) return onExpire()
      setNotice(mode === "review" ? "Couldn’t read that message. Try again or paste the confirmation." :
        "Gmail couldn’t sync. Try again or paste a confirmation.")
    } finally {
      deadline.release()
      if (current.current === ctrl) {
        if (deadline.timedOut()) setNotice("Gmail took too long. Try again.")
        current.current = null
        setBusy("")
      }
    }
  }

  // Synchronize only this mounted account and trip. Visibility changes
  // immediately hide subjects and cancel pending body reads.
  const sync = useLatestCallback(() => request("sync"))
  const expire = useLatestCallback(onExpire)
  useEffect(() => {
    const stop = () => {
      if (current.current) lastAttempt.current = 0
      current.current?.abort()
      current.current = null
    }
    const check = () => {
      if (Date.now() >= grant.expires) return expire()
      if (online && !document.hidden && Date.now() - lastAttempt.current >= INTERVAL) void sync()
    }
    const visibility = () => {
      setHidden(document.hidden)
      if (document.hidden) {
        stop()
        setBusy("")
      } else check()
    }
    const expiry = setTimeout(() => expire(), Math.max(0, grant.expires - Date.now()))
    const interval = setInterval(() => { if (online && !document.hidden) void sync() }, INTERVAL)
    const initial = setTimeout(() => { if (online) void sync() }, 0)
    document.addEventListener("visibilitychange", visibility)
    return () => {
      stop()
      clearTimeout(expiry)
      clearTimeout(initial)
      clearInterval(interval)
      document.removeEventListener("visibilitychange", visibility)
    }
  }, [grant, online, sync, expire])

  const status = !online ? "Offline. Sync will resume when connected." : busy ? busy === "sync" || busy === "more" ?
    "Checking Gmail…" : "Opening confirmation…" : notice || (last ? "Last checked " + new Date(last).toLocaleTimeString([], {
      hour:"numeric", minute:"2-digit",
    }) : "Connected")
  return <>
    <p>Possible bookings received from 18 months before your trip through the week after it. Some may be for other trips. Verify the sender and remove sensitive details before sharing.</p>
    <div className="voy-row">
      <p role="status">{status}</p>
      <Choice disabled={!!busy || !online} onClick={()=>void request("sync")}><RefreshCw size={16} aria-hidden/> Check now</Choice>
    </div>
    {!hidden && <ol>
      {rows.map(row => <li key={row.id}>
        <div>
          <small>{row.received ? new Date(row.received).toLocaleDateString() : "Gmail"}{reviewed.has(row.id) && " · Opened"}</small>
          <strong dir="auto">{row.subject}</strong>
          <p dir="auto">{row.from}</p>
        </div>
        <div className="voy-row">
          {row.large ? <p>Over 3 MB · Paste instead</p> :
            <Choice disabled={!!busy || !online} onClick={()=>void request("review",row.id)}>Review</Choice>}
          <Choice disabled={!!busy} onClick={()=>setRows(previous=>previous.filter(item=>item.id!==row.id))}>Dismiss</Choice>
        </div>
      </li>)}
    </ol>}
    {page && <Choice disabled={!!busy || !online} onClick={()=>void request("more")}>Check older messages</Choice>}
  </>
}
