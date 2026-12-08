// Fails when frontend/public/sw.js changed against the base branch but its
// CACHE_VERSION did not: installed clients only pick up a new worker's caches
// under a new name. Usage: bun scripts/check-sw-version.ts <base-ref>
const SW = "frontend/public/sw.js"
const base = process.argv[2] ?? "origin/main"
const git = (...args: string[]) => {
  const out = Bun.spawnSync(["git", ...args])
  if (out.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${out.stderr.toString()}`)
  return out.stdout.toString()
}
const version = (source: string) => source.match(/const CACHE_VERSION = ['"]([^'"]+)['"]/)?.[1]

const mergeBase = git("merge-base", base, "HEAD").trim()
if (Bun.spawnSync(["git", "diff", "--quiet", mergeBase, "HEAD", "--", SW]).exitCode === 0) {
  console.log(`${SW} unchanged`)
  process.exit(0)
}
const before = version(git("show", `${mergeBase}:${SW}`))
const after = version(git("show", `HEAD:${SW}`))
if (!after) throw new Error(`${SW} has no CACHE_VERSION`)
if (before === after) {
  console.error(`${SW} changed but CACHE_VERSION is still '${after}'. Bump it so installed clients take the new worker.`)
  process.exit(1)
}
console.log(`CACHE_VERSION ${before} → ${after}`)
