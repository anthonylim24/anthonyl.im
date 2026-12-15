// This client only asks for Gmail read access. No auth code, refresh token or
// app-server session is involved. Never log, persist or put a token in a URL.
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly"
type TokenResponse = { access_token?: string; expires_in?: number | string; scope?: string; error?: string }

export interface Identity {
  initTokenClient(config: {
    client_id: string
    scope: string
    include_granted_scopes: false
    prompt: "select_account"
    callback: (response: TokenResponse) => void
    error_callback: (error: { type?: string }) => void
  }): { requestAccessToken(): void }
  revoke(token: string, callback: (response: { successful?: boolean }) => void): void
}

export interface Grant { token: string; expires: number }

function identity() {
  return (window as Window & { google?: { accounts?: { oauth2?: Identity } } }).google?.accounts?.oauth2
}

let loading: Promise<Identity> | undefined
export function loadIdentity(): Promise<Identity> {
  const current = identity()
  if (current) return Promise.resolve(current)
  if (loading) return loading
  loading = new Promise<Identity>((resolve,reject) => {
    const script = document.createElement("script")
    function finish() {
      clearTimeout(timeout)
      script.onload = script.onerror = null
      const sdk = identity()
      if (sdk) resolve(sdk)
      else {
        script.remove()
        reject(new Error("Google sign-in unavailable"))
      }
    }
    const timeout = setTimeout(finish, 12_000)
    script.async = true
    script.src = "https://accounts.google.com/gsi/client"
    script.referrerPolicy = "strict-origin"
    script.onload = script.onerror = finish
    document.head.appendChild(script)
  }).finally(() => { loading = undefined })
  return loading
}

export function authorize(sdk: Identity, clientId: string): Promise<Grant> {
  return new Promise((resolve, reject) => {
    // Call the popup synchronously inside the user's click, even on Safari.
    const timeout = setTimeout(() => fail("Google didn’t respond. Please try again."), 180_000)
    function fail(message: string) {
      clearTimeout(timeout)
      reject(new Error(message))
    }
    try {
      sdk.initTokenClient({
        client_id: clientId, scope: GMAIL_SCOPE, include_granted_scopes: false, prompt: "select_account",
        callback: response => {
          const seconds = Number(response.expires_in)
          if (response.error || !response.access_token || !response.scope?.split(/\s+/).includes(GMAIL_SCOPE) ||
              !Number.isFinite(seconds) || seconds <= 0) {
            fail("Gmail read access wasn’t granted. You can still paste a confirmation.")
            return
          }
          clearTimeout(timeout)
          resolve({ token: response.access_token, expires: Date.now() + Math.min(seconds, 3600) * 1000 })
        },
        error_callback: e => fail(e.type === "popup_closed" ? "Google sign-in closed." : "Allow pop-ups for Trips, then try again."),
      }).requestAccessToken()
    } catch {
      fail("Google sign-in unavailable. Try again later.")
    }
  })
}

export function revoke(sdk: Identity, token: string): Promise<boolean> {
  return new Promise(resolve => {
    const timeout = setTimeout(() => resolve(false), 10_000)
    try {
      sdk.revoke(token, result => {
        clearTimeout(timeout)
        resolve(result?.successful === true)
      })
    } catch {
      clearTimeout(timeout)
      resolve(false)
    }
  })
}
