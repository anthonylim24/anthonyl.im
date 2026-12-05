// Put text on the clipboard: the Clipboard API, else a selected hidden
// textarea and `execCommand`. Call it from a click, before any await:
// both paths need the click's user activation.

export type CopyResult = "copied" | "failed"

function execCopy(): boolean {
  try {
    return document.execCommand("copy")
  } catch {
    // Some browsers throw instead of returning false: same answer.
    return false
  }
}

/**
 * The pre-Clipboard-API path: select a hidden textarea and ask the document
 * to copy. Hands focus back to wherever it was, so the person keeps their place.
 */
function copyWithSelection(text: string): CopyResult {
  const area = document.createElement("textarea")
  area.value = text
  area.setAttribute("readonly", "")
  area.setAttribute("aria-hidden", "true")
  area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none"
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  document.body.append(area)
  area.select()
  const copied = execCopy()
  area.remove()
  previous?.focus({ preventScroll: true })
  return copied ? "copied" : "failed"
}

export async function copyText(text: string): Promise<CopyResult> {
  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text)
      return "copied"
    } catch {
      // No permission, or the document lost focus: the selection path can still work.
    }
  }
  return copyWithSelection(text)
}
