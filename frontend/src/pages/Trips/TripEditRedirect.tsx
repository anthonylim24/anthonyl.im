import { Navigate, useLocation, useParams } from "react-router-dom"

/** `/trips/:id/edit` and `/trips/:id/places` fold into the trip page, keeping hash + query. */
export function TripEditRedirect() {
  const { tripId } = useParams<{ tripId: string }>()
  const { hash, search } = useLocation()
  return <Navigate to={`/trips/${tripId ?? ""}${search}${hash}`} replace />
}
