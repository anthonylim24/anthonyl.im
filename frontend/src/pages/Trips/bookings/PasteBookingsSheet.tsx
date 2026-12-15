import { useEffect, useId, useRef, useState } from "react"
import { importWithRetry } from "@/lib/lazyRetry"
import { useLook } from "../orbit/look"
import { ArrowRight, Check, ChevronDown, LockKeyhole } from "lucide-react"
import { sx } from "@/styles/merge"
import { useReloadBlock } from "@/hooks/useReloadBlock"
import { errorMessage } from "../../../effect/errors"
import type { GetToken } from "../../../effect/http"
import { a } from "../atlas.stylex"
import { Select } from "../components/Select"
import { Modal, Spinner } from "../components/kit"
import { dayShort } from "../conciergeProposal"
import { ItemIcon } from "../ItemIcon"
import { LIMITS } from "../limits"
import { formatRange } from "../meta"
import { prep as p } from "../prep/prep.stylex"
import type { ItineraryItem, Trip, TripDay } from "../types"
import { BookingFields } from "../workspace/BookingFields"
import { Parts } from "../workspace/Parts"
import { ws as s } from "../workspace.stylex"
import { draftsFrom, pickedEntries, type BookingDraft, type BookingEntry } from "./addBookings"
import { bk } from "./bookings.stylex"
import { ConfirmationMail } from "./ConfirmationMail"
import { BookingSummaryLines } from "./BookingSummary"
import { MAX_PASTE_CHARS, parseBookings } from "./bookingsApi"
import { bookingTypeLabel } from "./kinds"
import { bookingWhen } from "./lines"

// "Paste a confirmation": paste an email, the server reads the bookings out
// of it, and each comes back as a card to check, fix and tick. Nothing is
// added until "Add N bookings". A lazy chunk: the workspace loads it on
// first open.

type Step = { k: "paste"; error: string | null } | { k: "reading" } | { k: "review"; drafts: BookingDraft[] }

export interface PasteBookingsSheetProps {
  initialText?: string
  trip: Trip
  getToken: GetToken
  onClose: () => void
  /** The ticked bookings, each with the day it goes on. Called once; the sheet closes after. */
  onAdd: (entries: BookingEntry[]) => void
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

export function PasteBookingsSheet({ initialText = "", trip, getToken, onClose, onAdd }: PasteBookingsSheetProps) {
  const [text, setText] = useState(initialText)
  const [step, setStep] = useState<Step>({ k: "paste", error: null })
  const reading = useRef<AbortController | null>(null)
  const fieldId = useId()
  const orbit = useLook() === "orbit"
  const upload = useRef<HTMLInputElement>(null)
  const [opening, setOpening] = useState(false)
  const [dragging, setDragging] = useState(false)

  async function openFile(file: File) {
    const fail = (error: string) => setStep({ k: "paste", error })
    if (file.size > 3 * 1024 * 1024 || !/\.(eml|txt)$/i.test(file.name)) {
      fail("Choose an .eml or .txt file up to 3 MB.")
      return
    }
    setOpening(true)
    try {
      const { confirmationText } = await importWithRetry(() => import("./confirmationFile"))
      const content = await confirmationText(await file.arrayBuffer(), /\.eml$/i.test(file.name))
      const combined = [text.trim(), content].filter(Boolean).join("\n\n")
      if (!content || content.includes("\0")) fail("No readable message found. Paste the confirmation instead.")
      else if (combined.length > MAX_PASTE_CHARS) fail("That message won’t fit. Paste just the confirmation details.")
      else {
        setText(combined)
        setStep({ k:"paste", error:null })
      }
    } catch {
      fail("Couldn’t read this file. Paste the confirmation instead.")
    } finally {
      setOpening(false)
    }
  }

  // Reading, the paste is disabled; in review there is no text field: an app
  // update would see no draft and could reload away the read and the picks.
  useReloadBlock("trips-paste-bookings", opening || !!text || step.k !== "paste")

  // Closing mid-read drops the answer: its owner is gone.
  useEffect(() => () => reading.current?.abort(), [])

  const read = () => {
    if (opening || !text.trim() || step.k === "reading") return
    reading.current?.abort()
    const controller = new AbortController()
    reading.current = controller
    setStep({ k: "reading" })
    parseBookings(getToken, trip.id, text, controller.signal).then(
      (found) => {
        if (controller.signal.aborted) return
        setStep({ k: "review", drafts: draftsFrom(found, trip) })
      },
      (err: unknown) => {
        if (controller.signal.aborted) return
        setStep({ k: "paste", error: errorMessage(err) })
      },
    )
  }

  const stop = () => {
    reading.current?.abort()
    setStep({ k: "paste", error: null })
  }

  const drafts = step.k === "review" ? step.drafts : []
  const entries = pickedEntries(drafts)
  const update = (key: string, change: (draft: BookingDraft) => BookingDraft) =>
    setStep((current) => (current.k === "review" ? { ...current, drafts: current.drafts.map((d) => (d.key === key ? change(d) : d)) } : current))

  const footer =
    step.k === "review" ? (
      <>
        <button type="button" {...sx(a.btn, a.btnGhost)} onClick={() => setStep({ k: "paste", error: null })}>
          Back to the text
        </button>
        <button
          type="button"
          {...sx(a.btn, a.btnPrimary)}
          disabled={entries.length === 0}
          onClick={() => {
            onAdd(entries)
            onClose()
          }}
        >
          {entries.length === 0 ? "Add bookings" : `Add ${plural(entries.length, "booking")}`}
        </button>
      </>
    ) : (
      <>
        {step.k === "reading" ? (
          <button type="button" {...sx(a.btn, a.btnGhost)} onClick={stop}>
            Stop
          </button>
        ) : (
          <button type="button" {...sx(a.btn, a.btnGhost)} onClick={onClose}>
            Cancel
          </button>
        )}
        <button type="button" {...sx(a.btn, a.btnAccent)} disabled={opening || !text.trim() || step.k === "reading"} onClick={read}>
          {step.k === "reading" && <Spinner />}
          {step.k === "reading" ? "Reading…" : "Extract bookings"}
          {orbit && step.k !== "reading" && <ArrowRight size={18} aria-hidden />}
        </button>
      </>
    )

  return (
    <Modal
      open
      onClose={onClose}
      wide
      focusDialog={orbit}
      accent={trip.appearance?.accent}
      title={orbit ? "Import confirmations" : "Paste a confirmation"}
      description={orbit ? "Review each booking before adding it to your trip." : "AI extracts dates, times and booking codes. You choose what to add to your trip."}
      footer={footer}
    >
      {step.k === "review" ? (
        <Review trip={trip} drafts={drafts} picked={entries.length} onUpdate={update} />
      ) : (
        <div {...sx(a.stack, "ph-no-capture sentry-block")}>
          {orbit && <div className="orbit-import" data-dragging={dragging || undefined}
            onDragOver={event => {
              event.preventDefault()
              if (event.dataTransfer.types.includes("Files") && !opening && step.k === "paste") setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={event => {
              event.preventDefault()
              setDragging(false)
              const file = event.dataTransfer.files[0]
              if (file && !opening && step.k === "paste") void openFile(file)
            }}>
            <input {...sx(a.focusable)} ref={upload} type="file" hidden accept=".eml,.txt" onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ""
              if (file) void openFile(file)
            }}/>
            <button type="button" {...sx(a.focusable)} aria-describedby={fieldId + "-files"} disabled={opening || step.k === "reading"} onClick={() => upload.current?.click()}>
              <ConfirmationMail />
              <span>{opening ? "Opening…" : dragging ? "Drop to open" : "Open email or text file"}</span>
              <span id={fieldId + "-files"} aria-hidden>Drop an .eml or .txt file here · Up to 3 MB</span>
            </button>
          </div>}
          <div className={orbit ? "orbit-document" : undefined}>
            <div {...sx(a.between)}>
              <label htmlFor={fieldId} {...sx(s.miniLabel)}>
                Confirmation email or page
              </label>
              {orbit && text.trim() && text.length <= MAX_PASTE_CHARS * 0.75 && (
                <span aria-hidden>{plural(text.length, "character")}</span>
              )}
              {text.length > MAX_PASTE_CHARS * 0.75 && (
                <span {...sx(bk.count)}>
                  {text.length.toLocaleString("en-US")} / {MAX_PASTE_CHARS.toLocaleString("en-US")}
                </span>
              )}
            </div>
            <textarea
              id={fieldId}
              value={text}
              maxLength={MAX_PASTE_CHARS}
              disabled={opening || step.k === "reading"}
              autoFocus={!orbit}
              rows={8}
              placeholder={orbit ? "Paste the text from your booking here…" : "Paste your confirmation here"}
              aria-describedby={step.k === "paste" && step.error ? `${fieldId}-error` : undefined}
              {...sx(a.field, a.textarea, bk.paste, orbit && "orbit-receipt")}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault()
                  read()
                }
              }}
            />
          </div>
          {orbit && <p className="orbit-import-privacy">
            <LockKeyhole size={16} aria-hidden />
            “Extract bookings” sends only this text to AI. Attachments stay on your device.
          </p>}
          {step.k === "paste" && step.error && (
            <p id={`${fieldId}-error`} role="alert" {...sx(a.alert)}>
              {step.error}
            </p>
          )}
          <p role="status" {...sx(bk.status)}>
            {step.k === "reading" && (
              <>
                <Spinner />
                Reading the confirmation…
              </>
            )}
          </p>
        </div>
      )}
    </Modal>
  )
}

function Review({
  trip,
  drafts,
  picked,
  onUpdate,
}: {
  trip: Trip
  drafts: BookingDraft[]
  picked: number
  onUpdate: (key: string, change: (draft: BookingDraft) => BookingDraft) => void
}) {
  if (drafts.length === 0) {
    return (
      <p role="status" {...sx(a.body)}>
        No bookings found in that text. Paste the part with the dates and times, or add the booking by hand from the overview.
      </p>
    )
  }
  return (
    <div {...sx(a.stack, "ph-no-capture sentry-block")}>
      <p role="status" {...sx(a.body)}>
        {drafts.length === 1 ? "Found 1 booking." : `Found ${drafts.length} bookings.`} {picked > 0 ? "Check the details, then add the ones that are ticked." : "Tick the ones to add."}
      </p>
      <ul {...sx(bk.found)}>
        {drafts.map((draft) => (
          <DraftCard key={draft.key} trip={trip} draft={draft} onUpdate={(change) => onUpdate(draft.key, change)} />
        ))}
      </ul>
    </div>
  )
}

function DraftCard({ trip, draft, onUpdate }: { trip: Trip; draft: BookingDraft; onUpdate: (change: (draft: BookingDraft) => BookingDraft) => void }) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const checkId = useId()
  const day: TripDay = trip.days.find((d) => d.id === draft.dayId) ?? { id: "", date: draft.date, items: [] }
  const outside = !trip.days.some((d) => d.date === draft.date)
  const title = draft.item.title || bookingTypeLabel(draft.item.reservation?.type)
  const patch = (change: Partial<ItineraryItem>) => onUpdate((d) => ({ ...d, item: { ...d.item, ...change } }))
  const dayChoice = (
    <label>
      <span {...sx(s.miniLabel)}>Day</span>
      <Select
        label="Day"
        value={draft.dayId ?? ""}
        placeholder="Choose a day"
        options={trip.days.map((d, i) => ({ value: d.id, label: `Day ${i + 1} · ${dayShort(d)}` }))}
        onChange={(dayId) => onUpdate((d) => ({ ...d, dayId, picked: d.picked }))}
      />
    </label>
  )

  return (
    <li {...sx(bk.card, !draft.picked && bk.cardOff)}>
      <div {...sx(bk.cardHead)}>
        <label {...sx(p.check, bk.cardCheck)} htmlFor={checkId}>
          <input
            id={checkId}
            type="checkbox"
            checked={draft.picked}
            disabled={draft.dayId === null}
            aria-label={`Add ${title}`}
            onChange={(event) => onUpdate((d) => ({ ...d, picked: event.target.checked }))}
            {...sx(p.box, draft.picked && p.boxOn)}
          />
          <Check size={14} strokeWidth={3} aria-hidden {...sx(p.mark, draft.picked && p.markOn)} />
        </label>
        <span {...sx(bk.tile)} aria-hidden>
          <ItemIcon kind="reservation" reservationType={draft.item.reservation?.type} size={16} strokeWidth={1.75} />
        </span>
        <span {...sx(bk.cardText)}>
          <span {...sx(bk.cardTitle)}>{title}</span>
          <span {...sx(bk.cardWhen)}>
            <Parts parts={[bookingTypeLabel(draft.item.reservation?.type), ...bookingWhen(draft.item, { date: draft.date })]} />
          </span>
          <BookingSummaryLines item={draft.item} trip={trip} day={day} withStatus />
          {outside && (
            <span {...sx(bk.cardOutside)}>
              {dayShort({ date: draft.date })} is outside this trip ({formatRange(trip.startDate, trip.endDate)}).
              {draft.dayId === null ? " Choose a day to add it to." : ""}
            </span>
          )}
          {draft.already && (
            <span {...sx(bk.cardOutside)}>Already on the trip, on {dayShort(draft.already)}.</span>
          )}
        </span>
        <button
          type="button"
          {...sx(a.btn, a.btnGhost, a.btnSm)}
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={`${open ? "Hide" : "Edit"} details of ${title}`}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "Done" : "Edit"}
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden {...sx(s.chevron, open && s.chevronOpen)} />
        </button>
      </div>
      {outside && !open && <div {...sx(bk.cardBody)}>{dayChoice}</div>}
      {open && (
        <div id={bodyId} {...sx(bk.cardBody)}>
          <label {...sx(bk.wide)}>
            <span {...sx(s.miniLabel)}>Name</span>
            <input value={draft.item.title} maxLength={LIMITS.itemTitle} {...sx(a.field)} onChange={(event) => patch({ title: event.target.value })} />
          </label>
          {dayChoice}
          <BookingFields item={draft.item} trip={trip} day={day} onChange={patch} />
        </div>
      )}
    </li>
  )
}
