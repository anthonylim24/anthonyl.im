import { describe, expect, it } from "vitest"
import { retryAfterSeconds, retryIn } from "../retryAfter"

const limited = (retryAfter?: string) =>
  new Response(JSON.stringify({ error: "rate_limited" }), {
    status: 429,
    headers: retryAfter === undefined ? {} : { "Retry-After": retryAfter },
  })

describe("retryAfterSeconds", () => {
  it("reads the seconds the limiter sends", () => {
    expect(retryAfterSeconds(limited("400"))).toBe(400)
    expect(retryAfterSeconds(limited(" 12 "))).toBe(12)
  })

  it("is null without a count of seconds", () => {
    expect(retryAfterSeconds(limited())).toBeNull()
    expect(retryAfterSeconds(limited("Wed, 21 Oct 2026 07:28:00 GMT"))).toBeNull()
    expect(retryAfterSeconds(limited("-5"))).toBeNull()
  })
})

describe("retryIn", () => {
  it("rounds the wait up to whole minutes", () => {
    expect(retryIn(400)).toBe("in 7 minutes")
    expect(retryIn(61)).toBe("in 2 minutes")
    expect(retryIn(60)).toBe("in a minute")
  })

  it("does not count seconds out loud", () => {
    expect(retryIn(1)).toBe("in under a minute")
    expect(retryIn(59)).toBe("in under a minute")
  })

  it("stays vague when the server did not say", () => {
    expect(retryIn(null)).toBe("in a few minutes")
  })
})
