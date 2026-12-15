import { expect, it, vi } from "vitest"
import { confirmationText } from "../confirmationFile"

const bytes = (s:string) => new TextEncoder().encode(s).buffer

it("reads HTML-only bookings as text without rendering markup or loading tracking URLs", async () => {
  const fetch = vi.spyOn(globalThis,"fetch")
  try {
    const result = await confirmationText(bytes([
      "Subject: Flight receipt", "To: private@example.com", "Content-Type: text/html; charset=UTF-8", "",
      '<head><style>private</style></head><div>Ride &amp; fly</div><table><tr><td>Gate</td><td>A23</td></tr></table>',
      '<img src="https://example.org/beacon"><script>private</script>',
    ].join("\r\n")), true)
    expect(result).toContain("Flight receipt")
    expect(result).toContain("Ride & fly")
    expect(result).toContain("Gate A23")
    expect(result).not.toMatch(/private|beacon|script|@/)
    expect(fetch).not.toHaveBeenCalled()
  } finally { fetch.mockRestore() }
})

it("decodes message text and leaves attachments out",async()=>{
  const data = ["Content-Type: multipart/mixed; boundary=part","","--part","Content-Type: text/plain",
    "Content-Transfer-Encoding: quoted-printable","","Departure=3A 13:20","--part","Content-Type: text/plain",
    'Content-Disposition: attachment; filename="private.txt"',"","private contents","--part--",""]
  expect(await confirmationText(bytes(data.join("\r\n")),true)).toBe("Departure: 13:20")
  expect(await confirmationText(bytes("  서울역  "),false)).toBe("서울역")
})
