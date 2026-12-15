// Compile-time check that the frontend mirror of the trip document
// (frontend/src/pages/Trips/types.ts) and the server model describe the same
// shapes. The frontend file imports nothing, so the server's type check can
// read it without pulling in frontend packages. A field added on one side and
// not the other fails `bun run typecheck:server`.
import type * as Client from "../../../frontend/src/pages/Trips/types"
import type * as Server from "./types"

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Assert<T extends true> = T
// The server models a run as a union by status; the client keeps one loose
// shape. Every server run must still fit what the client reads.
type Fits<A, B> = [A] extends [B] ? true : false

export type TripTypeParity = [
  Assert<Same<Client.TripStatus, Server.TripStatus>>,
  Assert<Same<Client.CollaboratorRole, Server.CollaboratorRole>>,
  Assert<Same<Client.LocationSource, Server.LocationSource>>,
  Assert<Same<Client.ConfidenceLevel, Server.ConfidenceLevel>>,
  Assert<Same<Client.ItemKind, Server.ItemKind>>,
  Assert<Same<Client.ItemTheme, Server.ItemTheme>>,
  Assert<Same<Client.ItemStatus, Server.ItemStatus>>,
  Assert<Same<Client.StopIntent, Server.StopIntent>>,
  Assert<Same<Client.TripAccent, Server.TripAccent>>,
  Assert<Same<Client.ExpenseCategory, Server.ExpenseCategory>>,
  Assert<Same<Client.ChecklistGroup, Server.ChecklistGroup>>,
  Assert<Same<Client.SuggestionKind, Server.SuggestionKind>>,
  Assert<Same<Client.EnhancementOutcome, Server.EnhancementOutcome>>,
  Assert<Same<Client.TripCollaborator, Server.TripCollaborator>>,
  Assert<Same<Client.TripInvite, Server.TripInvite>>,
  Assert<Same<Client.TripCenter, Server.TripCenter>>,
  Assert<Same<Client.TripLocation, Server.TripLocation>>,
  Assert<Same<Client.Money, Server.Money>>,
  Assert<Same<Client.ItineraryItem, Server.ItineraryItem>>,
  Assert<Same<Client.DayCallout, Server.DayCallout>>,
  Assert<Same<Client.DayWeather, Server.DayWeather>>,
  Assert<Same<Client.TripDay, Server.TripDay>>,
  Assert<Same<Client.TripAppearance, Server.TripAppearance>>,
  Assert<Same<Client.TripPerson, Server.TripPerson>>,
  Assert<Same<Client.TripExpense, Server.TripExpense>>,
  Assert<Same<Client.TripBudget, Server.TripBudget>>,
  Assert<Same<Client.ChecklistItem, Server.ChecklistItem>>,
  Assert<Same<Client.Trip, Server.Trip>>,
  Assert<Same<Client.EnhancementSuggestion, Server.EnhancementSuggestion>>,
  Assert<Same<Client.RunQueueInfo, Server.RunQueueInfo>>,
  Assert<Same<Client.TripAccess, Server.TripAccess>>,
  Assert<Fits<Server.EnhancementRun, Client.EnhancementRun>>,
]
