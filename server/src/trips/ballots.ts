import type { SupabaseClient } from "../igPlaces/supabase"
import type { Trip } from "./types"

export interface BallotInput {
  focus?: string
  /** Prior clients submit their whole ballot. New clients send a single vote. */
  picks?: string[]
  vote?: { id: string; heart: boolean }
}

interface BallotRow {
  voter: string
  picks: string[]
  focus: string | null
  active: boolean
}

export type VisitRoom = (trip: Trip, user: string, input: BallotInput) => Promise<BallotRow[]>

export function databaseRoom(sb: SupabaseClient): VisitRoom {
  return (trip, user, input) => sb.rpc("trip_room", {
    p_trip: trip.id,
    p_user: user,
    p_focus: input.focus ?? null,
    p_picks: input.picks ?? null,
    p_place: input.vote?.id ?? null,
    p_heart: input.vote?.heart ?? null,
  })
}

function voters(trip: Trip) {
  return new Set([trip.ownerId, ...trip.collaborators.map(c => c.userId)])
}

function places(trip: Trip) {
  return new Set([...trip.days.flatMap(day => day.items), ...trip.ideas ?? []]
    .filter(item => item.kind === "place").map(item => item.id))
}

export class MemoryRooms {
  private rooms = new Map<string, Map<string, { picks: string[]; focus: string | null; at: number }>>()

  delete(id: string) { this.rooms.delete(id) }

  visit(trip: Trip, user: string, input: BallotInput, now: number): BallotRow[] {
    const allowed = voters(trip)
    if (!allowed.has(user)) return []
    const room = this.rooms.get(trip.id) ?? new Map()
    for (const id of room.keys()) if (!allowed.has(id)) room.delete(id)
    const valid = places(trip)
    const current: string[] = input.picks ?? room.get(user)?.picks ?? []
    const picks = new Set(current.filter(id => valid.has(id)))
    if (input.vote) {
      if (!input.vote.heart) picks.delete(input.vote.id)
      else if (picks.size < 100 && valid.has(input.vote.id)) picks.add(input.vote.id)
    }
    room.set(user, { picks: [...picks], focus: input.focus ?? null, at: now })
    this.rooms.set(trip.id, room)
    return [...room].map(([voter, row]) => ({
      voter, picks: row.picks, focus: row.focus, active: now - row.at < 25_000,
    }))
  }
}

/** Never expose the roster of voters, individual choices or expired presence. */
export async function visitRoom(visit: VisitRoom, trip: Trip, user: string, input: BallotInput) {
  const allowed = voters(trip)
  if (!allowed.has(user)) return null
  const options = places(trip)
  const valid = (id: string) => options.has(id)
  const rows = await visit(trip, user, {
    focus: input.focus && valid(input.focus) ? input.focus : undefined,
    picks: input.picks && [...new Set(input.picks.filter(valid))],
    vote: input.vote && valid(input.vote.id) ? input.vote : undefined,
  })
  if (!Array.isArray(rows)) throw new Error("No response from the planning room")
  const mine = rows.find(row => row.voter === user)
  if (!mine) return null
  const totals = new Map<string, number>()
  const watching: string[] = []
  let online = 0
  for (const row of rows) {
    if (!allowed.has(row.voter)) continue
    if (row.active) {
      online++
      if (row.focus && valid(row.focus)) watching.push(row.focus)
    }
    for (const id of new Set(row.picks)) if (valid(id)) totals.set(id, (totals.get(id) ?? 0) + 1)
  }
  return {
    mine: mine.picks.filter(valid), online, watching,
    matches: [...totals].filter(([, n]) => n > 1).map(([id, votes]) => ({ id, votes }))
      .sort((a, b) => b.votes - a.votes || a.id.localeCompare(b.id)),
  }
}
