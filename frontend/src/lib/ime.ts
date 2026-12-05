import type { KeyboardEvent as ReactKeyboardEvent } from "react"

// Typing Korean, Japanese or Chinese goes through an input method: Enter
// confirms the word being composed, not the field. Chrome flags that key
// with `isComposing`; Safari sends it after the composition has ended, with
// keyCode 229 and `isComposing` false, so both are checked.

/** True when this key belongs to an input method's composition. */
export function composing(event: ReactKeyboardEvent | KeyboardEvent): boolean {
  const native = "nativeEvent" in event ? event.nativeEvent : event
  return native.isComposing || native.keyCode === 229
}

/** A form's `onKeyDown`: the Enter that confirms a composed word must not also submit the form. */
export function holdEnterWhileComposing(event: ReactKeyboardEvent): void {
  if (event.key === "Enter" && composing(event)) event.preventDefault()
}
