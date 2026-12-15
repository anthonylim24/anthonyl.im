import { useState } from "react"
import { sx } from "@/styles/merge"
import { a } from "../atlas.stylex"
import { Select } from "../components/Select"
import { Modal } from "../components/kit"
import { dayShort } from "../conciergeProposal"
import { RESERVATION_TYPES } from "../meta"
import type { ItineraryItem, Trip } from "../types"
import { defaultBookingDay, newBooking } from "./addBookings"
import { bk } from "./bookings.stylex"
import { bookingTypeLabel } from "./kinds"

/**
 * "Enter by hand": what kind of booking and which day it starts on. The
 * workspace adds it there and opens it in the day's editor, where the
 * fields for that kind are waiting.
 */
export function AddBookingDialog({
  trip,
  onClose,
  onAdd,
}: {
  trip: Trip
  onClose: () => void
  onAdd: (dayId: string, item: ItineraryItem) => void
}) {
  const [type, setType] = useState<string>("flight")
  const [dayId, setDayId] = useState(() => defaultBookingDay(trip) ?? "")
  return (
    <Modal
      open
      onClose={onClose}
      accent={trip.appearance?.accent}
      title="Add a booking"
      description="Choose what it is and the day it starts. The rest is filled in on that day."
      footer={
        <>
          <button type="button" {...sx(a.btn, a.btnGhost)} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            {...sx(a.btn, a.btnPrimary)}
            disabled={!dayId}
            onClick={() => {
              onAdd(dayId, newBooking(type))
              onClose()
            }}
          >
            Add and open
          </button>
        </>
      }
    >
      <label>
        <span {...sx(a.label)}>What it is</span>
        <Select
          label="What it is"
          triggerStyle={bk.rule}
          value={type}
          options={RESERVATION_TYPES.map((value) => ({ value, label: bookingTypeLabel(value) }))}
          onChange={setType}
        />
      </label>
      <label>
        <span {...sx(a.label)}>Starts on</span>
        <Select
          label="Starts on"
          triggerStyle={[bk.rule, bk.code]}
          value={dayId}
          options={trip.days.map((day, i) => ({ value: day.id, label: `Day ${i + 1} · ${dayShort(day)}` }))}
          onChange={setDayId}
        />
      </label>
    </Modal>
  )
}
