import { describe, expect, test } from "bun:test"
import { normalizePlaceId, safeHttpUrl, sourcesFromGrounding } from "./geminiGrounding"

describe("safeHttpUrl", () => {
  test("keeps http(s) links and drops every other scheme", () => {
    expect(safeHttpUrl("https://maps.google.com/?cid=1")).toContain("maps.google.com")
    expect(safeHttpUrl("javascript:alert(1)")).toBeUndefined()
    expect(safeHttpUrl("  ")).toBeUndefined()
    expect(safeHttpUrl(42)).toBeUndefined()
  })
})

describe("normalizePlaceId", () => {
  test("strips the places/ prefix and rejects malformed ids", () => {
    expect(normalizePlaceId("places/ChIJabc12345")).toBe("ChIJabc12345")
    expect(normalizePlaceId(" ChIJabc12345 ")).toBe("ChIJabc12345")
    expect(normalizePlaceId("short")).toBeUndefined()
    expect(normalizePlaceId("has space 12345")).toBeUndefined()
  })
})

describe("sourcesFromGrounding", () => {
  test("dedupes by uri and caps the list", () => {
    const sources = sourcesFromGrounding({
      chunks: [
        { kind: "maps", title: "A", uri: "https://maps.google.com/?cid=1" },
        { kind: "maps", title: "A again", uri: "https://maps.google.com/?cid=1" },
        { kind: "web", title: "Guide", uri: "https://example.com/guide" },
      ],
      webSearchQueries: [],
    })
    expect(sources).toEqual([
      { kind: "maps", title: "A", uri: "https://maps.google.com/?cid=1" },
      { kind: "web", title: "Guide", uri: "https://example.com/guide" },
    ])
  })
})
