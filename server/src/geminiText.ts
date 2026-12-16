import { fetchGeminiModel, GEMINI_BASE, GEMINI_MODEL, geminiThinking, isModelUnavailable, type GeminiThinkingLevel } from "./igPlaces/gemini"
import { textFromGeminiParts, type GeminiPart } from "./geminiStream"

// Plain text generation on the app's Gemini model, for the small surfaces
// that are not trip planning: entity blurbs and the homepage chatbot. Both
// keep their previous model as the backup when Gemini is missing or fails.

export interface GeminiTurn {
  role: "user" | "assistant"
  content: string
}

interface GeminiTextArgs {
  apiKey: string
  system: string
  /** Earlier turns, oldest first. The last entry must be the user's message. */
  messages: GeminiTurn[]
  /** A model other than the app's (`GEMINI_MODEL`). If this key cannot use it, the app model answers instead. */
  model?: string
  /** Ask for a JSON object back. */
  json?: boolean
  maxOutputTokens?: number
  thinkingLevel?: GeminiThinkingLevel
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

function requestBody(args: GeminiTextArgs): string {
  const model = args.model ?? GEMINI_MODEL
  return JSON.stringify({
    systemInstruction: { parts: [{ text: args.system }] },
    contents: args.messages.map((turn) => ({
      role: turn.role === "assistant" ? "model" : "user",
      parts: [{ text: turn.content }],
    })),
    generationConfig: {
      maxOutputTokens: args.maxOutputTokens ?? 2048,
      thinkingConfig: geminiThinking(args.thinkingLevel ?? "minimal", model),
      ...(args.json ? { responseMimeType: "application/json" } : {}),
    },
  })
}

const headers = (apiKey: string) => ({ "Content-Type": "application/json", "x-goog-api-key": apiKey })

/** Per-call models this key turned out not to have. */
const unavailable = new Set<string>()
/** Test seam. */
export const resetUnavailableModels = () => unavailable.clear()

/** POST to `method` on the requested model, stepping down to the app model when this key cannot use it. */
async function post(args: GeminiTextArgs, method: string, signal: AbortSignal): Promise<Response> {
  const f = args.fetchImpl ?? fetch
  const init: RequestInit = { method: "POST", headers: headers(args.apiKey), body: requestBody(args), signal }
  const url = (model: string) => `${GEMINI_BASE}/models/${model}:${method}`
  if (args.model && args.model !== GEMINI_MODEL && !unavailable.has(args.model)) {
    const res = await f(url(args.model), init)
    if (res.ok || !(await isModelUnavailable(res))) return res
    await res.text().catch(() => {})
    // Remember it: no doubled round trip on every later call.
    unavailable.add(args.model)
    console.warn(`[gemini] ${args.model} is unavailable to this key; using ${GEMINI_MODEL}`)
  }
  return fetchGeminiModel(f, url(GEMINI_MODEL), init)
}

/** One complete answer. Throws on any failure so the caller can fall back. */
export async function geminiText(args: GeminiTextArgs): Promise<string> {
  const res = await post(args, "generateContent", args.signal ?? AbortSignal.timeout(30_000))
  if (!res.ok) throw new Error(`gemini ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`)
  const body = (await res.json()) as { candidates?: Array<{ finishReason?: string; content?: { parts?: GeminiPart[] } }> }
  // Cut-off JSON is not an answer: let the caller's backup try.
  if (args.json && body.candidates?.[0]?.finishReason === "MAX_TOKENS") throw new Error("gemini answer was cut off at the token limit")
  const text = textFromGeminiParts(body.candidates?.[0]?.content?.parts)
  if (!text) throw new Error("gemini returned an empty response")
  return text
}

/**
 * The answer as it is written. Resolves once the stream is open (so a
 * failure to start can fall back to another model) and then yields text.
 */
export async function geminiTextStream(args: GeminiTextArgs): Promise<AsyncGenerator<string>> {
  const res = await post(args, "streamGenerateContent?alt=sse", args.signal ?? AbortSignal.timeout(120_000))
  if (!res.ok || !res.body) throw new Error(`gemini ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  return (async function* () {
    let buffer = ""
    for (;;) {
      const { done, value } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      const lines = buffer.split("\n")
      // The last piece may be a line still arriving; once the body ends it is whole.
      buffer = done ? "" : (lines.pop() ?? "")
      for (const line of lines) {
        const text = textOfLine(line)
        if (text) yield text
      }
      if (done) return
    }
  })()
}

type StreamChunk = {
  candidates?: Array<{ content?: { parts?: GeminiPart[] } }>
  /** Sent in place of a chunk when the answer fails after the stream opened. */
  error?: { code?: number; message?: string; status?: string }
}

/**
 * The visible text in one SSE line; "" for keep-alives, `[DONE]` and lines
 * that are not JSON. Throws on an error sent in the stream: read as nothing,
 * it ended the answer early as if it were whole.
 */
function textOfLine(line: string): string {
  const trimmed = line.trim()
  if (!trimmed.startsWith("data:")) return ""
  const payload = trimmed.slice(5).trim()
  if (!payload || payload === "[DONE]") return ""
  let chunk: StreamChunk
  try {
    chunk = JSON.parse(payload) as StreamChunk
  } catch {
    return ""
  }
  if (chunk?.error) {
    const { code, status, message } = chunk.error
    throw new Error(`gemini stream ${code ?? status ?? "error"}: ${String(message ?? "").slice(0, 200)}`)
  }
  return textFromGeminiParts(chunk?.candidates?.[0]?.content?.parts)
}
