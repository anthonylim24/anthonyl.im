import { Effect } from "effect"
import { fetchExternal, parseJson } from "@/effect/http"
import { HttpStatusError } from "@/effect/errors"
import { runPromise } from "@/effect/runtime"
import type { Trip } from "../../types"

export interface GmailPart {
  mimeType?: string
  filename?: string
  headers?: { name: string; value: string }[]
  body?: { data?: string; attachmentId?: string }
  parts?: GmailPart[]
}

export interface GmailMessage {
  id: string
  internalDate?: string
  payload?: GmailPart
  sizeEstimate?: number
}

export interface Candidate {
  id: string
  subject: string
  from: string
  received: number
  large: boolean
}

const DAY = 86_400_000
const MAX_BYTES = 3 * 1024 * 1024
const ENDPOINT = "https://gmail.googleapis.com/gmail/v1/users/me/messages"
const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/

// No trip name, email address, destination, booking code or user-entered
// search terms are sent to Google. These dates bound the *receipt* window.
export function travelQuery(trip: Pick<Trip,"startDate" | "endDate">) {
  const after = Math.floor((Date.parse(trip.startDate) - 548 * DAY) / 1000)
  const before = Math.floor((Date.parse(trip.endDate) + 8 * DAY) / 1000)
  const terms = ["flight", "hotel", "reservation", "itinerary", "boarding pass", "travel confirmation",
    "booking", "e-ticket", "train ticket", "rental car", "check-in", "숙박", "예약", "항공권", "搭乗", "予約", "reserva", "réservation"]
  return [`after:${after}`, `before:${before}`, "-in:sent", "-in:drafts", "-category:promotions",
    "{" + terms.map(term => `subject:"${term}"`).join(" ") + "}"].join(" ")
}

const read = Effect.fn("OrbitInbox.read")(function* (token: string, url: string, signal: AbortSignal) {
  const response = yield* fetchExternal(url, {
    method: "GET", credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    headers: { Authorization: "Bearer " + token }, signal,
  })
  // Never relay Gmail error payloads to rendered text, logs or telemetry.
  if (!response.ok) return yield* Effect.fail(new HttpStatusError({ status: response.status, message: "Gmail request failed" }))
  return yield* parseJson<unknown>(response)
})

function messageURL(id: string, format: "metadata" | "full") {
  if (!VALID_ID.test(id)) throw new Error("Invalid message ID")
  const params = new URLSearchParams({ format })
  if (format === "metadata") {
    params.set("fields", "id,internalDate,sizeEstimate,payload/headers")
    for (const header of ["From","Subject"]) params.append("metadataHeaders", header)
  } else params.set("fields", "id,payload,sizeEstimate")
  return ENDPOINT + "/" + id + "?" + params
}

function header(message: GmailMessage, name: string) {
  const value = message.payload?.headers?.find(h => h.name.toLowerCase() === name)?.value ?? ""
  return value.replace(/[\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim().slice(0, 180)
}

async function candidate(token: string, id: string, signal: AbortSignal): Promise<Candidate | null> {
  try {
    const msg = await runPromise(read(token, messageURL(id,"metadata"), signal)) as GmailMessage
    if (msg.id !== id || !msg.payload) throw new Error("Incomplete message")
    const received = Number(msg.internalDate)
    return {
      id, subject: header(msg,"subject") || "No subject", from: header(msg,"from") || "Unknown sender",
      received: Number.isFinite(received) && received > 0 && received < 8.64e15 ? received : 0,
      large: (msg.sizeEstimate ?? 0) > MAX_BYTES,
    }
  } catch (error) {
    if (error instanceof HttpStatusError && error.status === 404) return null
    throw error
  }
}

/** Read only the headers on the current page. The body waits for Review. */
export async function findConfirmations(
  token: string, query: string, known: ReadonlySet<string>, signal: AbortSignal, page?: string,
) {
  const params = new URLSearchParams({ q: query, maxResults: "12", fields: "messages/id,nextPageToken" })
  if (page) params.set("pageToken", page)
  const result = await runPromise(read(token, ENDPOINT + "?" + params, signal)) as {
    messages?: { id: string }[]; nextPageToken?: string
  }
  const ids = [...new Set((result.messages ?? []).map(m => m.id)
    .filter(id => typeof id === "string" && VALID_ID.test(id) && !known.has(id)))].slice(0,12)
  const rows: Candidate[] = []
  for (let n = 0; n < ids.length; n += 3) {
    if (signal.aborted) throw new Error("Search stopped")
    const group = await Promise.all(ids.slice(n,n+3).map(id => candidate(token,id,signal)))
    for (const row of group) if (row) rows.push(row)
  }
  return { rows, next: result.nextPageToken }
}

export async function readConfirmation(token: string, id: string, signal: AbortSignal) {
  const message = await runPromise(read(token, messageURL(id,"full"), signal)) as GmailMessage
  if (message.id !== id || !message.payload || (message.sizeEstimate ?? 0) > MAX_BYTES) throw new Error("Cannot read message")
  return message
}
