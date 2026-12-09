import { routerBasename } from "@/lib/routerBasename"

/** The link a share invite is sent as: `/trips/join/<token>` under the app's base path. */
export function inviteUrl(token: string): string {
  return `${window.location.origin}${routerBasename() ?? ""}/trips/join/${token}`
}
