import { useAuthStall } from '@/lib/authStall'

/**
 * Watches a sign-in form that has not loaded: reports what is in the way and
 * reloads once everything answers again. Its own chunk, because the probes
 * bring the Effect runtime, which the sign-in route does not otherwise need.
 */
export function StallWatch(): null {
  // Mounted only while the form has not loaded.
  useAuthStall(false, false)
  return null
}
