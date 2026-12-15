import { useEffect, useRef, useState } from "react"
import { useReloadBlock } from "@/hooks/useReloadBlock"
import { useAuthReady } from "@/lib/safeAuth"
import { type GetToken, travelStyle } from "../tripsApi"
import { readTastes, validStyle } from "./preferences"

type Status = "loading" | "device" | "saved" | "saving" | "unavailable" | "retry" | "uncached"
type Profile = { user: string; choices: string[]; status: Status }

function cache(user: string, choices: string[]) {
  try {
    if (choices.length) localStorage.setItem("orbit-tastes:" + user, JSON.stringify(choices))
    else localStorage.removeItem("orbit-tastes:" + user)
    return true
  } catch {
    return false
  }
}

export function useTravelStyle(user: string | null, token: GetToken, online: boolean) {
  const ready = useAuthReady()
  const [profile, set] = useState<Profile>()
  const seq = useRef(0)
  const [attempt, retry] = useState(0)
  const current = !user || !ready ? null : !online
    ? { user, choices: readTastes(user), status: "device" as const }
    : profile?.user === user ? profile : null
  useReloadBlock("orbit-style", current?.status === "saving")
  useEffect(() => {
    if (!user || !ready || !online) return
    const n = ++seq.current
    const choices = readTastes(user)
    let alive = true
    void travelStyle(token, user).then(response => {
      if (!alive || n !== seq.current) return
      if (!validStyle(response.choices)) set({ user, choices, status: "device" })
      else set({ user, choices: response.choices, status: cache(user, response.choices) ? "saved" : "uncached" })
    }).catch(() => {
      if (alive && n === seq.current) set({ user, choices, status: "unavailable" })
    })
    return () => { alive = false }
  }, [user, ready, online, token, attempt])

  async function save(choices: string[]) {
    if (!user || !current || !validStyle(choices)) return
    const n = ++seq.current
    set({ ...current, status: "saving" })
    try {
      const response = await travelStyle(token, user, choices)
      if (n !== seq.current) return
      if (!validStyle(response.choices)) throw new Error("Invalid style")
      set({ user, choices: response.choices, status: cache(user, response.choices) ? "saved" : "uncached" })
    } catch {
      if (n === seq.current) set({ ...current, status: "retry" })
    }
  }
  return { current, save, refresh: () => retry(i => i + 1) }
}
