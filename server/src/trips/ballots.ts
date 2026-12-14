import type { Trip } from "./types"

// Live planning sessions are deliberately transient. Never put an individual's
// ballot or cursor into the trip, its exports, shared prompts or analytics.
export function createBallots() {
  type Ballot = { picks: string[]; at: number; focus?: string }
  const rooms = new Map<string, Map<string, Ballot>>()
  return (trip: Trip, user: string, picks?: string[], focus?: string, now = Date.now()) => {
    const allowed = new Set([trip.ownerId, ...trip.collaborators.map(c => c.userId)])
    const options = new Set([...trip.days.flatMap(day => day.items), ...trip.ideas ?? []].map(item => item.id))
    const room = rooms.get(trip.id) ?? new Map<string, Ballot>()
    for (const [id, ballot] of room) {
      if (!allowed.has(id) || now - ballot.at > 86400000) room.delete(id)
    }
    const mine = [...new Set((picks ?? room.get(user)?.picks ?? []).filter(id => options.has(id)))]
    room.set(user, { picks: mine, focus: focus && options.has(focus) ? focus : undefined, at: now })
    rooms.delete(trip.id)
    rooms.set(trip.id, room)
    if (rooms.size > 500) rooms.delete(rooms.keys().next().value!)
    const members = [...room.values()]
    const active = members.filter(b => now - b.at < 25000)
    const totals = new Map<string, number>()
    for (const ballot of members) for (const id of ballot.picks) {
      if (options.has(id)) totals.set(id, (totals.get(id) ?? 0) + 1)
    }
    return {
      mine, online: active.length,
      watching: active.flatMap(b => b.focus && options.has(b.focus) ? [b.focus] : []),
      matches: [...totals].filter(([, n]) => n > 1).map(([id, votes]) => ({ id, votes })).sort((a,b) => b.votes - a.votes),
    }
  }
}
