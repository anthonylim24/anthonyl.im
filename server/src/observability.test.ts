import { beforeEach, expect, test } from "bun:test";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import {
  canReadMetrics,
  createReadiness,
  createTelemetryRouter,
  httpCheck,
  logPath,
  metricsSnapshot,
  onError,
  redactInviteTokens,
  requestLog,
  resetMetrics,
} from "./observability";

beforeEach(resetMetrics);

test("requestLog tags the response, counts it and logs one line", async () => {
  const lines: string[] = [];
  const app = new Hono();
  app.use("*", requestLog((line) => lines.push(line)));
  app.get("/api/thing", (c) => c.json({ ok: true }));
  app.get("/assets/a.js", (c) => c.text("x"));

  const res = await app.fetch(new Request("http://x/api/thing", { headers: { "cf-ray": "abc123-SJC" } }));
  await app.fetch(new Request("http://x/assets/a.js"));

  expect(res.headers.get("x-request-id")).toBe("abc123-SJC");
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/^GET \/api\/thing 200 \d+ms id=abc123-SJC$/);
  const { requests } = metricsSnapshot() as { requests: Record<string, { count: number }> };
  expect(requests.api.count).toBe(1);
  expect(requests.asset.count).toBe(1);
});

test("a path cannot write a line of its own into the log", async () => {
  const lines: string[] = [];
  const errors: unknown[][] = [];
  const app = new Hono();
  app.use("*", requestLog((line) => lines.push(line)));
  app.onError(onError);
  app.get("/boom/*", () => {
    throw new Error("x");
  });
  await app.request("/a%0AGET%20/api/trips%20200%201ms%20id=forged");
  const originalError = console.error;
  console.error = (...args: unknown[]) => errors.push(args);
  await app.request("/boom/%0D%0A[error]%20forged");
  console.error = originalError;
  expect(lines).toHaveLength(2);
  for (const line of [...lines, String(errors[0]?.[0])]) expect(line).not.toMatch(/[\r\n]/);
});

test("an invite token never reaches the access or error log", async () => {
  const lines: string[] = [];
  const errors: unknown[][] = [];
  const app = new Hono();
  app.use("*", requestLog((line) => lines.push(line)));
  app.onError(onError);
  app.get("/trips/*", (c) => c.text("shell"));
  app.post("/api/trips/join/:token", () => {
    throw new Error("x");
  });
  app.delete("/api/trips/:id/invites/:token", (c) => c.body(null, 404));
  const token = "Zk3_q-9XcVbN1mPw2s7Lr4tYh6uJ0aEd";

  await app.request(`/trips/join/${token}`);
  await app.request(`/TRIPS/JOIN/${token}/`);
  await app.request(`/api/trips/trip_1/invites/${token}`, { method: "DELETE" });
  const originalError = console.error;
  console.error = (...args: unknown[]) => errors.push(args);
  await app.request(`/api/trips/join/${token}`, { method: "POST" });
  console.error = originalError;

  const logged = [...lines, ...errors.map((args) => String(args[0]))];
  expect(logged).toHaveLength(5);
  for (const line of logged) expect(line).not.toContain(token);
  expect(lines[0]).toMatch(/^GET \/trips\/join\/\[token\] 200 /);
  expect(lines[2]).toMatch(/^DELETE \/api\/trips\/trip_1\/invites\/\[token\] 404 /);
  expect(String(errors[0][0])).toContain("POST /api/trips/join/[token]");
});

test("onError answers JSON with the request id and hides 5xx detail", async () => {
  const app = new Hono();
  app.use("*", requestLog(() => {}));
  app.onError(onError);
  app.get("/boom", () => {
    throw new Error("secret detail");
  });
  app.get("/bad", () => {
    throw new HTTPException(422, { message: "nope" });
  });

  const originalError = console.error;
  console.error = () => {};
  const boom = await app.fetch(new Request("http://x/boom", { headers: { "cf-ray": "r1" } }));
  console.error = originalError;
  expect(boom.status).toBe(500);
  expect(await boom.json()).toEqual({ success: false, error: "Internal server error", requestId: "r1" });

  const bad = await app.fetch(new Request("http://x/bad"));
  expect(bad.status).toBe(422);
  expect(((await bad.json()) as { error: string }).error).toBe("nope");
  expect((metricsSnapshot().counters as Record<string, number>).unhandled_errors).toBe(1);
});

test("onError keeps Hono's own 400 for a malformed JSON body", async () => {
  const app = new Hono();
  app.onError(onError);
  app.post("/thing", zValidator("json", z.object({ name: z.string() })), (c) => c.json({ ok: true }));
  const res = await app.fetch(new Request("http://x/thing", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{not json",
  }));
  expect(res.status).toBe(400);
  expect(((await res.json()) as { error: string }).error).toMatch(/malformed json/i);
  expect((metricsSnapshot().counters as Record<string, number>).unhandled_errors).toBeUndefined();
});

test("onError never passes on another library's error status or message", async () => {
  const app = new Hono();
  app.onError(onError);
  app.get("/upstream", () => {
    throw Object.assign(new Error("401 Incorrect API key provided: gsk_live_abc123"), { status: 401 });
  });

  const logged: unknown[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => { logged.push(args); };
  const res = await app.fetch(new Request("http://x/upstream"));
  console.error = originalError;
  expect(res.status).toBe(500);
  const body = await res.text();
  expect(body).not.toContain("gsk_");
  expect(JSON.parse(body).error).toBe("Internal server error");
  expect(logged).toHaveLength(1);
  expect((metricsSnapshot().counters as Record<string, number>).unhandled_errors).toBe(1);
});

test("readiness reports each check and caches the answer", async () => {
  let runs = 0;
  const ready = createReadiness([
    { name: "good", run: async () => { runs++; } },
    { name: "bad", run: async () => { throw new Error("down"); } },
  ]);
  const report = await ready();
  await ready();
  expect(runs).toBe(1);
  expect(report.status).toBe("degraded");
  expect(report.checks.good.ok).toBe(true);
  expect(report.checks.bad).toMatchObject({ ok: false, error: "down" });
});

test("readiness times a hung check out", async () => {
  const ready = createReadiness(
    [{ name: "hung", run: (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("timed out")))) }],
    { timeoutMs: 20 },
  );
  expect((await ready()).checks.hung.ok).toBe(false);
});

test("httpCheck fails on a 5xx and passes otherwise", async () => {
  const signal = AbortSignal.timeout(1000);
  const up = httpCheck("up", "https://x.invalid", {}, (async () => new Response("ok")) as unknown as typeof fetch);
  const down = httpCheck("down", "https://x.invalid", {}, (async () => new Response("no", { status: 503 })) as unknown as typeof fetch);
  await up.run(signal);
  expect(down.run(signal)).rejects.toThrow("HTTP 503");
});

test("telemetry logs a valid event and rejects junk", async () => {
  const lines: string[] = [];
  const app = new Hono().route("/api/telemetry", createTelemetryRouter((line) => lines.push(line)));
  const post = (body: string) => app.fetch(new Request("http://x/api/telemetry", { method: "POST", body }));

  const ok = await post(JSON.stringify({ kind: "auth_stalled", message: "sign-in\nstalled", route: "/trips", detail: { cause: "auth" } }));
  expect(ok.status).toBe(204);
  expect(lines[0]).toContain("[client] auth_stalled route=/trips");
  expect(lines[0]).not.toContain("\n");
  expect((metricsSnapshot().counters as Record<string, number>)["client.auth_stalled"]).toBe(1);

  expect((await post("not json")).status).toBe(400);
  expect((await post(JSON.stringify({ kind: "Bad Kind", message: "x" }))).status).toBe(400);
  expect((await post(JSON.stringify({ kind: "x_y", message: "m".repeat(5000) }))).status).toBe(413);
});

test("telemetry from an invite page does not log its token", async () => {
  const lines: string[] = [];
  const app = new Hono().route("/api/telemetry", createTelemetryRouter((line) => lines.push(line)));
  const token = "Zk3_q-9XcVbN1mPw2s7Lr4tYh6uJ0aEd";
  const res = await app.fetch(
    new Request("http://x/api/telemetry", {
      method: "POST",
      body: JSON.stringify({
        kind: "route_error",
        message: `failed at https://anthonyl.im/trips/join/${token}`,
        route: `/trips/join/${token}`,
        detail: { href: `/trips/join/${token}?from=share` },
      }),
    }),
  );
  expect(res.status).toBe(204);
  expect(lines[0]).not.toContain(token);
  expect(lines[0]).toContain("route=/trips/join/[token]");
});

test("an invite token is redacted however its path is spelled", () => {
  const token = "Zk3_q-9XcVbN1mPw2s7Lr4tYh6uJ0aEd";
  const paths = [
    `/trips/join/${token}`,
    `/TRIPS/Join/${token}`,
    `/trips/%6aoin/${token}`,
    `/trips/%6Aoin/${token}`,
    `/%74%72%69%70%73/%6a%6f%69%6e/${token}`,
    `/%54RIPS/JO%49N/${token}?from=share`,
    `/api/trips/trip_1/invites/${token}`,
    `/api/%74rips/trip_1/%69nvite%53/${token}`,
    `https://anthonyl.im/preview/pr/12/trips/jo%69n/${token}#top`,
  ];
  for (const path of paths) {
    const redacted = redactInviteTokens(path);
    expect(redacted).not.toContain(token);
    expect(redacted).toContain("[token]");
    expect(logPath(path)).not.toContain(token);
  }
  // Nothing else on the site is taken for an invite.
  for (const path of ["/trips/trip_1/day/2", "/trips/joined", "/api/trips/trip_1/places", "/breathwork/session"]) {
    expect(redactInviteTokens(path)).toBe(path);
  }
});

test("telemetry from an encoded invite address does not log its token", async () => {
  const lines: string[] = [];
  const app = new Hono().route("/api/telemetry", createTelemetryRouter((line) => lines.push(line)));
  const token = "Zk3_q-9XcVbN1mPw2s7Lr4tYh6uJ0aEd";
  const res = await app.fetch(
    new Request("http://x/api/telemetry", {
      method: "POST",
      body: JSON.stringify({
        kind: "route_error",
        message: `failed at https://anthonyl.im/trips/%6aoin/${token}`,
        route: `/Trips/%4Aoin/${token}`,
        detail: { href: `/%74rips/join/${token}?from=share` },
      }),
    }),
  );
  expect(res.status).toBe(204);
  expect(lines.join("\n")).not.toContain(token);
});

test("telemetry refuses a huge body without reading it to the end", async () => {
  const app = new Hono().route("/api/telemetry", createTelemetryRouter(() => {}));
  const chunk = new Uint8Array(256 * 1024).fill(0x20);
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled >= 64 * 1024 * 1024) return controller.close();
      pulled += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
  const res = await app.fetch(new Request("http://x/api/telemetry", { method: "POST", body, duplex: "half" } as RequestInit));
  expect(res.status).toBe(413);
  expect(pulled).toBeLessThan(1024 * 1024);
});

test("canReadMetrics: the token from anywhere, or a local request without it", async () => {
  const app = new Hono();
  app.get("/m", (c) => c.text(canReadMetrics(c, "metrics-secret") ? "yes" : "no"));
  const local = { requestIP: () => ({ address: "::1", family: "IPv6", port: 1 }) };
  const read = async (headers: Record<string, string>, env?: object) => (await app.request("/m", { headers }, env)).text();

  expect(await read({ Authorization: "Bearer metrics-secret", "cf-connecting-ip": "203.0.113.1" })).toBe("yes");
  expect(await read({ Authorization: "Bearer wrong", "cf-connecting-ip": "203.0.113.1" })).toBe("no");
  expect(await read({ Authorization: "Bearer " })).toBe("no");
  expect(await read({}, local)).toBe("yes");
  expect(await read({ "x-real-ip": "203.0.113.1" }, local)).toBe("no");

  const noToken = new Hono();
  noToken.get("/m", (c) => c.text(canReadMetrics(c, undefined) ? "yes" : "no"));
  expect(await (await noToken.request("/m", { headers: { Authorization: "Bearer " } })).text()).toBe("no");
});

// Hono 5: a thrown non-Error (a string, a plain object) reaches `onError`
// wrapped in an Error, where Hono 4 let it escape `fetch` to Bun's bare 500.
test("onError answers a thrown string or object as the logged JSON 500", async () => {
  const app = new Hono();
  app.use("*", requestLog(() => {}));
  app.onError(onError);
  app.get("/string", () => {
    throw "gsk_live_abc123 went wrong";
  });
  app.get("/object", () => {
    throw { status: 401, message: "upstream said no" };
  });

  const logged: unknown[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => { logged.push(args); };
  try {
    for (const path of ["/string", "/object"]) {
      const res = await app.fetch(new Request(`http://x${path}`, { headers: { "cf-ray": "r2" } }));
      expect(res.status).toBe(500);
      const body = await res.text();
      expect(body).not.toContain("gsk_");
      expect(JSON.parse(body)).toEqual({ success: false, error: "Internal server error", requestId: "r2" });
    }
  } finally {
    console.error = originalError;
  }
  expect(logged).toHaveLength(2);
  expect((metricsSnapshot().counters as Record<string, number>).unhandled_errors).toBe(2);
});
