import { describe, expect, spyOn, test } from "bun:test"
import { Hono } from "hono"
import { parseDevBearer, positiveNumber, resolveDevBearers } from "./config"
import { createClerkAuth, verifyClerkOptional } from "./middleware/clerkAuth"

describe("parseDevBearer", () => {
  test("extracts a plain value", () => {
    expect(parseDevBearer("VITE_CLERK_PUBLISHABLE_KEY=pk_x\nVITE_DEV_BEARER=dev\n")).toBe("dev")
  })

  test("handles quotes and whitespace", () => {
    expect(parseDevBearer('  VITE_DEV_BEARER = "my-token"  \n')).toBe("my-token")
    expect(parseDevBearer("VITE_DEV_BEARER='tok'\n")).toBe("tok")
  })

  test("returns undefined when missing or empty", () => {
    expect(parseDevBearer("VITE_CLERK_PUBLISHABLE_KEY=pk_x\n")).toBeUndefined()
    expect(parseDevBearer("VITE_DEV_BEARER=\n")).toBeUndefined()
    expect(parseDevBearer("")).toBeUndefined()
  })

  test("does not match commented lines", () => {
    expect(parseDevBearer("# VITE_DEV_BEARER=nope\n")).toBeUndefined()
  })
})

describe("resolveDevBearers", () => {
  test("accepts IG_DEV_BEARER and process VITE_DEV_BEARER when they differ", () => {
    expect(
      resolveDevBearers(
        { NODE_ENV: "development", IG_DEV_BEARER: "ig-token", VITE_DEV_BEARER: "vite-token" },
        undefined,
      ),
    ).toEqual(["ig-token", "vite-token"])
  })

  test("reads VITE_DEV_BEARER from the environment when frontend/.env is missing", () => {
    expect(
      resolveDevBearers({ NODE_ENV: "development", VITE_DEV_BEARER: "vite-only" }, undefined),
    ).toBe("vite-only")
  })

  test("accepts no dev bearer at all in production, and warns once", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {})
    try {
      expect(
        resolveDevBearers(
          { NODE_ENV: "production", IG_DEV_BEARER: "ig-token", VITE_DEV_BEARER: "vite-token" },
          "file-token",
        ),
      ).toBeUndefined()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]![0])).toContain("IG_DEV_BEARER and VITE_DEV_BEARER")
      warn.mockClear()
      expect(resolveDevBearers({ NODE_ENV: "production" }, undefined)).toBeUndefined()
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })
})

describe("positiveNumber", () => {
  test("reads a number, and falls back on anything that would stall or spin the worker", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {})
    try {
      expect(positiveNumber("X", undefined, 600)).toBe(600)
      expect(positiveNumber("X", " 900 ", 600)).toBe(900)
      for (const bad of ["", "  ", "0", "-5", "1m", "NaN", "Infinity"]) expect([bad, positiveNumber("X", bad, 600)]).toEqual([bad, 600])
      expect(warn).toHaveBeenCalledTimes(7)
    } finally {
      warn.mockRestore()
    }
  })
})

describe("resolveDevBearers on Railway", () => {
  test("accepts none in any Railway environment, whatever NODE_ENV says", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {})
    try {
      for (const name of ["production", "pr-123", "preview"]) {
        expect(
          resolveDevBearers({ NODE_ENV: "development", RAILWAY_ENVIRONMENT_NAME: name, IG_DEV_BEARER: "ig-token" }, "file-token"),
        ).toBeUndefined()
      }
      expect(warn).toHaveBeenCalledTimes(3)
    } finally {
      warn.mockRestore()
    }
  })
})

describe("dev bearer arrays", () => {
  test("verifyClerkOptional accepts any bearer in the array", async () => {
    const deps = { devBearer: ["long-token", "dev"], devUserId: "dev-user" }
    expect(await verifyClerkOptional("Bearer dev", deps)).toBe("dev-user")
    expect(await verifyClerkOptional("Bearer long-token", deps)).toBe("dev-user")
    expect(await verifyClerkOptional("Bearer other", { ...deps, verifyToken: async () => { throw new Error("bad") } })).toBeNull()
  })

  test("createClerkAuth accepts any bearer in the array", async () => {
    const app = new Hono()
    app.use("*", createClerkAuth({ devBearer: ["a", "b"], devUserId: "u1" }))
    app.get("/", (c) => c.json({ ok: true }))
    expect((await app.request("/", { headers: { Authorization: "Bearer b" } })).status).toBe(200)
  })

  test("dev bearer supports <bearer>:dev-<persona> and rejects Clerk or invalid ids", async () => {
    const deps = { devBearer: ["long-token", "dev"], devUserId: "dev-user", verifyToken: async () => { throw new Error("bad") } }
    expect(await verifyClerkOptional("Bearer dev:dev-editor-1", deps)).toBe("dev-editor-1")
    expect(await verifyClerkOptional("Bearer long-token:dev-viewer_2", deps)).toBe("dev-viewer_2")
    expect(await verifyClerkOptional("Bearer wrong:dev-editor-1", deps)).toBeNull()
    expect(await verifyClerkOptional("Bearer dev:user_2RealClerkId", deps)).toBeNull()
    expect(await verifyClerkOptional("Bearer dev:editor-1", deps)).toBeNull()
    expect(await verifyClerkOptional("Bearer dev:", deps)).toBeNull()
    expect(await verifyClerkOptional("Bearer dev:dev-bad/id", deps)).toBeNull()
    expect(await verifyClerkOptional("Bearer dev:dev-editor-1", { verifyToken: deps.verifyToken })).toBeNull()

    const app = new Hono()
    app.use("*", createClerkAuth(deps))
    app.get("/me", (c) => c.json({ userId: c.get("userId" as never) }))
    const ok = await app.request("/me", { headers: { Authorization: "Bearer dev:dev-alice_1" } })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ userId: "dev-alice_1" })
    const clerkSpoof = await app.request("/me", { headers: { Authorization: "Bearer dev:user_2RealClerkId" } })
    expect(clerkSpoof.status).toBe(401)
    const bad = await app.request("/me", { headers: { Authorization: "Bearer dev:../etc" } })
    expect(bad.status).toBe(401)
  })
})
