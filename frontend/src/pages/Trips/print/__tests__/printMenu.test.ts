import { afterEach, expect, it, vi } from "vitest"
import { copyTrip, warmCopy } from "../printMenu"
import { printTrip } from "./printFixture"

afterEach(() => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, writable: true, value: undefined })
})

it("copies the itinerary after fetching its text builder, and inside the click once it is here", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { configurable: true, writable: true, value: { writeText } })
  const announce = vi.fn()
  copyTrip(printTrip(), announce)
  await vi.waitFor(() => expect(announce).toHaveBeenCalledWith("Itinerary copied"))
  await warmCopy()
  copyTrip(printTrip(), announce)
  // No await between the click and the clipboard: the browser still counts it as the click.
  expect(writeText).toHaveBeenCalledTimes(2)
})
