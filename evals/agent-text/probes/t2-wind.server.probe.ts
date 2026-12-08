// Hidden probe for task T2 (Lim wind). Copied to server/src/lim/ at grading
// time as __probe_wind.test.ts.
import { expect, test } from "bun:test"
import { worldPrompt } from "./world"

test("W6 the model is told about wind and its range", () => {
  const prompt = worldPrompt({ items: [], place: "studio" })
  expect(prompt).toMatch(/"?wind"?/i)
  expect(prompt).toMatch(/-1/)
})
