import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { TripEditRedirect } from "../TripEditRedirect"

function Landing({ label }: { label: string }) {
  const loc = useLocation()
  return (
    <div>
      <p>{label}</p>
      <p>{`${loc.pathname}${loc.search}${loc.hash}`}</p>
    </div>
  )
}

describe("TripEditRedirect", () => {
  it("folds /edit into the living document and keeps hash plus query", () => {
    render(
      <MemoryRouter initialEntries={["/trips/tokyo/edit?ingest=1#day-2"]}>
        <Routes>
          <Route path="/trips/:tripId/edit" element={<TripEditRedirect />} />
          <Route path="/trips/:tripId" element={<Landing label="living trip" />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByText("living trip")).toBeInTheDocument()
    expect(screen.getByText("/trips/tokyo?ingest=1#day-2")).toBeInTheDocument()
  })
})
