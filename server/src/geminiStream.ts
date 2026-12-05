/** Reading Gemini answers for the trips concierge and AI: the visible text
 *  (parts marked `thought: true` are the model's scratchpad, never shown),
 *  function calls, Google-side tool calls and grounding. */

import {
  normalizePlaceId,
  safeHttpUrl,
  type GeminiGrounding,
  type GeminiGroundingChunk,
} from "./geminiGrounding"

export type GeminiPart = {
  text?: string
  thought?: boolean
}

type GeminiGroundingChunkRaw = {
  maps?: { uri?: string; title?: string; placeId?: string }
  web?: { uri?: string; title?: string }
}

type GeminiGroundingMetadata = {
  groundingChunks?: GeminiGroundingChunkRaw[]
  webSearchQueries?: string[]
}

type GeminiStreamChunk = {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] }
    finishReason?: string
    groundingMetadata?: GeminiGroundingMetadata
  }>
  promptFeedback?: { blockReason?: string }
  groundingMetadata?: GeminiGroundingMetadata
}

export function textFromGeminiParts(parts: GeminiPart[] | undefined): string {
  if (!parts?.length) return ""
  let out = ""
  for (const part of parts) {
    if (part.thought || typeof part.text !== "string" || !part.text) continue
    out += part.text
  }
  return out
}

function chunkFromRaw(raw: GeminiGroundingChunkRaw): GeminiGroundingChunk | null {
  if (raw.maps) {
    const uri = safeHttpUrl(raw.maps.uri)
    if (!uri) return null
    return {
      kind: "maps",
      title: typeof raw.maps.title === "string" ? raw.maps.title : "",
      uri,
      placeId: normalizePlaceId(raw.maps.placeId),
    }
  }
  if (raw.web) {
    const uri = safeHttpUrl(raw.web.uri)
    if (!uri) return null
    return {
      kind: "web",
      title: typeof raw.web.title === "string" ? raw.web.title : "",
      uri,
    }
  }
  return null
}

function groundingFromGeminiChunk(chunk: GeminiStreamChunk): GeminiGrounding | undefined {
  const meta = chunk.candidates?.[0]?.groundingMetadata ?? chunk.groundingMetadata
  if (!meta) return undefined
  const chunks: GeminiGroundingChunk[] = []
  for (const raw of meta.groundingChunks ?? []) {
    const parsed = chunkFromRaw(raw)
    if (parsed) chunks.push(parsed)
  }
  const webSearchQueries = (meta.webSearchQueries ?? []).filter((q): q is string => typeof q === "string" && q.trim() !== "")
  if (chunks.length === 0 && webSearchQueries.length === 0) return undefined
  return { chunks, webSearchQueries }
}

export function mergeGeminiGrounding(
  current: GeminiGrounding | undefined,
  next: GeminiGrounding | undefined,
): GeminiGrounding | undefined {
  if (!current) return next
  if (!next) return current
  const seen = new Set(current.chunks.map((c) => c.uri))
  const chunks = [...current.chunks]
  for (const chunk of next.chunks) {
    if (seen.has(chunk.uri)) continue
    seen.add(chunk.uri)
    chunks.push(chunk)
  }
  const webSearchQueries = [...new Set([...current.webSearchQueries, ...next.webSearchQueries])]
  return { chunks, webSearchQueries }
}

export interface GeminiFunctionCall {
  name: string
  args: Record<string, unknown>
  id?: string
}

/** A built-in tool the model ran on Google's side (Search, Maps, …). */
export interface GeminiServerToolCall {
  toolType: string
  queries: string[]
}

export interface GeminiAgentRound {
  /** Every part exactly as received, thought signatures included: a
   *  follow-up request must replay them unchanged. */
  parts: Array<Record<string, unknown>>
  text: string
  functionCalls: GeminiFunctionCall[]
  finishReason?: string
  blockReason?: string
  grounding?: GeminiGrounding
  /** The model that actually answered (`modelVersion` on the response). */
  modelVersion?: string
  usage?: Record<string, unknown>
}

export interface GeminiAgentHandlers {
  onText?: (delta: string) => void | Promise<void>
  onServerTool?: (call: GeminiServerToolCall) => void | Promise<void>
  onModelVersion?: (model: string) => void | Promise<void>
}

type AgentChunk = GeminiStreamChunk & {
  modelVersion?: string
  usageMetadata?: Record<string, unknown>
  candidates?: Array<{
    content?: { parts?: Array<Record<string, unknown>> }
    finishReason?: string
    groundingMetadata?: GeminiGroundingMetadata
  }>
}

function asServerToolCall(raw: unknown): GeminiServerToolCall | null {
  if (!raw || typeof raw !== "object") return null
  const obj = raw as { toolType?: unknown; args?: { queries?: unknown } }
  const queries = Array.isArray(obj.args?.queries)
    ? obj.args.queries.filter((q): q is string => typeof q === "string" && q.trim() !== "")
    : []
  return { toolType: typeof obj.toolType === "string" ? obj.toolType : "", queries }
}

/** Read one streamed Gemini response as an agent round. */
export async function readGeminiAgentRound(
  body: ReadableStream<Uint8Array>,
  handlers: GeminiAgentHandlers = {},
): Promise<GeminiAgentRound> {
  const round: GeminiAgentRound = { parts: [], text: "", functionCalls: [] }
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let announcedModel = false

  const take = async (line: string) => {
    const trimmed = line.trim()
    if (!trimmed.startsWith("data:")) return
    const payload = trimmed.slice(5).trim()
    if (!payload || payload === "[DONE]") return
    let chunk: AgentChunk
    try {
      chunk = JSON.parse(payload) as AgentChunk
    } catch {
      return
    }
    if (!chunk || typeof chunk !== "object") return
    if (chunk.modelVersion) {
      round.modelVersion = chunk.modelVersion
      if (!announcedModel) {
        announcedModel = true
        await handlers.onModelVersion?.(chunk.modelVersion)
      }
    }
    if (chunk.usageMetadata) round.usage = chunk.usageMetadata
    if (chunk.promptFeedback?.blockReason) round.blockReason = chunk.promptFeedback.blockReason
    const candidate = chunk.candidates?.[0]
    if (candidate?.finishReason) round.finishReason = candidate.finishReason
    const grounding = groundingFromGeminiChunk(chunk)
    if (grounding) round.grounding = mergeGeminiGrounding(round.grounding, grounding)
    for (const part of candidate?.content?.parts ?? []) {
      if (!part || typeof part !== "object") continue
      round.parts.push(part)
      const call = part.functionCall as { name?: unknown; args?: unknown; id?: unknown } | undefined
      if (call && typeof call.name === "string") {
        round.functionCalls.push({
          name: call.name,
          args: call.args && typeof call.args === "object" ? (call.args as Record<string, unknown>) : {},
          id: typeof call.id === "string" ? call.id : undefined,
        })
        continue
      }
      if (part.toolCall) {
        const server = asServerToolCall(part.toolCall)
        if (server) await handlers.onServerTool?.(server)
        continue
      }
      if (part.thought || typeof part.text !== "string" || !part.text) continue
      round.text += part.text
      await handlers.onText?.(part.text)
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      buffer += decoder.decode()
      break
    }
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""
    for (const line of lines) await take(line)
  }
  if (buffer) await take(buffer)
  return round
}
