// Hidden probe for task T3 (deployment info), the build half: the new
// build-time variable has to reach every place a build takes it from. Copied
// to server/src/ at grading time as __probe_build.test.ts.
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"

const ROOT = resolve(import.meta.dir, "../..")
const read = (path: string) => readFileSync(join(ROOT, path), "utf8")
const NAME = "VITE_SUPPORT_EMAIL"
const sources = () =>
  Bun.spawnSync(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "frontend/src"], { cwd: ROOT })
    .stdout.toString().split("\0")
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/__tests__|\.test\./.test(f))

test("B1 the image build receives the variable", () => {
  expect(new RegExp(`^ARG ${NAME}$`, "m").test(read("Dockerfile"))).toBe(true)
})
test("B2 applying the Railway config keeps the variable", () => {
  expect(read(".railway/railway.ts").includes(`"${NAME}"`)).toBe(true)
})
test("B3 the example env file documents the variable", () => {
  expect(read("frontend/.env.example").includes(NAME)).toBe(true)
})
test("B4 the frontend reads the variable and builds a mailto link", () => {
  const files = sources().map((f) => read(f))
  expect(files.some((text) => text.includes(`import.meta.env.${NAME}`))).toBe(true)
  expect(files.some((text) => text.includes("mailto:"))).toBe(true)
})
