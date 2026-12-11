import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { READ_TIMEOUT_MS } from "../offline/network"
import type { Trip, TripAccess } from "../types"
import { makeTrip } from "./tripFixtures"
import { InviteChangedError } from "../tripConflict"

const mockGetTrip = vi.fn()
const mockSetRole = vi.fn()
const mockRemove = vi.fn()
const mockCreateInvite = vi.fn()
const mockRevokeInvite = vi.fn()
const mockLeaveTrip = vi.fn()

vi.mock("../tripsApi", () => ({
  getTrip: (...args: unknown[]) => mockGetTrip(...args),
  setCollaboratorRole: (...args: unknown[]) => mockSetRole(...args),
  removeCollaborator: (...args: unknown[]) => mockRemove(...args),
  createInvite: (...args: unknown[]) => mockCreateInvite(...args),
  revokeInvite: (...args: unknown[]) => mockRevokeInvite(...args),
  leaveTrip: (...args: unknown[]) => mockLeaveTrip(...args),
}))

import { inviteUrl } from "../components/inviteUrl"
import { ShareDialog } from "../components/ShareDialog"
import { pickOption } from "./pickOption"

const getToken = async () => "test-token"
const writeText = vi.fn()
const onClose = vi.fn()
const onChanged = vi.fn()
const onLeft = vi.fn()

const joinUrl = (token: string) => `${window.location.origin}/trips/join/${token}`

function renderShare(trip: Trip, access: TripAccess, viewerId: string | null = "u1") {
  mockGetTrip.mockResolvedValue({ trip, access })
  return render(
    <ShareDialog open tripId={trip.id} getToken={getToken} viewerId={viewerId} onClose={onClose} onChanged={onChanged} onLeft={onLeft} />,
  )
}

const mina = { userId: "u2", role: "viewer" as const, name: "Mina" }
const joon = { userId: "u3", role: "editor" as const }

describe("ShareDialog", () => {
  beforeEach(() => {
    writeText.mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
    mockCreateInvite.mockImplementation(async (_getToken: unknown, _id: string, role: "viewer" | "editor") => ({
      token: `tok-${role}`,
      role,
      createdAt: "2026-06-01T00:00:00Z",
    }))
    mockRevokeInvite.mockResolvedValue({ ok: true })
    mockLeaveTrip.mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("builds the join URL from the page origin", () => {
    expect(inviteUrl("abc")).toBe(joinUrl("abc"))
  })

  it("loads the trip it was asked to share", async () => {
    let resolve: (value: { trip: Trip; access: TripAccess }) => void = () => {}
    mockGetTrip.mockReturnValue(new Promise((r) => (resolve = r)))
    render(<ShareDialog open tripId="lisbon" getToken={getToken} viewerId="u1" onClose={onClose} />)
    const dialog = await screen.findByRole("dialog", { name: "Share this trip" })
    expect(within(dialog).getByRole("status")).toHaveTextContent("Loading sharing…")

    resolve({ trip: makeTrip(), access: "owner" })
    expect(await within(dialog).findByText("Invite people to Lisbon Long Weekend.")).toBeInTheDocument()
    expect(mockGetTrip).toHaveBeenCalledWith(getToken, "lisbon", { timeoutMs: READ_TIMEOUT_MS })
    expect(within(dialog).getByText("Only you so far. Copy the link above to invite someone.")).toBeInTheDocument()
  })

  it("lays the sheet out from what the caller knows while the read is on its way", async () => {
    let resolve: (value: { trip: Trip; access: TripAccess }) => void = () => {}
    mockGetTrip.mockReturnValue(new Promise((r) => (resolve = r)))
    render(
      <ShareDialog
        open
        tripId="lisbon"
        getToken={getToken}
        viewerId="u1"
        known={{ name: "Lisbon Long Weekend", access: "owner", people: 0 }}
        onClose={onClose}
      />,
    )
    const dialog = await screen.findByRole("dialog", { name: "Share this trip" })
    // The owner's controls are in place, and off, before the trip answers.
    expect(within(dialog).getByText("Loading sharing…")).toHaveAttribute("role", "status")
    expect(within(dialog).getByText("Invite people to Lisbon Long Weekend.")).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "Copy invite link" })).toBeDisabled()
    expect(within(dialog).getByRole("radio", { name: "Can view" })).toBeDisabled()

    resolve({ trip: makeTrip(), access: "owner" })
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Copy invite link" })).toBeEnabled())
  })

  it("shows an error when sharing can't be loaded", async () => {
    mockGetTrip.mockRejectedValue(new Error("HTTP 500"))
    render(<ShareDialog open tripId="lisbon" getToken={getToken} viewerId="u1" onClose={onClose} />)
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load sharing for this trip. (HTTP 500)")
    expect(screen.queryByRole("button", { name: "Copy invite link" })).toBeNull()
  })

  it("owner: copies a new invite link for the selected role", async () => {
    renderShare(makeTrip(), "owner")
    const copy = await screen.findByRole("button", { name: "Copy invite link" })
    expect(screen.getByRole("radio", { name: "Can view" })).toHaveAttribute("aria-checked", "true")
    // No link exists yet, so there is nothing to show.
    expect(screen.queryByRole("textbox", { name: "Invite link" })).toBeNull()

    fireEvent.click(screen.getByRole("radio", { name: "Can edit" }))
    expect(screen.getByRole("radio", { name: "Can edit" })).toHaveAttribute("aria-checked", "true")
    fireEvent.click(copy)

    expect(await screen.findByRole("button", { name: "Link copied" })).toBeInTheDocument()
    expect(mockCreateInvite).toHaveBeenCalledTimes(1)
    expect(mockCreateInvite).toHaveBeenCalledWith(getToken, "lisbon", "editor")
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith(joinUrl("tok-editor"))
    expect(screen.getByText("Anyone who opens it and signs in joins this trip.")).toBeInTheDocument()
    const link = screen.getByRole("textbox", { name: "Invite link" })
    expect(link).toHaveValue(joinUrl("tok-editor"))
    expect(link).toHaveAttribute("readonly")

    // The link now exists, so copying again does not mint another.
    fireEvent.click(screen.getByRole("button", { name: "Link copied" }))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
    expect(mockCreateInvite).toHaveBeenCalledTimes(1)
  })

  it("owner: the role choice is one tab stop, moved with the arrow keys", async () => {
    renderShare(makeTrip(), "owner")
    await screen.findByRole("button", { name: "Copy invite link" })
    const view = screen.getByRole("radio", { name: "Can view" })
    const edit = screen.getByRole("radio", { name: "Can edit" })
    expect(view).toHaveAttribute("tabindex", "0")
    expect(edit).toHaveAttribute("tabindex", "-1")

    view.focus()
    fireEvent.keyDown(view, { key: "ArrowRight" })
    expect(edit).toHaveAttribute("aria-checked", "true")
    expect(edit).toHaveFocus()
    expect(edit).toHaveAttribute("tabindex", "0")
    expect(view).toHaveAttribute("tabindex", "-1")

    fireEvent.keyDown(edit, { key: "ArrowDown" })
    expect(view).toHaveAttribute("aria-checked", "true")
    expect(view).toHaveFocus()
    fireEvent.keyDown(view, { key: "End" })
    expect(edit).toHaveFocus()
    fireEvent.keyDown(edit, { key: "Home" })
    expect(view).toHaveAttribute("aria-checked", "true")
  })

  it("owner: reuses an existing invite for that role", async () => {
    const trip = makeTrip({ invites: [{ token: "existing-view", role: "viewer", createdAt: "2026-05-01T00:00:00Z" }] })
    renderShare(trip, "owner")

    expect(await screen.findByRole("textbox", { name: "Invite link" })).toHaveValue(joinUrl("existing-view"))
    fireEvent.click(screen.getByRole("button", { name: "Copy invite link" }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(joinUrl("existing-view")))
    expect(mockCreateInvite).not.toHaveBeenCalled()

    // The other role has no link yet, so that one is created.
    fireEvent.click(screen.getByRole("radio", { name: "Can edit" }))
    expect(screen.queryByRole("button", { name: "Turn off link" })).toBeNull()
    expect(screen.queryByRole("textbox", { name: "Invite link" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Copy invite link" }))
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(joinUrl("tok-editor")))
    expect(mockCreateInvite).toHaveBeenCalledWith(getToken, "lisbon", "editor")
  })

  it("owner: turns off an existing link", async () => {
    const trip = makeTrip({ invites: [{ token: "existing-view", role: "viewer", createdAt: "2026-05-01T00:00:00Z" }] })
    renderShare(trip, "owner")

    fireEvent.click(await screen.findByRole("button", { name: "Turn off link" }))
    await waitFor(() => expect(mockRevokeInvite).toHaveBeenCalledWith(getToken, "lisbon", "existing-view"))
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Invite link" })).toBeNull())
    expect(screen.queryByRole("button", { name: "Turn off link" })).toBeNull()
    expect(screen.getByRole("button", { name: "Copy invite link" })).toBeEnabled()
  })

  it("owner: a link replaced since the dialog opened is not reported as turned off", async () => {
    const stale = { token: "old-edit", role: "editor" as const, createdAt: "2026-05-01T00:00:00Z" }
    const fresh = { token: "new-edit", role: "editor" as const, createdAt: "2026-06-01T00:00:00Z" }
    mockRevokeInvite.mockRejectedValue(
      new InviteChangedError({ message: "This link was replaced since you opened Share.", trip: makeTrip({ invites: [fresh] }) }),
    )
    renderShare(makeTrip({ invites: [stale] }), "owner")
    fireEvent.click(await screen.findByRole("radio", { name: "Can edit" }))
    fireEvent.click(screen.getByRole("button", { name: "Turn off link" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("it was not turned off. The link shown now is still on.")
    expect(screen.getByRole("textbox", { name: "Invite link" })).toHaveValue(joinUrl("new-edit"))
    expect(screen.getByRole("button", { name: "Turn off link" })).toBeEnabled()
  })

  it("owner: a link already off elsewhere just shows as off", async () => {
    const stale = { token: "old-view", role: "viewer" as const, createdAt: "2026-05-01T00:00:00Z" }
    mockRevokeInvite.mockRejectedValue(
      new InviteChangedError({ message: "This link was replaced since you opened Share.", trip: makeTrip({ invites: [] }) }),
    )
    renderShare(makeTrip({ invites: [stale] }), "owner")
    fireEvent.click(await screen.findByRole("button", { name: "Turn off link" }))

    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Invite link" })).toBeNull())
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("owner: keeps the new invite and says so when the browser blocks copying", async () => {
    writeText.mockRejectedValue(new Error("NotAllowedError"))
    renderShare(makeTrip(), "owner")

    fireEvent.click(await screen.findByRole("button", { name: "Copy invite link" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("Your browser blocked copying. Select the link above and copy it yourself.")
    expect(mockCreateInvite).toHaveBeenCalledTimes(1)
    // The link is still there to select by hand, and is not reported as copied.
    expect(screen.getByRole("textbox", { name: "Invite link" })).toHaveValue(joinUrl("tok-viewer"))
    expect(screen.queryByRole("button", { name: "Link copied" })).toBeNull()
    expect(screen.queryByText("Anyone who opens it and signs in joins this trip.")).toBeNull()

    // Trying again reuses the invite rather than minting a second one.
    writeText.mockResolvedValue(undefined)
    fireEvent.click(screen.getByRole("button", { name: "Copy invite link" }))
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeInTheDocument()
    expect(mockCreateInvite).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("owner: changes a guest's role", async () => {
    const trip = makeTrip({ collaborators: [mina, joon] })
    mockSetRole.mockImplementation(async (_t: unknown, _id: string, userId: string, role: "viewer" | "editor") => ({
      ...trip,
      collaborators: trip.collaborators.map((c) => (c.userId === userId ? { ...c, role } : c)),
    }))
    renderShare(trip, "owner")

    const select = await screen.findByRole("combobox", { name: "Role for Mina" })
    expect(select).toHaveTextContent("Can view")
    expect(screen.getByRole("combobox", { name: "Role for guest 2" })).toHaveTextContent("Can edit")

    pickOption(select, "Can edit")
    await waitFor(() => expect(mockSetRole).toHaveBeenCalledTimes(1))
    expect(mockSetRole).toHaveBeenCalledWith(getToken, "lisbon", "u2", "editor")
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Role for Mina" })).toHaveTextContent("Can edit"))
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ collaborators: [{ ...mina, role: "editor" }, joon] }))
  })

  it("owner: removes a guest", async () => {
    const trip = makeTrip({ collaborators: [mina, joon] })
    mockRemove.mockResolvedValue({ ...trip, collaborators: [joon] })
    renderShare(trip, "owner")

    fireEvent.click(await screen.findByRole("button", { name: "Remove Mina" }))
    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith(getToken, "lisbon", "u2"))
    await waitFor(() => expect(screen.queryByText("Mina")).toBeNull())
    expect(screen.getByText("Guest 1")).toBeInTheDocument()
  })

  it("owner: keeps the invite links after a collaborator save", async () => {
    const invite = { token: "existing-view", role: "viewer" as const, createdAt: "2026-05-01T00:00:00Z" }
    const trip = makeTrip({ collaborators: [mina], invites: [invite] })
    // An answer without invites (an older server) keeps the links shown.
    mockRemove.mockResolvedValue(makeTrip({ collaborators: [] }))
    renderShare(trip, "owner")

    fireEvent.click(await screen.findByRole("button", { name: "Remove Mina" }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ collaborators: [], invites: [invite] })))
    expect(screen.getByRole("button", { name: "Turn off link" })).toBeInTheDocument()
  })

  it("owner: shows the new link once removing someone has replaced the old one", async () => {
    const old = { token: "existing-view", role: "viewer" as const, createdAt: "2026-05-01T00:00:00Z" }
    const fresh = { token: "fresh-view", role: "viewer" as const, createdAt: "2026-06-02T00:00:00Z" }
    const trip = makeTrip({ collaborators: [mina], invites: [old] })
    mockRemove.mockResolvedValue(makeTrip({ collaborators: [], invites: [fresh] }))
    renderShare(trip, "owner")
    fireEvent.click(await screen.findByRole("button", { name: "Copy invite link" }))
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Remove Mina" }))
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Invite link" })).toHaveValue(joinUrl("fresh-view")))
    // The link on the clipboard is the old one.
    expect(screen.getByRole("button", { name: "Copy invite link" })).toBeInTheDocument()
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ invites: [fresh] }))
  })

  it("shows what went wrong when a change fails", async () => {
    mockRemove.mockRejectedValue(new Error("HTTP 500"))
    renderShare(makeTrip({ collaborators: [mina] }), "owner")

    fireEvent.click(await screen.findByRole("button", { name: "Remove Mina" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn’t go through. (HTTP 500)")
    expect(screen.getByText("Mina")).toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it("owner: a change to someone removed elsewhere never sends the old list, and shows the list as it is now", async () => {
    const opened = makeTrip({ collaborators: [mina, joon] })
    renderShare(opened, "owner")
    const select = await screen.findByRole("combobox", { name: "Role for Mina" })
    // Another device removed Mina after this dialog read the list.
    mockSetRole.mockRejectedValue(new Error("collaborator_not_found"))
    mockGetTrip.mockResolvedValue({ trip: makeTrip({ collaborators: [joon] }), access: "owner" })

    pickOption(select, "Can edit")
    expect(await screen.findByRole("alert")).toHaveTextContent("collaborator_not_found")
    expect(mockSetRole).toHaveBeenCalledWith(getToken, "lisbon", "u2", "editor")
    await waitFor(() => expect(screen.queryByText("Mina")).toBeNull())
    expect(onChanged).not.toHaveBeenCalled()
  })

  it("a first read that never answers gives up at the read deadline instead of loading for ever", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      // The read stalls, failing only at the deadline it was given.
      mockGetTrip.mockImplementation(
        (_t: unknown, _id: string, options?: { timeoutMs?: number }) =>
          new Promise((_, reject) => {
            if (options?.timeoutMs !== undefined) setTimeout(() => reject(new Error("Couldn’t reach the server.")), options.timeoutMs)
          }),
      )
      render(<ShareDialog tripId="lisbon" open onClose={vi.fn()} getToken={getToken} viewerId="u1" />)
      expect(screen.getByRole("status")).toHaveTextContent("Loading sharing…")

      await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS)
      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load sharing for this trip. (Couldn’t reach the server.)")
    } finally {
      vi.useRealTimers()
    }
  })

  it("owner: a re-read that never answers gives up at the read deadline, then shows what went wrong", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderShare(makeTrip({ collaborators: [mina, joon] }), "owner")
      const remove = await screen.findByRole("button", { name: "Remove Mina" })
      mockRemove.mockRejectedValue(new Error("HTTP 500"))
      // The read stalls, failing only at the deadline it was given.
      mockGetTrip.mockImplementation(
        (_t: unknown, _id: string, options?: { timeoutMs?: number }) =>
          new Promise((_, reject) => {
            if (options?.timeoutMs !== undefined) setTimeout(() => reject(new Error("Couldn’t reach the server.")), options.timeoutMs)
          }),
      )

      fireEvent.click(remove)
      await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS)
      expect(await screen.findByRole("alert")).toHaveTextContent("That didn’t go through. (HTTP 500)")
      expect(screen.getByRole("button", { name: "Remove Mina" })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it("guest: sees no invite controls and can leave", async () => {
    renderShare(makeTrip({ collaborators: [mina, joon] }), "edit", "u3")

    const leave = await screen.findByRole("button", { name: "Leave this trip" })
    expect(screen.queryByRole("button", { name: "Copy invite link" })).toBeNull()
    expect(screen.queryByRole("radiogroup")).toBeNull()
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull()
    // Roles are read-only labels; the viewer's own row says "You".
    const people = within(screen.getByRole("region", { name: "People on this trip" }))
    expect(people.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Trip ownerOwner", "MMinaCan view", "YouCan edit"])

    fireEvent.click(leave)
    await waitFor(() => expect(mockLeaveTrip).toHaveBeenCalledWith(getToken, "lisbon"))
    await waitFor(() => expect(onLeft).toHaveBeenCalledTimes(1))
    expect(mockCreateInvite).not.toHaveBeenCalled()
    expect(mockSetRole).not.toHaveBeenCalled()
    expect(mockRemove).not.toHaveBeenCalled()
  })

  it("owner: locks the role while a link is being made, so the label matches the clipboard", async () => {
    let mint: (invite: { token: string; role: "editor"; createdAt: string }) => void = () => {}
    mockCreateInvite.mockReturnValue(new Promise((resolve) => (mint = resolve)))
    renderShare(makeTrip(), "owner")
    const copy = await screen.findByRole("button", { name: "Copy invite link" })
    fireEvent.click(screen.getByRole("radio", { name: "Can edit" }))
    fireEvent.click(copy)

    await waitFor(() => expect(mockCreateInvite).toHaveBeenCalledTimes(1))
    expect(screen.getByRole("radio", { name: "Can view" })).toBeDisabled()
    expect(screen.getByRole("radio", { name: "Can edit" })).toBeDisabled()

    mint({ token: "tok-editor", role: "editor", createdAt: "2026-06-01T00:00:00Z" })
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith(joinUrl("tok-editor"))

    // "Copied" belongs to the edit link only.
    fireEvent.click(screen.getByRole("radio", { name: "Can view" }))
    expect(screen.getByRole("button", { name: "Copy invite link" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("radio", { name: "Can edit" }))
    expect(screen.getByRole("button", { name: "Link copied" })).toBeInTheDocument()
  })

  it("owner: turning a link off stops saying it was copied", async () => {
    const trip = makeTrip({ invites: [{ token: "existing-view", role: "viewer", createdAt: "2026-05-01T00:00:00Z" }] })
    renderShare(trip, "owner")
    fireEvent.click(await screen.findByRole("button", { name: "Copy invite link" }))
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Turn off link" }))
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Invite link" })).toBeNull())
    expect(screen.getByRole("button", { name: "Copy invite link" })).toBeInTheDocument()
    expect(screen.queryByText("Anyone who opens it and signs in joins this trip.")).toBeNull()
  })
})
