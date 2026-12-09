/** `/:tripId` matches first, so unknown ids never hit the splat 404. */
export function isMissingTripError(message: string): boolean {
  return /trip not found|forbidden|HTTP 40[34]/i.test(message)
}
