import { createContext, useContext, useLayoutEffect, useMemo, useRef } from "react"
import type { Command } from "./commands"
import { commandsSignature, type CommandRegistry } from "./registry"

// What screens use to reach the palette CommandProvider (CommandContext.tsx)
// mounts: register their commands, or open it.

export interface CommandPaletteControls {
  /** The palette is showing. */
  open: boolean
  setOpen: (open: boolean) => void
  /** Show the keyboard shortcuts sheet (closing the palette if it is open). */
  openShortcuts: () => void
}

export const RegistryContext = createContext<CommandRegistry | null>(null)
export const ControlsContext = createContext<CommandPaletteControls | null>(null)
const NO_PALETTE: CommandPaletteControls = { open: false, setOpen: () => {}, openShortcuts: () => {} }

/**
 * Offer `commands` in the palette while the calling component is mounted.
 * `source` names the set ("trip", "trips"); a later set under the same name
 * replaces it. Pass a fresh array each render if that is easiest: the
 * palette re-renders only when a title, subtitle, group, shortcut, keyword or
 * disabled flag changes, and always runs the newest `run`. A no-op outside a
 * CommandProvider.
 */
export function useRegisterCommands(source: string, commands: readonly Command[]): void {
  const registry = useContext(RegistryContext)
  const latest = useRef(commands)
  // Callers that memoise their list (the workspace does) skip the string build too.
  const signature = useMemo(() => commandsSignature(commands), [commands])
  useLayoutEffect(() => {
    latest.current = commands
  })
  useLayoutEffect(() => registry?.register(source, latest), [registry, source])
  useLayoutEffect(() => {
    registry?.changed()
  }, [registry, signature])
}

/** Open or close the palette, or show the shortcuts sheet. Inert outside a CommandProvider. */
export function useCommandPalette(): CommandPaletteControls {
  return useContext(ControlsContext) ?? NO_PALETTE
}
