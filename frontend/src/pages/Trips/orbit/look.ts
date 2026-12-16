import { useSyncExternalStore } from "react"

export type Look = "atlas" | "orbit"
export const chapterNumber = { dream: "I", plan: "II", go: "III", relive: "IV" }
export type Chapter = keyof typeof chapterNumber

const ORBIT = "trips-orbit"
const LOOK_EVENT = "trips:look"
let temporary: Look | undefined

export function readLook(): Look {
  if (temporary) return temporary
  try {
    return localStorage.getItem(ORBIT) === "on" ? "orbit" : "atlas"
  } catch {
    return "atlas"
  }
}

export function applyLook(look: Look): void {
  if (typeof document === "undefined") return
  if (look === "atlas") clearLook()
  else {
    window.__loadFonts?.("orbit")
    document.documentElement.dataset.tripsLook = look
  }
}

export function clearLook(): void {
  if (typeof document !== "undefined") delete document.documentElement.dataset.tripsLook
}

export function chooseLook(look: Look): void {
  try {
    if (look === "orbit") localStorage.setItem(ORBIT, "on")
    else localStorage.removeItem(ORBIT)
    temporary = undefined
  } catch {
    temporary = look
  }
  applyLook(look)
  window.dispatchEvent(new CustomEvent<Look>(LOOK_EVENT, { detail: look }))
}

export function leaveOrbit() {
  chooseLook("atlas")
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === ORBIT || event.key === null) {
      temporary = undefined
      onChange()
    }
  }
  window.addEventListener(LOOK_EVENT, onChange)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(LOOK_EVENT, onChange)
    window.removeEventListener("storage", onStorage)
  }
}

export function useLook(): Look {
  return useSyncExternalStore(subscribe, readLook, () => "atlas")
}
