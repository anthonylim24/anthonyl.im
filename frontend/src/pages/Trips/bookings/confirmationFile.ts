import PostalMime from "postal-mime"
import { Parser } from "htmlparser2"

// Parse text tokens only. Never mount email HTML or load remote images.
export function visibleText(html: string) {
  const chunks: string[] = []
  const omit = new Set(["head", "style", "script", "template", "noscript", "svg", "iframe"])
  const breaks = new Set(["br", "p", "tr", "div", "li", "h1", "h2", "h3"])
  let hidden = 0
  const parser = new Parser({
    onopentag(name) {
      if (omit.has(name)) hidden++
      if (!hidden && breaks.has(name)) chunks.push("\n")
    },
    onclosetag(name) {
      if (omit.has(name)) hidden = Math.max(0, hidden - 1)
      if (!hidden && (name === "td" || name === "th")) chunks.push(" ")
      if (!hidden && breaks.has(name)) chunks.push("\n")
    },
    ontext(value) {
      if (!hidden) chunks.push(value)
    },
  })
  parser.end(html)
  return chunks.join("").replace(/[ \t\u00a0]+/g," ").replace(/\n[ \n]+/g,"\n").trim()
}

export async function confirmationText(data: ArrayBuffer, email: boolean) {
  if (!email) return new TextDecoder("utf-8",{fatal:true}).decode(data).trim()
  const parsed = await PostalMime.parse(data, {
    forceRfc822Attachments: true, maxHeadersSize: 128 * 1024, maxPartCount: 128, maxNestingDepth: 16,
  })
  const body = parsed.text?.trim() || visibleText(parsed.html ?? "")
  return body ? [parsed.subject?.trim(),body].filter(Boolean).join("\n\n") : ""
}
