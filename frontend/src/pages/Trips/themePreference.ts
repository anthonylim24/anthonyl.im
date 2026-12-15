// Theme persistence shared by the Trips layout and its theme toggle.

import { readLook } from "./orbit/look"
import { syncThemeColor } from "@/lib/themeColor"

// Named for the retired Korea app, which first stored it. Renaming it would
// drop every saved choice, and index.html's boot script reads it too.
const themeKey = () => readLook() === "orbit" ? "trips-orbit-theme" : "korea-theme"
export type Theme = "light" | "dark" | "system"

export function getInitialTheme(): Theme {
  if (typeof window === "undefined") return "system"
  try {
    const stored = window.localStorage.getItem(themeKey())
    if (stored === "light" || stored === "dark" || stored === "system") return stored
  } catch {
    // Storage is optional.
  }
  return readLook() === "orbit" ? "dark" : "system"
}

export function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return
  const root = document.documentElement
  const effective =
    theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme
  root.classList.toggle("dark", effective === "dark")
  syncThemeColor(effective, readLook() === "orbit" ? { dark: "#101114", light: "#f6f0e2" } : undefined)
}

/** Fired on `window` with the chosen `Theme` when something other than the
 *  ThemeToggle (the Trips command palette) changes the theme. */
export const THEME_EVENT = "trips:theme"

export function persistTheme(theme: Theme) {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(themeKey(), theme)
  } catch {
    // The theme can still change for this session.
  }
}
