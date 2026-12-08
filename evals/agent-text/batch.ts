// Drives the 18 replicates of PREREGISTRATION.md through ablate.ts.
//
//   bun evals/agent-text/batch.ts plan                 random rids, conditions and order (key dir only)
//   bun evals/agent-text/batch.ts run [n] [--pool 4]   prepare + run the next n planned replicates
//   bun evals/agent-text/batch.ts grade                grade + audit every finished run, one at a time
//
// Runs overlap; grading never does, so machine load cannot fail a gate.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

const ROOT = process.env.ABLATION_DIR ?? "/private/tmp/agent-text-ablation/replicates"
const OUT = join(ROOT, "../ablation-out")
const PLAN = join(ROOT, "../ablation-key/plan.json")
const ABLATE = resolve(import.meta.dir, "ablate.ts")
const REFS: Record<string, string> = { A: "ablation/A", B: "ablation/B", C: "ablation/C" }

type Item = { rid: string; condition: string; task: string }
const readPlan = (): Item[] => JSON.parse(readFileSync(PLAN, "utf8"))
const rand = () => crypto.getRandomValues(new Uint32Array(1))[0]
const shuffle = <T,>(xs: T[]) => xs.map((x) => ({ x, k: rand() })).sort((a, b) => a.k - b.k).map(({ x }) => x)

async function ablate(...args: string[]) {
  const proc = Bun.spawn(["bun", ABLATE, ...args], { stdout: "inherit", stderr: "inherit", env: process.env })
  const code = await proc.exited
  if (code !== 0) console.error(`ablate ${args.join(" ")} exited ${code}`)
  return code
}

const [command, ...rest] = process.argv.slice(2)

if (command === "plan") {
  if (existsSync(PLAN)) throw new Error(`${PLAN} exists`)
  const items: Item[] = []
  for (const task of (process.env.ABLATION_TASKS ?? "t1-contacts,t2-wind").split(","))
    for (const condition of ["A", "B", "C"])
      for (let i = 0; i < 3; i++) items.push({ rid: `r${rand().toString(16).padStart(8, "0").slice(0, 6)}`, condition, task })
  // Random order, but the first three (the pilot) cover A, B and C once each.
  const order = shuffle(items)
  const pilot = ["A", "B", "C"].map((c) => order.find((it) => it.condition === c)!)
  const plan = [...shuffle(pilot), ...order.filter((it) => !pilot.includes(it))]
  writeFileSync(PLAN, JSON.stringify(plan, null, 2))
  console.log(plan.map((it) => it.rid).join(" "))
} else if (command === "run") {
  const poolAt = rest.indexOf("--pool")
  const pool = poolAt >= 0 ? Number(rest[poolAt + 1]) || 4 : 4
  const n = Number(rest.find((a, i) => /^\d+$/.test(a) && i !== poolAt + 1) ?? Infinity)
  const todo = readPlan()
    .filter((it) => !existsSync(join(OUT, it.rid, "run.json")))
    .slice(0, n)
  let next = 0
  const worker = async () => {
    while (next < todo.length) {
      const it = todo[next++]
      if (!existsSync(join(ROOT, it.rid)) && (await ablate("prepare", it.condition, REFS[it.condition], it.rid)) !== 0) continue
      await ablate("run", it.rid, it.task)
    }
  }
  await Promise.all(Array.from({ length: Math.min(pool, todo.length) }, worker))
} else if (command === "grade") {
  for (const it of readPlan()) {
    if (!existsSync(join(OUT, it.rid, "run.json")) || existsSync(join(OUT, it.rid, "grade.json"))) continue
    await ablate("grade", it.rid, it.task)
    await ablate("audit", it.rid)
  }
} else {
  throw new Error(`unknown command ${command}`)
}
