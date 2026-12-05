import { afterAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Hono } from "hono"
import { createBoundedMemo, createDistReader, mountSite } from "./distFiles"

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

describe("createBoundedMemo", () => {
  test("holds at most max entries, dropping the oldest", () => {
    const memo = createBoundedMemo<string>(2, { enabled: true })
    let made = 0
    const make = (v: string) => () => (made++, v)
    memo.get("/a", make("A"))
    memo.get("/b", make("B"))
    memo.get("/c", make("C"))
    expect(memo.size()).toBe(2)
    expect(memo.get("/c", make("C2"))).toBe("C")
    expect(memo.get("/a", make("A2"))).toBe("A2")
    expect(made).toBe(4)
  })

  test("disabled: always makes, never holds", () => {
    const memo = createBoundedMemo<string>(2, { enabled: false })
    expect(memo.get("/a", () => "1")).toBe("1")
    expect(memo.get("/a", () => "2")).toBe("2")
    expect(memo.size()).toBe(0)
  })
})

describe("mountSite", () => {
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
    await writeFile(join(dir, "assets", "app-abc123.js"), "export {}")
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

  test("a public file is cached for an hour; HTML, the worker and bundles keep their own rules", async () => {
    const app = await site()
    for (const path of ["/legal.css", "/og-trips.jpg"]) {
      const res = await app.request(path)
      expect(res.status).toBe(200)
      expect(res.headers.get("cache-control")).toBe("public, max-age=3600")
    }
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
