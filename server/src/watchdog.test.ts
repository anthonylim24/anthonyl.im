import { expect, test } from "bun:test"
import { createWatchdog, watchdogEnabled } from "./watchdog.ts"

test("on by default only on Railway; WATCHDOG forces it either way", () => {
  expect(watchdogEnabled({})).toBe(false)
  expect(watchdogEnabled({ RAILWAY_ENVIRONMENT_ID: "env" })).toBe(true)
  expect(watchdogEnabled({ RAILWAY_ENVIRONMENT_ID: "env", WATCHDOG: "0" })).toBe(false)
  expect(watchdogEnabled({ WATCHDOG: "1" })).toBe(true)
})

test("kills only after the threshold of failures in a row", async () => {
  const answers = [false, false, true, false, false, false]
  let kills = 0
  const watchdog = createWatchdog({
    check: async () => answers.shift() ?? true,
    kill: () => { kills += 1 },
    threshold: 3,
    log: () => {},
  })
  const results = []
  for (let i = 0; i < 6; i++) results.push(await watchdog.tick())
  // Two failures, then an answer resets the count; the next three kill.
  expect(results).toEqual(["failed", "failed", "ok", "failed", "failed", "killed"])
  expect(kills).toBe(1)
})

test("a check that throws counts as a failure", async () => {
  let kills = 0
  const watchdog = createWatchdog({
    check: async () => { throw new Error("connection refused") },
    kill: () => { kills += 1 },
    threshold: 1,
    log: () => {},
  })
  expect(await watchdog.tick()).toBe("killed")
  expect(kills).toBe(1)
})

// The real thing: a server whose main thread stops turning is killed by the
// worker, and one that keeps answering is left alone.
const FIXTURE = `
import { startWatchdog } from ${JSON.stringify(new URL("./watchdog.ts", import.meta.url).href)}
const server = Bun.serve({ port: 0, fetch: () => Response.json({ status: "ok" }) })
startWatchdog({ port: server.port, intervalMs: 100, timeoutMs: 200, threshold: 3 })
if (process.env.WATCHDOG_FIXTURE === "hang") setTimeout(() => { for (;;) {} }, 400)
else setTimeout(() => process.exit(0), 1500)
`

async function run(mode: "hang" | "healthy") {
  const proc = Bun.spawn([process.execPath, "-e", FIXTURE], {
    env: { ...process.env, WATCHDOG_FIXTURE: mode },
    stdout: "pipe",
    stderr: "pipe",
  })
  const deadline = setTimeout(() => proc.kill("SIGKILL"), 15_000)
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  clearTimeout(deadline)
  return { code, signal: proc.signalCode, stdout, stderr }
}

test("a hung server is killed by its watchdog", async () => {
  const { signal, stderr } = await run("hang")
  expect(signal).toBe("SIGKILL")
  expect(stderr).toContain("[watchdog] ending the process")
}, 20_000)

test("a healthy server is left alone", async () => {
  const { code, stdout, stderr } = await run("healthy")
  expect(code).toBe(0)
  expect(stderr).not.toContain("[watchdog]")
  expect(stdout).toContain("[watchdog] checking http://127.0.0.1:")
}, 20_000)
