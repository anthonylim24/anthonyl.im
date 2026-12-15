import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { Check, Copy, LogOut, UserRound, X } from "lucide-react"
import { sx } from "@/styles/merge"
import { layout } from "@/styles/common.stylex"
import { createInvite, getTrip, leaveTrip, removeCollaborator, revokeInvite, setCollaboratorRole, type GetToken } from "../tripsApi"
import { resolveAccent } from "../meta"
import { READ_TIMEOUT_MS } from "../offline/network"
import { isInviteChanged } from "../tripConflict"
import type { CollaboratorRole, Trip, TripAccess } from "../types"
import { a } from "../atlas.stylex"
import { create } from "../index.stylex"
import { useLook } from "../orbit/look"
import { share as s, ws } from "../workspace.stylex"
import { Modal, Spinner } from "./kit"
import { Select } from "./Select"
import { inviteUrl } from "./inviteUrl"

// Sharing is link-first: pick a role, copy a link, send it. Whoever opens
// it while signed in joins the trip with that role; someone already on it
// keeps the role the owner gave them. The owner can change a person's role,
// remove them, or reset a link.

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; trip: Trip; access: TripAccess }

const ROLE_COPY: Record<CollaboratorRole, { label: string; hint: string }> = {
  viewer: { label: "Can view", hint: "Sees the itinerary and map. Can’t change anything." },
  editor: { label: "Can edit", hint: "Can add, move and remove stops, and use AI." },
}

const ROLES = Object.keys(ROLE_COPY) as CollaboratorRole[]
const ROLE_OPTIONS = ROLES.map((role) => ({ value: role, label: ROLE_COPY[role].label }))

export function ShareDialog({
  tripId,
  open,
  onClose,
  getToken,
  viewerId,
  known,
  onChanged,
  onLeft,
}: {
  tripId: string
  open: boolean
  onClose: () => void
  getToken: GetToken
  viewerId: string | null
  /**
   * What the caller already shows of this trip. While the fresh read is on
   * its way the sheet is laid out from it, controls off, so it opens at the
   * size it keeps instead of growing under the Close button.
   */
  known?: { name: string; access: TripAccess; people: number }
  /** Called with the saved trip after collaborators change. */
  onChanged?: (trip: Trip) => void
  /** Called after the viewer leaves the trip. */
  onLeft?: () => void
}) {
  const orbit = useLook() === "orbit"
  const [load, setLoad] = useState<Load>({ status: "loading" })
  const [role, setRole] = useState<CollaboratorRole>("viewer")
  const [busy, setBusy] = useState<string | null>(null)
  /** The link on the clipboard, so the label never speaks for another role's link or a replaced one. */
  const [copied, setCopied] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const roleRefs = useRef<Partial<Record<CollaboratorRole, HTMLButtonElement | null>>>({})

  // Each opening (or another trip) starts from a fresh read.
  const openFor = open ? tripId : null
  const [seenOpenFor, setSeenOpenFor] = useState(openFor)
  if (openFor !== seenOpenFor) {
    setSeenOpenFor(openFor)
    if (openFor !== null) {
      setLoad({ status: "loading" })
      setError(null)
      setCopied(null)
    }
  }

  useEffect(() => {
    if (!open) return
    let cancelled = false
    // With a deadline, as every read here has: a stalled connection must not spin for ever.
    getTrip(getToken, tripId, { timeoutMs: READ_TIMEOUT_MS }).then(
      ({ trip, access }) => !cancelled && setLoad({ status: "ready", trip, access }),
      (err: unknown) => !cancelled && setLoad({ status: "error", message: err instanceof Error ? err.message : String(err) }),
    )
    return () => {
      cancelled = true
    }
  }, [open, tripId, getToken])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(null), 2200)
    return () => clearTimeout(timer)
  }, [copied])

  const trip = load.status === "ready" ? load.trip : null
  const pending = load.status === "loading" ? known : undefined
  const access = load.status === "ready" ? load.access : pending?.access
  const owner = access === "owner"
  const guestHint = access === "edit"
    ? "You can add, move and remove stops and use AI."
    : access === "view" ? "You can see the itinerary and map but can’t make changes." : undefined
  const people = trip?.collaborators.length ?? pending?.people ?? 0
  const waiting = busy !== null || !trip
  const invite = trip?.invites?.find((i) => i.role === role)
  const linkCopied = invite !== undefined && copied === invite.token

  const run = async (key: string, work: () => Promise<void>) => {
    setBusy(key)
    setError(null)
    try {
      await work()
    } catch (err) {
      setError(`That didn’t go through. (${err instanceof Error ? err.message : String(err)})`)
    } finally {
      setBusy(null)
    }
  }

  const setTrip = (next: Trip) => {
    setLoad((current) => (current.status === "ready" && current.trip.id === next.id ? { ...current, trip: next } : current))
  }

  const copyLink = () =>
    run("copy", async () => {
      if (!trip) return
      const active = invite ?? (await createInvite(getToken, trip.id, role))
      if (!invite) setTrip({ ...trip, invites: [...(trip.invites ?? []), active] })
      try {
        await navigator.clipboard.writeText(inviteUrl(active.token))
        setCopied(active.token)
      } catch {
        // No clipboard permission: the link is shown above, ready to select.
        setError("Your browser blocked copying. Select the link above and copy it yourself.")
      }
    })

  const resetLink = () =>
    run("reset", async () => {
      if (!trip || !invite) return
      try {
        await revokeInvite(getToken, trip.id, invite.token)
      } catch (err) {
        if (!isInviteChanged(err)) throw err
        // The link shown was replaced since this opened: show the current one.
        setCopied(null)
        setTrip(err.trip)
        if (err.trip.invites?.some((i) => i.role === invite.role)) {
          setError("This link was replaced since you opened Share, so it was not turned off. The link shown now is still on.")
        }
        return
      }
      setCopied(null)
      setTrip({ ...trip, invites: (trip.invites ?? []).filter((i) => i.token !== invite.token) })
    })

  /** One person's change, answered with the trip as stored, so the list shown is never older than the server's. */
  const changePerson = (key: string, write: (trip: Trip) => Promise<Trip>) =>
    run(key, async () => {
      if (!trip) return
      let saved: Trip
      try {
        saved = await write(trip)
      } catch (err) {
        // The list may be out of date (they left, or were removed on another
        // device). Read while still busy, so no later change lands before it.
        await getTrip(getToken, trip.id, { timeoutMs: READ_TIMEOUT_MS }).then(({ trip: fresh }) => setTrip(fresh), () => {})
        throw err
      }
      // Removing someone replaces the links, and the owner's answer carries the new ones.
      const next = { ...saved, invites: saved.invites ?? trip.invites }
      setTrip(next)
      onChanged?.(next)
    })

  /** Radio group keys: arrows (either axis), Home and End pick and focus a role. */
  const onRoleKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (busy !== null) return
    const at = ROLES.indexOf(role)
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0
    const next =
      event.key === "Home" ? ROLES[0] : event.key === "End" ? ROLES[ROLES.length - 1] : step ? ROLES[(at + step + ROLES.length) % ROLES.length] : undefined
    if (!next) return
    event.preventDefault()
    setRole(next)
    roleRefs.current[next]?.focus()
  }

  const leave = () =>
    run("leave", async () => {
      if (!trip) return
      await leaveTrip(getToken, trip.id)
      onLeft?.()
    })

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Share this trip"
      description={
        owner && (trip ?? pending) ? `Invite people to ${(trip ?? pending)?.name}.` : guestHint
      }
      accent={trip ? resolveAccent(trip.appearance?.accent) : undefined}
    >
      {load.status === "loading" && (
        <div {...sx(pending ? layout.srOnly : [a.row, a.muted])} role="status">
          <Spinner /> Loading sharing…
        </div>
      )}
      {load.status === "error" && (
        <p {...sx(a.alert)} role="alert">
          Couldn’t load sharing for this trip. ({load.message})
        </p>
      )}
      {(trip || pending) && (
        <>
          {owner && (
            <section {...sx(a.stack)} aria-label="Invite link">
              <div {...sx(orbit ? [s.segment, "trips-ui-segment"] : a.row)} role="radiogroup" aria-label="What the link allows" onKeyDown={onRoleKey}>
                {ROLES.map((r) => (
                  <button
                    key={r}
                    ref={(node) => {
                      roleRefs.current[r] = node
                    }}
                    type="button"
                    role="radio"
                    aria-checked={role === r}
                    aria-description={ROLE_COPY[r].hint}
                    // One tab stop for the group; arrows move the choice.
                    tabIndex={role === r ? 0 : -1}
                    disabled={waiting}
                    {...sx(
                      orbit
                        ? [s.segmentBtn, ws.barBtn, role === r && s.segmentOn]
                        : [a.grow, a.focusable, create.choice, role === r && create.selected],
                    )}
                    onClick={() => setRole(r)}
                  >
                    {ROLE_COPY[r].label}
                  </button>
                ))}
              </div>
              <p {...sx(a.body)}>{ROLE_COPY[role].hint}</p>
              {invite && (
                <input
                  readOnly
                  aria-label="Invite link"
                  value={inviteUrl(invite.token)}
                  {...sx(a.field, a.mono)}
                  onFocus={(event) => event.currentTarget.select()}
                />
              )}
              <div {...sx(a.rowWrap)}>
                <button type="button" {...sx(a.btn, a.btnPrimary, a.grow)} disabled={waiting} onClick={() => void copyLink()}>
                  {busy === "copy" ? <Spinner /> : linkCopied ? <Check size={16} aria-hidden /> : <Copy size={16} strokeWidth={1.75} aria-hidden />}
                  {linkCopied ? "Link copied" : "Copy invite link"}
                </button>
                {invite && (
                  <button type="button" {...sx(a.btn, a.btnGhost, a.grow)} disabled={busy !== null} onClick={() => void resetLink()}>
                    Turn off link
                  </button>
                )}
              </div>
              <p {...sx(linkCopied ? a.small : layout.srOnly)} role="status" aria-live="polite">
                {linkCopied ? "Anyone who opens it and signs in joins this trip." : ""}
              </p>
            </section>
          )}

          <section aria-label="People on this trip">
            <h3 {...sx(a.eyebrow)}>On this trip</h3>
            <ul {...sx(s.people)}>
              <li {...sx(s.person)}>
                <span {...sx(s.avatar)} aria-hidden>
                  <UserRound size={16} strokeWidth={1.75} aria-hidden />
                </span>
                <span {...sx(a.grow, a.wrapName, s.personName)}>{owner ? "You" : "Trip owner"}</span>
                <span {...sx(orbit ? a.chip : a.body)}>Owner</span>
              </li>
              {!trip &&
                Array.from({ length: people }, (_, index) => (
                  <li key={index} {...sx(s.person)} aria-hidden>
                    <span {...sx(s.avatar)} />
                    <span {...sx(a.grow, s.personName)}>&nbsp;</span>
                  </li>
                ))}
              {trip?.collaborators.map((person, index) => {
                const self = viewerId !== null && person.userId === viewerId
                return (
                  <li key={person.userId} {...sx(s.person)}>
                    <span {...sx(s.avatar)} aria-hidden>
                      {(person.name ?? "").trim().charAt(0).toUpperCase() || <UserRound size={16} strokeWidth={1.75} aria-hidden />}
                    </span>
                    <span {...sx(a.grow, a.wrapName, s.personName)}>
                      {self ? "You" : person.name || `Guest ${index + 1}`}
                    </span>
                    {owner ? (
                      <>
                        <Select
                          label={`Role for ${person.name || `guest ${index + 1}`}`}
                          value={person.role}
                          disabled={busy !== null}
                          size="sm"
                          options={ROLE_OPTIONS}
                          triggerStyle={s.roleSelect}
                          onChange={(role) =>
                            void changePerson(`role-${person.userId}`, (t) => setCollaboratorRole(getToken, t.id, person.userId, role))
                          }
                        />
                        <button
                          type="button"
                          {...sx(a.iconBtn, a.iconBtnSm)}
                          aria-label={`Remove ${person.name || `guest ${index + 1}`}`}
                          disabled={busy !== null}
                          onClick={() => void changePerson(`remove-${person.userId}`, (t) => removeCollaborator(getToken, t.id, person.userId))}
                        >
                          <X size={16} strokeWidth={1.75} aria-hidden />
                        </button>
                      </>
                    ) : (
                      <span {...sx(orbit ? a.chip : [a.body, a.noShrink])}>{ROLE_COPY[person.role].label}</span>
                    )}
                  </li>
                )
              })}
            </ul>
            {people === 0 && (
              <p {...sx(a.small)}>Only you so far. Copy the link above to invite someone.</p>
            )}
          </section>

          {!owner && viewerId !== null && (trip ? trip.collaborators.some((c) => c.userId === viewerId) : pending?.access !== "owner") && (
            <button type="button" {...sx(a.btn, a.btnSecondary)} disabled={waiting} onClick={() => void leave()}>
              {busy === "leave" ? <Spinner /> : <LogOut size={16} strokeWidth={1.75} aria-hidden />}
              Leave this trip
            </button>
          )}

          {error && (
            <p {...sx(a.alert)} role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </Modal>
  )
}
