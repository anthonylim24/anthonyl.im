import { describe, expect, it } from "vitest"
import { extractMessage } from "./extract"
import type { GmailPart } from "./gmail"

function part(text: string, mimeType = "text/plain"): GmailPart {
  return { mimeType, body: { data: btoa(String.fromCharCode(...new TextEncoder().encode(text)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") } }
}

describe("Reviewing Gmail confirmations", () => {
  it("prefers plain text once and ignores named, attached and forwarded messages", async () => {
    const payload = {
      mimeType: "multipart/mixed", headers: [{ name: "Subject", value: "Trip" }],
      parts: [
        { mimeType: "multipart/alternative", parts: [part("<b>Duplicated</b>", "text/html"), part("예약 ✈ 서울")] },
        { ...part("file"), filename: "private.txt" },
        { ...part("secret"), headers: [{ name: "Content-Disposition", value: "attachment" }] },
        { mimeType: "message/rfc822", parts: [part("unrelated")] },
      ],
    }
    expect(await extractMessage({ id: "example", payload })).toBe("Trip\n\n예약 ✈ 서울")
  })

  it("reads HTML without remote images, markup or script text", async () => {
    const payload = part('<script>bad()</script><p>Porto &amp; Lisbon</p><img src="https://example.org">', "text/html")
    expect(await extractMessage({ id: "example", payload })).toBe("Porto & Lisbon")
  })

  it("rejects empty, malformed and oversized bodies without taking a partial booking", async () => {
    for (const payload of [part(""), part("a\0b"), part("a".repeat(20001)), {mimeType:"text/plain", body:{data:"%"}}]) {
      await expect(extractMessage({ id: "example", payload })).rejects.toThrow()
    }
  })
})
