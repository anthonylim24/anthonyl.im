// Joins automated grades, unblinded judge scores and transcript audits into
// the scorecard, and applies the pre-registered prune rule.
//   bun evals/agent-text/score.ts
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

const ROOT = process.env.ABLATION_DIR ?? "/private/tmp/agent-text-ablation/replicates"
const OUT = join(ROOT, "../ablation-out")
const KEYDIR = join(ROOT, "../ablation-key")
// plan.json is written once, before any run; key.json is rewritten by concurrent runs.
const plan: Array<{ rid: string; condition: string; task: string }> = JSON.parse(readFileSync(join(KEYDIR, "plan.json"), "utf8"))
const key: Record<string, { condition: string; task?: string }> = Object.fromEntries(plan.map(({ rid, condition, task }) => [rid, { condition, task }]))

// judge-<task>.json: { "S01": { "spec": 2, "fit": 1, "experience": 1, "tests": 2, "note": "…" }, … }
const judge: Record<string, { spec: number; fit: number; experience: number; tests: number }> = {}
for (const file of readdirSync(KEYDIR).filter((f) => f.startsWith("blind-"))) {
  const task = file.slice("blind-".length, -".json".length)
  const blind: Record<string, string> = JSON.parse(readFileSync(join(KEYDIR, file), "utf8"))
  const scoresFile = join(OUT, `judge-${task}`, "scores.json")
  if (!existsSync(scoresFile)) continue
  const scores = JSON.parse(readFileSync(scoresFile, "utf8"))
  for (const [label, rid] of Object.entries(blind)) judge[rid] = scores[label]
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length === 0 ? NaN : s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

type Row = { rid: string; condition: string; task: string; gate: number; probes: number; judge: number; total: number; opened: string[]; tokens: number; leaks: number }
const rows: Row[] = []
for (const [rid, { condition, task }] of Object.entries(key)) {
  if (!task) continue
  const grade = JSON.parse(readFileSync(join(OUT, rid, "grade.json"), "utf8"))
  const audit = existsSync(join(OUT, rid, "audit.json")) ? JSON.parse(readFileSync(join(OUT, rid, "audit.json"), "utf8")) : null
  const j = judge[rid]
  const judgePoints = j ? j.spec + j.fit + j.experience + j.tests : NaN
  rows.push({
    rid,
    condition,
    task,
    gate: grade.automated.gatePoints,
    probes: grade.automated.probePoints,
    judge: judgePoints,
    total: grade.automated.total + judgePoints,
    opened: audit ? Object.keys(audit.opened) : [],
    tokens: audit ? audit.usage.input + audit.usage.output : NaN,
    leaks: audit ? audit.outside.length + audit.network.length : NaN,
  })
}
rows.sort((a, b) => a.task.localeCompare(b.task) || a.condition.localeCompare(b.condition))
console.table(rows.map(({ opened, ...r }) => ({ ...r, opened: opened.join(" ") })))

const conditions = ["A", "B", "C"]
const med = (cond: string, task?: string) => median(rows.filter((r) => r.condition === cond && (!task || r.task === task)).map((r) => r.total))
console.log("\nMedians (all / t1-contacts / t2-wind):")
for (const c of conditions) console.log(`  ${c}: ${med(c)} / ${med(c, "t1-contacts")} / ${med(c, "t2-wind")}`)

const ab = med("A") - med("B")
const bc = med("B") - med("C")
console.log(`\nRule 1: median(A) − median(B) = ${ab} → ${ab < 2 ? "DELETE A-only text (generic skills)" : "keep A-only text"}`)
console.log(`Rule 2: median(B) − median(C) = ${bc} → ${bc < 2 ? "DELETE exercised B-only text" : "keep B-only text"}`)
if (ab <= -2) console.log("Rule 3: A-only text hurt (A scored ≥ 2 below B).")
if (bc <= -2) console.log("Rule 3: B-only text hurt (B scored ≥ 2 below C).")

// Which text each condition offered, and which of it any of its 6 runs opened.
// "Surfaced" = a doc path heading a line of search output (rg/grep), without an explicit open.
const git = (...args: string[]) => Bun.spawnSync(["git", ...args]).stdout.toString()
const unit = (path: string) => path.match(/^\.agents\/skills\/[^/]+/)?.[0] ?? path
const DOC = /^(?:\.\/)?((?:[\w.-]+\/)*[\w.-]+\.md|\.agents\/skills\/[\w-]+\/[\w./-]+)(?::\d+)?[:-]/
console.log("\nText never opened, by condition (skills as directories):")
for (const c of conditions) {
  const offered = new Set(
    git("ls-tree", "-r", "--name-only", `ablation/${c}`)
      .split("\n")
      .filter((p) => (/\.md$/.test(p) || p.startsWith(".agents/")) && !p.startsWith("evals/"))
      .map(unit),
  )
  const opened = new Set<string>()
  const surfaced = new Set<string>()
  for (const r of rows.filter((r) => r.condition === c)) {
    for (const p of r.opened) opened.add(unit(p.replace(/^\.\//, "")))
    for (const line of readFileSync(join(OUT, r.rid, "events.jsonl"), "utf8").split("\n").filter(Boolean)) {
      const e = JSON.parse(line)
      if (e.type !== "item.completed" || e.item?.type !== "command_execution") continue
      for (const out of String(e.item.aggregated_output ?? "").split("\n")) {
        const m = out.match(DOC)
        if (m) surfaced.add(unit(m[1]))
      }
    }
  }
  const never = [...offered].filter((p) => !opened.has(p)).sort()
  console.log(`  ${c}: offered ${offered.size}, opened ${[...offered].filter((p) => opened.has(p)).length}: ${[...offered].filter((p) => opened.has(p)).sort().join(", ")}`)
  console.log(`     surfaced in search output only: ${[...surfaced].filter((p) => offered.has(p) && !opened.has(p)).sort().join(", ") || "none"}`)
  console.log(`     never opened (${never.length}): ${never.join(", ")}`)
}
