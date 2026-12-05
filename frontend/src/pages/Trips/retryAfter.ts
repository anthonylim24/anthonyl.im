/** The wait a 429's `Retry-After` asks for, in seconds; null when it is missing or not a count of seconds. */
export function retryAfterSeconds(res: Response): number | null {
  const raw = res.headers.get("Retry-After")?.trim()
  return raw && /^\d+$/.test(raw) ? Number(raw) : null
}

/** When to try again, for a sentence that ends "Try again …". Rounded up, so it is never too soon. */
export function retryIn(seconds: number | null): string {
  if (seconds === null) return "in a few minutes"
  if (seconds < 60) return "in under a minute"
  const minutes = Math.ceil(seconds / 60)
  return minutes === 1 ? "in a minute" : `in ${minutes} minutes`
}
