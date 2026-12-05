// Repo rules that used to be prose in AGENTS.md and .agents/memory. Each test
// is the rule; its failure message says what to do instead.
import { describe, expect, test } from "bun:test"
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs"
import { dirname, join, resolve } from "node:path"

const ROOT = resolve(import.meta.dir, "../..")
const read = (path: string) => readFileSync(join(ROOT, path), "utf8")
const tracked = (): string[] =>
  Bun.spawnSync(["git", "ls-files", "-z"], { cwd: ROOT }).stdout.toString().split("\0").filter(Boolean)

describe("dependencies", () => {
  test("lockfiles are text bun.lock, never binary bun.lockb", () => {
    expect(tracked().filter((f) => f.endsWith("bun.lockb"))).toEqual([])
    expect(existsSync(join(ROOT, "bun.lock"))).toBe(true)
    expect(existsSync(join(ROOT, "frontend/bun.lock"))).toBe(true)
  })

  test("frontend stays on stable Effect v3", () => {
    const version: string = JSON.parse(read("frontend/package.json")).dependencies.effect
    expect(version).toMatch(/^[~^]?3\.\d+\.\d+$/)
  })

  test("Tailwind stays removed: StyleX and index.css classes only", () => {
    const pkg = JSON.parse(read("frontend/package.json"))
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    expect(deps.filter((d) => /tailwind/.test(d))).toEqual([])
    expect(tracked().filter((f) => /(^|\/)tailwind\.config\./.test(f))).toEqual([])
    expect(read("frontend/src/index.css")).not.toMatch(/@tailwind\b/)
  })
})

describe("CI", () => {
  test("pr-gate starts immediately: no needs:, or merge UIs race the required check", () => {
    const workflow = read(".github/workflows/pr.yml")
    const job = workflow.slice(workflow.indexOf("\n  pr-gate:\n") + 1)
    const next = job.slice(1).search(/\n {2}[a-z0-9-]+:\n/)
    const body = next < 0 ? job : job.slice(0, next + 1)
    expect(body).toContain("name: pr-gate")
    expect(body).not.toMatch(/^\s{4}needs:/m)
  })

  test("vitest never collects Playwright's e2e/ specs", () => {
    expect(read("frontend/vitest.config.ts")).toMatch(/['"]e2e\/\*\*['"]/)
  })

  test("deploy scripts never build the frontend on the 1 GB droplet", () => {
    const scripts = tracked().filter((f) => f.startsWith("deploy/") && f.endsWith(".sh"))
    for (const file of scripts) expect(read(file)).not.toMatch(/vite build|bun run build/)
  })
})

describe("modules", () => {
  test("no utils / helpers grab-bags: name a module after what it knows", () => {
    expect(tracked().filter((f) => /(^|\/)(utils?|helpers?)\.(ts|tsx)$/.test(f))).toEqual([])
  })
})

describe("licences", () => {
  test("the lab footer keeps the three-blocks Required Notice (PolyForm Noncommercial)", () => {
    const landing = read("frontend/src/pages/Landing/Landing.tsx")
    expect(landing).toContain("PolyForm Noncommercial 1.0.0")
    expect(landing).toContain("Required Notice")
  })
})

describe("agent docs", () => {
  const vendored = existsSync(join(ROOT, "skills-lock.json")) ? Object.keys(JSON.parse(read("skills-lock.json")).skills) : []
  const isVendored = (f: string) => vendored.some((name) => f.startsWith(`.agents/skills/${name}/`))
  // Snapshots of the past keep the paths they had.
  const historical = (f: string) => f.startsWith("docs/audits/") || f.startsWith(".impeccable/")
  const docs = tracked().filter((f) => f.endsWith(".md") && !isVendored(f) && !historical(f))
  const prose = (doc: string) => read(doc).replace(/```[\s\S]*?```/g, "")

  test("every relative link in a first-party doc points at a file that exists", () => {
    const broken: string[] = []
    for (const doc of docs) {
      for (const [, target] of prose(doc).replace(/`[^`]*`/g, "").matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
        if (/^[a-z]+:/i.test(target)) continue
        if (!existsSync(resolve(ROOT, dirname(doc), decodeURI(target)))) broken.push(`${doc} → ${target}`)
      }
    }
    expect(broken).toEqual([])
  })

  test("every repo path a doc names in backticks exists", () => {
    const roots = /^(frontend|server|docs|scripts|deploy|\.github|\.agents|\.codex|\.claude)\//
    const missing: string[] = []
    for (const doc of docs) {
      for (const [, raw] of prose(doc).matchAll(/`([^`\s]+)`/g)) {
        const path = raw.replace(/[:#].*$/, "").replace(/\/\*\*?$/, "/")
        // Env files are local and gitignored by design.
        if (!roots.test(path) || /[<>*{}$]/.test(path) || /(^|\/)\.env/.test(path)) continue
        if (!existsSync(join(ROOT, path))) missing.push(`${doc} → ${raw}`)
      }
    }
    expect(missing).toEqual([])
  })

  test(".claude/skills links resolve to a vendored or first-party skill", () => {
    const dir = join(ROOT, ".claude/skills")
    for (const name of existsSync(dir) ? readdirSync(dir) : []) {
      const link = join(dir, name)
      if (lstatSync(link).isSymbolicLink()) {
        expect(existsSync(join(realpathSync(link), "SKILL.md"))).toBe(true)
      }
    }
    for (const name of vendored) expect(existsSync(join(ROOT, ".agents/skills", name, "SKILL.md"))).toBe(true)
  })
})
