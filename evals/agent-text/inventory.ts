// Every agent-facing text file at a git ref: bytes, rough tokens, how it
// reaches an agent, and whose it is.
//   bun evals/agent-text/inventory.ts <ref> [--json]
const ref = process.argv[2] ?? "HEAD"
const git = (...args: string[]) => Bun.spawnSync(["git", ...args]).stdout.toString()

const files = git("ls-tree", "-r", "-l", ref)
  .split("\n")
  .filter(Boolean)
  .map((line) => {
    const [meta, path] = line.split("\t")
    return { path, bytes: Number(meta.trim().split(/\s+/)[3]) || 0 }
  })
  .filter(({ path }) => /\.(md|mdc)$/.test(path) || path === "skills-lock.json")
  .filter(({ path }) => !path.startsWith("evals/"))

const lock = (() => {
  try {
    return Object.keys(JSON.parse(git("show", `${ref}:skills-lock.json`)).skills)
  } catch {
    return []
  }
})()

const kind = (path: string) => {
  if (path === "AGENTS.md" || path === "CLAUDE.md") return "always loaded"
  if (/^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(path)) return "skill (description always, body on use)"
  if (path.startsWith(".agents/skills/")) return "skill reference (on use)"
  if (path.startsWith(".agents/memory/")) return "memory (on demand)"
  if (path.startsWith("docs/audits/") || path.startsWith(".impeccable/")) return "historical snapshot"
  return "doc (on demand)"
}
const owner = (path: string) => (lock.some((name) => path.startsWith(`.agents/skills/${name}/`)) ? "vendored" : "first-party")

const rows = files
  .filter(({ path }) => path !== "skills-lock.json")
  .map((f) => ({ ...f, tokens: Math.round(f.bytes / 4), kind: kind(f.path), owner: owner(f.path) }))
  .sort((a, b) => b.bytes - a.bytes)

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(rows, null, 2))
} else {
  const sum = (xs: typeof rows) => xs.reduce((n, r) => n + r.bytes, 0)
  console.log(`${ref}: ${rows.length} files, ${sum(rows)} bytes (first-party ${sum(rows.filter((r) => r.owner === "first-party"))}, vendored ${sum(rows.filter((r) => r.owner === "vendored"))})`)
  for (const r of rows) console.log(`${String(r.bytes).padStart(7)}  ${r.owner.padEnd(11)}  ${r.kind.padEnd(38)}  ${r.path}`)
}
