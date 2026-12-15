import { afterEach, describe, expect, it, vi } from "vitest"
import { lookupPhoto } from "../placePhoto"

// Wikipedia lookups are cached for the session. Only a definite answer may be:
// a search that could not be asked rejects, and the next call asks again.

const found = (title: string, src: string) =>
  new Response(JSON.stringify({ query: { pages: { "1": { title, thumbnail: { source: src } } } } }), { status: 200 })
const empty = () => new Response(JSON.stringify({ batchcomplete: "" }), { status: 200 })

describe("lookupPhoto", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("rejects, and asks again next time, when the wikis could not be reached", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"))
    vi.stubGlobal("fetch", fetch)
    await expect(lookupPhoto(["Torre de Belém offline"])).rejects.toThrow()

    fetch.mockReset().mockResolvedValue(found("Torre de Belém offline", "https://upload.example/belem.jpg"))
    await expect(lookupPhoto(["Torre de Belém offline"])).resolves.toBe("https://upload.example/belem.jpg")
  })

  it("treats a 503 as no answer, not as no photo", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("", { status: 503 }))
    vi.stubGlobal("fetch", fetch)
    await expect(lookupPhoto(["Pena Palace busy"])).rejects.toThrow()

    fetch.mockReset().mockResolvedValue(found("Pena Palace busy", "https://upload.example/pena.jpg"))
    await expect(lookupPhoto(["Pena Palace busy"])).resolves.toBe("https://upload.example/pena.jpg")
  })

  it("remembers a search that found nothing on either wiki", async () => {
    const fetch = vi.fn().mockImplementation(async () => empty())
    vi.stubGlobal("fetch", fetch)
    await expect(lookupPhoto(["Nowhere in particular"])).resolves.toBeNull()
    expect(fetch).toHaveBeenCalledTimes(2)
    await expect(lookupPhoto(["Nowhere in particular"])).resolves.toBeNull()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("skips publications and distant namesakes without sending the pin to Wikipedia", async () => {
    const pages = {
      "1": { index: 1, title: "Time Out (magazine)", thumbnail: { source: "cover.jpg" } },
      "2": { index: 2, title: "Time Out Market", coordinates: [{ lat: 51.5, lon: -0.12 }], thumbnail: { source: "london.jpg" } },
    }
    const fetch = vi.fn().mockImplementation(async () => Response.json({ query: { pages } }))
    vi.stubGlobal("fetch", fetch)
    const query = ["Time Out Market"]
    const lisbon = { point: { lat: 38.707, lng: -9.145 } }
    await expect(lookupPhoto(query, lisbon)).resolves.toBeNull()
    expect(fetch.mock.calls[0][0].toString()).not.toContain("38.707")
    await expect(lookupPhoto(query, { point: { lat: 51.5, lng: -0.12 } })).resolves.toBe("london.jpg")
    await expect(lookupPhoto(query, lisbon)).resolves.toBeNull()
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it("finds a near name match below an unrelated hit in one shared request", async () => {
    const pages = {
      "1": { index: 1, title: "Seoul", thumbnail: { source: "city.jpg" } },
      "2": { index: 2, title: "Gyeongbokgung", thumbnail: { source: "palace.jpg" } },
    }
    const fetch = vi.fn().mockImplementation(async () => Response.json({ query: { pages } }))
    vi.stubGlobal("fetch", fetch)
    const lookup = () => lookupPhoto(["Gyeongbokgung Palace"])
    await expect(Promise.all([lookup(), lookup()])).resolves.toEqual(["palace.jpg", "palace.jpg"])
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
