import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { CLIENT_ROUTES, isClientRoute, isProbePath } from "./clientRoutes"

// The real route table, read from AppRoutes.tsx, so a route added there that
// the server does not know (it would answer 404) fails here. The server job
// installs no frontend packages, so the file is read as text: every <Route>
// element in order, nested as written, with `path`/`index` from its own
// attributes and a `{LIST.map((path) => <Route path={path} />)}` expanded
// from the `const LIST = [...]` it maps.
const SOURCE = readFileSync(resolve(import.meta.dir, "../../frontend/src/AppRoutes.tsx"), "utf8")

type RouteNode = { path?: string; index: boolean; children: RouteNode[] }

/**
 * The attribute text of the tag opening at `from`, and where the tag ends. A
 * `{…}` value is kept only when it is a bare name (`path={path}`); anything
 * else (an `element={…}` holding JSX) becomes `{}`.
 */
function readTag(source: string, from: number): { attrs: string; end: number; selfClosing: boolean } {
  let depth = 0
  let opened = 0
  let attrs = ""
  for (let i = from; i < source.length; i++) {
    const ch = source[i]
    if (ch === "{") {
      if (depth++ === 0) opened = i
    } else if (ch === "}") {
      if (--depth === 0) {
        const value = source.slice(opened, i + 1)
        attrs += /^\{\w+\}$/.test(value) ? value : "{}"
      }
    } else if (depth === 0 && ch === ">") {
      return { attrs, end: i + 1, selfClosing: source[i - 1] === "/" }
    } else if (depth === 0) {
      attrs += ch
    }
  }
  throw new Error("unterminated <Route> tag in AppRoutes.tsx")
}

function constList(name: string): string[] {
  const match = SOURCE.match(new RegExp(`const ${name}\\s*=\\s*\\[([^\\]]*)\\]`))
  if (!match) throw new Error(`AppRoutes.tsx maps ${name}, which is not a const array here`)
  return [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1])
}

function parseRoutes(source: string): RouteNode[] {
  const root: RouteNode = { index: false, children: [] }
  const stack = [root]
  const tags = /<Route\b|<\/Route>/g
  let match: RegExpExecArray | null
  while ((match = tags.exec(source))) {
    if (match[0] === "</Route>") {
      stack.pop()
      continue
    }
    const tag = readTag(source, match.index + match[0].length)
    tags.lastIndex = tag.end
    const literal = tag.attrs.match(/\bpath="([^"]*)"/)
    const bound = tag.attrs.match(/\bpath=\{(\w+)\}/)
    const index = /(^|\s)index(\s|$|\/)/.test(tag.attrs)
    const parent = stack[stack.length - 1]
    if (bound) {
      // `{LIST.map((name) => <Route path={name} …/>)}`
      const mapped = source.slice(0, match.index).match(/(\w+)\.map\(\(\s*(\w+)\s*\)\s*=>\s*\(?\s*$/)
      if (!mapped || mapped[2] !== bound[1]) throw new Error(`cannot resolve path={${bound[1]}} in AppRoutes.tsx`)
      for (const path of constList(mapped[1])) parent.children.push({ path, index: false, children: [] })
      continue
    }
    const node: RouteNode = { path: literal?.[1], index, children: [] }
    parent.children.push(node)
    if (!tag.selfClosing) stack.push(node)
  }
  return root.children
}

const join = (parent: string, child: string) =>
  child.startsWith("/") ? child : `${parent.replace(/\/$/, "")}/${child}`

/** Every route's full pattern; the top-level `*` (SiteNotFound) left out. */
function patterns(nodes: RouteNode[], parent = ""): string[] {
  return nodes.flatMap((node) => {
    if (node.index) return [parent || "/"]
    if (!node.path) return patterns(node.children, parent)
    if (parent === "" && node.path === "*") return []
    const full = join(parent, node.path)
    return [full, ...patterns(node.children, full)]
  })
}

/** Addresses one pattern answers: params and splats filled in, case and a trailing slash varied. */
function samples(pattern: string): string[] {
  const filled = pattern
    .split("/")
    .map((segment) => (segment.startsWith(":") ? "Abc-123" : segment === "*" ? "x/y" : segment))
    .join("/")
  const bare = pattern.endsWith("/*") ? pattern.slice(0, -2) || "/" : null
  return [filled, filled.toUpperCase(), filled === "/" ? "/" : `${filled}/`, ...(bare ? [bare] : [])]
}

const routes = parseRoutes(SOURCE)
const table = patterns(routes)

describe("isClientRoute walks AppRoutes.tsx", () => {
  test("the table read has the routes and the catch-all it should", () => {
    expect(table).toContain("/")
    expect(table).toContain("/trips/join/:token")
    expect(table).toContain("/breathwork/session")
    expect(table).toContain("/korea/*")
    expect(routes.some((r) => r.path === "*")).toBe(true)
    expect(table.length).toBeGreaterThanOrEqual(20)
  })

  test("every address a route renders is known to the server", () => {
    const missed = table.flatMap(samples).filter((path) => !isClientRoute(path))
    expect(missed).toEqual([])
  })

  test("the server knows no route AppRoutes.tsx lacks", () => {
    for (const route of CLIENT_ROUTES) {
      expect(table).toContain(route.endsWith("/*") && !table.includes(route) ? route.slice(0, -2) : route)
    }
  })

  test("an address only the catch-all renders is unknown", () => {
    for (const path of [
      "/foo/bar",
      "/error_log",
      "/lab/specimen",
      "/littlebite/extra",
      "/littlebites",
      "/tripsfoo",
      "/breathworks",
      "/sign-in/factor-one",
      "/chatbot/x",
      "/koreatown",
      "/home/",
    ]) {
      expect(`${path} ${isClientRoute(path)}`).toBe(`${path} false`)
    }
  })
})

describe("isProbePath", () => {
  test("dot-files, Vite internals, server-side file types and CMS folders are probes", () => {
    for (const path of [
      "/.env",
      "/.git/config",
      "/.well-known/nothing",
      "/wp-login.php",
      "/xmlrpc.php",
      "/error.log",
      "/logs/error.log",
      "/backup.sql",
      "/config.yml",
      "/@id/__vite-browser-external:node:fs",
      "/@fs/etc/passwd",
      "/@vite/client",
      "/wp-admin/",
      "/cgi-bin/test",
    ]) {
      expect(`${path} ${isProbePath(path)}`).toBe(`${path} true`)
    }
  })

  test("an ordinary unknown address is not", () => {
    for (const path of ["/foo/bar", "/error_log", "/lab/specimen", "/about", "/trips.", "/a.b/c"]) {
      expect(`${path} ${isProbePath(path)}`).toBe(`${path} false`)
    }
  })
})
