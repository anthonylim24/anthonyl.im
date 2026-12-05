import { describe, expect, it } from "bun:test"
import { updateTripSchema } from "./types"

// Every field the client saves must be in the PATCH schema, or zod strips it
// and the edit silently never persists.
describe("trip document fields", () => {
  it("keeps the planning and on-trip fields through a PATCH", () => {
    const parsed = updateTripSchema.parse({
      ideas: [{ id: "idea-1", kind: "place", title: "Lanikai Beach", status: "none", createdBy: "user" }],
      days: [
        {
          id: "day-1",
          date: "2026-12-20",
          timezone: "Pacific/Honolulu",
          journal: "Swam at sunrise.",
          items: [
            {
              id: "it-1",
              kind: "reservation",
              title: "Flight to Honolulu",
              time: "09:05",
              endTime: "13:40",
              status: "skipped",
              highlight: true,
              fromWishlist: true,
              reservation: {
                type: "flight",
                status: "confirmed",
                provider: "Hawaiian Airlines",
                number: "HA 11",
                from: "SFO",
                to: "HNL",
                endDate: "2026-12-20",
                endTimezone: "Pacific/Honolulu",
                seat: "23A",
                terminal: "2",
              },
            },
          ],
        },
      ],
    })
    expect(parsed.ideas?.[0]?.title).toBe("Lanikai Beach")
    const day = parsed.days?.[0]
    expect(day?.timezone).toBe("Pacific/Honolulu")
    expect(day?.journal).toBe("Swam at sunrise.")
    const item = day?.items[0]
    expect(item?.status).toBe("skipped")
    expect(item?.highlight).toBe(true)
    expect(item?.fromWishlist).toBe(true)
    expect(item?.reservation).toMatchObject({ provider: "Hawaiian Airlines", number: "HA 11", from: "SFO", to: "HNL", endTimezone: "Pacific/Honolulu" })
  })

  it("still accepts documents written before those fields existed", () => {
    const migrated = { source: "migration", confidence: "high" } as const
    const parsed = updateTripSchema.safeParse({
      days: [
        {
          id: "day-3",
          date: "2026-05-28",
          title: "Hotel move",
          emoji: "🛬",
          city: "Lisbon",
          notes: "Move hotels, drift through Chiado.",
          neighborhoods: ["Chiado", "Baixa"],
          weather: { highC: 28, lowC: 17, condition: "clear" },
          callouts: [{ icon: "🚨", tone: "warn", body: "Book the tram tour before it fills." }],
          items: [
            {
              id: "res-hotel",
              kind: "reservation",
              title: "Hotel Avenida",
              notes: "6 nights",
              status: "booked",
              location: { name: "Hotel Avenida", address: "Av. da Liberdade 1", lat: 38.7167, lng: -9.1424, category: "hotel", ...migrated },
              reservation: { type: "hotel", status: "confirmed" },
              createdBy: "migration",
            },
            {
              id: "res-dinner",
              kind: "reservation",
              title: "Dinner at Prado",
              time: "19:30",
              status: "needs_review",
              links: ["https://example.com/prado"],
              reservation: { type: "meal", status: "pending", contact: "+351 21 000 0000", url: "https://example.com/prado" },
              createdBy: "migration",
            },
            { id: "sec-day-3-1", kind: "section", title: "Morning", time: "09:00", notes: "- Bag drop\n- Coffee", status: "none", createdBy: "migration" },
            {
              id: "pl-day-3-bar",
              kind: "place",
              title: "Rooftop bar",
              notes: "The view is the point.",
              status: "optional",
              location: { name: "Rooftop bar", address: "Rua do Carmo 9", lat: 38.7116, lng: -9.1402, category: "bar", ...migrated },
              createdBy: "migration",
            },
          ],
        },
      ],
    })
    expect(parsed.success).toBe(true)
  })

  it("refuses a booking end date that is not an ISO date", () => {
    const parsed = updateTripSchema.safeParse({
      ideas: [{ id: "x", kind: "reservation", title: "Hotel", status: "none", reservation: { type: "hotel", status: "confirmed", endDate: "Dec 24" } }],
    })
    expect(parsed.success).toBe(false)
  })
})
