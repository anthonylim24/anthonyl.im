import type { Hono, Context } from "hono"
import { z } from "zod"
import type { JournalPhotos } from "../trips/journalPhotos"
import { isPhotoPreview } from "../trips/photoLandmark"
import type { Trip } from "../trips/types"

const revision = z.string().uuid()
const upload = z.object({
  expected: revision.nullable(),
  jpeg: z.string().max(819200).regex(/^[A-Za-z0-9+/]+={0,2}$/).nullable(),
}).strict()

export function registerJournalRoutes(trips: Hono, deps: {
  store?: JournalPhotos
  user: (c: Context) => string
  load: (c: Context) => Promise<{ trip: Trip } | { error: Response }>
}) {
  trips.on(["GET", "POST"], "/:id/journal/:day", async c => {
    c.header("Cache-Control", "private, no-store")
    const user = deps.user(c)
    // Reject an upload begun before an account switch, even on a shared trip.
    if (c.req.header("X-Journal-Owner") !== user) return c.json({ error: "Account changed" }, 403)
    const result = await deps.load(c)
    if ("error" in result) return result.error
    const day = c.req.param("day")!
    if (!result.trip.days.some(d => d.id === day)) return c.json({ error: "Day not found" }, 404)
    if (!deps.store) return c.json({ available: false })
    const key = { user, trip: result.trip.id, day }
    try {
      if (c.req.method === "GET") return c.json({ available: true, photo: await deps.store.read(key) })
      const body = upload.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ error: "Invalid photo" }, 400)
      const { jpeg, expected } = body.data
      if (jpeg !== null && !isPhotoPreview(Buffer.from(jpeg, "base64"))) return c.json({ error: "Invalid photo" }, 400)
      const saved = await deps.store.write(key, expected, jpeg)
      if (saved === "conflict") return c.json({ error: "Photo changed" }, 409)
      if (saved === "missing") return c.json({ error: "Day not found" }, 404)
      if (jpeg === null && saved === "deleted") return c.json({ available: true, photo: null })
      if (jpeg && revision.safeParse(saved).success) return c.json({ available: true, photo: { jpeg, revision: saved } })
    } catch {
      // Do not log PostgREST diagnostics that may include private image data.
    }
    return c.json({ error: "Private photo storage unavailable" }, 503)
  })
}
