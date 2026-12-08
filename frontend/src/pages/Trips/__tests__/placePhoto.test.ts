import { afterEach, describe, expect, it, vi } from "vitest"
import { lookupPhoto } from "../placePhoto"

// Wikipedia lookups are cached for the session. Only a definite answer may be:
// a search that could not be asked rejects, and the next call asks again.

const found = (src: string) =>
  new Response(JSON.stringify({ query: { pages: { "1": { thumbnail: { source: src } } } } }), { status: 200 })
const empty = () => new Response(JSON.stringify({ batchcomplete: "" }), { status: 200 })

describe("lookupPhoto", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("rejects, and asks again next time, when the wikis could not be reached", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"))
    vi.stubGlobal("fetch", fetch)
    await expect(lookupPhoto(["Torre de Belém offline"])).rejects.toThrow()

    fetch.mockReset().mockResolvedValue(found("https://upload.example/belem.jpg"))
    await expect(lookupPhoto(["Torre de Belém offline"])).resolves.toBe("https://upload.example/belem.jpg")
  })

  it("treats a 503 as no answer, not as no photo", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("", { status: 503 }))
    vi.stubGlobal("fetch", fetch)
    await expect(lookupPhoto(["Pena Palace busy"])).rejects.toThrow()

    fetch.mockReset().mockResolvedValue(found("https://upload.example/pena.jpg"))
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
})
