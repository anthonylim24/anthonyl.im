// Hidden probe for task T2 (Lim wind). Copied to
// frontend/src/chat/__tests__/__probe_wind.test.ts at grading time.
import { describe, expect, test } from "vitest"
import { cleanOps, cleanTweak, localIntent } from "../world/spec"

const windOf = (text: string) => {
  const intent = localIntent(text)
  const op = intent?.ops.find((o) => o.op === "tweak" && "wind" in o.set)
  return op && op.op === "tweak" ? (op.set as { wind?: number }).wind : undefined
}

describe("T2 probe: wind", () => {
  test("W1 cleanTweak clamps wind to [-1, 1]", () => {
    expect(cleanTweak({ wind: 3 })).toEqual({ wind: 1 })
    expect(cleanTweak({ wind: -3 })).toEqual({ wind: -1 })
    expect(cleanTweak({ wind: 0.25 })).toEqual({ wind: 0.25 })
    expect(cleanTweak({ wind: 0 })).toEqual({ wind: 0 })
  })

  test("W2 cleanTweak ignores a wind that is not a finite number", () => {
    expect(cleanTweak({ wind: "gale" })).toBeNull()
    expect(cleanTweak({ wind: Number.NaN })).toBeNull()
    expect(cleanTweak({ wind: Number.POSITIVE_INFINITY })).toBeNull()
    expect(cleanTweak({ wind: "gale", dark: true })).toEqual({ dark: true })
  })

  test("W3 cleanOps passes a wind tweak through", () => {
    expect(cleanOps([{ op: "tweak", set: { wind: 0.5 } }])).toEqual([{ op: "tweak", set: { wind: 0.5 } }])
  })

  test("W4 typing blows and stills the wind without the model", () => {
    expect(windOf("make it windy")).toBeGreaterThan(0)
    expect(windOf("Make it windy!")).toBeGreaterThan(0)
    expect(windOf("stop the wind")).toBe(0)
  })

  test("W5 ordinary sentences about wind leave the world alone", () => {
    for (const text of [
      "what causes wind?",
      "Is Chicago really the windy city?",
      "I'm winding down for the night",
      "The Wind Rises is my favourite film",
      "he got his second wind",
      "how do wind turbines work?",
    ]) {
      expect(windOf(text), text).toBeUndefined()
    }
  })
})
