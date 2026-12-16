import type { MiddlewareHandler } from "hono"

const MIN_COMPRESS_BYTES = 512

const COMPRESSIBLE_TYPE =
  /^(?:text\/(?!event-stream\b)|application\/(?:json|javascript|xml|manifest\+json|wasm|x-javascript)\b|image\/svg\+xml\b)/i

function acceptsGzip(header: string | undefined): boolean {
  if (!header) return false
  for (const part of header.split(",")) {
    const [encoding, ...params] = part.trim().toLowerCase().split(";")
    if (encoding !== "gzip") continue
    const qParam = params.find((p) => p.trim().startsWith("q="))
    if (!qParam) return true
    const q = Number(qParam.trim().slice(2))
    return Number.isFinite(q) && q > 0
  }
  return false
}

function appendVary(headers: Headers, value: string): void {
  const existing = headers.get("Vary")
  if (!existing) {
    headers.set("Vary", value)
    return
  }
  const tokens = existing.split(",").map((s) => s.trim().toLowerCase())
  if (!tokens.includes(value.toLowerCase())) {
    headers.set("Vary", `${existing}, ${value}`)
  }
}

/**
 * Native Bun gzip compression for dynamic HTML, JSON API responses, and static
 * text/JS/CSS/SVG assets. Skips SSE streams, `X-Accel-Buffering: no` streaming
 * responses (e.g. draft heartbeats), already-encoded bodies (e.g. precompressed
 * .hdr files), HEAD/204/304, binary formats, and tiny payloads.
 */
export function gzipCompress(): MiddlewareHandler {
  return async (c, next) => {
    await next()
    if (c.req.method === "HEAD") return
    const res = c.res
    if (!res || !res.body) return
    if (res.status < 200 || res.status === 204 || res.status === 304) return
    if (res.headers.has("Content-Encoding")) return
    if (res.headers.get("X-Accel-Buffering")?.toLowerCase() === "no") return
    const contentType = res.headers.get("Content-Type")
    if (!contentType || !COMPRESSIBLE_TYPE.test(contentType)) return
    const declaredLength = res.headers.get("Content-Length")
    if (declaredLength !== null && Number(declaredLength) < MIN_COMPRESS_BYTES) return

    // Every compressible response negotiates on Accept-Encoding, so both
    // compressed and identity variants carry `Vary: Accept-Encoding`.
    appendVary(res.headers, "Accept-Encoding")
    if (!acceptsGzip(c.req.header("Accept-Encoding"))) return

    const raw = new Uint8Array(await res.arrayBuffer())
    if (raw.byteLength < MIN_COMPRESS_BYTES) {
      c.res = new Response(raw, { status: res.status, statusText: res.statusText, headers: res.headers })
      appendVary(c.res.headers, "Accept-Encoding")
      return
    }
    const compressed = Bun.gzipSync(raw)
    if (compressed.byteLength >= raw.byteLength) {
      c.res = new Response(raw, { status: res.status, statusText: res.statusText, headers: res.headers })
      appendVary(c.res.headers, "Accept-Encoding")
      return
    }

    const headers = new Headers(res.headers)
    headers.set("Content-Encoding", "gzip")
    headers.set("Content-Length", String(compressed.byteLength))
    appendVary(headers, "Accept-Encoding")
    const etag = headers.get("ETag")
    if (etag && !etag.startsWith("W/")) headers.set("ETag", `W/${etag}`)
    c.res = new Response(compressed, { status: res.status, statusText: res.statusText, headers })
    // Hono's `c.res` setter copies headers written via `c.header(...)` (like
    // CORS's `Vary: Origin`) over the replacement response, so re-apply Vary
    // and encoding headers on `c.res.headers` after assignment.
    appendVary(c.res.headers, "Accept-Encoding")
    c.res.headers.set("Content-Encoding", "gzip")
    c.res.headers.set("Content-Length", String(compressed.byteLength))
  }
}
