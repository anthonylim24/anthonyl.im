import { importWithRetry } from "@/lib/lazyRetry"
import { MAX_PASTE_CHARS } from "../../bookings/bookingsApi"
import type { GmailMessage, GmailPart } from "./gmail"

const header = (part: GmailPart, name: string) =>
  part.headers?.find(h => h.name.toLowerCase() === name)?.value ?? ""

/** Decode only inline text. Neither images nor attachment IDs are followed. */
export async function extractMessage(message: GmailMessage): Promise<string> {
  const root = message.payload
  if (!root) throw new Error("Missing message")
  let remaining = 4 * 1024 * 1024
  let parts = 128
  async function body(part: GmailPart, depth: number): Promise<string> {
    if (--parts < 0 || depth > 16) throw new Error("Message too complex")
    if (part.filename || part.body?.attachmentId || /^\s*attachment/i.test(header(part,"content-disposition"))) return ""
    const mime = part.mimeType?.toLowerCase()
    if (mime?.startsWith("multipart/")) {
      const sections: string[] = []
      const alternative = mime === "multipart/alternative"
      const children = [...(part.parts ?? [])]
      if (alternative) children.sort((a,b) => Number(b.mimeType === "text/plain") - Number(a.mimeType === "text/plain"))
      for (const child of children) {
        const text = await body(child,depth+1)
        if (text && alternative) return text
        if (text) sections.push(text)
      }
      return sections.join("\n\n")
    }
    const data = part.body?.data
    if (!data || (mime !== "text/plain" && mime !== "text/html")) return ""
    remaining -= data.length
    if (remaining < 0) throw new Error("Message too large")
    const raw = atob(data.replace(/-/g,"+").replace(/_/g,"/"))
    const charset = /charset\s*=\s*["']?([\w.-]+)/i.exec(header(part,"content-type"))?.[1]
    const text = new TextDecoder(charset, { fatal: true }).decode(Uint8Array.from(raw,c=>c.charCodeAt(0))).trim()
    if (mime === "text/plain") return text
    const { visibleText } = await importWithRetry(() => import("../../bookings/confirmationFile"))
    return visibleText(text)
  }
  const content = await body(root,0)
  const text = [header(root,"subject").trim(), content].filter(Boolean).join("\n\n")
  if (!content || text.includes("\0") || text.length > MAX_PASTE_CHARS) throw new Error("Cannot import message")
  return text
}
