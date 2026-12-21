// Repo rules that used to be prose in AGENTS.md and .agents/memory. Each test
// is the rule; its failure message says what to do instead.
import { describe, expect, test } from "bun:test"
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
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

  test("frontend stays on stable Effect v4 (no beta or prerelease)", () => {
    const version: string = JSON.parse(read("frontend/package.json")).dependencies.effect
    expect(version).toMatch(/^[~^]?4\.\d+\.\d+$/)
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
  test("main branch protection is a checks-only GitHub API payload", () => {
    const protection = JSON.parse(read(".github/branch-protection.json"))
    expect(Object.keys(protection).filter((key) => key.startsWith("//"))).toEqual([])
    expect(protection.required_status_checks).toEqual({
      strict: true,
      checks: [
        { context: "pr-gate", app_id: 15368 },
        { context: "Devin Review", app_id: 811515 },
      ],
    })
    expect(protection.required_conversation_resolution).toBe(true)
  })

  test("pr-gate starts immediately: no needs:, or merge UIs race the required check", () => {
    const workflow = read(".github/workflows/pr.yml")
    const job = workflow.slice(workflow.indexOf("\n  pr-gate:\n") + 1)
    const next = job.slice(1).search(/\n {2}[a-z0-9-]+:\n/)
    const body = next < 0 ? job : job.slice(0, next + 1)
    expect(body).toContain("name: pr-gate")
    expect(body).not.toMatch(/^\s{4}needs:/m)
  })

  test("every third-party action is pinned to a full commit SHA", () => {
    const unpinned = tracked()
      .filter((f) => f.startsWith(".github/") && /\.ya?ml$/.test(f))
      .flatMap((f) => read(f).split("\n").map((line, i) => ({ f, i, line })))
      .filter(({ line }) => {
        const target = line.match(/^\s*-?\s*uses:\s*(\S+)/)?.[1]
        return target !== undefined && !target.startsWith("./") && !/@[0-9a-f]{40}$/.test(target)
      })
      .map(({ f, i, line }) => `${f}:${i + 1} ${line.trim()}`)
    expect(unpinned).toEqual([])
  })

  test("Dependabot waits 7 days after a release: minor and patch bumps auto-merge and deploy unreviewed", () => {
    type Cooldown = { "default-days"?: number; exclude?: string[] } & Record<string, unknown>
    type Update = { "package-ecosystem": string; directory: string; cooldown?: Cooldown }
    const { updates } = Bun.YAML.parse(read(".github/dependabot.yml")) as { updates: Update[] }
    expect(updates.length).toBeGreaterThan(0)
    const short = updates
      .filter(({ cooldown }) => {
        const days = Object.entries(cooldown ?? {}).filter(([key]) => key.endsWith("-days"))
        return (
          !cooldown ||
          (cooldown["default-days"] ?? 0) < 7 ||
          days.some(([, value]) => typeof value !== "number" || value < 7) ||
          (cooldown.exclude ?? []).length > 0 ||
          "include" in cooldown
        )
      })
      .map((u) => `${u["package-ecosystem"]} ${u.directory}: set cooldown: { default-days: 7 } with no include/exclude`)
    expect(short).toEqual([])
  })

  test("secrets and vars reach scripts through env:, never inside run: text", () => {
    const leaks: string[] = []
    for (const f of tracked().filter((f) => f.startsWith(".github/") && /\.ya?ml$/.test(f))) {
      let runIndent = -1
      read(f).split("\n").forEach((line, i) => {
        const indent = line.length - line.trimStart().length
        const run = line.match(/^(\s*)(?:-\s*)?run:/)
        if (run) runIndent = run[1].length
        else if (runIndent >= 0 && line.trim() && indent <= runIndent) runIndent = -1
        if ((run || runIndent >= 0) && /\$\{\{\s*(secrets|vars)\./.test(line)) leaks.push(`${f}:${i + 1}`)
      })
    }
    expect(leaks).toEqual([])
  })

  test("every bun install in CI is --frozen-lockfile", () => {
    const files = tracked().filter((f) => /^(\.github\/|deploy\/|\.codex\/|\.claude\/cloud\/)/.test(f) && /\.(ya?ml|sh)$/.test(f))
    const loose = files.flatMap((f) =>
      read(f)
        .split("\n")
        .map((line, i) => ({ line: line.replace(/#.*$/, ""), at: `${f}:${i + 1}` }))
        .filter(({ line }) => /\bbun install\b/.test(line) && !/--frozen-lockfile/.test(line) && !/^\s*echo\b/.test(line))
        .map(({ at }) => at),
    )
    expect(loose).toEqual([])
  })

  test("PR previews are not a merge gate", () => {
    const workflow = read(".github/workflows/pr.yml")
    const required = workflow.slice(workflow.indexOf("REQUIRED_JOBS=("), workflow.indexOf(")", workflow.indexOf("REQUIRED_JOBS=(")))
    expect(required).toContain("pr-server-tests")
    expect(required).not.toMatch(/preview/)
  })

  test("only trusted main runs warm the shared ESLint cache without weakening PR lint", () => {
    const warmer = Bun.YAML.parse(read(".github/workflows/eslint-cache.yml"))
    expect(Object.keys(warmer.on).sort()).toEqual(["schedule", "workflow_dispatch"])
    expect(warmer.jobs.warm.if).toBe("github.ref == 'refs/heads/main'")
    expect(warmer.jobs.warm.steps.slice(1).every((step: { if?: string }) =>
      step.if === "steps.smoke.outputs.ran == 'true'",
    )).toBe(true)
    expect(warmer.jobs.warm.steps.at(-1).with["warm-only"]).toBe("true")

    const action = Bun.YAML.parse(read(".github/actions/lint-frontend/action.yml"))
    expect(action.inputs["warm-only"].default).toBe("false")
    expect(action.runs.steps.at(-1).if).toBe("inputs.warm-only != 'true' || steps.cache.outputs.cache-hit != 'true'")
    const pr = Bun.YAML.parse(read(".github/workflows/pr.yml"))
    const lint = pr.jobs["pr-frontend-lint"].steps.find((step: { uses?: string }) =>
      step.uses === "./.github/actions/lint-frontend",
    )
    expect(lint).toBeDefined()
    expect(lint?.with?.["warm-only"]).toBeUndefined()
  })

  test("the ESLint cache warmer requires a successful production smoke job for the exact SHA", () => {
    const { jobs } = Bun.YAML.parse(read(".github/workflows/eslint-cache.yml"))
    const script = jobs.warm.steps[0].run
    const stub = `
      gh() {
        case "$*" in
          *'/actions/workflows/railway-verify.yml/runs'*)
            [[ "$*" == *'branch=main'* && "$*" == *"head_sha=$GITHUB_SHA"* &&
               "$*" == *'event=deployment_status'* && "$*" == *'status=success'* ]] || return 2
            printf '%s\\n' "$RUN_IDS" ;;
          *'/actions/runs/10/jobs'*) echo false ;;
          *'/actions/runs/20/jobs'*) echo true ;;
          *) return 2 ;;
        esac
      }
    `
    const directory = mkdtempSync(join(tmpdir(), "eslint-cache-warmer-"))
    try {
      const cases = [["", false], ["10", false], ["10\n20", true]] as const
      for (const [index, [ids, ran]] of cases.entries()) {
        const output = join(directory, String(index))
        const result = Bun.spawnSync(["bash", "-c", stub + script], {
          env: { ...process.env, GITHUB_REPOSITORY: "owner/repo", GITHUB_SHA: "abc123", GITHUB_OUTPUT: output, RUN_IDS: ids },
        })
        expect(result.stderr.toString()).toBe("")
        expect(result.exitCode).toBe(0)
        expect(readFileSync(output, "utf8").trim()).toBe(`ran=${ran}`)
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  test("pr-gate waits for every Vitest shard", () => {
    const workflow = read(".github/workflows/pr.yml")
    const shards = workflow.match(/^\s+shard: \[([\d, ]+)\]$/m)?.[1].split(",").map(Number)
    const required = workflow.match(/REQUIRED_JOBS=\(([\s\S]*?)\)/)?.[1]
      .match(/pr-frontend-tests-\d+/g)
    expect(shards?.length).toBeGreaterThan(0)
    expect(required).toEqual(shards?.map((shard) => `pr-frontend-tests-${shard}`))
    expect(workflow).toContain(`--shard=\${{ matrix.shard }}/${shards?.length}`)
  })

  test("lint is disabled one rule on one line, never for a block or a file", () => {
    const wide = tracked()
      .filter((f) => f.startsWith("frontend/") && /\.(ts|tsx|js|mjs)$/.test(f))
      .flatMap((f) => read(f).split("\n").map((line, i) => ({ line, at: `${f}:${i + 1}` })))
      .filter(({ line }) => /(\/\/|\/\*)\s*eslint-(disable|enable)(?!-line|-next-line)\b/.test(line))
      .map(({ at }) => at)
    expect(wide).toEqual([])
  })

  test("vitest never collects Playwright's e2e/ specs", () => {
    expect(read("frontend/vitest.config.ts")).toMatch(/['"]e2e\/\*\*['"]/)
  })
})

describe("modules", () => {
  test("no utils / helpers grab-bags: name a module after what it knows", () => {
    expect(tracked().filter((f) => /(^|\/)(utils?|helpers?)\.(ts|tsx)$/.test(f))).toEqual([])
  })
})

describe("licenses", () => {
  test("the lab footer keeps the three-blocks Required Notice (PolyForm Noncommercial)", () => {
    const landing = read("frontend/src/pages/Landing/Landing.tsx")
    expect(landing).toContain("PolyForm Noncommercial 1.0.0")
    expect(landing).toContain("Required Notice")
  })
})

describe("agent docs", () => {
  const vendored = existsSync(join(ROOT, "skills-lock.json")) ? Object.keys(JSON.parse(read("skills-lock.json")).skills) : []
  const isVendored = (f: string) => vendored.some((name) => f.startsWith(`.agents/skills/${name}/`))
  // Snapshots of the past keep the paths they had; the ablation's records
  // name the text its prune rule went on to delete.
  const historical = (f: string) => f.startsWith("docs/audits/") || f.startsWith(".impeccable/") || f.startsWith("evals/")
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

describe("the container image", () => {
  // Railway hands a service variable to the build only when the Dockerfile
  // declares it as an ARG, and `railway config apply` may remove a variable
  // .railway/railway.ts does not name.
  const LOCAL_ONLY = new Set(["VITE_DEV_BEARER", "VITE_API_BASE", "VITE_BASE"])
  const usedByFrontend = (): string[] => {
    const names = new Set<string>()
    for (const f of tracked()) {
      if (!/^frontend\/(src\/|index\.html$|vite\.config\.ts$)/.test(f) || /__tests__|\.test\.|\/test\//.test(f)) continue
      for (const [, name] of read(f).matchAll(/\b(?:import\.meta\.env|env)\.(VITE_[A-Z0-9_]+)/g)) names.add(name)
    }
    return [...names].filter((n) => !LOCAL_ONLY.has(n)).sort()
  }

  test("every VITE_* variable the frontend reads is a build ARG and is named in .railway/railway.ts", () => {
    const dockerfile = read("Dockerfile")
    const railway = read(".railway/railway.ts")
    const used = usedByFrontend()
    expect(used.length).toBeGreaterThan(5)
    // Fix: add `ARG <name>` beside the other VITE_ ARGs in the Dockerfile.
    expect(used.filter((n) => !new RegExp(`^ARG ${n}$`, "m").test(dockerfile))).toEqual([])
    // Fix: add the name to SET_IN_RAILWAY in .railway/railway.ts.
    expect(used.filter((n) => !railway.includes(`"${n}"`))).toEqual([])
  })

  test("every VITE_* variable the frontend reads is in frontend/.env.example and typed in vite-env.d.ts", () => {
    const example = read("frontend/.env.example")
    const typed = read("frontend/src/vite-env.d.ts")
    const used = usedByFrontend()
    // Fix: add a commented `<name>=` line to frontend/.env.example.
    expect(used.filter((n) => !new RegExp(`^#? ?${n}=`, "m").test(example))).toEqual([])
    // Fix: add `readonly <name>?: string` to ImportMetaEnv in frontend/src/vite-env.d.ts.
    expect(used.filter((n) => !typed.includes(`readonly ${n}?: string`))).toEqual([])
  })

  test("the local Clerk bypass and preview-base variables never reach the image", () => {
    const dockerfile = read("Dockerfile")
    expect([...LOCAL_ONLY].filter((n) => new RegExp(`^(ARG|ENV) ${n}\\b`, "m").test(dockerfile))).toEqual([])
  })

  test("the Dockerfile's Bun is the one .bun-version pins", () => {
    expect(read("Dockerfile")).toMatch(new RegExp(`^ARG BUN_VERSION=${read(".bun-version").trim().replace(/\./g, "\\.")}$`, "m"))
  })
})

describe("Trips types", () => {
  // A type both sides export under one name is a mirrored type; the compiler
  // only compares the ones server/src/trips/typeParity.ts lists.
  test("every type the client and the server both export is asserted in typeParity.ts", () => {
    const exported = (path: string) =>
      new Set([...read(path).matchAll(/^export (?:type|interface) (\w+)/gm)].map(([, name]) => name))
    const server = exported("server/src/trips/types.ts")
    const parity = read("server/src/trips/typeParity.ts")
    const shared = [...exported("frontend/src/pages/Trips/types.ts")].filter((name) => server.has(name))
    expect(shared.length).toBeGreaterThan(20)
    // Fix: add `Assert<Same<Client.<name>, Server.<name>>>,` to TripTypeParity.
    expect(
      shared.filter(
        (name) =>
          !parity.includes(`Same<Client.${name}, Server.${name}>`) &&
          !parity.includes(`Fits<Server.${name}, Client.${name}>`),
      ),
    ).toEqual([])
  })
})
