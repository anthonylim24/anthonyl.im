import { Schema } from "effect"
import type { Trip } from "./types"

// The ways the server turns a write away, as errors of their own. They live
// apart from `tripsApi.ts` so tests that stub the API still see them.

/**
 * A PATCH carried `baseUpdatedAt` and someone else had written the trip
 * since: the server wrote nothing and answered 409 with its own copy.
 */
export class TripConflictError extends Schema.TaggedError<TripConflictError>()("TripConflictError", {
  message: Schema.String,
  /** The server's current trip. Not decoded: `Trip` is an evolving document. */
  trip: Schema.Unknown,
}) {}

export const isTripConflict = (err: unknown): err is TripConflictError & { trip: Trip } =>
  err instanceof TripConflictError

/**
 * The server can't store this change (a 400 from its schema, or a link
 * name someone else has). `message` says what to fix, in the traveller's
 * words; sending the same trip again would fail the same way.
 */
export class TripRefusedError extends Schema.TaggedError<TripRefusedError>()("TripRefusedError", {
  message: Schema.String,
}) {}

export const isTripRefused = (err: unknown): err is TripRefusedError => err instanceof TripRefusedError

/**
 * `/generate` would not start a draft: one is already being written for the
 * trip, or the traveller asked for too many in a short time. Nothing on the
 * trip changed; `message` says so in the traveller's words.
 */
export class DraftRefusedError extends Schema.TaggedError<DraftRefusedError>()("DraftRefusedError", {
  message: Schema.String,
}) {}

export const isDraftRefused = (err: unknown): err is DraftRefusedError => err instanceof DraftRefusedError

/** Joining by invite link found the trip at its limit of people. `message` is the server's words. */
export class TripFullError extends Schema.TaggedError<TripFullError>()("TripFullError", {
  message: Schema.String,
}) {}

/**
 * A link was turned off with a token the server no longer has: it was
 * replaced since the dialog loaded. Nothing changed; `trip` is the owner's
 * current copy, with the links as they are now.
 */
export class InviteChangedError extends Schema.TaggedError<InviteChangedError>()("InviteChangedError", {
  message: Schema.String,
  /** The server's current trip. Not decoded: `Trip` is an evolving document. */
  trip: Schema.Unknown,
}) {}

export const isInviteChanged = (err: unknown): err is InviteChangedError & { trip: Trip } =>
  err instanceof InviteChangedError
