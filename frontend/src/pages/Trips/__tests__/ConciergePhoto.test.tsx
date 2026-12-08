import { afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"

const mockLookupPhoto = vi.fn()
const mockLookupGoogle = vi.fn()

vi.mock("../placePhoto", () => ({
  lookupPhoto: (...args: unknown[]) => mockLookupPhoto(...args),
  lookupGooglePlacePhoto: (...args: unknown[]) => mockLookupGoogle(...args),
}))

import { ConciergePhotoViewer } from "../ConciergePhoto"

describe("ConciergePhotoViewer", () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it("says so out loud when the lookup finds no photo", async () => {
    mockLookupPhoto.mockResolvedValue(null)
    render(<ConciergePhotoViewer name="Ichiran" onClose={() => {}} />)
    const note = await screen.findByText(/No photo found for Ichiran/)
    // The note replaces "Looking up a photo…" after the dialog has opened: a live region carries it.
    expect(note.closest('[aria-live="polite"]')).not.toBeNull()
  })

  it("shows the no-photo note, not a broken picture, when the photo will not load", async () => {
    render(<ConciergePhotoViewer name="Ichiran" initialUrl="https://example.com/gone.jpg" onClose={() => {}} />)
    const img = screen.getByRole("img", { name: "Ichiran" })
    fireEvent.error(img)
    expect(await screen.findByText(/No photo found for Ichiran/)).toBeInTheDocument()
    expect(screen.queryByRole("img", { name: "Ichiran" })).toBeNull()
  })
})
