import { HttpStatusError, errorMessage } from "../../effect/errors"
import { TripFullError } from "./tripConflict"

/**
 * Why joining by invite link failed. `dead`: the server says the link is not
 * (or no longer) an invite, so trying again cannot help. `full`: the trip has
 * no room; only its owner can change that. `retry`: there was no clear answer
 * (offline, a timeout, a server error), so it may well work.
 */
export type JoinFailure = { kind: "dead" } | { kind: "full"; detail: string } | { kind: "retry"; detail: string }

export function joinFailure(err: unknown): JoinFailure {
  const message = errorMessage(err)
  if (err instanceof TripFullError) return { kind: "full", detail: message }
  if (/invite_not_found/i.test(message)) return { kind: "dead" }
  if (err instanceof HttpStatusError && (err.status === 400 || err.status === 404 || err.status === 410)) return { kind: "dead" }
  return { kind: "retry", detail: message }
}
