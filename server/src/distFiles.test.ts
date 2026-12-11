import { afterAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync, zstdCompressSync, zstdDecompressSync } from "node:zlib"
import { Hono } from "hono"
import { createDistReader, mountSite, shouldSpaFallback } from "./distFiles"

const dirs: string[] = []
async function distWith(files: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), "dist-"))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
  return dir
}
afterAll(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })))
})

describe("createDistReader", () => {
  test("memoised: reads and transforms once, then ignores the disk", async () => {
    const dir = await distWith({ "index.html": "v1" })
    let transforms = 0
    const read = createDistReader(dir, { memoise: true })
    const upper = (t: string) => (transforms++, t.toUpperCase())
    expect(await read("index.html", upper)).toBe("V1")
    await writeFile(join(dir, "index.html"), "v2")
    expect(await read("index.html", upper)).toBe("V1")
    expect(transforms).toBe(1)
  })

  test("not memoised (development): a rebuild shows on the next request", async () => {
    const dir = await distWith({ "sw.js": "v1" })
    const read = createDistReader(dir, { memoise: false })
    expect(await read("sw.js")).toBe("v1")
    await writeFile(join(dir, "sw.js"), "v2")
    expect(await read("sw.js")).toBe("v2")
  })

  test("a missing file throws and is not cached", async () => {
    const dir = await distWith({})
    const read = createDistReader(dir, { memoise: true })
    await expect(read("home.html")).rejects.toThrow()
    await writeFile(join(dir, "home.html"), "here now")
    expect(await read("home.html")).toBe("here now")
  })
})

describe("mountSite", () => {
  const studio = Buffer.from([35, 63, 82, 65, 68, 73, 65, 78, 67, 69, 0, 255])

  async function site() {
    const dir = await distWith({
      "index.html": `<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>`,
      "sw.js": "self.version = 1",
      "home.html": "<p>home</p>",
      "privacy.html": "<p>privacy</p>",
      "terms.html": "<p>terms</p>",
      "sms-consent.html": "<p>consent</p>",
      "legal.css": "body{}",
      "og-trips.jpg": "jpeg",
    })
    await mkdir(join(dir, "assets"))
    await mkdir(join(dir, "littlebite"))
    await mkdir(join(dir, ".vite"))
    await writeFile(join(dir, "assets", "app-abc123.js"), "export {}")
    await writeFile(join(dir, "assets", "studio-abc123.hdr"), studio)
    await writeFile(join(dir, "assets", "studio-abc123.hdr.br"), brotliCompressSync(studio))
    await writeFile(join(dir, "assets", "studio-abc123.hdr.gz"), gzipSync(studio))
    await writeFile(join(dir, "assets", "studio-abc123.hdr.zst"), zstdCompressSync(studio))
    await writeFile(join(dir, "littlebite", "sticker.webp"), "webp")
    await writeFile(
      join(dir, ".vite", "manifest.json"),
      JSON.stringify({
        "index.html": { file: "assets/index-1.js", css: ["assets/index-1.css"], imports: ["_react.js"], isEntry: true },
        "_react.js": { file: "assets/react-1.js" },
        "src/App.tsx": { file: "assets/App-1.js", css: ["assets/chat-1.css"], imports: ["_react.js", "_lim.js"] },
        "_lim.js": { file: "assets/lim-1.js" },
        "src/pages/LittleBite/LittleBite.tsx": { file: "assets/LittleBite-1.js", imports: ["_react.js"] },
      }),
    )
    const app = new Hono()
    mountSite(app, { dist: dir, siteUrl: "https://example.test", memoise: true })
    return app
  }

  test("the shell answers / and any app path with its own address, never cached", async () => {
    const app = await site()
    for (const path of ["/", "/trips/tokyo-2026/day/day-1"]) {
      const res = await app.request(path)
      expect(res.status).toBe(200)
      expect(res.headers.get("cache-control")).toBe("no-cache, no-store, must-revalidate")
      expect(await res.text()).toContain(`<link rel="canonical" href="https://example.test${path}" />`)
    }
  })

  test("every app route keeps the shell, 200, indexable, with its own canonical", async () => {
    const app = await site()
    for (const path of [
      "/lab",
      "/Lab/",
      "/littlebite",
      "/LittleBite/",
      "/breathwork",
      "/breathwork/session",
      "/breathwork/nope",
      "/trips",
      "/trips/new",
      "/trips/join/AbC_123-xyz",
      "/trips/tokyo/day/2",
      "/trips/tokyo/places",
      "/trips/anything/else/here",
      "/sign-in",
      "/sign-up",
    ]) {
      const res = await app.request(path)
      expect(`${path} ${res.status}`).toBe(`${path} 200`)
      expect(res.headers.get("x-robots-tag")).toBeNull()
      expect(await res.text()).toContain(`<link rel="canonical" href="https://example.test${path}" />`)
    }
  })

  test("an address no app route has is the shell as a noindex 404, naming no canonical", async () => {
    const app = await site()
    for (const path of ["/foo/bar", "/error_log", "/lab/specimen", "/littlebite/extra", "/tripsfoo", "/sign-in/x"]) {
      const res = await app.request(path)
      expect(`${path} ${res.status}`).toBe(`${path} 404`)
      expect(res.headers.get("x-robots-tag")).toBe("noindex")
      expect(res.headers.get("cache-control")).toBe("no-cache, no-store, must-revalidate")
      expect(res.headers.get("content-type")).toContain("text/html")
      const html = await res.text()
      expect(html).toContain("<title>Lim — Ask Anthony Lim&#39;s AI</title>")
      expect(html).not.toContain('rel="canonical"')
      expect(html).not.toContain("og:url")
    }
  })

  test("a scanner's probe is a small plain 404, not the shell", async () => {
    const app = await site()
    for (const path of [
      "/.env",
      "/.git/config",
      "/wp-login.php",
      "/xmlrpc.php",
      "/error.log",
      "/logs/error.log",
      "/@id/__vite-browser-external:node:fs",
      "/@fs/etc/passwd",
      "/wp-admin/",
    ]) {
      const res = await app.request(path)
      expect(`${path} ${res.status}`).toBe(`${path} 404`)
      expect(res.headers.get("content-type")).toContain("text/plain")
      expect(await res.text()).toBe("Not found")
    }
  })

  test("the service worker is never cached and may control the whole site", async () => {
    const res = await (await site()).request("/sw.js")
    expect(await res.text()).toBe("self.version = 1")
    expect(res.headers.get("cache-control")).toBe("no-cache, no-store, must-revalidate")
    expect(res.headers.get("service-worker-allowed")).toBe("/")
  })

  test("a hashed bundle is immutable, and a missing one is a 404, not the shell", async () => {
    const app = await site()
    const found = await app.request("/assets/app-abc123.js")
    expect(found.status).toBe(200)
    expect(found.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
    const gone = await app.request("/assets/app-old999.js")
    expect(gone.status).toBe(404)
    expect(await gone.text()).toBe("Not found")
  })

  test("studio HDR negotiates lossless variants and caches them separately", async () => {
    const app = await site()
    const path = "/assets/studio-abc123.hdr"
    for (const [accept, encoding] of [
      ["br, zstd, gzip", "br"],
      ["zstd, gzip", "zstd"],
      ["zstd;q=0.2, gzip;q=1", "gzip"],
      ["br;q=0, zstd;q=0, *;q=0.3", "gzip"],
      ["gzip;q=0.3, identity;q=1", null],
      ["gzip;q=0, zstd;q=0, br;q=0", null],
      [null, null],
    ] as const) {
      const res = await app.request(path, { headers: accept ? { "Accept-Encoding": accept } : {} })
      expect(res.status).toBe(200)
      expect(res.headers.get("vary")).toBe("Accept-Encoding")
      expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
      expect(res.headers.get("content-type")).toBe("application/octet-stream")
      expect(res.headers.get("content-encoding")).toBe(encoding)
      const bytes = Buffer.from(await res.arrayBuffer())
      expect(res.headers.get("content-length")).toBe(String(bytes.length))
      const decoded =
        encoding === "br"
          ? brotliDecompressSync(bytes)
          : encoding === "zstd"
            ? zstdDecompressSync(bytes)
            : encoding === "gzip"
              ? gunzipSync(bytes)
              : bytes
      expect(decoded).toEqual(studio)
    }
    const rejected = await app.request(path, { headers: { "Accept-Encoding": "*;q=0" } })
    expect(rejected.status).toBe(406)
    expect(rejected.headers.get("vary")).toBe("Accept-Encoding")
    const head = await app.request(path, { method: "HEAD", headers: { "Accept-Encoding": "gzip" } })
    expect(head.headers.get("content-encoding")).toBe("gzip")
    expect(head.headers.get("content-length")).toBe(String(gzipSync(studio).length))
    expect(await head.text()).toBe("")
  })

  test("the shell injects per-route preloads and HTTP Link Early Hints from the Vite manifest", async () => {
    const app = await site()
    const lim = await app.request("/")
    expect(lim.status).toBe(200)
    const limHtml = await lim.text()
    expect(limHtml).toContain('<link rel="preload" as="style" crossorigin href="/assets/chat-1.css" />')
    expect(limHtml).toContain('<link rel="modulepreload" crossorigin href="/assets/App-1.js" />')
    expect(limHtml).toContain('<link rel="modulepreload" crossorigin href="/assets/lim-1.js" />')
    expect(limHtml).not.toContain('href="/assets/react-1.js"')
    expect(limHtml).not.toContain('href="/assets/LittleBite-1.js"')
    expect(lim.headers.get("link")).toContain("</assets/index-1.css>; rel=preload; as=style; crossorigin")
    expect(lim.headers.get("link")).toContain("</assets/App-1.js>; rel=modulepreload; crossorigin")

    const lb = await app.request("/littlebite")
    const lbHtml = await lb.text()
    expect(lbHtml).toContain('<link rel="modulepreload" crossorigin href="/assets/LittleBite-1.js" />')
    expect(lbHtml).not.toContain('href="/assets/App-1.js"')

    const missing = await app.request("/does-not-exist")
    expect(missing.status).toBe(404)
    expect(missing.headers.get("link")).toBeNull()
  })

  test("a public file is cached for an hour; baked art gets 24h + SWR; HTML, the worker and bundles keep their own rules", async () => {
    const app = await site()
    for (const path of ["/legal.css", "/og-trips.jpg"]) {
      const res = await app.request(path)
      expect(res.status).toBe(200)
      expect(res.headers.get("cache-control")).toBe("public, max-age=3600")
    }
    const art = await app.request("/littlebite/sticker.webp")
    expect(art.status).toBe(200)
    expect(art.headers.get("cache-control")).toBe("public, max-age=86400, stale-while-revalidate=604800")
    const page = await app.request("/home.html")
    expect(page.status).toBe(200)
    expect(page.headers.get("cache-control")).toBeNull()
    expect((await app.request("/sw.js")).headers.get("cache-control")).toBe("no-cache, no-store, must-revalidate")
    expect((await app.request("/assets/app-abc123.js")).headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
    expect((await app.request("/")).headers.get("cache-control")).toBe("no-cache, no-store, must-revalidate")
  })

  test("a missing public file is a 404, not the shell", async () => {
    const app = await site()
    for (const path of ["/og-nope.jpg", "/favicon-old.svg", "/legal.css.map", "/OG-NOPE.JPG"]) {
      const res = await app.request(path)
      expect(res.status).toBe(404)
      expect(res.headers.get("cache-control")).toBe("no-cache, no-store, must-revalidate")
      expect(await res.text()).toBe("Not found")
    }
    expect((await app.request("/trips/tokyo-2026")).status).toBe(200)
    expect((await app.request("/korea/map.png")).status).toBe(301)
  })

  test("the static pages are plain HTML that revalidates", async () => {
    const app = await site()
    for (const [path, text] of [["/home", "home"], ["/privacy", "privacy"], ["/terms", "terms"]]) {
      const res = await app.request(path)
      expect(res.headers.get("cache-control")).toBe("no-cache")
      expect(await res.text()).toBe(`<p>${text}</p>`)
    }
    const consent = await app.request("/sms-consent")
    expect(consent.headers.get("cache-control")).toBe("no-cache, no-store, must-revalidate")
    expect(await consent.text()).toBe("<p>consent</p>")
  })

  test("old addresses redirect", async () => {
    const app = await site()
    for (const [from, to] of [["/chatbot", "/"], ["/korea/day/day-2", "/trips"], ["/trips/korea-2026", "/trips"]]) {
      const res = await app.request(from)
      expect(res.status).toBe(301)
      expect(res.headers.get("location")).toBe(to)
    }
  })
})

describe("shouldSpaFallback", () => {
  test("app routes get the shell; missing bundles, files and API paths do not", () => {
    expect(shouldSpaFallback("")).toBe(true)
    expect(shouldSpaFallback("trips/abc/day/1")).toBe(true)
    expect(shouldSpaFallback("assets/index-hash.js")).toBe(false)
    expect(shouldSpaFallback("favicon-chat.svg")).toBe(false)
    expect(shouldSpaFallback("api/trips/x/chat")).toBe(false)
    expect(shouldSpaFallback("api")).toBe(false)
  })
})
