import type { SupabaseClient } from "../igPlaces/supabase"

type Key = { trip: string; user: string; day: string }
type Photo = { jpeg: string; revision: string }
export interface JournalPhotos {
  read(key: Key): Promise<Photo | null>
  write(key: Key, expected: string | null, jpeg: string | null): Promise<string>
}

export function journalPhotos(sb: SupabaseClient): JournalPhotos {
  return {
    async read({ trip, user, day }) {
      const rows = await sb.select<Photo>("trip_journal_photos", {
        select: "jpeg,revision", eq: { trip_id: trip, user_id: user, day_id: day }, limit: 1,
      })
      return rows[0] ?? null
    },
    write({ trip, user, day }, expected, jpeg) {
      return sb.rpc<string>("save_journal_photo", {
        p_trip: trip, p_user: user, p_day: day, p_expected: expected, p_jpeg: jpeg,
      })
    },
  }
}

/** Same ownership and revision rules on the local, non-persistent Trips stack. */
export class MemoryJournal implements JournalPhotos {
  private entries = new Map<string, {key: Key; photo: Photo}>()
  constructor(private getTrip: (id:string) => import("./types").Trip | undefined) {}

  private allowed({trip,user,day}:Key) {
    const doc = this.getTrip(trip)
    return doc?.days.some(d => d.id === day) && (doc.ownerId === user || doc.collaborators.some(c => c.userId === user))
  }
  prune(trip: string) {
    for (const [id,{key}] of this.entries) if (key.trip === trip && !this.allowed(key)) this.entries.delete(id)
  }
  async read(key: Key) {
    return this.allowed(key) ? this.entries.get(JSON.stringify([key.trip,key.user,key.day]))?.photo ?? null : null
  }
  async write(key: Key, expected: string|null, jpeg: string|null) {
    if (!this.allowed(key)) return "missing"
    const id = JSON.stringify([key.trip,key.user,key.day])
    if (expected !== (this.entries.get(id)?.photo.revision ?? null)) return "conflict"
    if (!jpeg) { this.entries.delete(id); return "deleted" }
    if (expected === null && this.entries.size >= 64) throw new Error("Local journal is full")
    const revision = crypto.randomUUID()
    this.entries.set(id,{key,photo:{revision,jpeg}})
    return revision
  }
}
