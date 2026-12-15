import { createContext, useContext } from "react"
import { watchTrail } from "./capture"
import { historyStore } from "./storage"
import type { Fix } from "./track"


interface Snapshot {
  status: "stopped" | "recording" | "paused"
  points: Fix[]
  ready: boolean
  pending: boolean
  message: string
}

export function createTrail(key: string) {
  let state: Snapshot = { status: "stopped", points: [], ready: false, pending: false, message: "" }
  const listeners = new Set<() => void>()
  let release: (() => void) | undefined
  let queue = Promise.resolve()
  let serial = 0

  function set(patch: Partial<Snapshot>) {
    state = { ...state, ...patch }
    listeners.forEach(listener => listener())
  }

  function halt(message: string, status: Snapshot["status"] = "paused") {
    release?.()
    release = undefined
    set({ status, message })
  }

  function store(action?: Fix | "clear") {
    const number = ++serial
    set({ pending: true })
    queue = queue.then(async () => {
      try {
        const points = await historyStore(key, action)
        if (number !== serial) return
        const cleared = action === "clear" ? { message: "History cleared from this browser." } : {}
        set({ points, pending: false, ready: true, ...cleared })
      } catch {
        if (number !== serial) return
        halt("Couldn’t access history in this browser. Check storage permissions and retry.", "stopped")
        set({ pending: false, ready: false })
      }
    })
    return queue
  }

  return {
    key,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    snapshot: () => state,
    load: () => store(),
    start() {
      if (release || !state.ready || state.pending) return
      try {
        release = watchTrail(point => {
          set({ message: "" })
          void store(point)
        }, halt, message => set({ message }))
        set({ status: "recording", message: "Waiting for a GPS fix…" })
      } catch {
        halt("Location is unavailable here. Use a secure window and check your browser settings.", "stopped")
      }
    },
    pause: () => halt("Recording paused."),
    stop: () => { if (state.status !== "stopped") halt("Recording stopped.", "stopped") },
    clear() {
      halt("Clearing…", "stopped")
      return store("clear")
    },
  }
}

export type Trail = ReturnType<typeof createTrail>
export const TrailContext = createContext<Trail | null>(null)
export const useTrail = () => useContext(TrailContext)
