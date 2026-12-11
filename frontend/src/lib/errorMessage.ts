/** Display string for any thrown value — TaggedError, Error, or unknown. */
export function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === "object" && err !== null && "message" in err) {
    const message = (err as { message: unknown }).message
    if (typeof message === "string" && message.length > 0) return message
  }
  return String(err)
}
