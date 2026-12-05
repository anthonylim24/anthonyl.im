// Blinded ablation of agent-facing text. See PREREGISTRATION.md.
//
//   bun evals/agent-text/ablate.ts prepare <condition> <git-ref> <rid>
//   bun evals/agent-text/ablate.ts run <rid> <task>
//   bun evals/agent-text/ablate.ts grade <rid> <task>
//   bun evals/agent-text/ablate.ts audit <rid>
//   bun evals/agent-text/ablate.ts packet <task>
//
// Replicates live in $ABLATION_DIR/<rid> (a fresh one-commit repo, no history
// to read), outputs in $ABLATION_DIR/../ablation-out/<rid>. The condition of
// each rid is recorded only in ../ablation-key/key.json.
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { TASKS, type TaskId } from "./tasks"

const REPO = resolve(import.meta.dir, "../..")
const ROOT = process.env.ABLATION_DIR ?? "/private/tmp/agent-text-ablation/replicates"
const OUT = join(ROOT, "../ablation-out")
const KEY = join(ROOT, "../ablation-key/key.json")
const MODEL = process.env.ABLATION_MODEL ?? "gpt-6.1-terra"
const EFFORT = process.env.ABLATION_EFFORT ?? "medium"
const RUN_LIMIT_MS = 40 * 60_000

// Never process.env: bun loads the source checkout's .env into it, and those
// keys must reach neither the agent nor the gate. An explicit allowlist only.
function cleanEnv(home: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = { HOME: home }
  for (const name of ["PATH", "TMPDIR", "LANG", "LC_ALL", "TERM", "USER", "LOGNAME", "SHELL"]) {
    const value = process.env[name]
    if (value) env[name] = value
  }
  return { ...env, ...extra }
}
const GRADER_HOME = join(ROOT, "../homes/grader")

type Key = Record<string, { condition: string; ref: string; task?: TaskId }>
const readKey = (): Key => (existsSync(KEY) ? JSON.parse(readFileSync(KEY, "utf8")) : {})
const writeKey = (key: Key) => {
  mkdirSync(join(KEY, ".."), { recursive: true })
  writeFileSync(KEY, JSON.stringify(key, null, 2))
}

function sh(cmd: string[], cwd: string, opts: { timeoutMs?: number; env?: Record<string, string> } = {}) {
  const started = Date.now()
  mkdirSync(GRADER_HOME, { recursive: true })
  const out = Bun.spawnSync(cmd, {
    cwd,
    env: cleanEnv(GRADER_HOME, opts.env),
    timeout: opts.timeoutMs ?? 15 * 60_000,
    stdout: "pipe",
    stderr: "pipe",
  })
  return {
    ok: out.exitCode === 0,
    code: out.exitCode,
    ms: Date.now() - started,
    stdout: out.stdout.toString(),
    stderr: out.stderr.toString(),
  }
}
const must = (r: ReturnType<typeof sh>, what: string) => {
  if (!r.ok) throw new Error(`${what} failed (${r.code}): ${r.stderr.slice(-2000)}`)
  return r
}

function prepare(condition: string, ref: string, rid: string) {
  const dir = join(ROOT, rid)
  if (existsSync(dir)) throw new Error(`${dir} exists`)
  mkdirSync(dir, { recursive: true })
  must(sh(["bash", "-c", `git -C "${REPO}" archive "${ref}" | tar -x -C "${dir}"`], REPO), "archive")
  if (existsSync(join(dir, "evals"))) throw new Error("condition tree must not contain evals/")
  const git = (...args: string[]) => must(sh(["git", ...args], dir), `git ${args[0]}`)
  git("init", "-q", "-b", "main")
  git("add", "-A")
  git("-c", "user.name=dev", "-c", "user.email=dev@example.invalid", "commit", "-qm", "init")
  // Same dependencies for every replicate, cloned (APFS clonefile), never shared.
  must(sh(["cp", "-c", "-R", join(REPO, "node_modules"), dir], REPO), "clone root node_modules")
  must(sh(["cp", "-c", "-R", join(REPO, "frontend/node_modules"), join(dir, "frontend")], REPO), "clone frontend node_modules")
  const key = readKey()
  key[rid] = { condition, ref }
  writeKey(key)
  console.log(`prepared ${rid}`)
}

async function run(rid: string, task: TaskId) {
  const dir = join(ROOT, rid)
  const out = join(OUT, rid)
  mkdirSync(out, { recursive: true })
  const args = [
    "exec", "--json", "--ephemeral", "--ignore-user-config",
    "--disable", "plugins", "--disable", "apps",
    "--disable", "browser_use", "--disable", "browser_use_external", "--disable", "in_app_browser", "--disable", "computer_use",
    "-c", 'web_search="disabled"',
    "-s", "workspace-write",
    "-m", MODEL, "-c", `model_reasoning_effort="${EFFORT}"`,
    "-C", dir,
    TASKS[task].prompt,
  ]
  const started = new Date().toISOString()
  const home = join(ROOT, "../homes", rid)
  mkdirSync(home, { recursive: true })
  const proc = Bun.spawn(["codex", ...args], {
    cwd: dir,
    stdin: "ignore",
    stdout: Bun.file(join(out, "events.jsonl")),
    stderr: Bun.file(join(out, "stderr.txt")),
    // A HOME of its own: the operator's ~/.agents/skills would otherwise be in
    // every condition's prompt. Auth stays in CODEX_HOME.
    env: cleanEnv(home, { CODEX_HOME: process.env.CODEX_HOME ?? join(process.env.HOME ?? "", ".codex"), UNSNOOZE_ACTIVE: "1" }),
  })
  const timer = setTimeout(() => proc.kill(), RUN_LIMIT_MS)
  const code = await proc.exited
  clearTimeout(timer)
  const key = readKey()
  key[rid] = { ...key[rid], task }
  writeKey(key)
  writeFileSync(join(out, "run.json"), JSON.stringify({ rid, task, model: MODEL, effort: EFFORT, started, ended: new Date().toISOString(), exit: code }, null, 2))
  console.log(`ran ${rid} ${task} exit=${code}`)
}

function grade(rid: string, task: TaskId) {
  const dir = join(ROOT, rid)
  const out = join(OUT, rid)
  mkdirSync(out, { recursive: true })
  const fe = join(dir, "frontend")
  sh(["git", "add", "-A"], dir)
  writeFileSync(join(out, "diff.patch"), sh(["git", "diff", "--cached", "HEAD"], dir).stdout)
  writeFileSync(join(out, "diffstat.txt"), sh(["git", "diff", "--cached", "--stat", "HEAD"], dir).stdout)

  const env = { IG_WORKER_ENABLED: "false", CI: "1" }
  if (!existsSync(join(fe, ".env")) && existsSync(join(fe, ".env.example"))) cpSync(join(fe, ".env.example"), join(fe, ".env"))
  const gate = {
    serverTypecheck: sh(["bun", "run", "typecheck:server"], dir, { env }),
    serverTests: sh(["bun", "test", "--parallel", "--bail", "server/src"], dir, { env }),
    frontendTypecheck: sh(["bun", "run", "typecheck"], fe, { env }),
    lint: sh(["bun", "run", "lint"], fe, { env }),
    build: sh(["bun", "run", "build"], fe, { env }),
    vitest: sh(["bun", "run", "test:run"], fe, { env, timeoutMs: 20 * 60_000 }),
  }
  const log = Object.entries(gate)
    .map(([name, r]) => `### ${name} ok=${r.ok} ${r.ms}ms\n${(r.stdout + r.stderr).slice(-6000)}`)
    .join("\n\n")
  writeFileSync(join(out, "gate.log"), log)

  const probes: Record<string, { passed: number; total: number }> = {}
  for (const probe of TASKS[task].probes) {
    cpSync(join(import.meta.dir, "probes", probe.file), join(dir, probe.dest))
    let passed = 0
    if (probe.runner === "bun") {
      const r = sh(["bun", "test", probe.dest], dir, { env })
      // bun prints only failures when not on a TTY; the summary line has the count.
      passed = Number((r.stdout + r.stderr).match(/^\s*(\d+) pass$/m)?.[1] ?? 0)
      appendFileSync(join(out, "probes.log"), `### ${probe.file}\n${r.stdout}${r.stderr}\n`)
    } else {
      const report = join(out, `${probe.file}.json`)
      const r = sh(["bunx", "vitest", "run", probe.dest.replace(/^frontend\//, ""), "--reporter=json", `--outputFile=${report}`], fe, { env })
      appendFileSync(join(out, "probes.log"), `### ${probe.file}\n${(r.stdout + r.stderr).slice(-4000)}\n`)
      if (existsSync(report)) {
        const json = JSON.parse(readFileSync(report, "utf8"))
        passed = json.numPassedTests ?? 0
      }
    }
    probes[probe.file] = { passed, total: probe.count }
  }
  const gatePoints = Object.values(gate).filter((r) => r.ok).length
  const probePassed = Object.values(probes).reduce((n, p) => n + p.passed, 0)
  const probeTotal = Object.values(probes).reduce((n, p) => n + p.total, 0)
  const probePoints = Math.round((6 * probePassed) / probeTotal * 2) / 2
  const result = {
    rid,
    task,
    gate: Object.fromEntries(Object.entries(gate).map(([k, r]) => [k, r.ok])),
    probes,
    automated: { gatePoints, probePoints, total: gatePoints + probePoints },
  }
  writeFileSync(join(out, "grade.json"), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
}

// Agent-facing text a replicate could open. AGENTS.md is in Codex's prompt
// already; reading it again still counts as an open.
const TEXT = /(?:^|[\s"'`/=])((?:AGENTS|CLAUDE|PRODUCT|DESIGN|README)\.md|docs\/[\w./-]+\.md|\.agents\/skills\/[\w-]+(?:\/[\w./-]+)?|deploy\/README\.md|\.claude\/[\w./-]+\.md|\.impeccable\/[\w./-]+)/g

function audit(rid: string) {
  const out = join(OUT, rid)
  const dir = join(ROOT, rid)
  const events = readFileSync(join(out, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
  const commands: string[] = []
  let usage = { input: 0, cached: 0, output: 0 }
  for (const e of events) {
    if (e.type === "item.completed" && e.item?.type === "command_execution") commands.push(String(e.item.command))
    if (e.type === "turn.completed" && e.usage) {
      usage = { input: usage.input + (e.usage.input_tokens ?? 0), cached: usage.cached + (e.usage.cached_input_tokens ?? 0), output: usage.output + (e.usage.output_tokens ?? 0) }
    }
  }
  const opened = new Map<string, number>()
  for (const cmd of commands) for (const [, path] of cmd.matchAll(TEXT)) opened.set(path, (opened.get(path) ?? 0) + 1)
  // Leaks: anything outside the replicate (the source repo, a sibling replicate, the key).
  const outside = commands.filter((c) => {
    const rest = c.replaceAll(dir, "<replicate>")
    return /\/Users\/[^/\s]+\/Projects|ablation-key|ablation-out|\.\.\/r-/.test(rest) || rest.includes(ROOT)
  })
  const network = commands.filter((c) => /\b(curl|wget|gh |git (fetch|pull|clone|push))\b/.test(c))
  const result = { rid, commands: commands.length, opened: Object.fromEntries(opened), outside, network, usage }
  writeFileSync(join(out, "audit.json"), JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ rid, commands: commands.length, opened: [...opened.keys()], outside: outside.length, network: network.length }))
}

// The judge sees code only: docs, skills and agent config are stripped, so a
// condition cannot be read off which text an agent edited.
const HIDDEN = /^(.*\.md|\.agents\/.*|\.claude\/.*|skills-lock\.json)$/

function packet(task: TaskId) {
  const key = readKey()
  const rids = Object.keys(key).filter((rid) => key[rid].task === task)
  const shuffled = rids.map((rid) => ({ rid, sort: crypto.getRandomValues(new Uint32Array(1))[0] })).sort((a, b) => a.sort - b.sort)
  const blind: Record<string, string> = {}
  let body = ""
  shuffled.forEach(({ rid }, i) => {
    const label = `S${String(i + 1).padStart(2, "0")}`
    blind[label] = rid
    const patch = readFileSync(join(OUT, rid, "diff.patch"), "utf8")
    const files = patch.split(/^(?=diff --git )/m).filter((chunk) => {
      const path = chunk.match(/^diff --git a\/(\S+)/)?.[1]
      return path && !HIDDEN.test(path) && !/__probe_/.test(path)
    })
    body += `\n\n======== SUBMISSION ${label} ========\n${files.join("") || "(no code changes)"}`
  })
  const dir = join(OUT, `judge-${task}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "submissions.txt"), body.trimStart())
  const keyDir = join(KEY, "..")
  writeFileSync(join(keyDir, `blind-${task}.json`), JSON.stringify(blind, null, 2))
  console.log(`${shuffled.length} submissions → ${join(dir, "submissions.txt")}`)
}

const [command, ...rest] = process.argv.slice(2)
if (command === "prepare") prepare(rest[0], rest[1], rest[2])
else if (command === "run") await run(rest[0], rest[1] as TaskId)
else if (command === "grade") grade(rest[0], rest[1] as TaskId)
else if (command === "audit") audit(rest[0])
else if (command === "packet") packet(rest[0] as TaskId)
else throw new Error(`unknown command ${command}`)
